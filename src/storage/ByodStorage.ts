import {
  DiscoveredCloudVaultFile,
  ExportFormat,
  OpenSaveOptions,
  StorageProvider,
} from '../types.js';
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
  folderId?: string;
  shareUrl?: string;
  contentText?: string;
  contentBytes?: ArrayBuffer;
}

function normalizeLeafFolderName(folderName?: string): string {
  if (!folderName) return '';
  const trimmed = folderName.trim();
  if (!trimmed || trimmed.toLowerCase() === 'my drive') return '';
  const parts = trimmed
    .split('/')
    .map((p) => p.trim())
    .filter((p) => p && p.toLowerCase() !== 'my drive');
  return parts[parts.length - 1] || '';
}

function normalizeOneDriveFolderPath(folderName?: string): string {
  if (!folderName) return '';
  return folderName
    .split('/')
    .map((p) => p.trim())
    .filter((p) => p && p.toLowerCase() !== 'my drive' && p.toLowerCase() !== 'onedrive')
    .join('/');
}

export class ByodStorage {
  private rootFolderIdCache = new Map<string, string>();

  constructor(private auth: YantraAuth) {}

  private getGoogleToken(): string | undefined {
    return this.auth.getCloudAccessToken?.('google-drive') || this.auth.getSession()?.accessToken;
  }

  private getOneDriveToken(): string | undefined {
    return this.auth.getCloudAccessToken?.('onedrive') || this.auth.getSession()?.accessToken;
  }

