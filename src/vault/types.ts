import type { YantraResult } from '../types/envelope';

export type VaultProvider = 'google-drive' | 'onedrive' | 'local';

export interface VaultAuthConfig {
  provider: Exclude<VaultProvider, 'local'>;
  clientId: string;
  redirectUri: string;
  scopes: string[];
  /** Optional tenant for OneDrive (defaults to "common") */
  tenantId?: string;
}

export interface VaultToken {
  accessToken: string;
  refreshToken?: string;
  /** Unix timestamp in ms when the access token expires */
  expiresAt: number;
  tokenType: string;
  scope?: string;
}

export interface VaultFileMeta {
  id: string;
  name: string;
  mimeType: string;
  updatedAt: string;
  size?: number;
}

export interface VaultAdapter {
  readonly provider: VaultProvider;
  listFiles(folderName: string): Promise<YantraResult<VaultFileMeta[]>>;
  readText(folderName: string, fileName: string): Promise<YantraResult<string | null>>;
  writeText(
    folderName: string,
    fileName: string,
    content: string,
    mimeType?: string
  ): Promise<YantraResult<VaultFileMeta>>;
  deleteFile(folderName: string, fileName: string): Promise<YantraResult<boolean>>;
}
