export type PersistenceDriverName =
  | 'memory'
  | 'indexeddb'
  | 'drive_json'
  | 'onedrive_json'
  | 'postgres'
  | 'rest_api';

export interface PersistenceRecord<T> {
  id: string;
  collection: string;
  schemaVersion: string;
  etag: string;
  updatedAt: string;
  data: T;
}

export class EtagConflictError extends Error {
  public readonly collection: string;
  public readonly recordId: string;
  public readonly expectedEtag: string;
  public readonly actualEtag: string;

  constructor(collection: string, recordId: string, expectedEtag: string, actualEtag: string) {
    super(
      `Optimistic concurrency conflict on ${collection}/${recordId}: expected etag "${expectedEtag}" but found "${actualEtag}".`
    );
    this.name = 'EtagConflictError';
    this.collection = collection;
    this.recordId = recordId;
    this.expectedEtag = expectedEtag;
    this.actualEtag = actualEtag;
  }
}

export interface PersistenceDriver {
  readonly driverName: PersistenceDriverName;
  get<T>(collection: string, id: string): Promise<PersistenceRecord<T> | null>;
  list<T>(collection: string, filter?: Record<string, string>): Promise<PersistenceRecord<T>[]>;
  upsert<T>(
    collection: string,
    id: string,
    data: T,
    expectedEtag?: string,
    schemaVersion?: string
  ): Promise<PersistenceRecord<T>>;
  remove(collection: string, id: string): Promise<void>;
  getBlob(bucket: string, key: string): Promise<Blob | null>;
  putBlob(bucket: string, key: string, blob: Blob, mimeType: string): Promise<string>;
  wipeRuntimeCache(): void;
}

function cloneRecordValue<T>(val: T): T {
  const g = globalThis as unknown as { structuredClone?: <U>(x: U) => U };
  if (typeof g.structuredClone === 'function') {
    return g.structuredClone(val);
  }
  return JSON.parse(JSON.stringify(val)) as T;
}

