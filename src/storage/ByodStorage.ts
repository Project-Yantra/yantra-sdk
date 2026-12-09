import { ExportFormat, OpenSaveOptions, StorageProvider } from '../types.js';
import { YantraAuth } from '../auth/yantraAuth.js';

const MIME_MAP: Record<ExportFormat, string> = {
  m4a: 'audio/mp4',
  webm: 'audio/webm',
  wav: 'audio/wav',
  md: 'text/markdown',
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
  json: 'application/json',
  opml: 'text/x-opml+xml',
  mm: 'application/x-freemind',
  svg: 'image/svg+xml',
  png: 'image/png',
  'yantra-vault': 'application/json',
  'yantra-invite': 'application/json',
};

export interface PickedFileResult {
  name: string;
  provider: StorageProvider;
  fileId?: string;
  shareUrl?: string;
  contentText?: string;
  contentBytes?: ArrayBuffer;
}

type ExtendedOpenSaveOptions = OpenSaveOptions & {
  folderName?: string;
};

export class ByodStorage {
  private rootFolderIdCache = new Map<string, string>();

  constructor(private auth: YantraAuth) {}

  public async openVaultOrFile(options: ExtendedOpenSaveOptions): Promise<PickedFileResult> {
    const provider = options.preferredProvider || this.auth.getDefaultStorageProvider();

    if (provider === 'local') {
      return this.openLocalFile(options.acceptFormats);
    }

    if (provider === 'google-drive') {
      return this.openFromGoogleDrive(options);
    }

    if (provider === 'onedrive') {
      return this.openFromOneDrive(options);
    }

    return this.openLocalFile(options.acceptFormats);
  }

  public async saveVaultOrFile(
    data: string | Blob | ArrayBuffer,
    format: ExportFormat,
    options: ExtendedOpenSaveOptions
  ): Promise<{
    fileName: string;
    fileId?: string;
    folderId?: string;
    shareUrl?: string;
    provider: StorageProvider;
  }> {
    const provider = options.preferredProvider || this.auth.getDefaultStorageProvider();
    const baseName = options.suggestedFileName || `export-${Date.now()}`;
    const fileName = baseName.endsWith(`.${format}`) ? baseName : `${baseName}.${format}`;
    const mimeType = MIME_MAP[format] || 'application/octet-stream';

    if (provider === 'google-drive') {
      return this.saveToGoogleDrive(data, fileName, mimeType, options.folderId, options.folderName);
    }

    if (provider === 'onedrive') {
      return this.saveToOneDrive(data, fileName, mimeType, options.folderId, options.folderName);
    }

    return this.saveToLocalDevice(data, fileName, mimeType);
  }

  /** Ensure a single pre-designated folder exists directly under the cloud drive root. */
  public async ensureRootCloudFolder(
    folderName: string,
    provider?: StorageProvider
  ): Promise<string | undefined> {
    const resolvedProvider = provider || this.auth.getDefaultStorageProvider();
    const cleanName = folderName.trim();
    if (!cleanName || resolvedProvider === 'local') return undefined;

    const cacheKey = `${resolvedProvider}::${cleanName.toLowerCase()}`;
    const cached = this.rootFolderIdCache.get(cacheKey);
    if (cached) return cached;

    let folderId: string | undefined;
    if (resolvedProvider === 'google-drive') {
      const token = this.auth.getCloudAccessToken('google-drive');
      if (!token) return undefined;
      folderId = await this.ensureGoogleDriveFolder(token, cleanName, true);
    } else if (resolvedProvider === 'onedrive') {
      const token = this.auth.getCloudAccessToken('onedrive');
      if (!token) return undefined;
      folderId = await this.ensureOneDriveRootFolder(token, cleanName);
    }

    if (folderId) this.rootFolderIdCache.set(cacheKey, folderId);
    return folderId;
  }

