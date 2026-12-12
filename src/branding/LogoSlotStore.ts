import type { LogoSlotKind, StoredLogoAsset } from '../contracts/anvaya-contracts';

const DB_NAME = 'yantra_anvaya_logos_v1';
const STORE_NAME = 'logo_slots';
const MAX_LOGO_BYTES = 1_500_000; // 1.5 MB client-side guard

const ALLOWED_MIME_TYPES = new Set<StoredLogoAsset['mimeType']>([
  'image/png',
  'image/jpeg',
  'image/svg+xml',
  'image/webp',
]);

function openLogoDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/**
 * Client-side Logo Slot Manager (Zero Backend Uploads)
 * Stores tool, corporate, and target-client logos locally in IndexedDB (namespaced per appId)
 * for injection into exported PDFs, DOCX, PPTX, PNG/SVG, and CAD deliverables.
 */
export class LogoSlotStore {
  private readonly appId: string;

  constructor(appId: string) {
    this.appId = appId;
  }

  private key(slot: LogoSlotKind): string {
    return `${this.appId}::${slot}`;
  }

  public async saveLogoFile(slot: LogoSlotKind, file: File): Promise<StoredLogoAsset> {
    if (!ALLOWED_MIME_TYPES.has(file.type as StoredLogoAsset['mimeType'])) {
      throw new Error(`Unsupported logo format "${file.type}". Use PNG, SVG, WebP, or JPEG.`);
    }
    if (file.size > MAX_LOGO_BYTES) {
      throw new Error(`Logo exceeds 1.5 MB limit (${Math.round(file.size / 1024)} KB).`);
    }

    const dataUrl = await fileToDataUrl(file);
    const asset: StoredLogoAsset = {
      slot,
      name: file.name,
      mimeType: file.type as StoredLogoAsset['mimeType'],
      dataUrl,
      updatedAt: new Date().toISOString(),
    };

    await this.putAsset(slot, asset);
    return asset;
  }

  public async putAsset(slot: LogoSlotKind, asset: StoredLogoAsset): Promise<void> {
    if (typeof indexedDB === 'undefined') {
      window.localStorage.setItem(this.key(slot), JSON.stringify(asset));
      return;
    }
    const db = await openLogoDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(asset, this.key(slot));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  public async getLogo(slot: LogoSlotKind): Promise<StoredLogoAsset | null> {
    if (typeof indexedDB === 'undefined') {
      const raw = window.localStorage.getItem(this.key(slot));
      return raw ? (JSON.parse(raw) as StoredLogoAsset) : null;
    }
    const db = await openLogoDb();
    return new Promise<StoredLogoAsset | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(this.key(slot));
      req.onsuccess = () => resolve((req.result as StoredLogoAsset | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  }

  public async getAllLogos(): Promise<Partial<Record<LogoSlotKind, StoredLogoAsset>>> {
    const [tool, corporate, client] = await Promise.all([
      this.getLogo('tool'),
      this.getLogo('corporate'),
      this.getLogo('client'),
    ]);
    const result: Partial<Record<LogoSlotKind, StoredLogoAsset>> = {};
    if (tool) result.tool = tool;
    if (corporate) result.corporate = corporate;
    if (client) result.client = client;
    return result;
  }

  public async clearLogo(slot: LogoSlotKind): Promise<void> {
    if (typeof indexedDB === 'undefined') {
      window.localStorage.removeItem(this.key(slot));
      return;
    }
    const db = await openLogoDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(this.key(slot));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
}