function generateEtag(): string {
  return `v-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function matchesRecordFilter<T>(
  rec: PersistenceRecord<T>,
  filter?: Record<string, string>
): boolean {
  if (!filter) return true;
  const obj = rec.data as unknown as Record<string, unknown>;
  const entries = Object.entries(filter);
  for (let i = 0; i < entries.length; i++) {
    const [k, v] = entries[i];
    if (String(obj && obj[k] !== undefined ? obj[k] : '') !== v) {
      return false;
    }
  }
  return true;
}

export class InMemoryDriver implements PersistenceDriver {
  public readonly driverName: PersistenceDriverName = 'memory';
  private store = new Map<string, PersistenceRecord<unknown>>();
  private blobs = new Map<string, Blob>();

  private key(collection: string, id: string): string {
    return `${collection}::${id}`;
  }

  public async get<T>(collection: string, id: string): Promise<PersistenceRecord<T> | null> {
    const hit = this.store.get(this.key(collection, id));
    if (!hit) return null;
    return cloneRecordValue(hit) as PersistenceRecord<T>;
  }

  public async list<T>(
    collection: string,
    filter?: Record<string, string>
  ): Promise<PersistenceRecord<T>[]> {
    const prefix = `${collection}::`;
    const out: PersistenceRecord<T>[] = [];
    this.store.forEach((value, key) => {
      if (key.indexOf(prefix) === 0) {
        const cloned = cloneRecordValue(value) as PersistenceRecord<T>;
        if (matchesRecordFilter(cloned, filter)) {
          out.push(cloned);
        }
      }
    });
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  public async upsert<T>(
    collection: string,
    id: string,
    data: T,
    expectedEtag?: string,
    schemaVersion = '2.0.0'
  ): Promise<PersistenceRecord<T>> {
    const k = this.key(collection, id);
    const existing = this.store.get(k);
    if (expectedEtag !== undefined && existing && existing.etag !== expectedEtag) {
      throw new EtagConflictError(collection, id, expectedEtag, existing.etag);
    }
    const record: PersistenceRecord<T> = {
      id,
      collection,
      schemaVersion,
      etag: generateEtag(),
      updatedAt: new Date().toISOString(),
      data: cloneRecordValue(data),
    };
    this.store.set(k, record as PersistenceRecord<unknown>);
    return cloneRecordValue(record);
  }

  public async remove(collection: string, id: string): Promise<void> {
    this.store.delete(this.key(collection, id));
  }

  public async getBlob(bucket: string, key: string): Promise<Blob | null> {
    return this.blobs.get(`${bucket}::${key}`) ?? null;
  }

  public async putBlob(
    bucket: string,
    key: string,
    blob: Blob,
    mimeType: string
  ): Promise<string> {
    const normalized = blob.type === mimeType ? blob : new Blob([blob], { type: mimeType });
    const ref = `${bucket}::${key}`;
    this.blobs.set(ref, normalized);
    return ref;
  }

  public wipeRuntimeCache(): void {
    this.store.clear();
    this.blobs.clear();
  }
}

export class IndexedDbDriver implements PersistenceDriver {
  public readonly driverName: PersistenceDriverName = 'indexeddb';
  private readonly dbName: string;
  private fallback = new InMemoryDriver();

  constructor(dbName = 'app_persistence_store_v2') {
    this.dbName = dbName;
  }

  private openDb(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') {
      return Promise.resolve(null);
    }
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(this.dbName, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('records')) {
          db.createObjectStore('records', { keyPath: 'compositeKey' });
        }
        if (!db.objectStoreNames.contains('blobs')) {
          db.createObjectStore('blobs');
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  public async get<T>(collection: string, id: string): Promise<PersistenceRecord<T> | null> {
    const db = await this.openDb();
    if (!db) return this.fallback.get<T>(collection, id);
    return new Promise((resolve, reject) => {
      const tx = db.transaction('records', 'readonly');
      const req = tx.objectStore('records').get(`${collection}::${id}`);
      req.onsuccess = () => {
        const row = req.result as { record: PersistenceRecord<T> } | undefined;
        resolve(row ? row.record : null);
      };
      req.onerror = () => reject(req.error);
    });
  }

  public async list<T>(
    collection: string,
    filter?: Record<string, string>
  ): Promise<PersistenceRecord<T>[]> {
    const db = await this.openDb();
    if (!db) return this.fallback.list<T>(collection, filter);
    return new Promise((resolve, reject) => {
      const tx = db.transaction('records', 'readonly');
      const req = tx.objectStore('records').getAll();
      req.onsuccess = () => {
        const rows = (req.result ?? []) as Array<{
          compositeKey: string;
          record: PersistenceRecord<T>;
        }>;
        const prefix = `${collection}::`;
        const filtered = rows
          .filter((r) => r.compositeKey.indexOf(prefix) === 0)
          .map((r) => r.record)
          .filter((rec) => matchesRecordFilter(rec, filter))
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        resolve(filtered);
      };
      req.onerror = () => reject(req.error);
    });
  }

  public async upsert<T>(
    collection: string,
    id: string,
    data: T,
    expectedEtag?: string,
    schemaVersion = '2.0.0'
  ): Promise<PersistenceRecord<T>> {
    const db = await this.openDb();
    if (!db) return this.fallback.upsert<T>(collection, id, data, expectedEtag, schemaVersion);
    const existing = await this.get<T>(collection, id);
    if (expectedEtag !== undefined && existing && existing.etag !== expectedEtag) {
      throw new EtagConflictError(collection, id, expectedEtag, existing.etag);
    }
    const record: PersistenceRecord<T> = {
      id,
      collection,
      schemaVersion,
      etag: generateEtag(),
      updatedAt: new Date().toISOString(),
      data: cloneRecordValue(data),
    };
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('records', 'readwrite');
      tx.objectStore('records').put({ compositeKey: `${collection}::${id}`, record });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return record;
  }

  public async remove(collection: string, id: string): Promise<void> {
    const db = await this.openDb();
    if (!db) return this.fallback.remove(collection, id);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('records', 'readwrite');
      tx.objectStore('records').delete(`${collection}::${id}`);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  public async getBlob(bucket: string, key: string): Promise<Blob | null> {
    const db = await this.openDb();
    if (!db) return this.fallback.getBlob(bucket, key);
    return new Promise((resolve, reject) => {
      const tx = db.transaction('blobs', 'readonly');
      const req = tx.objectStore('blobs').get(`${bucket}::${key}`);
      req.onsuccess = () => resolve((req.result as Blob | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  }

  public async putBlob(
    bucket: string,
    key: string,
    blob: Blob,
    mimeType: string
  ): Promise<string> {
    const db = await this.openDb();
    if (!db) return this.fallback.putBlob(bucket, key, blob, mimeType);
    const typed = blob.type === mimeType ? blob : new Blob([blob], { type: mimeType });
    const composite = `${bucket}::${key}`;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('blobs', 'readwrite');
      tx.objectStore('blobs').put(typed, composite);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return composite;
  }

  public wipeRuntimeCache(): void {
    this.fallback.wipeRuntimeCache();
    if (typeof indexedDB !== 'undefined') {
      indexedDB.deleteDatabase(this.dbName);
    }
  }
}

export class DriveJsonDriver implements PersistenceDriver {
  public readonly driverName: PersistenceDriverName = 'drive_json';
  private resolvedFolderId: string | null;
  private readonly folderName: string;
  private readonly getToken: () => string | undefined | null;
  private runtimeCache = new Map<string, { fileId: string; record: PersistenceRecord<unknown> }>();

  constructor(opts: {
    folderId?: string;
    folderName?: string;
    getAccessToken: () => string | undefined | null;
  }) {
    this.resolvedFolderId = opts.folderId?.trim() || null;
    this.folderName = opts.folderName?.trim() || 'AppPersistenceVault';
    this.getToken = opts.getAccessToken;
  }

  private authHeaders(): Record<string, string> {
    const token = this.getToken();
    if (!token) {
      throw new Error('DriveJsonDriver requires an active Google OAuth access token.');
    }
    return { Authorization: `Bearer ${token}` };
  }

  private async ensureFolderId(): Promise<string> {
    if (this.resolvedFolderId) return this.resolvedFolderId;
    const q = encodeURIComponent(
      `mimeType = 'application/vnd.google-apps.folder' and name = '${this.folderName}' and trashed = false`
    );
    const searchResp = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)`,
      { headers: this.authHeaders() }
    );
    if (!searchResp.ok) {
      throw new Error(`Google Drive folder lookup failed (${searchResp.status}).`);
    }
    const found = (await searchResp.json()) as { files?: Array<{ id: string }> };
    if (found.files && found.files[0]?.id) {
      this.resolvedFolderId = found.files[0].id;
      return this.resolvedFolderId;
    }

    const createResp = await fetch('https://www.googleapis.com/drive/v3/files', {
      method: 'POST',
      headers: { ...this.authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: this.folderName,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    });
    if (!createResp.ok) {
      throw new Error(`Google Drive folder creation failed (${createResp.status}).`);
    }
    const created = (await createResp.json()) as { id: string };
    this.resolvedFolderId = created.id;
    return created.id;
  }

  private fileName(collection: string, id: string): string {
    return `${collection}__${id}.record.json`;
  }

  private async findFileId(fileName: string): Promise<string | null> {
    const folderId = await this.ensureFolderId();
    const q = encodeURIComponent(
      `'${folderId}' in parents and name = '${fileName}' and trashed = false`
    );
    const resp = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)`,
      { headers: this.authHeaders() }
    );
    if (!resp.ok) {
      throw new Error(`Google Drive query failed (${resp.status}).`);
    }
    const body = (await resp.json()) as { files?: Array<{ id: string }> };
    return body.files?.[0]?.id ?? null;
  }

  public async get<T>(collection: string, id: string): Promise<PersistenceRecord<T> | null> {
    const cacheKey = `${collection}::${id}`;
    const hit = this.runtimeCache.get(cacheKey);
    if (hit) {
      return cloneRecordValue(hit.record) as PersistenceRecord<T>;
    }
    const fileId = await this.findFileId(this.fileName(collection, id));
    if (!fileId) return null;
    const resp = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
      headers: this.authHeaders(),
    });
    if (!resp.ok) {
      throw new Error(`Google Drive read failed (${resp.status}).`);
    }
    const parsed = (await resp.json()) as PersistenceRecord<T>;
    this.runtimeCache.set(cacheKey, {
      fileId,
      record: parsed as PersistenceRecord<unknown>,
    });
    return parsed;
  }

  public async list<T>(
    collection: string,
    filter?: Record<string, string>
  ): Promise<PersistenceRecord<T>[]> {
    const folderId = await this.ensureFolderId();
    const prefix = `${collection}__`;
    const q = encodeURIComponent(
      `'${folderId}' in parents and name contains '${prefix}' and trashed = false`
    );
    const resp = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)`,
      { headers: this.authHeaders() }
    );
    if (!resp.ok) {
      throw new Error(`Google Drive list failed (${resp.status}).`);
    }
    const body = (await resp.json()) as { files?: Array<{ id: string; name: string }> };
    const files = body.files ?? [];
    const loaded = await Promise.all(
      files.map(async (f) => {
        const r = await fetch(`https://www.googleapis.com/drive/v3/files/${f.id}?alt=media`, {
          headers: this.authHeaders(),
        });
        return r.ok ? ((await r.json()) as PersistenceRecord<T>) : null;
      })
    );
    return loaded
      .filter((item): item is PersistenceRecord<T> => item !== null && matchesRecordFilter(item, filter))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  public async upsert<T>(
    collection: string,
    id: string,
    data: T,
    expectedEtag?: string,
    schemaVersion = '2.0.0'
  ): Promise<PersistenceRecord<T>> {
    const existing = await this.get<T>(collection, id);
    if (expectedEtag !== undefined && existing && existing.etag !== expectedEtag) {
      throw new EtagConflictError(collection, id, expectedEtag, existing.etag);
    }

    const folderId = await this.ensureFolderId();
    const record: PersistenceRecord<T> = {
      id,
      collection,
      schemaVersion,
      etag: generateEtag(),
      updatedAt: new Date().toISOString(),
      data: cloneRecordValue(data),
    };

    const name = this.fileName(collection, id);
    const cacheKey = `${collection}::${id}`;
    const existingFileId =
      this.runtimeCache.get(cacheKey)?.fileId ?? (await this.findFileId(name));

    const form = new FormData();
    form.append(
      'metadata',
      new Blob(
        [JSON.stringify(existingFileId ? { name } : { name, parents: [folderId] })],
        { type: 'application/json' }
      )
    );
    form.append(
      'file',
      new Blob([JSON.stringify(record, null, 2)], { type: 'application/json' })
    );

    const url = existingFileId
      ? `https://www.googleapis.com/upload/drive/v3/files/${existingFileId}?uploadType=multipart`
      : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart';

    const resp = await fetch(url, {
      method: existingFileId ? 'PATCH' : 'POST',
      headers: this.authHeaders(),
      body: form,
    });
    if (!resp.ok) {
      throw new Error(`Google Drive write failed (${resp.status}).`);
    }
    const meta = (await resp.json()) as { id: string };
    this.runtimeCache.set(cacheKey, {
      fileId: meta.id,
      record: record as PersistenceRecord<unknown>,
    });
    return record;
  }

  public async remove(collection: string, id: string): Promise<void> {
    const cacheKey = `${collection}::${id}`;
    const fileId =
      this.runtimeCache.get(cacheKey)?.fileId ??
      (await this.findFileId(this.fileName(collection, id)));
    this.runtimeCache.delete(cacheKey);
    if (!fileId) return;
    await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}`, {
      method: 'DELETE',
      headers: this.authHeaders(),
    });
  }

  public async getBlob(bucket: string, key: string): Promise<Blob | null> {
    const fileId = await this.findFileId(`blob__${bucket}__${key}`);
    if (!fileId) return null;
    const resp = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
      headers: this.authHeaders(),
    });
    return resp.ok ? resp.blob() : null;
  }

  public async putBlob(
    bucket: string,
    key: string,
    blob: Blob,
    mimeType: string
  ): Promise<string> {
    const folderId = await this.ensureFolderId();
    const name = `blob__${bucket}__${key}`;
    const existingId = await this.findFileId(name);
    const form = new FormData();
    form.append(
      'metadata',
      new Blob([JSON.stringify(existingId ? { name } : { name, parents: [folderId] })], {
        type: 'application/json',
      })
    );
    form.append('file', blob.type === mimeType ? blob : new Blob([blob], { type: mimeType }));
    const url = existingId
      ? `https://www.googleapis.com/upload/drive/v3/files/${existingId}?uploadType=multipart`
      : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart';
    const resp = await fetch(url, {
      method: existingId ? 'PATCH' : 'POST',
      headers: this.authHeaders(),
      body: form,
    });
    if (!resp.ok) {
      throw new Error(`Google Drive blob upload failed (${resp.status}).`);
    }
    const meta = (await resp.json()) as { id: string };
    return meta.id;
  }

  public wipeRuntimeCache(): void {
    this.runtimeCache.clear();
  }
}

