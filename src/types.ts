export type AuthProvider = 'google' | 'microsoft' | 'apple' | 'local';

export type PassphrasePersistenceMode = 'none' | 'session' | 'device' | 'passkey';


export interface PasskeyWrappedSecret {
  credentialIdB64: string;
  prfSaltB64: string;
  ivB64: string;
  ciphertextB64: string;
  updatedAt: string;
}

export interface SavedVaultPassphraseEntry {
  key: string;
  passphrase: string;
  mode: PassphrasePersistenceMode;
  updatedAt: string;
}

export type StorageProvider = 'google-drive' | 'onedrive' | 'local';
export type VaultRole = 'owner' | 'beneficiary'; // UI maps to: 'My Vault' | 'Shared Access'
export type KeyVaultStatus = 'unconfigured' | 'locked' | 'unlocked';
export type ModelTier = 'high' | 'medium' | 'low' | 'standard' | (string & {});
export type ApiProtocol = 'openai-compatible' | 'google-gemini' | 'anthropic' | 'sarvam' | 'local' | 'custom';
export type ModelCapability = 'chat' | 'audio' | 'transcription' | 'vision' | 'reasoning' | 'translation';

export type LastVaultByProviderMap = Partial<Record<AuthProvider, string>>;

export interface ModelExecutionMeta {
  /** Model ID requested by the caller / catalog */
  requestedModelId: string;
  /** Actual resolved model ID reported by provider response.model or streaming chunk.model */
  resolvedModel?: string;
  /** Canonical provider / lab ID */
  providerId: string;
  /** True when routed via OpenRouter */
  isOpenRouter: boolean;
  /** Formatted pill/LCD display string (e.g. "<resolved-model> (OR)" on OpenRouter calls) */
  displayLabel: string;
}

export interface ModelTextResult {
  text: string;
  meta: ModelExecutionMeta;
  /** Convenience top-level alias for meta.resolvedModel */
  resolvedModel?: string;
  /** Convenience top-level alias for meta.isOpenRouter */
  isOpenRouter: boolean;
}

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

export interface KeyVaultStorageConfig {
  provider: StorageProvider;
  folderName: string;
  folderId?: string;
  fileId?: string;
  fileName: string;
}

export interface KeyVaultDescriptor {
  id: string;
  name: string;
  role: VaultRole;
  storageProvider: StorageProvider;
  folderName?: string;
  folderId?: string;
  fileId?: string;
  fileName: string;
  shareUrl?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface DiscoveredCloudVaultFile {
  id: string;
  name: string;
  provider: StorageProvider;
  folderId?: string;
  folderName?: string;
  modifiedTime?: string;
  shareUrl?: string;
}

export interface StageModelBinding {
  labId: string;
  modelId: string;
}

export type StageAssignmentsMap = Record<string, StageModelBinding>;

export interface WorkspaceConfig {
  id: string;
  name: string;
  appId?: string;
  storageId: string;
  /** Optional preferred Key Vault descriptor ID for this workspace */
  vaultId?: string;
  /** Workspace-scoped opt-in curated model IDs from yantra-kosh/catalog.json */
  selectedModelIds?: string[];
  /** Workspace-scoped stage-to-model routing (e.g. shruti, smaran, mannan, manthan, translation) */
  stageAssignments?: StageAssignmentsMap;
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
  picture?: string;
  provider: AuthProvider;
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;
  isAdmin: boolean;
}

export interface ModelSpec {
  id: string;
  label: string;
  size?: string;
  tier: ModelTier;
  capabilities: ModelCapability[];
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
  capabilities: ModelCapability[];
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

export type WalletCurrency = 'USD' | 'INR' | 'CREDITS' | 'MINUTES';

export type WalletBalanceMode = 'live_api' | 'self_tracked' | 'spend_only';

export interface ProviderWalletState {
  labId: string;
  label?: string;
  currency: WalletCurrency;
  mode: WalletBalanceMode;
  /** Optional user-entered top-up / starting balance (in wallet currency) */
  startingBalance?: number;
  /** Remaining balance in USD (live from OpenRouter /api/v1/key or auto-decremented) */
  remainingUsd?: number;
  /** Remaining balance in the wallet's preferred currency */
  remainingInCurrency?: number;
  /** Cumulative spend tracked in USD */
  spentTotalUsd: number;
  /** Daily spend reported by live provider API (e.g. OpenRouter usage_daily) */
  spentTodayUsd?: number;
  /** Credit limit reported by live provider API (null = pay-as-you-go / unlimited) */
  creditLimitUsd?: number | null;
  /** Optional reset cadence reported by provider (e.g. 'daily' | 'weekly' | 'monthly') */
  limitReset?: string | null;
  /** Optional USD equivalent of 1 native unit when currency is CREDITS or MINUTES */
  usdPerUnit?: number;
  /** Whether credits persist until spent or reset on a billing cycle */
  resetPolicy?: 'prepaid' | 'monthly_reset';
  /** True when live provider reports a free-tier / $0 key */
  isFreeTier?: boolean;
  /** True when provider returned HTTP 402 quota/credit exhaustion */
  exhausted?: boolean;
  exhaustedReason?: string;
  lastSyncedAt?: string;
  updatedAt: string;
}

export interface WalletLedgerEntry {
  id: string;
  timestamp: string;
  appId: string;
  capability: string;
  providerId: string;
  modelId: string;
  goal?: string;
  strategy?: string;
  predictedCostUsd?: number | null;
  actualCostUsd: number;
  inputTokens?: number;
  outputTokens?: number;
  durationMs?: number;
  balanceAfterUsd?: number;
  nativeUnitsSpent?: number;
  nativeUnit?: WalletCurrency;
  note?: string;
}

export interface KeyVaultPayload {
  version: '2.0';
  ownerEmail: string;
  updatedAt: string;
  labKeys: Record<string, LabKeyEntry>;
  issuedInvites?: IssuedInviteRecord[];
  standaloneModelKeys?: Record<string, { apiKey: string; baseUrl: string; protocol: ApiProtocol }>;
  /** Encrypted per-provider wallet balances & budgets synced inside .yantra-vault */
  wallets?: Record<string, ProviderWalletState>;
  /** Encrypted running passbook of API credit consumption across devices */
  walletLedger?: WalletLedgerEntry[];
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
  folderName?: string;
}

export type EncryptedPayload = EncryptedEnvelope;