  /** Read a JSON file from a root cloud folder; returns null cleanly if not found. */
  public async readJsonFromRootFolder<T = unknown>(
    folderName: string,
    fileName: string,
    provider?: StorageProvider
  ): Promise<T | null> {
    const resolvedProvider = provider || this.auth.getDefaultStorageProvider();
    const cleanFolder = folderName.trim();
    const cleanFile = fileName.trim();
    if (!cleanFolder || !cleanFile || resolvedProvider === 'local') return null;

    if (resolvedProvider === 'google-drive') {
      const token = this.auth.getCloudAccessToken('google-drive');
      if (!token) return null;

      const folderId = await this.ensureRootCloudFolder(cleanFolder, 'google-drive');
      if (!folderId) return null;

      const q = encodeURIComponent(
        `trashed = false and '${folderId}' in parents and name = '${cleanFile.replace(/'/g, "\\'")}'`
      );
      const listRes = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=modifiedTime%20desc&fields=files(id,name)&pageSize=1`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!listRes.ok) return null;
      const listData = (await listRes.json()) as { files?: Array<{ id: string; name: string }> };
      const file = listData.files?.[0];
      if (!file?.id) return null;

      const fileRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${file.id}?alt=media`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!fileRes.ok) return null;
      const text = await fileRes.text();
      return text.trim() ? (JSON.parse(text) as T) : null;
    }

    if (resolvedProvider === 'onedrive') {
      const token = this.auth.getCloudAccessToken('onedrive');
      if (!token) return null;

      await this.ensureRootCloudFolder(cleanFolder, 'onedrive');
      const res = await fetch(
        `https://graph.microsoft.com/v1.0/me/drive/root:/${encodeURIComponent(cleanFolder)}/${encodeURIComponent(cleanFile)}:/content`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (res.status === 404 || !res.ok) return null;
      const text = await res.text();
      return text.trim() ? (JSON.parse(text) as T) : null;
    }

    return null;
  }

  /** Upsert a JSON file inside a root cloud folder (e.g., saar_cache/workspaces.json). */
  public async writeJsonToRootFolder(
    folderName: string,
    fileName: string,
    data: unknown,
    provider?: StorageProvider
  ): Promise<{
    fileName: string;
    fileId?: string;
    folderId?: string;
    provider: StorageProvider;
  }> {
    const resolvedProvider = provider || this.auth.getDefaultStorageProvider();
    const cleanFolder = folderName.trim();
    const cleanFile = fileName.trim();
    const payload = JSON.stringify(data, null, 2);

    if (resolvedProvider === 'google-drive') {
      const token = this.auth.getCloudAccessToken('google-drive');
      if (!token) throw new Error('Sign in with Google first to sync to Google Drive.');
      const folderId = await this.ensureRootCloudFolder(cleanFolder, 'google-drive');
      const saved = await this.saveToGoogleDrive(
        payload,
        cleanFile,
        'application/json',
        folderId,
        cleanFolder
      );
      return {
        fileName: saved.fileName,
        fileId: saved.fileId,
        folderId: saved.folderId || folderId,
        provider: 'google-drive',
      };
    }

    if (resolvedProvider === 'onedrive') {
      const token = this.auth.getCloudAccessToken('onedrive');
      if (!token) throw new Error('Sign in with Microsoft first to sync to OneDrive.');
      const folderId = await this.ensureRootCloudFolder(cleanFolder, 'onedrive');
      const saved = await this.saveToOneDrive(
        payload,
        cleanFile,
        'application/json',
        undefined,
        cleanFolder
      );
      return {
        fileName: saved.fileName,
        fileId: saved.fileId,
        folderId,
        provider: 'onedrive',
      };
    }

    return this.saveToLocalDevice(payload, cleanFile, 'application/json');
  }