export class OneDriveJsonDriver implements PersistenceDriver {
  public readonly driverName: PersistenceDriverName = 'onedrive_json';
  private readonly folderPath: string;
  private readonly getToken: () => string | undefined | null;
  private runtimeCache = new Map<string, PersistenceRecord<unknown>>();

  constructor(opts: {
    folderPath?: string;
    getAccessToken: () => string | undefined | null;
  }) {
    const raw = (opts.folderPath ?? '/Apps/AppPersistenceVault').trim();
    this.folderPath = raw.replace(/\/+$/, '');
    this.getToken = opts.getAccessToken;
  }

  private authHeaders(): Record<string, string> {
    const token = this.getToken();
    if (!token) {
      throw new Error('OneDriveJsonDriver requires an active Microsoft Graph access token.');
    }
    return { Authorization: `Bearer ${token}` };
  }

  public async get<T>(collection: string, id: string): Promise<PersistenceRecord<T> | null> {
    const cacheKey = `${collection}::${id}`;
    const cached = this.runtimeCache.get(cacheKey);
    if (cached) return cloneRecordValue(cached) as PersistenceRecord<T>;
    const path = `${this.folderPath}/${collection}__${id}.json`;
    const resp = await fetch(
      `https://graph.microsoft.com/v1.0/me/drive/root:${path}:/content`,
      { headers: this.authHeaders() }
    );
    if (resp.status === 404) return null;
    if (!resp.ok) throw new Error(`OneDrive read failed (${resp.status}).`);
    const rec = (await resp.json()) as PersistenceRecord<T>;
    this.runtimeCache.set(cacheKey, rec as PersistenceRecord<unknown>);
    return rec;
  }

