import type { YantraResult } from '../types/envelope';
import type { VaultAdapter, VaultFileMeta } from './types';

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';

export class GoogleDriveVaultAdapter implements VaultAdapter {
  readonly provider = 'google-drive' as const;
  private readonly getAccessToken: () => Promise<string>;
  private folderIdCache = new Map<string, string>();

  constructor(getAccessToken: () => Promise<string>) {
    this.getAccessToken = getAccessToken;
  }

  private async headers(extra?: Record<string, string>): Promise<Record<string, string>> {
    const token = await this.getAccessToken();
    return { Authorization: `Bearer ${token}`, ...extra };
  }

  private async ensureFolder(folderName: string): Promise<string> {
    const cached = this.folderIdCache.get(folderName);
    if (cached) return cached;

    const q = `name='${folderName.replace(/'/g, "\\'")}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
    const searchRes = await fetch(
      `${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=files(id,name)&spaces=drive`,
      { headers: await this.headers() }
    );
    const searchJson = await searchRes.json();
    if (searchJson.files?.length > 0) {
      const id = searchJson.files[0].id as string;
      this.folderIdCache.set(folderName, id);
      return id;
    }

    const createRes = await fetch(`${DRIVE_API}/files?fields=id`, {
      method: 'POST',
      headers: await this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        name: folderName,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    });
    const created = await createRes.json();
    this.folderIdCache.set(folderName, created.id);
    return created.id as string;
  }

  private async findFileId(folderId: string, fileName: string): Promise<string | null> {
    const q = `name='${fileName.replace(/'/g, "\\'")}' and '${folderId}' in parents and trashed=false`;
    const res = await fetch(
      `${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=files(id)&spaces=drive`,
      { headers: await this.headers() }
    );
    const json = await res.json();
    return json.files?.[0]?.id ?? null;
  }

  async listFiles(folderName: string): Promise<YantraResult<VaultFileMeta[]>> {
    try {
      const folderId = await this.ensureFolder(folderName);
      const q = `'${folderId}' in parents and trashed=false`;
      const res = await fetch(
        `${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=files(id,name,mimeType,modifiedTime,size)`,
        { headers: await this.headers() }
      );
      if (!res.ok) throw new Error(`Drive list failed: HTTP ${res.status}`);
      const json = await res.json();
      const files: VaultFileMeta[] = (json.files ?? []).map((f: Record<string, string>) => ({
        id: f.id,
        name: f.name,
        mimeType: f.mimeType,
        updatedAt: f.modifiedTime,
        size: f.size ? Number(f.size) : undefined,
      }));
      return { ok: true, data: files };
    } catch (cause) {
      return { ok: false, error: { code: 'DRIVE_LIST_ERROR', message: 'Failed to list Google Drive files.', cause } };
    }
  }

  async readText(folderName: string, fileName: string): Promise<YantraResult<string | null>> {
    try {
      const folderId = await this.ensureFolder(folderName);
      const fileId = await this.findFileId(folderId, fileName);
      if (!fileId) return { ok: true, data: null };

      const res = await fetch(`${DRIVE_API}/files/${fileId}?alt=media`, {
        headers: await this.headers(),
      });
      if (!res.ok) throw new Error(`Drive read failed: HTTP ${res.status}`);
      return { ok: true, data: await res.text() };
    } catch (cause) {
      return { ok: false, error: { code: 'DRIVE_READ_ERROR', message: 'Failed to read Google Drive file.', cause } };
    }
  }

  async writeText(
    folderName: string,
    fileName: string,
    content: string,
    mimeType = 'application/json'
  ): Promise<YantraResult<VaultFileMeta>> {
    try {
      const folderId = await this.ensureFolder(folderName);
      const existingId = await this.findFileId(folderId, fileName);

      let res: Response;
      if (existingId) {
        res = await fetch(
          `${DRIVE_UPLOAD_API}/files/${existingId}?uploadType=media&fields=id,name,mimeType,modifiedTime,size`,
          {
            method: 'PATCH',
            headers: await this.headers({ 'Content-Type': mimeType }),
            body: content,
          }
        );
      } else {
        const boundary = `yantra_${Date.now()}`;
        const metadata = JSON.stringify({ name: fileName, parents: [folderId], mimeType });
        const multipartBody =
          `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
          `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n${content}\r\n--${boundary}--`;

        res = await fetch(
          `${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id,name,mimeType,modifiedTime,size`,
          {
            method: 'POST',
            headers: await this.headers({ 'Content-Type': `multipart/related; boundary=${boundary}` }),
            body: multipartBody,
          }
        );
      }

      if (!res.ok) throw new Error(`Drive write failed: HTTP ${res.status}`);
      const f = await res.json();
      return {
        ok: true,
        data: {
          id: f.id,
          name: f.name,
          mimeType: f.mimeType,
          updatedAt: f.modifiedTime,
          size: f.size ? Number(f.size) : undefined,
        },
      };
    } catch (cause) {
      return { ok: false, error: { code: 'DRIVE_WRITE_ERROR', message: 'Failed to write Google Drive file.', cause } };
    }
  }

  async deleteFile(folderName: string, fileName: string): Promise<YantraResult<boolean>> {
    try {
      const folderId = await this.ensureFolder(folderName);
      const fileId = await this.findFileId(folderId, fileName);
      if (!fileId) return { ok: true, data: false };

      const res = await fetch(`${DRIVE_API}/files/${fileId}`, {
        method: 'DELETE',
        headers: await this.headers(),
      });
      if (!res.ok && res.status !== 404) throw new Error(`Drive delete failed: HTTP ${res.status}`);
      return { ok: true, data: true };
    } catch (cause) {
      return { ok: false, error: { code: 'DRIVE_DELETE_ERROR', message: 'Failed to delete Google Drive file.', cause } };
    }
  }
}
