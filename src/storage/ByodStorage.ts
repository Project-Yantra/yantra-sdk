import { ExportFormat, OpenSaveOptions, StorageProvider } from '../types.js';
import { YantraAuth } from '../auth/YantraAuth.js';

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

export class ByodStorage {
  constructor(private auth: YantraAuth) {}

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
  ): Promise<{ fileName: string; fileId?: string; shareUrl?: string; provider: StorageProvider }> {
    const provider = options.preferredProvider || this.auth.getDefaultStorageProvider();
    const baseName = options.suggestedFileName || `export-${Date.now()}`;
    const fileName = baseName.endsWith(`.${format}`) ? baseName : `${baseName}.${format}`;
    const mimeType = MIME_MAP[format] || 'application/octet-stream';

    if (provider === 'google-drive') {
      return this.saveToGoogleDrive(data, fileName, mimeType, options.folderId);
    }

    if (provider === 'onedrive') {
      return this.saveToOneDrive(data, fileName, mimeType, options.folderId);
    }

    return this.saveToLocalDevice(data, fileName, mimeType);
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

  private async openFromGoogleDrive(options: OpenSaveOptions): Promise<PickedFileResult> {
    const token = this.auth.getSession()?.accessToken;
    if (!token) throw new Error('Sign in with Google first to open from Google Drive.');

    const queryParts = ["trashed = false"];
    if (options.suggestedFileName) {
      queryParts.push(`name contains '${options.suggestedFileName.replace(/'/g, "\\'")}'`);
    }
    const q = encodeURIComponent(queryParts.join(' and '));
    const listRes = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,webViewLink)&pageSize=10`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const listData = await listRes.json();
    const file = listData.files?.[0];
    if (!file) throw new Error('Matching file not found in Google Drive.');

    const fileRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${file.id}?alt=media`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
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
    folderId?: string
  ): Promise<{ fileName: string; fileId: string; shareUrl: string; provider: StorageProvider }> {
    const token = this.auth.getSession()?.accessToken;
    if (!token) throw new Error('Sign in with Google first to save to Google Drive.');

    const metadata: Record<string, unknown> = { name: fileName, mimeType };
    if (folderId) metadata.parents = [folderId];

    const boundary = 'yantra_multipart_boundary';
    const bodyText = typeof data === 'string' ? data : new TextDecoder().decode(
      data instanceof Blob ? await data.arrayBuffer() : data
    );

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

    const res = await fetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body: multipartBody,
      }
    );
    const created = await res.json();
    if (!created.id) throw new Error('Failed to save file to Google Drive.');

    return {
      fileName: created.name,
      fileId: created.id,
      shareUrl: `https://drive.google.com/uc?export=download&id=${created.id}`,
      provider: 'google-drive',
    };
  }

  private async openFromOneDrive(options: OpenSaveOptions): Promise<PickedFileResult> {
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
    folderId?: string
  ): Promise<{ fileName: string; fileId: string; shareUrl: string; provider: StorageProvider }> {
    const token = this.auth.getSession()?.accessToken;
    if (!token) throw new Error('Sign in with Microsoft first to save to OneDrive.');

    const uploadPath = folderId
      ? `https://graph.microsoft.com/v1.0/me/drive/items/${folderId}:/${encodeURIComponent(fileName)}:/content`
      : `https://graph.microsoft.com/v1.0/me/drive/root:/YantraVault/${encodeURIComponent(fileName)}:/content`;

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