  public async list<T>(
    collection: string,
    filter?: Record<string, string>
  ): Promise<PersistenceRecord<T>[]> {
    const resp = await fetch(
      `https://graph.microsoft.com/v1.0/me/drive/root:${this.folderPath}:/children`,
      { headers: this.authHeaders() }
    );
    if (resp.status === 404) return [];
    if (!resp.ok) throw new Error(`OneDrive list failed (${resp.status}).`);
    const body = (await resp.json()) as { value?: Array<{ name: string }> };
    const prefix = `${collection}__`;
    const matches = (body.value ?? []).filter((f) => f.name.indexOf(prefix) === 0);
    const items = await Promise.all(
      matches.map(async (f) => {
        const id = f.name.slice(prefix.length).replace(/\.json$/, '');
        return this.get<T>(collection, id);
      })
    );
    return items
      .filter((r): r is PersistenceRecord<T> => r !== null && matchesRecordFilter(r, filter))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  public async upsert<T>(
    collection: string,
    id: string,
    data: T,
    expectedEtag?: string,
    schemaVersion = '2.0.0'
  ): Promise<PersistenceRecord<T>> {
    const existing = await this.get<T>(collection, id);
    if (expectedEtag !== undefined && existing && existing.etag !== expectedEtag) {
      throw new EtagConflictError(collection, id, expectedEtag, existing.etag);
    }
    const record: PersistenceRecord<T> = {
      id,
      collection,
      schemaVersion,
      etag: generateEtag(),
      updatedAt: new Date().toISOString(),
      data: cloneRecordValue(data),
    };
    const path = `${this.folderPath}/${collection}__${id}.json`;
    const resp = await fetch(
      `https://graph.microsoft.com/v1.0/me/drive/root:${path}:/content`,
      {
        method: 'PUT',
        headers: { ...this.authHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify(record, null, 2),
      }
    );
    if (!resp.ok) throw new Error(`OneDrive write failed (${resp.status}).`);
    this.runtimeCache.set(`${collection}::${id}`, record as PersistenceRecord<unknown>);
    return record;
  }

  public async remove(collection: string, id: string): Promise<void> {
    this.runtimeCache.delete(`${collection}::${id}`);
    const path = `${this.folderPath}/${collection}__${id}.json`;
    await fetch(`https://graph.microsoft.com/v1.0/me/drive/root:${path}`, {
      method: 'DELETE',
      headers: this.authHeaders(),
    });
  }

  public async getBlob(bucket: string, key: string): Promise<Blob | null> {
    const path = `${this.folderPath}/blob__${bucket}__${key}`;
    const resp = await fetch(
      `https://graph.microsoft.com/v1.0/me/drive/root:${path}:/content`,
      { headers: this.authHeaders() }
    );
    return resp.ok ? resp.blob() : null;
  }

  public async putBlob(
    bucket: string,
    key: string,
    blob: Blob,
    mimeType: string
  ): Promise<string> {
    const path = `${this.folderPath}/blob__${bucket}__${key}`;
    const resp = await fetch(
      `https://graph.microsoft.com/v1.0/me/drive/root:${path}:/content`,
      {
        method: 'PUT',
        headers: { ...this.authHeaders(), 'Content-Type': mimeType },
        body: blob,
      }
    );
    if (!resp.ok) throw new Error(`OneDrive blob write failed (${resp.status}).`);
    return path;
  }

  public wipeRuntimeCache(): void {
    this.runtimeCache.clear();
  }
}

export function createPersistenceDriver(
  name: PersistenceDriverName,
  opts: {
    indexedDbName?: string;
    driveFolderId?: string;
    driveFolderName?: string;
    oneDriveFolderPath?: string;
    getGoogleAccessToken?: () => string | undefined | null;
    getOneDriveAccessToken?: () => string | undefined | null;
  } = {}
): PersistenceDriver {
  if (name === 'indexeddb') {
    return new IndexedDbDriver(opts.indexedDbName);
  }
  if (name === 'drive_json') {
    return new DriveJsonDriver({
      folderId: opts.driveFolderId,
      folderName: opts.driveFolderName,
      getAccessToken: opts.getGoogleAccessToken ?? (() => null),
    });
  }
  if (name === 'onedrive_json') {
    return new OneDriveJsonDriver({
      folderPath: opts.oneDriveFolderPath,
      getAccessToken: opts.getOneDriveAccessToken ?? (() => null),
    });
  }
  return new InMemoryDriver();
}