  private openLocalFile(acceptFormats?: ExportFormat[]): Promise<PickedFileResult> {
    return new Promise((resolve, reject) => {
      const input = document.createElement('input');
      input.type = 'file';
      if (acceptFormats?.length) {
        input.accept = acceptFormats.map((ext) => `.${ext}`).join(',');
      }
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) return reject(new Error('No file selected.'));
        const contentBytes = await file.arrayBuffer();
        const contentText = new TextDecoder().decode(contentBytes);
        resolve({
          name: file.name,
          provider: 'local',
          contentBytes,
          contentText,
        });
      };
      input.click();
    });
  }

  private saveToLocalDevice(
    data: string | Blob | ArrayBuffer,
    fileName: string,
    mimeType: string
  ): { fileName: string; provider: StorageProvider } {
    const blob = data instanceof Blob ? data : new Blob([data], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    return { fileName, provider: 'local' };
  }

  private async ensureGoogleDriveFolder(
    token: string,
    folderName: string,
    pinToRoot = false
  ): Promise<string | undefined> {
    const cleanName = folderName.trim();
    if (!cleanName) return undefined;

    const queryParts = [
      'trashed = false',
      `mimeType = 'application/vnd.google-apps.folder'`,
      `name = '${cleanName.replace(/'/g, "\\'")}'`,
    ];
    if (pinToRoot) {
      queryParts.push(`'root' in parents`);
    }

    const q = encodeURIComponent(queryParts.join(' and '));
    const searchRes = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=createdTime%20asc&fields=files(id,name)&pageSize=1`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (searchRes.ok) {
      const data = await searchRes.json();
      if (data.files?.[0]?.id) return data.files[0].id as string;
    }

    const metadata: Record<string, unknown> = {
      name: cleanName,
      mimeType: 'application/vnd.google-apps.folder',
    };
    if (pinToRoot) {
      metadata.parents = ['root'];
    }

    const createRes = await fetch('https://www.googleapis.com/drive/v3/files?fields=id,name', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(metadata),
    });
    if (createRes.ok) {
      const created = await createRes.json();
      return created.id as string;
    }
    return undefined;
  }

  private async ensureOneDriveRootFolder(
    token: string,
    folderName: string
  ): Promise<string | undefined> {
    const cleanName = folderName.trim().replace(/^\/+|\/+$/g, '');
    if (!cleanName) return undefined;

    const checkRes = await fetch(
      `https://graph.microsoft.com/v1.0/me/drive/root:/${encodeURIComponent(cleanName)}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (checkRes.ok) {
      const existing = (await checkRes.json()) as { id?: string };
      if (existing.id) return existing.id;
    }

    const createRes = await fetch('https://graph.microsoft.com/v1.0/me/drive/root/children', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: cleanName,
        folder: {},
        '@microsoft.graph.conflictBehavior': 'fail',
      }),
    });
    if (createRes.ok) {
      const created = (await createRes.json()) as { id?: string };
      return created.id;
    }
    return undefined;
  }

  private async openFromGoogleDrive(options: ExtendedOpenSaveOptions): Promise<PickedFileResult> {
    const token = this.auth.getSession()?.accessToken;
    if (!token) throw new Error('Sign in with Google first to open from Google Drive.');

    let targetFolderId = options.folderId;
    if (!targetFolderId && options.folderName) {
      targetFolderId = await this.ensureGoogleDriveFolder(token, options.folderName);
    }

    const queryParts = ['trashed = false'];
    if (targetFolderId) {
      queryParts.push(`'${targetFolderId}' in parents`);
    }
    if (options.suggestedFileName) {
      queryParts.push(`name contains '${options.suggestedFileName.replace(/'/g, "\\'")}'`);
    }
    const q = encodeURIComponent(queryParts.join(' and '));
    const listRes = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=modifiedTime%20desc&fields=files(id,name,webViewLink,modifiedTime)&pageSize=10`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const listData = await listRes.json();
    if (!listRes.ok) {
      throw new Error(listData.error?.message || `Google Drive lookup failed (HTTP ${listRes.status}).`);
    }
    const file = listData.files?.[0];
    if (!file) throw new Error('Matching vault file not found in Google Drive.');

    const fileRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${file.id}?alt=media`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!fileRes.ok) {
      throw new Error(`Failed to download vault from Google Drive (HTTP ${fileRes.status}).`);
    }
    const contentBytes = await fileRes.arrayBuffer();
    return {
      name: file.name,
      provider: 'google-drive',
      fileId: file.id,
      shareUrl: `https://drive.google.com/uc?export=download&id=${file.id}`,
      contentBytes,
      contentText: new TextDecoder().decode(contentBytes),
    };
  }

  private async saveToGoogleDrive(
    data: string | Blob | ArrayBuffer,
    fileName: string,
    mimeType: string,
    folderId?: string,
    folderName?: string
  ): Promise<{
    fileName: string;
    fileId: string;
    folderId?: string;
    shareUrl: string;
    provider: StorageProvider;
  }> {
    const token = this.auth.getSession()?.accessToken;
    if (!token) throw new Error('Sign in with Google first to save to Google Drive.');

    const resolvedFolderId =
      folderId || (folderName ? await this.ensureGoogleDriveFolder(token, folderName) : undefined);

    const queryParts = [`trashed = false`, `name = '${fileName.replace(/'/g, "\\'")}'`];
    if (resolvedFolderId) {
      queryParts.push(`'${resolvedFolderId}' in parents`);
    }
    const q = encodeURIComponent(queryParts.join(' and '));

    let existingFileId: string | undefined;
    try {
      const searchRes = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=modifiedTime%20desc&fields=files(id,name)&pageSize=1`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (searchRes.ok) {
        const searchData = await searchRes.json();
        existingFileId = searchData.files?.[0]?.id;
      }
    } catch {
      // fall back to creating a new file
    }

    const metadata: Record<string, unknown> = { name: fileName, mimeType };
    if (!existingFileId && resolvedFolderId) metadata.parents = [resolvedFolderId];

    const boundary = 'yantra_multipart_boundary';
    const bodyText =
      typeof data === 'string'
        ? data
        : new TextDecoder().decode(data instanceof Blob ? await data.arrayBuffer() : data);

    const multipartBody = [
      `--${boundary}`,
      'Content-Type: application/json; charset=UTF-8',
      '',
      JSON.stringify(metadata),
      `--${boundary}`,
      `Content-Type: ${mimeType}`,
      '',
      bodyText,
      `--${boundary}--`,
    ].join('\r\n');

    const uploadUrl = existingFileId
      ? `https://www.googleapis.com/upload/drive/v3/files/${existingFileId}?uploadType=multipart&fields=id,name`
      : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name';

    const res = await fetch(uploadUrl, {
      method: existingFileId ? 'PATCH' : 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    });
    const saved = await res.json();
    if (!res.ok || !saved.id) {
      throw new Error(saved.error?.message || `Failed to save file to Google Drive (HTTP ${res.status}).`);
    }

    return {
      fileName: saved.name,
      fileId: saved.id,
      folderId: resolvedFolderId,
      shareUrl: `https://drive.google.com/uc?export=download&id=${saved.id}`,
      provider: 'google-drive',
    };
  }

  private async openFromOneDrive(options: ExtendedOpenSaveOptions): Promise<PickedFileResult> {
    const token = this.auth.getSession()?.accessToken;
    if (!token) throw new Error('Sign in with Microsoft first to open from OneDrive.');

    const searchName = options.suggestedFileName || 'vault';
    const searchRes = await fetch(
      `https://graph.microsoft.com/v1.0/me/drive/root/search(q='${encodeURIComponent(searchName)}')`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const searchData = await searchRes.json();
    const item = searchData.value?.[0];
    if (!item) throw new Error('Matching file not found in OneDrive.');

    const downloadUrl = item['@microsoft.graph.downloadUrl'];
    const fileRes = await fetch(downloadUrl);
    const contentBytes = await fileRes.arrayBuffer();

    return {
      name: item.name,
      provider: 'onedrive',
      fileId: item.id,
      shareUrl: item.webUrl,
      contentBytes,
      contentText: new TextDecoder().decode(contentBytes),
    };
  }

  private async saveToOneDrive(
    data: string | Blob | ArrayBuffer,
    fileName: string,
    mimeType: string,
    folderId?: string,
    folderName?: string
  ): Promise<{ fileName: string; fileId: string; shareUrl: string; provider: StorageProvider }> {
    const token = this.auth.getSession()?.accessToken;
    if (!token) throw new Error('Sign in with Microsoft first to save to OneDrive.');

    const safeFolder = (folderName || 'YantraVault').replace(/^\/+|\/+$/g, '');
    const uploadPath = folderId
      ? `https://graph.microsoft.com/v1.0/me/drive/items/${folderId}:/${encodeURIComponent(fileName)}:/content`
      : `https://graph.microsoft.com/v1.0/me/drive/root:/${encodeURIComponent(safeFolder)}/${encodeURIComponent(fileName)}:/content`;

    const res = await fetch(uploadPath, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': mimeType,
      },
      body: data,
    });
    const uploaded = await res.json();
    if (!uploaded.id) throw new Error('Failed to save file to OneDrive.');

    return {
      fileName: uploaded.name,
      fileId: uploaded.id,
      shareUrl: uploaded.webUrl,
      provider: 'onedrive',
    };
  }
}
