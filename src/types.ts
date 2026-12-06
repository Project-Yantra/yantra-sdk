export type AuthProvider = 'google' | 'microsoft' | 'apple' | 'local';
export type StorageProvider = 'google-drive' | 'onedrive' | 'local';
export type VaultRole = 'owner' | 'beneficiary'; // UI maps to: 'My Vault' | 'Shared Access'
export type ModelTier = 'high' | 'medium' | 'low';
export type ApiProtocol = 'openai-compatible' | 'google-gemini' | 'anthropic' | 'sarvam' | 'local' | 'custom';

export type ExportFormat =
  | 'm4a' | 'webm' | 'wav'
  | 'md' | 'pdf' | 'docx' | 'txt'
  | 'json' | 'opml' | 'mm' | 'svg' | 'png'
  | 'yantra-vault' | 'yantra-invite';

export interface StorageLocation {
  target: StorageProvider;
  folderName: string;
}

export interface StorageLocationConfig {
  id: string;
  label: string;
  provider: StorageProvider;
  folderName: string;
  folderId?: string;
  createdAt: string;
}

export interface KeyVaultDescriptor {
  id: string;
  name: string;
  role: VaultRole;
  storageProvider: StorageProvider;
  fileName: string;
  shareUrl?: string;
  createdAt: string;
}

export interface WorkspaceConfig {
  id: string;
  name: string;
  storageId: string;
  vaultId: string;
  updatedAt: string;
}

export interface IssuedInviteRecord {
  id: string;
  label: string;
  allowedLabs?: string[];
  issuedAt: string;
}

export interface ModelRegistryOverrides {
  disabledModelIds: string[];
  customModels: Array<{
    labId: string;
    labName: string;
    baseUrl: string;
    protocol: ApiProtocol;
    model: ModelSpec;
  }>;
}

export interface UserSession {
  id: string;
  email: string;
  name: string;
  provider: AuthProvider;
  accessToken?: string;
  expiresAt?: number;
  isAdmin: boolean;
}

export interface ModelSpec {
  id: string;
  label: string;
  size?: string;
  tier: ModelTier;
  capabilities: Array<'chat' | 'audio' | 'transcription' | 'vision' | 'reasoning'>;
  enabled: boolean;
}

export interface RegistryModel {
  id: string;
  label: string;
  provider: string;
  labId: string;
  labName: string;
  protocol: ApiProtocol;
  tier: ModelTier;
  enabled: boolean;
  capabilities: Array<'chat' | 'audio' | 'transcription' | 'vision' | 'reasoning'>;
}

export interface LabDefinition {
  id: string;
  name: string;
  baseUrl: string;
  protocol: ApiProtocol;
  isUnlisted?: boolean;
  models: ModelSpec[];
}

export interface GlobalModelCatalog {
  version: string;
  updatedAt: string;
  labs: LabDefinition[];
}

export interface LabKeyEntry {
  labId: string;
  apiKey: string;
  customBaseUrl?: string;
  customProtocol?: ApiProtocol;
  updatedAt: string;
}

export interface KeyVaultPayload {
  version: '2.0';
  ownerEmail: string;
  updatedAt: string;
  labKeys: Record<string, LabKeyEntry>;
  issuedInvites?: IssuedInviteRecord[];
  standaloneModelKeys?: Record<string, { apiKey: string; baseUrl: string; protocol: ApiProtocol }>;
}

export interface EncryptedEnvelope {
  format: 'yantra-vault' | 'yantra-invite';
  version: '2.0';
  salt: string;
  iv: string;
  ciphertext: string;
  createdAt: string;
}

export interface InviteDecryptedPayload {
  ownerEmail: string;
  vaultUrl: string;
  vaultPassphrase: string;
  sourceCloud: StorageProvider;
  allowedLabs?: string[];
  issuedAt: string;
}

export interface ContentManifestItem {
  id: string;
  title: string;
  stage: 'shruti' | 'smaran' | 'manan' | 'manthan' | 'raw';
  authorEmail: string;
  authorName: string;
  visibility: 'private-draft' | 'shared';
  fileName: string;
  format: ExportFormat;
  updatedAt: string;
}

export interface OpenSaveOptions {
  purpose: 'key-vault' | 'invite-bundle' | 'content' | 'export';
  preferredProvider?: StorageProvider;
  acceptFormats?: ExportFormat[];
  suggestedFileName?: string;
  folderId?: string;
}

export type EncryptedPayload = EncryptedEnvelope;
