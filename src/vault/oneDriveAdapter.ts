import type { YantraResult } from '../types/envelope';
import type { VaultAdapter, VaultFileMeta } from './types';

const GRAPH_API = 'https://graph.microsoft.com/v1.0/me/drive/root:';

export class OneDriveVaultAdapter implements VaultAdapter {
  readonly provider = 'onedrive' as const;
  private readonly getAccessToken: () => Promise<string>;

  constructor(getAccessToken: () => Promise<string>) {
    this.getAccessToken = getAccessToken;
  }

  private async headers(extra?: Record<string, string>): Promise<Record<string, string>> {
    const token = await this.getAccessToken();
    return { Authorization: `Bearer ${token}`, ...extra };
  }

  private encodePath(folderName: string, fileName?: string): string {
    const cleanFolder = encodeURIComponent(folderName);
    return fileName ? `/${cleanFolder}/${encodeURIComponent(fileName)}` : `/${cleanFolder}`;
  }

  async listFiles(folderName: string): Promise<YantraResult<VaultFileMeta[]>> {
    try {
      const url = `${GRAPH_API}${this.encodePath(folderName)}:/children`;
      const res = await fetch(url, { headers: await this.headers() });
      if (res.status === 404) return { ok: true, data: [] };
      if (!res.ok) throw new Error(`OneDrive list failed: HTTP ${res.status}`);

      const json = await res.json();
      const files: VaultFileMeta[] = (json.value ?? []).map((item: Record<string, unknown>) => ({
        id: String(item.id),
        name: String(item.name),
        mimeType: (item.file as { mimeType?: string } | undefined)?.mimeType ?? 'application/octet-stream',
        updatedAt: String(item.lastModifiedDateTime ?? ''),
        size: typeof item.size === 'number' ? item.size : undefined,
      }));
      return { ok: true, data: files };
    } catch (cause) {
      return { ok: false, error: { code: 'ONEDRIVE_LIST_ERROR', message: 'Failed to list OneDrive files.', cause } };
    }
  }

  async readText(folderName: string, fileName: string): Promise<YantraResult<string | null>> {
    try {
      const url = `${GRAPH_API}${this.encodePath(folderName, fileName)}:/content`;
      const res = await fetch(url, { headers: await this.headers() });
      if (res.status === 404) return { ok: true, data: null };
      if (!res.ok) throw new Error(`OneDrive read failed: HTTP ${res.status}`);
      return { ok: true, data: await res.text() };
    } catch (cause) {
      return { ok: false, error: { code: 'ONEDRIVE_READ_ERROR', message: 'Failed to read OneDrive file.', cause } };
    }
  }

  async writeText(
    folderName: string,
    fileName: string,
    content: string,
    mimeType = 'application/json'
  ): Promise<YantraResult<VaultFileMeta>> {
    try {
      const url = `${GRAPH_API}${this.encodePath(folderName, fileName)}:/content`;
      const res = await fetch(url, {
        method: 'PUT',
        headers: await this.headers({ 'Content-Type': mimeType }),
        body: content,
      });
      if (!res.ok) throw new Error(`OneDrive write failed: HTTP ${res.status}`);
      const item = await res.json();
      return {
        ok: true,
        data: {
          id: String(item.id),
          name: String(item.name),
          mimeType,
          updatedAt: String(item.lastModifiedDateTime ?? new Date().toISOString()),
          size: typeof item.size === 'number' ? item.size : undefined,
        },
      };
    } catch (cause) {
      return { ok: false, error: { code: 'ONEDRIVE_WRITE_ERROR', message: 'Failed to write OneDrive file.', cause } };
    }
  }

  async deleteFile(folderName: string, fileName: string): Promise<YantraResult<boolean>> {
    try {
      const url = `${GRAPH_API}${this.encodePath(folderName, fileName)}`;
      const res = await fetch(url, {
        method: 'DELETE',
        headers: await this.headers(),
      });
      if (res.status === 404) return { ok: true, data: false };
      if (!res.ok) throw new Error(`OneDrive delete failed: HTTP ${res.status}`);
      return { ok: true, data: true };
    } catch (cause) {
      return { ok: false, error: { code: 'ONEDRIVE_DELETE_ERROR', message: 'Failed to delete OneDrive file.', cause } };
    }
  }
}
