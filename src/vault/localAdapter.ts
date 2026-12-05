import type { YantraResult } from '../types/envelope';
import type { VaultAdapter, VaultFileMeta } from './types';

interface StoredLocalEntry {
  content: string;
  meta: VaultFileMeta;
}

export class LocalVaultAdapter implements VaultAdapter {
  readonly provider = 'local' as const;
  private readonly prefix: string;

  constructor(prefix = 'yantra_vault') {
    this.prefix = prefix;
  }

  private key(folderName: string, fileName: string): string {
    return `${this.prefix}:${folderName}:${fileName}`;
  }

  private folderPrefix(folderName: string): string {
    return `${this.prefix}:${folderName}:`;
  }

  async listFiles(folderName: string): Promise<YantraResult<VaultFileMeta[]>> {
    try {
      const prefix = this.folderPrefix(folderName);
      const files: VaultFileMeta[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(prefix)) {
          const raw = localStorage.getItem(k);
          if (raw) {
            const parsed = JSON.parse(raw) as StoredLocalEntry;
            files.push(parsed.meta);
          }
        }
      }
      return { ok: true, data: files };
    } catch (cause) {
      return { ok: false, error: { code: 'LOCAL_LIST_ERROR', message: 'Failed to list local files.', cause } };
    }
  }

  async readText(folderName: string, fileName: string): Promise<YantraResult<string | null>> {
    try {
      const raw = localStorage.getItem(this.key(folderName, fileName));
      if (!raw) return { ok: true, data: null };
      const parsed = JSON.parse(raw) as StoredLocalEntry;
      return { ok: true, data: parsed.content };
    } catch (cause) {
      return { ok: false, error: { code: 'LOCAL_READ_ERROR', message: 'Failed to read local file.', cause } };
    }
  }

  async writeText(
    folderName: string,
    fileName: string,
    content: string,
    mimeType = 'application/json'
  ): Promise<YantraResult<VaultFileMeta>> {
    try {
      const meta: VaultFileMeta = {
        id: this.key(folderName, fileName),
        name: fileName,
        mimeType,
        updatedAt: new Date().toISOString(),
        size: new Blob([content]).size,
      };
      const entry: StoredLocalEntry = { content, meta };
      localStorage.setItem(meta.id, JSON.stringify(entry));
      return { ok: true, data: meta };
    } catch (cause) {
      return { ok: false, error: { code: 'LOCAL_WRITE_ERROR', message: 'Failed to write local file.', cause } };
    }
  }

  async deleteFile(folderName: string, fileName: string): Promise<YantraResult<boolean>> {
    try {
      localStorage.removeItem(this.key(folderName, fileName));
      return { ok: true, data: true };
    } catch (cause) {
      return { ok: false, error: { code: 'LOCAL_DELETE_ERROR', message: 'Failed to delete local file.', cause } };
    }
  }
}