  public async openVaultOrFile(options: OpenSaveOptions): Promise<PickedFileResult> {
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
    options: OpenSaveOptions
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

  /**
   * Scans the user's signed-in cloud drive for existing .yantra-vault files
   * so legacy or previously created vaults in any folder can be discovered in 1 click.
   */
  public async listVaultFilesInCloud(
    provider?: StorageProvider
  ): Promise<DiscoveredCloudVaultFile[]> {
    const resolved = provider || this.auth.getDefaultStorageProvider();

    if (resolved === 'google-drive') {
      const token = this.getGoogleToken();
      if (!token) throw new Error('Sign in with Google first to scan Google Drive.');

      const q = encodeURIComponent(`trashed = false and name contains '.yantra-vault'`);
      const res = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=modifiedTime%20desc&fields=files(id,name,parents,modifiedTime)&pageSize=25`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      const data = (await res.json()) as {
        error?: { message?: string };
        files?: Array<{ id: string; name: string; parents?: string[]; modifiedTime?: string }>;
      };
      if (!res.ok) {
        throw new Error(data.error?.message || `Google Drive scan failed (HTTP ${res.status}).`);
      }

      const files = (data.files || []).filter((f) =>
        f.name.toLowerCase().endsWith('.yantra-vault')
      );

      // Resolve unique parent folder names in parallel
      const parentIds = Array.from(
        new Set(files.map((f) => f.parents?.[0]).filter((id): id is string => Boolean(id)))
      );
      const folderNames = new Map<string, string>();
      await Promise.all(
        parentIds.map(async (pid) => {
          try {
            const fres = await fetch(
              `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(pid)}?fields=id,name`,
              { headers: { Authorization: `Bearer ${token}` } }
            );
            if (fres.ok) {
              const fdata = (await fres.json()) as { name?: string };
              if (fdata.name) folderNames.set(pid, fdata.name);
            }
          } catch {
            // keep folderId even if name lookup fails
          }
        })
      );

      return files.map((f) => {
        const pid = f.parents?.[0];
        return {
          id: f.id,
          name: f.name,
          provider: 'google-drive',
          folderId: pid,
          folderName: pid ? folderNames.get(pid) || 'My Drive' : 'My Drive',
          modifiedTime: f.modifiedTime,
          shareUrl: `https://drive.google.com/uc?export=download&id=${f.id}`,
        };
      });
    }

    if (resolved === 'onedrive') {
      const token = this.getOneDriveToken();
      if (!token) throw new Error('Sign in with Microsoft first to scan OneDrive.');

      const res = await fetch(
        `https://graph.microsoft.com/v1.0/me/drive/root/search(q='.yantra-vault')?$top=25`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!res.ok) {
        throw new Error(`OneDrive scan failed (HTTP ${res.status}).`);
      }
      const data = (await res.json()) as {
        value?: Array<{
          id: string;
          name: string;
          lastModifiedDateTime?: string;
          webUrl?: string;
          parentReference?: { id?: string; path?: string };
        }>;
      };
      return (data.value || [])
        .filter((item) => item.name.toLowerCase().endsWith('.yantra-vault'))
        .map((item) => {
          const rawPath = item.parentReference?.path || '';
          const cleanedFolder = rawPath.replace(/^\/drive\/root:?\/?/i, '') || 'OneDrive';
          return {
            id: item.id,
            name: item.name,
            provider: 'onedrive',
            folderId: item.parentReference?.id,
            folderName: cleanedFolder,
            modifiedTime: item.lastModifiedDateTime,
            shareUrl: item.webUrl,
          };
        });
    }

    return [];
  }

  /**
   * Moves a .yantra-vault file to Google Drive Trash or OneDrive Recycle Bin.
   * Returns true if a cloud file was trashed, false if not found or local.
   */
  public async trashVaultFile(options: {
    provider: StorageProvider;
    fileId?: string;
    folderId?: string;
    folderName?: string;
    fileName: string;
  }): Promise<boolean> {
    if (options.provider === 'local') return false;

    const fullFileName = options.fileName.toLowerCase().endsWith('.yantra-vault')
      ? options.fileName
      : `${options.fileName}.yantra-vault`;

    if (options.provider === 'google-drive') {
      const token = this.getGoogleToken();
      if (!token) throw new Error('Sign in with Google first to delete a Google Drive vault.');

      let targetFileId = options.fileId;
      if (!targetFileId) {
        let targetFolderId = options.folderId;
        const leafFolder = normalizeLeafFolderName(options.folderName);
        if (!targetFolderId && leafFolder) {
          targetFolderId = await this.findGoogleDriveFolder(token, leafFolder);
        }
        const qParts = [`trashed = false`, `name = '${fullFileName.replace(/'/g, "\\'")}'`];
        if (targetFolderId) qParts.push(`'${targetFolderId}' in parents`);
        const q = encodeURIComponent(qParts.join(' and '));
        const listRes = await fetch(
          `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=modifiedTime%20desc&fields=files(id)&pageSize=1`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (listRes.ok) {
          const listData = (await listRes.json()) as { files?: Array<{ id: string }> };
          targetFileId = listData.files?.[0]?.id;
        }
      }

      if (!targetFileId) return false;

      const patchRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(targetFileId)}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ trashed: true }),
        }
      );
      if (patchRes.status === 404) return false;
      if (!patchRes.ok) {
        throw new Error(`Failed to move vault file to Google Drive Trash (HTTP ${patchRes.status}).`);
      }
      return true;
    }

    if (options.provider === 'onedrive') {
      const token = this.getOneDriveToken();
      if (!token) throw new Error('Sign in with Microsoft first to delete a OneDrive vault.');

      let deleteUrl = '';
      if (options.fileId) {
        deleteUrl = `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(options.fileId)}`;
      } else if (options.folderId) {
        deleteUrl = `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(options.folderId)}:/${encodeURIComponent(fullFileName)}`;
      } else {
        const safeFolder = normalizeOneDriveFolderPath(options.folderName) || 'YantraVault';
        const encodedFolder = safeFolder
          .split('/')
          .map((seg) => encodeURIComponent(seg))
          .join('/');
        deleteUrl = `https://graph.microsoft.com/v1.0/me/drive/root:/${encodedFolder}/${encodeURIComponent(fullFileName)}`;
      }

      const delRes = await fetch(deleteUrl, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (delRes.status === 404) return false;
      if (!delRes.ok) {
        throw new Error(`Failed to delete vault file from OneDrive (HTTP ${delRes.status}).`);
      }
      return true;
    }

    return false;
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
      const token = this.getGoogleToken();
      if (!token) return undefined;
      folderId = await this.ensureGoogleDriveFolder(token, cleanName, true);
    } else if (resolvedProvider === 'onedrive') {
      const token = this.getOneDriveToken();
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
      const token = this.getGoogleToken();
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
      const token = this.getOneDriveToken();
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
      const token = this.getGoogleToken();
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
      const token = this.getOneDriveToken();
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

  private async findGoogleDriveFolder(
    token: string,
    folderName: string,
    pinToRoot = false
  ): Promise<string | undefined> {
    const cleanName = normalizeLeafFolderName(folderName);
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
      const data = (await searchRes.json()) as { files?: Array<{ id: string }> };
      if (data.files?.[0]?.id) return data.files[0].id;
    }
    return undefined;
  }

  private async ensureGoogleDriveFolder(
    token: string,
    folderName: string,
    pinToRoot = false
  ): Promise<string | undefined> {
    const cleanName = normalizeLeafFolderName(folderName);
    if (!cleanName) return undefined;

    const existingId = await this.findGoogleDriveFolder(token, cleanName, pinToRoot);
    if (existingId) return existingId;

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
      const created = (await createRes.json()) as { id?: string };
      return created.id;
    }
    return undefined;
  }

  private async ensureOneDriveRootFolder(
    token: string,
    folderName: string
  ): Promise<string | undefined> {
    const cleanName = normalizeOneDriveFolderPath(folderName);
    if (!cleanName) return undefined;

    const encodedPath = cleanName
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');

    const checkRes = await fetch(
      `https://graph.microsoft.com/v1.0/me/drive/root:/${encodedPath}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (checkRes.ok) {
      const existing = (await checkRes.json()) as { id?: string };
      if (existing.id) return existing.id;
    }

    const leaf = cleanName.split('/').pop() || cleanName;
    const createRes = await fetch('https://graph.microsoft.com/v1.0/me/drive/root/children', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: leaf,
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

  private async openFromGoogleDrive(options: OpenSaveOptions): Promise<PickedFileResult> {
    const token = this.getGoogleToken();
    if (!token) throw new Error('Sign in with Google first to open from Google Drive.');

    let targetFolderId = options.folderId;
    const leafFolder = normalizeLeafFolderName(options.folderName);
    if (!targetFolderId && leafFolder) {
      targetFolderId = await this.findGoogleDriveFolder(token, leafFolder);
      if (!targetFolderId) {
        throw new Error(`Folder "${options.folderName}" was not found in Google Drive.`);
      }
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
    const listData = (await listRes.json()) as {
      error?: { message?: string };
      files?: Array<{ id: string; name: string }>;
    };
    if (!listRes.ok) {
      throw new Error(listData.error?.message || `Google Drive lookup failed (HTTP ${listRes.status}).`);
    }

    let candidates = listData.files || [];
    if (options.acceptFormats?.length && candidates.length > 1) {
      const extMatched = candidates.filter((f) =>
        options.acceptFormats!.some((ext) => f.name.toLowerCase().endsWith(`.${ext.toLowerCase()}`))
      );
      if (extMatched.length > 0) candidates = extMatched;
    }

    const file = candidates[0];
    if (!file) {
      throw new Error(
        options.folderName
          ? `Matching file not found in Google Drive folder "${options.folderName}".`
          : 'Matching file not found in Google Drive.'
      );
    }

    const fileRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${file.id}?alt=media`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!fileRes.ok) {
      throw new Error(`Failed to download file from Google Drive (HTTP ${fileRes.status}).`);
    }
    const contentBytes = await fileRes.arrayBuffer();
    return {
      name: file.name,
      provider: 'google-drive',
      fileId: file.id,
      folderId: targetFolderId,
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
    const token = this.getGoogleToken();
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
        const searchData = (await searchRes.json()) as { files?: Array<{ id: string }> };
        existingFileId = searchData.files?.[0]?.id;
      }
    } catch {
      // fall back to creating a new file
    }

    const metadata: Record<string, unknown> = { name: fileName, mimeType };
    if (!existingFileId && resolvedFolderId) metadata.parents = [resolvedFolderId];

    const boundary = 'yantra_multipart_boundary';
    const payloadPart: BlobPart =
      typeof data === 'string'
        ? data
        : data instanceof Blob
        ? data
        : new Uint8Array(data);

    const multipartBody = new Blob(
      [
        `--${boundary}\r\n`,
        'Content-Type: application/json; charset=UTF-8\r\n\r\n',
        JSON.stringify(metadata),
        `\r\n--${boundary}\r\n`,
        `Content-Type: ${mimeType}\r\n\r\n`,
        payloadPart,
        `\r\n--${boundary}--`,
      ],
      { type: `multipart/related; boundary=${boundary}` }
    );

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
    const saved = (await res.json()) as {
      id?: string;
      name?: string;
      error?: { message?: string };
    };
    if (!res.ok || !saved.id) {
      throw new Error(saved.error?.message || `Failed to save file to Google Drive (HTTP ${res.status}).`);
    }

    return {
      fileName: saved.name || fileName,
      fileId: saved.id,
      folderId: resolvedFolderId,
      shareUrl: `https://drive.google.com/uc?export=download&id=${saved.id}`,
      provider: 'google-drive',
    };
  }

  private async openFromOneDrive(options: OpenSaveOptions): Promise<PickedFileResult> {
    const token = this.getOneDriveToken();
    if (!token) throw new Error('Sign in with Microsoft first to open from OneDrive.');

    const searchName = (options.suggestedFileName || 'vault').toLowerCase();
    const safeFolder = normalizeOneDriveFolderPath(options.folderName);

    let items: Array<{
      id: string;
      name: string;
      webUrl?: string;
      '@microsoft.graph.downloadUrl'?: string;
    }> = [];

    if (options.folderId) {
      const res = await fetch(
        `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(options.folderId)}/children?$top=100`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (res.ok) {
        const data = (await res.json()) as { value?: typeof items };
        items = data.value || [];
      }
    } else if (safeFolder) {
      const encodedPath = safeFolder
        .split('/')
        .map((seg) => encodeURIComponent(seg))
        .join('/');
      const res = await fetch(
        `https://graph.microsoft.com/v1.0/me/drive/root:/${encodedPath}:/children?$top=100`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (res.status === 404) {
        throw new Error(`Folder "${safeFolder}" was not found in OneDrive.`);
      }
      if (res.ok) {
        const data = (await res.json()) as { value?: typeof items };
        items = data.value || [];
      }
    } else {
      const searchRes = await fetch(
        `https://graph.microsoft.com/v1.0/me/drive/root/search(q='${encodeURIComponent(searchName)}')`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (searchRes.ok) {
        const searchData = (await searchRes.json()) as { value?: typeof items };
        items = searchData.value || [];
      }
    }

    let matched = items.filter((it) => it.name.toLowerCase().includes(searchName));
    if (options.acceptFormats?.length && matched.length > 0) {
      const extMatched = matched.filter((it) =>
        options.acceptFormats!.some((ext) => it.name.toLowerCase().endsWith(`.${ext.toLowerCase()}`))
      );
      if (extMatched.length > 0) matched = extMatched;
    }

    const item = matched[0];
    if (!item) {
      throw new Error(
        safeFolder
          ? `Matching file not found in OneDrive folder "${safeFolder}".`
          : 'Matching file not found in OneDrive.'
      );
    }

    const downloadUrl =
      item['@microsoft.graph.downloadUrl'] ||
      `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(item.id)}/content`;
    const fileRes = await fetch(
      downloadUrl,
      item['@microsoft.graph.downloadUrl'] ? undefined : { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!fileRes.ok) {
      throw new Error(`Failed to download file from OneDrive (HTTP ${fileRes.status}).`);
    }
    const contentBytes = await fileRes.arrayBuffer();

    return {
      name: item.name,
      provider: 'onedrive',
      fileId: item.id,
      folderId: options.folderId,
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
    const token = this.getOneDriveToken();
    if (!token) throw new Error('Sign in with Microsoft first to save to OneDrive.');

    const safeFolder = normalizeOneDriveFolderPath(folderName) || 'YantraVault';
    const encodedFolder = safeFolder
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');

    const uploadPath = folderId
      ? `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(folderId)}:/${encodeURIComponent(fileName)}:/content`
      : `https://graph.microsoft.com/v1.0/me/drive/root:/${encodedFolder}/${encodeURIComponent(fileName)}:/content`;

    const res = await fetch(uploadPath, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': mimeType,
      },
      body: data,
    });
    const uploaded = (await res.json()) as { id?: string; name?: string; webUrl?: string };
    if (!res.ok || !uploaded.id) throw new Error('Failed to save file to OneDrive.');

    return {
      fileName: uploaded.name || fileName,
      fileId: uploaded.id,
      shareUrl: uploaded.webUrl || '',
      provider: 'onedrive',
    };
  }
}
