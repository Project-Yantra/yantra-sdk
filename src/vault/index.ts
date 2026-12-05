import type { YantraResult } from '../types/envelope';
import type { VaultAdapter, VaultFileMeta } from './types';

export * from './types';
export * from './pkce';
export { LocalVaultAdapter } from './localAdapter';
export { GoogleDriveVaultAdapter } from './driveAdapter';
export { OneDriveVaultAdapter } from './oneDriveAdapter';

export class YantraVault {
  private readonly adapter: VaultAdapter;
  private readonly folderName: string;

  constructor(adapter: VaultAdapter, folderName = 'YantraVault') {
    this.adapter = adapter;
    this.folderName = folderName;
  }

  get provider() {
    return this.adapter.provider;
  }

  listFiles(): Promise<YantraResult<VaultFileMeta[]>> {
    return this.adapter.listFiles(this.folderName);
  }

  readText(fileName: string): Promise<YantraResult<string | null>> {
    return this.adapter.readText(this.folderName, fileName);
  }

  writeText(fileName: string, content: string, mimeType?: string): Promise<YantraResult<VaultFileMeta>> {
    return this.adapter.writeText(this.folderName, fileName, content, mimeType);
  }

  deleteFile(fileName: string): Promise<YantraResult<boolean>> {
    return this.adapter.deleteFile(this.folderName, fileName);
  }

  async readJson<T>(fileName: string): Promise<YantraResult<T | null>> {
    const res = await this.readText(fileName);
    if (!res.ok) return res;
    if (res.data === null) return { ok: true, data: null };
    try {
      return { ok: true, data: JSON.parse(res.data) as T };
    } catch (cause) {
      return { ok: false, error: { code: 'VAULT_JSON_PARSE_ERROR', message: `Invalid JSON in ${fileName}.`, cause } };
    }
  }

  async writeJson<T>(fileName: string, data: T): Promise<YantraResult<VaultFileMeta>> {
    return this.writeText(fileName, JSON.stringify(data, null, 2), 'application/json');
  }
}
