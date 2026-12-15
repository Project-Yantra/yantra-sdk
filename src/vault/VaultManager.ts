import {
  ApiProtocol,
  AuthProvider,
  ContentManifestItem,
  DiscoveredCloudVaultFile,
  EncryptedEnvelope,
  GlobalModelCatalog,
  InviteDecryptedPayload,
  IssuedInviteRecord,
  KeyVaultDescriptor,
  KeyVaultPayload,
  KeyVaultStatus,
  KeyVaultStorageConfig,
  LabKeyEntry,
  LastVaultByProviderMap,
  PasskeyWrappedSecret,
  PassphrasePersistenceMode,
  ProviderWalletState,
  ModelCapability,
  ModelRegistryOverrides,
  ModelSpec,
  RegistryModel,
  StageAssignmentsMap,
  StorageLocationConfig,
  StorageProvider,
  VaultRole,
  WalletCurrency,
  WalletLedgerEntry,
  WorkspaceConfig,
} from '../types.js';
import { YantraAuth } from '../auth/yantraAuth.js';
import { ByodStorage } from '../storage/ByodStorage.js';
import { decryptEnvelope, encryptEnvelope } from './CryptoEngine.js';

export type CatalogModelSummary = RegistryModel;

export interface ProviderEndpointSpec {
  baseUrl: string;
  protocol: ApiProtocol;
  authHeader: string;
  authPrefix: string;
}

export type VaultStageAssignments = StageAssignmentsMap;

export interface ModelRunnabilityCheck {
  ok: boolean;
  reason?: 'vault_locked' | 'not_selected' | 'missing_key' | 'not_found';
  message?: string;
  labId?: string;
  labName?: string;
}

type ExtendedKeyVaultPayload = KeyVaultPayload & {
  /** Legacy fields kept readable for seamless one-time migration into WorkspaceConfig */
  modelOverrides?: ModelRegistryOverrides;
  stageAssignments?: VaultStageAssignments;
  keyVaultStorage?: KeyVaultStorageConfig;
};

export interface CatalogCategory {
  id: string;
  label: string;
  description?: string;
}

interface KoshModelRaw {
  id: string;
  name?: string;
  tier?: string;
  tiers?: string[];
  active?: boolean;
  capabilities?: string[];
  limits?: Record<string, number>;
}

interface KoshFamilyRaw {
  id: string;
  name?: string;
  categoryId?: string;
  capabilities?: string[];
  models?: KoshModelRaw[];
}

interface KoshProviderRaw {
  id: string;
  name: string;
  baseUrl?: string;
  protocol?: ApiProtocol;
  authHeader?: string;
  authPrefix?: string;
  families?: KoshFamilyRaw[];
  models?: KoshModelRaw[];
}

interface KoshCatalogRaw {
  schemaVersion?: string;
  updatedAt?: string;
  categories?: CatalogCategory[];
  providers?: KoshProviderRaw[];
}

const PROVIDER_MAP: Record<string, ProviderEndpointSpec> = {
  sarvam: {
    baseUrl: 'https://api.sarvam.ai',
    protocol: 'sarvam',
    authHeader: 'api-subscription-key',
    authPrefix: '',
  },
  google: {
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    protocol: 'google-gemini',
    authHeader: 'x-goog-api-key',
    authPrefix: '',
  },
  gemini: {
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    protocol: 'google-gemini',
    authHeader: 'x-goog-api-key',
    authPrefix: '',
  },
  subq: {
    baseUrl: 'https://api.subq.ai/v1',
    protocol: 'openai-compatible',
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  openai: {
    baseUrl: 'https://api.openai.com/v1',
    protocol: 'openai-compatible',
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  anthropic: {
    baseUrl: 'https://api.anthropic.com/v1',
    protocol: 'anthropic',
    authHeader: 'x-api-key',
    authPrefix: '',
  },
  groq: {
    baseUrl: 'https://api.groq.com/openai/v1',
    protocol: 'openai-compatible',
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  zai: {
    baseUrl: 'https://api.z.ai/api/paas/v4',
    protocol: 'openai-compatible',
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  deepseek: {
    baseUrl: 'https://api.deepseek.com/v1',
    protocol: 'openai-compatible',
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  alibaba: {
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    protocol: 'openai-compatible',
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  mistral: {
    baseUrl: 'https://api.mistral.ai/v1',
    protocol: 'openai-compatible',
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  moonshot: {
    baseUrl: 'https://api.moonshot.ai/v1',
    protocol: 'openai-compatible',
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  minimax: {
    baseUrl: 'https://api.minimax.io/v1',
    protocol: 'openai-compatible',
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  xai: {
    baseUrl: 'https://api.x.ai/v1',
    protocol: 'openai-compatible',
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  liquid: {
    baseUrl: 'https://api.liquid.ai/openai/v1',
    protocol: 'openai-compatible',
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  voyage: {
    baseUrl: 'https://api.voyageai.com/v1',
    protocol: 'openai-compatible',
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  openrouter: {
    baseUrl: 'https://openrouter.ai/api/v1',
    protocol: 'openai-compatible',
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
};

const STORAGE_LOCS_CACHE_KEY = 'sutra_storage_locations_v2';
const VAULT_DESCS_CACHE_KEY = 'sutra_vault_descriptors_v2';
const WORKSPACES_CACHE_KEY = 'sutra_workspaces_v2';
const ACTIVE_WORKSPACE_KEY = 'sutra_active_workspace_id_v2';
const ACTIVE_WORKSPACE_BY_PROVIDER_KEY = 'sutra_active_workspace_by_provider_v2';
const ACTIVE_VAULT_DESC_KEY = 'sutra_active_vault_descriptor_id_v2';
const LAST_VAULT_BY_PROVIDER_KEY = 'sutra_last_vault_by_auth_provider_v2';

const SAVED_VAULT_PASSPHRASES_KEY = 'sutra_saved_vault_passphrases_v2';
const PASSKEY_VAULT_SECRETS_KEY = 'sutra_passkey_vault_secrets_v1';

const LOCAL_SELECTED_MODELS_KEY = 'sutra_selected_models_v2';
const LOCAL_STAGE_ASSIGNMENTS_KEY = 'sutra_stage_assignments_v2';
const DEFAULT_CLOUD_CACHE_FOLDER = 'saar_cache';
const DESIGNATED_VAULT_FOLDER = 'YantraVault';
const CLOUD_CACHE_FILENAME = 'workspaces.json';

export interface CloudWorkspaceCachePayload {
  version: string;
  updatedAt: string;
  activeWorkspaceId: string | null;
  activeVaultDescriptorId?: string | null;
  /** Per-auth-provider last-used .yantra-vault descriptor ID (Google vs. Microsoft vs. local) */
  lastVaultByProvider?: LastVaultByProviderMap;
  storageLocations: StorageLocationConfig[];
  vaultDescriptors: KeyVaultDescriptor[];
  workspaces: WorkspaceConfig[];
}

export class VaultManager {
  private catalog: GlobalModelCatalog | null = null;
  private catalogCategories: CatalogCategory[] = [];
  private activeVault: ExtendedKeyVaultPayload | null = null;
  private activeRole: VaultRole = 'owner';
  private activePassphrase: string | null = null;
  private activeVaultUrl: string | null = null;
  private activeVaultId: string | null = null;
  private providerAuthMap = new Map<string, ProviderEndpointSpec>();
  private useLocalCacheForCloud = true;
  private memStorageLocations: StorageLocationConfig[] | null = null;
  private memVaultDescriptors: KeyVaultDescriptor[] | null = null;
  private memWorkspaces: WorkspaceConfig[] | null = null;
  private memActiveWorkspaceId: string | null = null;
  private memActiveVaultDescId: string | null = null;
  private memLastVaultByProvider: LastVaultByProviderMap | null = null;
  private memActiveWorkspaceByProvider: Partial<Record<AuthProvider, string>> | null = null;
  private walletSyncTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly MAX_LEDGER_ENTRIES = 250;
  private readonly INR_PER_USD = 85;

  constructor(
    private auth?: YantraAuth,
    private storage?: ByodStorage,
    private registryUrl = 'https://project-yantra.github.io/yantra-kosh/catalog.json',
    private cacheFolderName = DEFAULT_CLOUD_CACHE_FOLDER
  ) {}

  public getCacheFolderName(): string {
    return this.cacheFolderName;
  }

  public setCacheFolderName(folderName: string): void {
    const clean = folderName.trim();
    if (clean) this.cacheFolderName = clean;
  }

  public setUseLocalCacheForCloud(enabled: boolean): void {
    this.useLocalCacheForCloud = enabled;
  }

  private getCurrentAuthProvider(): AuthProvider {
    return this.auth?.getSession()?.provider || 'local';
  }

  private getStorageProviderForAuth(authProvider: AuthProvider): StorageProvider {
    if (authProvider === 'google') return 'google-drive';
    if (authProvider === 'microsoft') return 'onedrive';
    return 'local';
  }

  private getAuthProviderForStorage(storageProvider: StorageProvider): AuthProvider {
    if (storageProvider === 'google-drive') return 'google';
    if (storageProvider === 'onedrive') return 'microsoft';
    const cur = this.getCurrentAuthProvider();
    return cur === 'apple' ? 'apple' : 'local';
  }

  private isVaultCompatibleWithAuth(
    desc: KeyVaultDescriptor,
    authProvider: AuthProvider
  ): boolean {
    if (desc.storageProvider === 'local') return true;
    if (authProvider === 'google') return desc.storageProvider === 'google-drive';
    if (authProvider === 'microsoft') return desc.storageProvider === 'onedrive';
    return true;
  }

  private getActiveCloudStorageProvider(): StorageProvider | null {
    const provider = this.auth?.getSession()?.provider;
    if (provider === 'google') return 'google-drive';
    if (provider === 'microsoft') return 'onedrive';
    return null;
  }

  private shouldUseLocalStorage(): boolean {
    const cloud = this.getActiveCloudStorageProvider();
    return !cloud || this.useLocalCacheForCloud;
  }

  private requireStorage(): ByodStorage {
    if (!this.storage) {
      throw new Error('Storage adapter is not initialized.');
    }
    return this.storage;
  }

  private isReadOnlySharedSession(): boolean {
    return this.activeVault !== null && this.activeRole === 'beneficiary';
  }

  /** Explicit 3-state Key Vault status scoped to the active auth provider (Google vs. Microsoft). */
  public getKeyVaultStatus(): KeyVaultStatus {
    if (this.activeVault !== null) return 'unlocked';
    if (this.listVaultDescriptorsForProvider().length > 0) return 'locked';
    return 'unconfigured';
  }


  // --- 2B. CROSS-APP SAVED KEY VAULT PASSPHRASE EASE ---

  private buildPassphraseLookupKeys(vaultId?: string, fileName?: string): string[] {
    const keys: string[] = [];
    const activeDesc = vaultId
      ? this.listVaultDescriptors().find((d) => d.id === vaultId)
      : this.getActiveVaultDescriptor();
    const effectiveDesc: Partial<KeyVaultDescriptor> | null =
      activeDesc || (vaultId ? { id: vaultId, fileName: fileName || '' } : null);
    if (effectiveDesc?.id) {
      keys.push(`vault:${effectiveDesc.id}`);
      if (effectiveDesc.fileId) keys.push(`file:${effectiveDesc.fileId}`);
      if (effectiveDesc.fileName) keys.push(`name:${effectiveDesc.fileName.trim().toLowerCase()}`);
    }
    if (fileName && fileName.trim()) {
      const cleanName = fileName.trim().toLowerCase().replace(/\.yantra-vault$/i, '');
      keys.push(`name:${cleanName}`);
    }
    const authProv = this.getCurrentAuthProvider();
    const ownerEmail = (this.auth?.getSession()?.email || this.activeVault?.ownerEmail || '').trim().toLowerCase();
    if (ownerEmail) {
      keys.push(`owner:${ownerEmail}`);
    }
    keys.push(`provider:${authProv}`);
    keys.push('default');
    return Array.from(new Set(keys));
  }

  private readPassphraseStore(mode: 'session' | 'device'): Record<string, string> {
    try {
      const store = mode === 'session' ? sessionStorage : localStorage;
      const raw = store.getItem(SAVED_VAULT_PASSPHRASES_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
    } catch {
      return {};
    }
  }

  private writePassphraseStore(mode: 'session' | 'device', map: Record<string, string>): void {
    try {
      const store = mode === 'session' ? sessionStorage : localStorage;
      if (Object.keys(map).length === 0) {
        store.removeItem(SAVED_VAULT_PASSPHRASES_KEY);
      } else {
        store.setItem(SAVED_VAULT_PASSPHRASES_KEY, JSON.stringify(map));
      }
    } catch {
      // ignore storage errors
    }
  }

  /** Returns the remembered Key Vault passphrase if saved in session or device storage, or empty string. */
  public getSavedVaultPassphrase(vaultId?: string, fileName?: string): string {
    const candidates = this.buildPassphraseLookupKeys(vaultId, fileName);
    const devMap = this.readPassphraseStore('device');
    const sesMap = this.readPassphraseStore('session');
    for (const k of candidates) {
      if (typeof sesMap[k] === 'string' && sesMap[k].length > 0) return sesMap[k];
      if (typeof devMap[k] === 'string' && devMap[k].length > 0) return devMap[k];
    }
    return '';
  }

  /** Returns how the currently remembered passphrase (if any) is stored. */
  public getSavedVaultPassphraseMode(vaultId?: string, fileName?: string): PassphrasePersistenceMode {
    if (this.hasPasskeyForVault(vaultId, fileName)) return 'passkey';
    const candidates = this.buildPassphraseLookupKeys(vaultId, fileName);
    const devMap = this.readPassphraseStore('device');
    const sesMap = this.readPassphraseStore('session');
    for (const k of candidates) {
      if (typeof sesMap[k] === 'string' && sesMap[k].length > 0) return 'session';
      if (typeof devMap[k] === 'string' && devMap[k].length > 0) return 'device';
    }
    return 'none';
  }

  /** Saves or clears the Key Vault passphrase across session ('session'), this device ('device'), or neither ('none'). */
  public setSavedVaultPassphrase(
    passphrase: string,
    persistence: PassphrasePersistenceMode = 'session',
    vaultId?: string,
    fileName?: string
  ): void {
    const candidates = this.buildPassphraseLookupKeys(vaultId, fileName);
    const primaryKey = candidates[0] || 'default';
    const devMap = this.readPassphraseStore('device');
    const sesMap = this.readPassphraseStore('session');

    // Clear existing entries for these vault/provider keys first
    for (const k of candidates) {
      delete devMap[k];
      delete sesMap[k];
    }

    const clean = (passphrase || '').trim();
    if (clean && persistence === 'device') {
      devMap[primaryKey] = clean;
      if (fileName?.trim()) {
        devMap[`name:${fileName.trim().toLowerCase().replace(/\.yantra-vault$/i, '')}`] = clean;
      }
    } else if (clean && persistence === 'session') {
      sesMap[primaryKey] = clean;
      if (fileName?.trim()) {
        sesMap[`name:${fileName.trim().toLowerCase().replace(/\.yantra-vault$/i, '')}`] = clean;
      }
    }

    this.writePassphraseStore('device', devMap);
    this.writePassphraseStore('session', sesMap);
  }

  public clearSavedVaultPassphrase(vaultId?: string, fileName?: string): void {
    this.setSavedVaultPassphrase('', 'none', vaultId, fileName);
  }


  // --- 2C. UNIFIED BIOMETRIC & SYSTEM PASSKEY VAULT (NATIVE KEYSTORE + WEBAUTHN PRF) ---

  private getNativeBiometricPlugin(): {
    isAvailable: () => Promise<{ isAvailable?: boolean; biometryType?: number }>;
    verifyIdentity: (opts: {
      reason?: string;
      title?: string;
      subtitle?: string;
      description?: string;
      useFallback?: boolean;
    }) => Promise<void>;
    setCredentials: (opts: {
      username: string;
      password: string;
      server: string;
    }) => Promise<void>;
    getCredentials: (opts: { server: string }) => Promise<{ username?: string; password?: string }>;
    deleteCredentials: (opts: { server: string }) => Promise<void>;
  } | null {
    if (typeof window === 'undefined') return null;
    const cap = (window as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        Plugins?: Record<string, unknown>;
      };
    }).Capacitor;
    if (!cap?.isNativePlatform?.()) return null;
    const plugin = cap.Plugins?.NativeBiometric as Record<string, unknown> | undefined;
    if (
      plugin &&
      typeof plugin.isAvailable === 'function' &&
      typeof plugin.verifyIdentity === 'function' &&
      typeof plugin.setCredentials === 'function' &&
      typeof plugin.getCredentials === 'function'
    ) {
      return plugin as ReturnType<VaultManager['getNativeBiometricPlugin']>;
    }
    return null;
  }

  public isNativeBiometricRuntime(): boolean {
    return Boolean(this.getNativeBiometricPlugin());
  }

  private getNativeBiometricServerKey(vaultId?: string, fileName?: string): string {
    const cleanName = (
      fileName ||
      this.getActiveVaultDescriptor()?.fileName ||
      'my-key-vault'
    )
      .trim()
      .toLowerCase()
      .replace(/\.yantra-vault$/i, '');
    const authProv = this.getCurrentAuthProvider();
    return `yantra.keyvault.${authProv}.${cleanName || vaultId || 'default'}`;
  }

  private bytesToB64(bytes: Uint8Array): string {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  private b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
    const bin = atob(b64);
    const out = new Uint8Array(new ArrayBuffer(bin.length));
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  private readPasskeyStore(): Record<string, PasskeyWrappedSecret> {
    try {
      const raw = localStorage.getItem(PASSKEY_VAULT_SECRETS_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object'
        ? (parsed as Record<string, PasskeyWrappedSecret>)
        : {};
    } catch {
      return {};
    }
  }

  private writePasskeyStore(map: Record<string, PasskeyWrappedSecret>): void {
    try {
      if (Object.keys(map).length === 0) {
        localStorage.removeItem(PASSKEY_VAULT_SECRETS_KEY);
      } else {
        localStorage.setItem(PASSKEY_VAULT_SECRETS_KEY, JSON.stringify(map));
      }
    } catch {
      // ignore storage errors
    }
  }

  /**
   * True when EITHER native Android/iOS hardware biometrics (Capacitor Keystore/Keychain)
   * OR WebAuthn Passkey (HTTPS PWA) is available on this device.
   */
  public isPasskeySupported(): boolean {
    if (this.isNativeBiometricRuntime()) return true;
    if (typeof window === 'undefined' || !window.isSecureContext) return false;
    const proto = window.location?.protocol || '';
    const host = window.location?.hostname || '';
    if (proto !== 'https:' && host !== 'localhost' && host !== '127.0.0.1') return false;
    return Boolean(
      typeof PublicKeyCredential !== 'undefined' &&
        navigator.credentials &&
        typeof navigator.credentials.create === 'function' &&
        typeof navigator.credentials.get === 'function' &&
        window.crypto?.subtle
    );
  }

  public hasPasskeyForVault(vaultId?: string, fileName?: string): boolean {
    const map = this.readPasskeyStore();
    const candidates = this.buildPassphraseLookupKeys(vaultId, fileName);
    return candidates.some((k) => Boolean(map[k]?.credentialIdB64 && map[k]?.ciphertextB64));
  }

  private findPasskeyRecord(
    vaultId?: string,
    fileName?: string
  ): { key: string; record: PasskeyWrappedSecret } | null {
    const map = this.readPasskeyStore();
    const candidates = this.buildPassphraseLookupKeys(vaultId, fileName);
    for (const k of candidates) {
      if (map[k]?.credentialIdB64 && map[k]?.ciphertextB64) {
        return { key: k, record: map[k] };
      }
    }
    return null;
  }

  private async deriveAesKeyFromPrf(prfBytes: ArrayBuffer): Promise<CryptoKey> {
    const hkdfKey = await crypto.subtle.importKey('raw', prfBytes, 'HKDF', false, ['deriveKey']);
    const salt = new TextEncoder().encode('yantra-passkey-vault-prf-v1');
    const info = new TextEncoder().encode('aes-gcm-passphrase-wrap');
    return crypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt, info },
      hkdfKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  /**
   * Seals the Key Vault passphrase using Android/iOS hardware Keystore/Keychain on native apps,
   * or WebAuthn Passkey PRF on HTTPS PWAs. Preserved safely across Lock & Log Out.
   */
  public async saveVaultPassphraseWithPasskey(
    passphrase: string,
    vaultId?: string,
    fileName?: string
  ): Promise<{ ok: boolean; message: string }> {
    const clean = (passphrase || '').trim();
    if (!clean) return { ok: false, message: 'Enter a Key Vault passphrase first.' };

    const nativeBio = this.getNativeBiometricPlugin();
    if (nativeBio) {
      try {
        const avail = await nativeBio.isAvailable();
        if (!avail?.isAvailable) {
          return {
            ok: false,
            message: 'Enable fingerprint or face lock in device settings to use 1-tap biometric unlock.',
          };
        }
        const serverKey = this.getNativeBiometricServerKey(vaultId, fileName);
        const email = this.auth?.getSession()?.email || 'owner@yantra';
        await nativeBio.setCredentials({
          server: serverKey,
          username: email,
          password: clean,
        });

        // Store only a metadata pointer (never the passphrase) in localStorage
        const record: PasskeyWrappedSecret = {
          credentialIdB64: 'native-biometric',
          prfSaltB64: serverKey,
          ivB64: '',
          ciphertextB64: 'native-keystore',
          updatedAt: new Date().toISOString(),
        };
        const candidates = this.buildPassphraseLookupKeys(vaultId, fileName);
        const store = this.readPasskeyStore();
        store[candidates[0] || 'default'] = record;
        if (fileName?.trim()) {
          store[`name:${fileName.trim().toLowerCase().replace(/\.yantra-vault$/i, '')}`] = record;
        }
        this.writePasskeyStore(store);
        this.setSavedVaultPassphrase('', 'none', vaultId, fileName);
        return {
          ok: true,
          message: 'Passphrase sealed in hardware Keystore (1-tap biometric unlock ready).',
        };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : 'Biometric Keystore enrollment failed.',
        };
      }
    }

    if (!this.isPasskeySupported()) {
      return {
        ok: false,
        message: 'Biometric Passkey unavailable on this runtime; OS Password Manager autofill is active.',
      };
    }

    const rpId = window.location.hostname;
    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const userId = crypto.getRandomValues(new Uint8Array(16));
    const prfSalt = crypto.getRandomValues(new Uint8Array(32));
    const label = (fileName || this.getActiveVaultDescriptor()?.fileName || 'my-key-vault')
      .trim()
      .replace(/\.yantra-vault$/i, '');
    const email = this.auth?.getSession()?.email || 'owner@yantra';

    try {
      const createOpts = {
        publicKey: {
          challenge,
          rp: { name: 'Yantra Key Vault', id: rpId },
          user: {
            id: userId,
            name: `${email} (${label})`,
            displayName: `Yantra Vault · ${label}`,
          },
          pubKeyCredParams: [
            { type: 'public-key', alg: -7 },
            { type: 'public-key', alg: -257 },
          ],
          authenticatorSelection: {
            authenticatorAttachment: 'platform',
            residentKey: 'preferred',
            userVerification: 'required',
          },
          timeout: 60000,
          extensions: {
            prf: { eval: { first: prfSalt } },
          },
        },
      } as CredentialCreationOptions;

      const cred = (await navigator.credentials.create(createOpts)) as PublicKeyCredential | null;
      if (!cred) {
        return { ok: false, message: 'Passkey creation was cancelled.' };
      }

      const extResults = (cred.getClientExtensionResults?.() || {}) as {
        prf?: { enabled?: boolean; results?: { first?: ArrayBuffer } };
      };

      let prfOutput: ArrayBuffer | undefined = extResults.prf?.results?.first;

      if (!prfOutput && extResults.prf?.enabled) {
        const getOpts = {
          publicKey: {
            challenge: crypto.getRandomValues(new Uint8Array(32)),
            rpId,
            allowCredentials: [{ type: 'public-key', id: new Uint8Array(cred.rawId) }],
            userVerification: 'required',
            timeout: 60000,
            extensions: {
              prf: { eval: { first: prfSalt } },
            },
          },
        } as CredentialRequestOptions;
        const assertion = (await navigator.credentials.get(getOpts)) as PublicKeyCredential | null;
        const getExt = (assertion?.getClientExtensionResults?.() || {}) as {
          prf?: { results?: { first?: ArrayBuffer } };
        };
        prfOutput = getExt.prf?.results?.first;
      }

      if (!prfOutput) {
        return {
          ok: false,
          message:
            'This browser passkey does not support PRF encryption. Your OS Password Manager autofill will still store the passphrase securely.',
        };
      }

      const aesKey = await this.deriveAesKeyFromPrf(prfOutput);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv },
        aesKey,
        new TextEncoder().encode(clean)
      );

      const record: PasskeyWrappedSecret = {
        credentialIdB64: this.bytesToB64(new Uint8Array(cred.rawId)),
        prfSaltB64: this.bytesToB64(prfSalt),
        ivB64: this.bytesToB64(iv),
        ciphertextB64: this.bytesToB64(new Uint8Array(ct)),
        updatedAt: new Date().toISOString(),
      };

      const candidates = this.buildPassphraseLookupKeys(vaultId, fileName);
      const store = this.readPasskeyStore();
      store[candidates[0] || 'default'] = record;
      if (fileName?.trim()) {
        store[`name:${fileName.trim().toLowerCase().replace(/\.yantra-vault$/i, '')}`] = record;
      }
      this.writePasskeyStore(store);
      this.setSavedVaultPassphrase('', 'none', vaultId, fileName);

      return { ok: true, message: 'Passphrase sealed with your system Passkey (1-tap biometric unlock ready).' };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'Passkey setup cancelled or failed.',
      };
    }
  }

  /** Prompts hardware biometric / Passkey verification and returns the decrypted Key Vault passphrase. */
  public async unlockVaultPassphraseWithPasskey(
    vaultId?: string,
    fileName?: string
  ): Promise<string> {
    const found = this.findPasskeyRecord(vaultId, fileName);
    if (!found) {
      throw new Error('No biometric / Passkey unlock is set up for this vault on this device yet.');
    }
    const { record } = found;

    if (record.credentialIdB64 === 'native-biometric') {
      const nativeBio = this.getNativeBiometricPlugin();
      if (!nativeBio) {
        throw new Error('Native biometric plugin is unavailable on this runtime.');
      }
      await nativeBio.verifyIdentity({
        title: 'Unlock Yantra Key Vault',
        subtitle: 'Verify with fingerprint or face',
        reason: 'Unlock your encrypted Ecosystem Key Vault',
        useFallback: true,
      });
      const creds = await nativeBio.getCredentials({ server: record.prfSaltB64 });
      if (!creds?.password) {
        throw new Error('Saved Key Vault passphrase not found in device Keystore.');
      }
      return creds.password;
    }

    if (!this.isPasskeySupported()) {
      throw new Error('Passkey unlock is only available on HTTPS web origins.');
    }
    const prfSalt = this.b64ToBytes(record.prfSaltB64);
    const credId = this.b64ToBytes(record.credentialIdB64);

    const getOpts = {
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        rpId: window.location.hostname,
        allowCredentials: [{ type: 'public-key', id: credId }],
        userVerification: 'required',
        timeout: 60000,
        extensions: {
          prf: { eval: { first: prfSalt } },
        },
      },
    } as CredentialRequestOptions;

    const assertion = (await navigator.credentials.get(getOpts)) as PublicKeyCredential | null;
    if (!assertion) throw new Error('Passkey verification cancelled.');

    const ext = (assertion.getClientExtensionResults?.() || {}) as {
      prf?: { results?: { first?: ArrayBuffer } };
    };
    const prfOutput = ext.prf?.results?.first;
    if (!prfOutput) {
      throw new Error('Passkey did not return PRF decryption material.');
    }

    const aesKey = await this.deriveAesKeyFromPrf(prfOutput);
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: this.b64ToBytes(record.ivB64) },
      aesKey,
      this.b64ToBytes(record.ciphertextB64)
    );
    return new TextDecoder().decode(pt);
  }

  /** Explicitly forgets the Passkey / hardware Keystore secret (never called by lockVault or Log Out). */
  public forgetPasskeyForVault(vaultId?: string, fileName?: string): void {
    const candidates = this.buildPassphraseLookupKeys(vaultId, fileName);
    const store = this.readPasskeyStore();
    const nativeBio = this.getNativeBiometricPlugin();
    let changed = false;
    for (const k of candidates) {
      if (store[k]) {
        if (store[k].credentialIdB64 === 'native-biometric' && nativeBio && store[k].prfSaltB64) {
          void nativeBio.deleteCredentials({ server: store[k].prfSaltB64 }).catch(() => {});
        }
        delete store[k];
        changed = true;
      }
    }
    if (changed) this.writePasskeyStore(store);
  }

  /** Explicitly forgets ALL saved passphrase & biometric/passkey records for this vault. Never invoked by lockVault() or Log Out. */
  public forgetAllSavedPassphrases(vaultId?: string, fileName?: string): void {
    this.clearSavedVaultPassphrase(vaultId, fileName);
    this.forgetPasskeyForVault(vaultId, fileName);
  }

  public lockVault(): void {
    if (this.walletSyncTimer !== null) {
      clearTimeout(this.walletSyncTimer);
      this.walletSyncTimer = null;
    }
    this.activeVault = null;
    this.activePassphrase = null;
    this.activeVaultUrl = null;
    this.activeVaultId = null;
    this.activeRole = 'owner';
  }

  // --- 0. METADATA CACHE (WORKSPACES, STORAGE LOCATIONS, KEY VAULT DESCRIPTORS) ---

  public listStorageLocations(): StorageLocationConfig[] {
    if (!this.shouldUseLocalStorage() && this.memStorageLocations) {
      return this.memStorageLocations;
    }
    try {
      const raw = localStorage.getItem(STORAGE_LOCS_CACHE_KEY);
      return raw ? (JSON.parse(raw) as StorageLocationConfig[]) : [];
    } catch {
      return [];
    }
  }

  public saveStorageLocationConfig(
    loc: Omit<StorageLocationConfig, 'id' | 'createdAt'> & { id?: string }
  ): StorageLocationConfig {
    const existing = this.listStorageLocations();
    const cleanFolder = loc.folderName.trim() || 'YantraVault';
    const leafLow = this.normalizeLeafFolderName(cleanFolder).toLowerCase();
    const matched = !loc.id
      ? existing.find(
          (x) =>
            x.provider === loc.provider &&
            ((loc.folderId && x.folderId === loc.folderId) ||
              this.normalizeLeafFolderName(x.folderName).toLowerCase() === leafLow)
        )
      : existing.find((x) => x.id === loc.id);

    const record: StorageLocationConfig = {
      id: loc.id || matched?.id || `stor_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label: loc.label.trim() || matched?.label || `${loc.provider} / ${cleanFolder}`,
      provider: loc.provider,
      folderName: cleanFolder,
      folderId: loc.folderId || matched?.folderId,
      createdAt: matched?.createdAt || new Date().toISOString(),
    };
    const next = [record, ...existing.filter((x) => x.id !== record.id)];
    this.memStorageLocations = next;
    if (this.shouldUseLocalStorage()) {
      localStorage.setItem(STORAGE_LOCS_CACHE_KEY, JSON.stringify(next));
    }
    return record;
  }

  public listVaultDescriptors(): KeyVaultDescriptor[] {
    if (!this.shouldUseLocalStorage() && this.memVaultDescriptors) {
      return this.memVaultDescriptors;
    }
    try {
      const raw = localStorage.getItem(VAULT_DESCS_CACHE_KEY);
      return raw ? (JSON.parse(raw) as KeyVaultDescriptor[]) : [];
    } catch {
      return [];
    }
  }

  /**
   * Lists saved Key Vault descriptors compatible with the given (or active) auth provider:
   * - Google sign-in → Google Drive + local vaults
   * - Microsoft sign-in → OneDrive + local vaults
   * - Local / Apple sign-in → local vaults (or all if none are strictly local)
   */
  public listVaultDescriptorsForProvider(provider?: AuthProvider): KeyVaultDescriptor[] {
    const authProvider = provider || this.getCurrentAuthProvider();
    const all = this.listVaultDescriptors();
    if (authProvider === 'google' || authProvider === 'microsoft') {
      const targetStorage = this.getStorageProviderForAuth(authProvider);
      const matchingCloud = all.filter((d) => d.storageProvider === targetStorage);
      const localOnes = all.filter((d) => d.storageProvider === 'local');
      return [...matchingCloud, ...localOnes];
    }
    const localOnes = all.filter((d) => d.storageProvider === 'local');
    return localOnes.length > 0 ? localOnes : all;
  }

  public getLastVaultByProviderMap(): LastVaultByProviderMap {
    if (!this.shouldUseLocalStorage() && this.memLastVaultByProvider) {
      return { ...this.memLastVaultByProvider };
    }
    try {
      const raw = localStorage.getItem(LAST_VAULT_BY_PROVIDER_KEY);
      if (!raw) return { ...(this.memLastVaultByProvider || {}) };
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? (parsed as LastVaultByProviderMap) : {};
    } catch {
      return { ...(this.memLastVaultByProvider || {}) };
    }
  }

  private writeLastVaultByProviderMap(map: LastVaultByProviderMap): void {
    const cleaned: LastVaultByProviderMap = {};
    for (const [k, v] of Object.entries(map)) {
      if (v && typeof v === 'string') {
        cleaned[k as AuthProvider] = v;
      }
    }
    this.memLastVaultByProvider = cleaned;
    if (this.shouldUseLocalStorage()) {
      try {
        localStorage.setItem(LAST_VAULT_BY_PROVIDER_KEY, JSON.stringify(cleaned));
      } catch {
        // ignore storage errors
      }
    }
  }

  /** Returns the persisted last-used .yantra-vault descriptor ID for the specified (or active) auth provider. */
  public getLastVaultIdForProvider(provider?: AuthProvider): string | null {
    const authProvider = provider || this.getCurrentAuthProvider();
    const map = this.getLastVaultByProviderMap();
    const id = map[authProvider];
    if (!id) return null;
    const exists = this.listVaultDescriptors().some((d) => d.id === id);
    return exists ? id : null;
  }

  /** Persists the last-used .yantra-vault descriptor ID independently per auth provider (Google vs. Microsoft). */
  public setLastVaultIdForProvider(vaultId: string | null, provider?: AuthProvider): void {
    const authProvider = provider || this.getCurrentAuthProvider();
    const map = this.getLastVaultByProviderMap();
    if (vaultId) {
      map[authProvider] = vaultId;
    } else {
      delete map[authProvider];
    }
    this.writeLastVaultByProviderMap(map);
  }

  public saveVaultDescriptor(
    desc: Omit<KeyVaultDescriptor, 'id' | 'createdAt'> & { id?: string; createdAt?: string }
  ): KeyVaultDescriptor {
    const existing = this.listVaultDescriptors();
    const prev = desc.id ? existing.find((x) => x.id === desc.id) : undefined;
    const now = new Date().toISOString();
    const record: KeyVaultDescriptor = {
      id: desc.id || `vlt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: desc.name.trim() || prev?.name || 'Personal Key Vault',
      role: desc.role,
      storageProvider: desc.storageProvider,
      folderName: desc.folderName !== undefined ? desc.folderName.trim() : prev?.folderName,
      folderId: desc.folderId !== undefined ? desc.folderId : prev?.folderId,
      fileId: desc.fileId !== undefined ? desc.fileId : prev?.fileId,
      fileName: desc.fileName.trim() || prev?.fileName || 'my-key-vault',
      shareUrl: desc.shareUrl || prev?.shareUrl,
      createdAt: desc.createdAt || prev?.createdAt || now,
      updatedAt: now,
    };
    const next = [record, ...existing.filter((x) => x.id !== record.id)];
    this.memVaultDescriptors = next;
    if (this.shouldUseLocalStorage()) {
      localStorage.setItem(VAULT_DESCS_CACHE_KEY, JSON.stringify(next));
    }
    return record;
  }

  public getActiveVaultDescriptor(): KeyVaultDescriptor | null {
    const all = this.listVaultDescriptors();
    if (all.length === 0) return null;

    if (this.activeVaultId) {
      const byActive = all.find((d) => d.id === this.activeVaultId);
      if (byActive) return byActive;
    }

    const authProvider = this.getCurrentAuthProvider();

    // 1. Workspace-bound preferred vault (only if compatible with the active auth provider)
    const activeWs = this.getActiveWorkspace();
    if (activeWs?.vaultId) {
      const byWs = all.find((d) => d.id === activeWs.vaultId);
      if (byWs && this.isVaultCompatibleWithAuth(byWs, authProvider)) {
        return byWs;
      }
    }

    // 2. Per-auth-provider last-used .yantra-vault (Google vs. Microsoft)
    const lastForProvider = this.getLastVaultIdForProvider(authProvider);
    if (lastForProvider) {
      const byProv = all.find((d) => d.id === lastForProvider);
      if (byProv && this.isVaultCompatibleWithAuth(byProv, authProvider)) {
        return byProv;
      }
    }

    // 3. Most recently used descriptor matching current cloud storage provider
    if (authProvider === 'google' || authProvider === 'microsoft') {
      const expectedStorage = this.getStorageProviderForAuth(authProvider);
      const matchingCloud = all.find((d) => d.storageProvider === expectedStorage);
      if (matchingCloud) return matchingCloud;
    }

    // 4. Legacy global fallback (only if compatible with the current auth provider)
    const persistedId = this.shouldUseLocalStorage()
      ? localStorage.getItem(ACTIVE_VAULT_DESC_KEY)
      : this.memActiveVaultDescId;
    if (persistedId) {
      const bySaved = all.find((d) => d.id === persistedId);
      if (bySaved && this.isVaultCompatibleWithAuth(bySaved, authProvider)) {
        return bySaved;
      }
    }

    const compatible = this.listVaultDescriptorsForProvider(authProvider);
    return compatible[0] || null;
  }

  public setActiveVaultDescriptorId(vaultId: string | null, provider?: AuthProvider): void {
    const targetAuth = provider || this.getCurrentAuthProvider();
    this.setLastVaultIdForProvider(vaultId, targetAuth);
    this.memActiveVaultDescId = vaultId;
    if (this.shouldUseLocalStorage()) {
      if (vaultId) {
        localStorage.setItem(ACTIVE_VAULT_DESC_KEY, vaultId);
      } else {
        localStorage.removeItem(ACTIVE_VAULT_DESC_KEY);
      }
    }
  }

  /**
   * Activity 1 (Safe Unlink): Removes the Key Vault descriptor from Yantra and clears any
   * Workspace vaultId & per-provider pointers, while leaving the .yantra-vault file untouched in storage.
   */
  public async unlinkVaultDescriptor(vaultId: string): Promise<void> {
    const remaining = this.listVaultDescriptors().filter((d) => d.id !== vaultId);
    this.memVaultDescriptors = remaining;
    if (this.shouldUseLocalStorage()) {
      localStorage.setItem(VAULT_DESCS_CACHE_KEY, JSON.stringify(remaining));
    }

    // Clear workspace vaultId pointers referencing this vault
    const workspaces = this.listAllWorkspacesRaw();
    let wsChanged = false;
    const updatedWorkspaces = workspaces.map((w) => {
      if (w.vaultId === vaultId) {
        wsChanged = true;
        return { ...w, vaultId: undefined, updatedAt: new Date().toISOString() };
      }
      return w;
    });
    if (wsChanged) {
      this.memWorkspaces = updatedWorkspaces;
      if (this.shouldUseLocalStorage()) {
        localStorage.setItem(WORKSPACES_CACHE_KEY, JSON.stringify(updatedWorkspaces));
      }
    }

    // Clean up any per-auth-provider last-used reference to the unlinked vault
    const map = this.getLastVaultByProviderMap();
    let mapChanged = false;
    for (const [authProv, storedId] of Object.entries(map)) {
      if (storedId === vaultId) {
        const expectedStorage = this.getStorageProviderForAuth(authProv as AuthProvider);
        const replacement = remaining.find((d) => d.storageProvider === expectedStorage);
        if (replacement) map[authProv as AuthProvider] = replacement.id;
        else delete map[authProv as AuthProvider];
        mapChanged = true;
      }
    }
    if (mapChanged) {
      this.writeLastVaultByProviderMap(map);
    }

    const currentSavedDescId = this.shouldUseLocalStorage()
      ? localStorage.getItem(ACTIVE_VAULT_DESC_KEY)
      : this.memActiveVaultDescId;
    if (currentSavedDescId === vaultId) {
      this.memActiveVaultDescId = remaining[0]?.id || null;
      if (this.shouldUseLocalStorage()) {
        if (this.memActiveVaultDescId) {
          localStorage.setItem(ACTIVE_VAULT_DESC_KEY, this.memActiveVaultDescId);
        } else {
          localStorage.removeItem(ACTIVE_VAULT_DESC_KEY);
        }
      }
    }

    if (this.activeVaultId === vaultId) {
      this.lockVault();
    }

    await this.pushWorkspacesToCloud();
  }

  /**
   * Activity 2 (Delete & Trash): Moves the cloud .yantra-vault file to Google Drive Trash or
   * OneDrive Recycle Bin, then unlinks the descriptor and locks memory. Works even when locked.
   */
  public async deleteVaultAndTrashFile(
    vaultId: string
  ): Promise<{ trashedInCloud: boolean; isLocal: boolean }> {
    const desc = this.listVaultDescriptors().find((d) => d.id === vaultId);
    const activeCfg =
      this.activeVaultId === vaultId ? this.activeVault?.keyVaultStorage : undefined;

    const provider = desc?.storageProvider || activeCfg?.provider || 'local';
    const fileId = desc?.fileId || activeCfg?.fileId;
    const folderId = desc?.folderId || activeCfg?.folderId;
    const folderName = desc?.folderName || activeCfg?.folderName || 'YantraVault';
    const fileName = desc?.fileName || activeCfg?.fileName || 'my-key-vault';

    let trashedInCloud = false;
    const isLocal = provider === 'local';

    if (!isLocal && this.storage) {
      trashedInCloud = await this.storage.trashVaultFile({
        provider,
        fileId,
        folderId,
        folderName,
        fileName,
      });
    }

    await this.unlinkVaultDescriptor(vaultId);
    return { trashedInCloud, isLocal };
  }

  public getDesignatedVaultFolderName(): string {
    return DESIGNATED_VAULT_FOLDER;
  }

  /** Normalizes display breadcrumb paths like "My Drive / YantraVault" down to the leaf folder name. */
  private normalizeLeafFolderName(folderName?: string): string {
    if (!folderName) return DESIGNATED_VAULT_FOLDER;
    const leaf = folderName
      .split('/')
      .map((s) => s.trim())
      .filter((s) => s && s.toLowerCase() !== 'my drive')
      .pop();
    return leaf || DESIGNATED_VAULT_FOLDER;
  }

  /** Scans Google Drive or OneDrive for any existing .yantra-vault files across all folders. */
  public async discoverCloudVaultFiles(
    provider?: StorageProvider
  ): Promise<DiscoveredCloudVaultFile[]> {
    const storage = this.requireStorage();
    return storage.listVaultFilesInCloud(provider);
  }

  /**
   * Automatically locates the user's .yantra-vault in their signed-in cloud drive,
   * prioritizing the designated "YantraVault" folder and falling back to any existing
   * .yantra-vault file (e.g., from an older workspace folder like Yantra_AB_WS).
   * Heals stale folderId / fileId pointers and registers the descriptor so sign-out -> sign-in
   * always finds the Key Vault reliably without requiring a manual scan.
   */
  public async autoDiscoverAndRegisterCloudVault(
    provider?: StorageProvider
  ): Promise<KeyVaultDescriptor | null> {
    const authProv = this.getCurrentAuthProvider();
    const resolvedProvider: StorageProvider =
      provider ||
      (authProv === 'google'
        ? 'google-drive'
        : authProv === 'microsoft'
        ? 'onedrive'
        : 'local');

    if (resolvedProvider === 'local' || !this.storage) {
      return this.getActiveVaultDescriptor();
    }

    let files: DiscoveredCloudVaultFile[] = [];
    try {
      files = await this.storage.listVaultFilesInCloud(resolvedProvider);
    } catch {
      return this.getActiveVaultDescriptor();
    }
    if (files.length === 0) return this.getActiveVaultDescriptor();

    const existingList = this.listVaultDescriptors();
    const existingActive = this.getActiveVaultDescriptor();
    const targetAuth = this.getAuthProviderForStorage(resolvedProvider);
    const designatedLow = DESIGNATED_VAULT_FOLDER.toLowerCase();

    // Rank candidates:
    // 1. Inside designated "YantraVault" folder
    // 2. Exact fileId match with active descriptor
    // 3. Exact fileName match with active descriptor
    // 4. Most recently modified .yantra-vault file
    const pickBest = (): DiscoveredCloudVaultFile => {
      const inDesignated = files.find(
        (f) => this.normalizeLeafFolderName(f.folderName).toLowerCase() === designatedLow
      );
      if (inDesignated) return inDesignated;
      if (existingActive?.fileId) {
        const byId = files.find((f) => f.id === existingActive.fileId);
        if (byId) return byId;
      }
      if (existingActive?.fileName) {
        const targetBase = existingActive.fileName.replace(/\.yantra-vault$/i, '').toLowerCase();
        const byName = files.find(
          (f) => f.name.replace(/\.yantra-vault$/i, '').toLowerCase() === targetBase
        );
        if (byName) return byName;
      }
      return files[0];
    };

    const best = pickBest();
    const cleanFileName = best.name.replace(/\.yantra-vault$/i, '') || 'my-key-vault';
    const cleanFolderName = this.normalizeLeafFolderName(best.folderName);

    const matchingExisting = existingList.find(
      (d) =>
        d.storageProvider === resolvedProvider &&
        ((best.id && d.fileId === best.id) ||
          (d.fileName.replace(/\.yantra-vault$/i, '').toLowerCase() === cleanFileName.toLowerCase() &&
            this.normalizeLeafFolderName(d.folderName).toLowerCase() === cleanFolderName.toLowerCase()))
    );

    const savedDesc = this.saveVaultDescriptor({
      id: matchingExisting?.id,
      name: `${cleanFileName} (${resolvedProvider} / ${cleanFolderName})`,
      role: 'owner',
      storageProvider: resolvedProvider,
      folderName: cleanFolderName,
      folderId: best.folderId,
      fileId: best.id,
      fileName: cleanFileName,
      shareUrl: best.shareUrl || matchingExisting?.shareUrl,
    });

    // Only set as active per-provider pointer if none exists or the existing one is missing/stale
    const currentPtr = this.getLastVaultIdForProvider(targetAuth);
    const currentPtrValid =
      currentPtr &&
      existingList.some(
        (d) =>
          d.id === currentPtr &&
          d.storageProvider === resolvedProvider &&
          (!d.fileId || files.some((f) => f.id === d.fileId))
      );
    if (!currentPtrValid) {
      this.setActiveVaultDescriptorId(savedDesc.id, targetAuth);
    }

    void this.pushWorkspacesToCloud().catch(() => {});
    return savedDesc;
  }

  private listAllWorkspacesRaw(): WorkspaceConfig[] {
    if (!this.shouldUseLocalStorage() && this.memWorkspaces) {
      return this.memWorkspaces;
    }
    try {
      const raw = localStorage.getItem(WORKSPACES_CACHE_KEY);
      return raw ? (JSON.parse(raw) as WorkspaceConfig[]) : [];
    } catch {
      return [];
    }
  }

  private getStorageProviderForWorkspace(
    ws: WorkspaceConfig,
    locations: StorageLocationConfig[]
  ): StorageProvider | null {
    const loc = locations.find((s) => s.id === ws.storageId);
    return loc?.provider || null;
  }

  private isStorageCompatibleWithAuth(
    storageProvider: StorageProvider | null,
    authProvider: AuthProvider
  ): boolean {
    if (!storageProvider) return false;
    if (storageProvider === 'local') return true;
    if (authProvider === 'google') return storageProvider === 'google-drive';
    if (authProvider === 'microsoft') return storageProvider === 'onedrive';
    return false;
  }

  private getActiveWorkspaceByProviderMap(): Partial<Record<AuthProvider, string>> {
    if (!this.shouldUseLocalStorage() && this.memActiveWorkspaceByProvider) {
      return { ...this.memActiveWorkspaceByProvider };
    }
    try {
      const raw = localStorage.getItem(ACTIVE_WORKSPACE_BY_PROVIDER_KEY);
      if (!raw) return { ...(this.memActiveWorkspaceByProvider || {}) };
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object'
        ? (parsed as Partial<Record<AuthProvider, string>>)
        : {};
    } catch {
      return { ...(this.memActiveWorkspaceByProvider || {}) };
    }
  }

  private writeActiveWorkspaceByProviderMap(map: Partial<Record<AuthProvider, string>>): void {
    const cleaned: Partial<Record<AuthProvider, string>> = {};
    for (const [k, v] of Object.entries(map)) {
      if (v && typeof v === 'string') cleaned[k as AuthProvider] = v;
    }
    this.memActiveWorkspaceByProvider = cleaned;
    if (this.shouldUseLocalStorage()) {
      try {
        localStorage.setItem(ACTIVE_WORKSPACE_BY_PROVIDER_KEY, JSON.stringify(cleaned));
      } catch {
        // ignore storage errors
      }
    }
  }

  /**
   * Lists workspaces strictly compatible with the active auth provider:
   * - Google sign-in -> Google Drive + local workspaces
   * - Microsoft sign-in -> OneDrive + local workspaces
   * - Offline / Apple -> local workspaces
   */
  public listWorkspaces(provider?: AuthProvider): WorkspaceConfig[] {
    const authProvider = provider || this.getCurrentAuthProvider();
    const all = this.listAllWorkspacesRaw();
    const locs = this.listStorageLocations();
    return all.filter((ws) => {
      const sp = this.getStorageProviderForWorkspace(ws, locs);
      return this.isStorageCompatibleWithAuth(sp, authProvider);
    });
  }

  public saveWorkspace(
    ws: Omit<WorkspaceConfig, 'id' | 'updatedAt'> & { id?: string }
  ): WorkspaceConfig {
    const existing = this.listAllWorkspacesRaw();
    const cleanNameLow = (ws.name || '').trim().toLowerCase();
    const prev = ws.id
      ? existing.find((x) => x.id === ws.id)
      : existing.find(
          (x) =>
            x.storageId === ws.storageId &&
            (!cleanNameLow || (x.name || '').trim().toLowerCase() === cleanNameLow)
        ) || existing.find((x) => x.storageId === ws.storageId);
    const record: WorkspaceConfig = {
      id: ws.id || prev?.id || `ws_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: ws.name.trim() || prev?.name || 'Personal Workspace',
      appId: ws.appId ?? prev?.appId,
      storageId: ws.storageId,
      vaultId: ws.vaultId !== undefined ? ws.vaultId : prev?.vaultId,
      selectedModelIds:
        ws.selectedModelIds !== undefined ? ws.selectedModelIds : prev?.selectedModelIds,
      stageAssignments:
        ws.stageAssignments !== undefined ? ws.stageAssignments : prev?.stageAssignments,
      updatedAt: new Date().toISOString(),
    };
    const next = [record, ...existing.filter((x) => x.id !== record.id)];
    this.memWorkspaces = next;
    if (this.shouldUseLocalStorage()) {
      localStorage.setItem(WORKSPACES_CACHE_KEY, JSON.stringify(next));
    }
    this.setActiveWorkspace(record.id);
    return record;
  }

  public setWorkspaceVaultId(workspaceId: string, vaultId?: string): WorkspaceConfig | null {
    const existing = this.listAllWorkspacesRaw();
    const match = existing.find((w) => w.id === workspaceId);
    if (!match) return null;
    return this.saveWorkspace({
      ...match,
      vaultId: vaultId || undefined,
    });
  }

  public deleteWorkspace(workspaceId: string): void {
    const next = this.listAllWorkspacesRaw().filter((w) => w.id !== workspaceId);
    this.memWorkspaces = next;
    if (this.shouldUseLocalStorage()) {
      localStorage.setItem(WORKSPACES_CACHE_KEY, JSON.stringify(next));
      if (localStorage.getItem(ACTIVE_WORKSPACE_KEY) === workspaceId) {
        localStorage.removeItem(ACTIVE_WORKSPACE_KEY);
      }
    }
    const wsMap = this.getActiveWorkspaceByProviderMap();
    let changed = false;
    for (const [k, v] of Object.entries(wsMap)) {
      if (v === workspaceId) {
        delete wsMap[k as AuthProvider];
        changed = true;
      }
    }
    if (changed) this.writeActiveWorkspaceByProviderMap(wsMap);
    if (this.memActiveWorkspaceId === workspaceId) {
      this.memActiveWorkspaceId = null;
    }
  }

  /**
   * Returns the active workspace strictly for the current auth provider (Google vs. Microsoft vs. local).
   * Returns null if this account has no compatible workspace yet (triggering clean workspace setup).
   */
  public getActiveWorkspace(): WorkspaceConfig | null {
    const authProvider = this.getCurrentAuthProvider();
    const compatible = this.listWorkspaces(authProvider);
    if (compatible.length === 0) return null;

    // 1. Per-auth-provider active workspace pointer
    const byProvId = this.getActiveWorkspaceByProviderMap()[authProvider];
    if (byProvId) {
      const match = compatible.find((w) => w.id === byProvId);
      if (match) return match;
    }

    // 2. Legacy global active workspace pointer (ONLY if compatible with active auth provider)
    const activeId = this.shouldUseLocalStorage()
      ? localStorage.getItem(ACTIVE_WORKSPACE_KEY)
      : this.memActiveWorkspaceId;
    if (activeId) {
      const match = compatible.find((w) => w.id === activeId);
      if (match) return match;
    }

    // 3. Prefer cloud workspace matching the signed-in provider before falling back to local
    if (authProvider === 'google' || authProvider === 'microsoft') {
      const expectedStorage = this.getStorageProviderForAuth(authProvider);
      const locs = this.listStorageLocations();
      const cloudMatch = compatible.find(
        (w) => this.getStorageProviderForWorkspace(w, locs) === expectedStorage
      );
      if (cloudMatch) return cloudMatch;
    }

    return compatible[0] || null;
  }

  public setActiveWorkspace(workspaceId: string): WorkspaceConfig | null {
    const match = this.listAllWorkspacesRaw().find((w) => w.id === workspaceId) || null;
    if (match) {
      const storageLoc = this.listStorageLocations().find((s) => s.id === match.storageId);
      const targetAuth = storageLoc
        ? this.getAuthProviderForStorage(storageLoc.provider)
        : this.getCurrentAuthProvider();

      const wsMap = this.getActiveWorkspaceByProviderMap();
      wsMap[targetAuth] = match.id;
      if (storageLoc?.provider === 'local') {
        wsMap[this.getCurrentAuthProvider()] = match.id;
      }
      this.writeActiveWorkspaceByProviderMap(wsMap);

      this.memActiveWorkspaceId = match.id;
      if (this.shouldUseLocalStorage()) {
        localStorage.setItem(ACTIVE_WORKSPACE_KEY, match.id);
      }
      if (storageLoc && this.auth) {
        this.auth.setDefaultStorageProvider(storageLoc.provider);
      }
    }
    return match;
  }

  private writeMetadataCache(
    storageLocations: StorageLocationConfig[],
    vaultDescriptors: KeyVaultDescriptor[],
    workspaces: WorkspaceConfig[],
    activeWorkspaceId: string | null,
    activeVaultDescriptorId: string | null,
    lastVaultByProvider?: LastVaultByProviderMap
  ): void {
    this.memStorageLocations = storageLocations;
    this.memVaultDescriptors = vaultDescriptors;
    this.memWorkspaces = workspaces;
    this.memActiveWorkspaceId = activeWorkspaceId;
    this.memActiveVaultDescId = activeVaultDescriptorId;
    if (lastVaultByProvider) {
      this.writeLastVaultByProviderMap(lastVaultByProvider);
    }

    if (this.shouldUseLocalStorage()) {
      try {
        localStorage.setItem(STORAGE_LOCS_CACHE_KEY, JSON.stringify(storageLocations));
        localStorage.setItem(VAULT_DESCS_CACHE_KEY, JSON.stringify(vaultDescriptors));
        localStorage.setItem(WORKSPACES_CACHE_KEY, JSON.stringify(workspaces));
        if (activeWorkspaceId) {
          localStorage.setItem(ACTIVE_WORKSPACE_KEY, activeWorkspaceId);
        } else {
          localStorage.removeItem(ACTIVE_WORKSPACE_KEY);
        }
        if (activeVaultDescriptorId) {
          localStorage.setItem(ACTIVE_VAULT_DESC_KEY, activeVaultDescriptorId);
        } else {
          localStorage.removeItem(ACTIVE_VAULT_DESC_KEY);
        }
      } catch {
        // ignore storage errors
      }
    }
  }

  /**
   * Syncs ONLY workspaces, storage locations, and key vault descriptors belonging to the
   * currently signed-in cloud provider (Google Drive OR OneDrive). Automatically cleans up
   * any foreign-provider entries that previously leaked into saar_cache/workspaces.json,
   * while keeping other providers' entries safely partitioned in local device cache.
   */
  public async syncWorkspacesWithCloud(): Promise<{
    workspaces: WorkspaceConfig[];
    synced: boolean;
    provider?: StorageProvider;
  }> {
    const cloudProvider = this.getActiveCloudStorageProvider();
    if (!cloudProvider || !this.storage) {
      return { workspaces: this.listWorkspaces(), synced: false };
    }
    const currentAuth = this.getCurrentAuthProvider();

    await this.storage.ensureRootCloudFolder(this.cacheFolderName, cloudProvider);
    const remote = await this.storage.readJsonFromRootFolder<CloudWorkspaceCachePayload>(
      this.cacheFolderName,
      CLOUD_CACHE_FILENAME,
      cloudProvider
    );

    const allLocalLocs = this.listStorageLocations();
    const allLocalDescs = this.listVaultDescriptors();
    const allLocalWs = this.listAllWorkspacesRaw();

    // Partition local entries: current cloud provider vs. other providers (preserved locally, never pushed cross-cloud)
    const otherLocs = allLocalLocs.filter((l) => l.provider !== cloudProvider);
    const otherLocIds = new Set(otherLocs.map((l) => l.id));
    const localCloudLocs = allLocalLocs.filter((l) => l.provider === cloudProvider);

    const otherDescs = allLocalDescs.filter((d) => d.storageProvider !== cloudProvider);
    const localCloudDescs = allLocalDescs.filter((d) => d.storageProvider === cloudProvider);

    const otherWs = allLocalWs.filter((w) => otherLocIds.has(w.storageId));
    const localCloudWs = allLocalWs.filter((w) => !otherLocIds.has(w.storageId));

    // Filter remote payload strictly to this cloudProvider (auto-prunes any prior cross-cloud bleed)
    const remoteLocs = (Array.isArray(remote?.storageLocations) ? remote.storageLocations : []).filter(
      (l) => l && l.provider === cloudProvider
    );
    const remoteLocIds = new Set(remoteLocs.map((l) => l.id));
    const remoteDescs = (Array.isArray(remote?.vaultDescriptors) ? remote.vaultDescriptors : []).filter(
      (d) => d && d.storageProvider === cloudProvider
    );
    const remoteWs = (Array.isArray(remote?.workspaces) ? remote.workspaces : []).filter(
      (w) => w && remoteLocIds.has(w.storageId)
    );
    const remoteLastByProv =
      remote?.lastVaultByProvider && typeof remote.lastVaultByProvider === 'object'
        ? remote.lastVaultByProvider
        : {};

    // 1. Merge & deduplicate storage locations for this cloudProvider
    const locById = new Map<string, StorageLocationConfig>();
    const locKeyToId = new Map<string, string>();
    const locIdRemap = new Map<string, string>();

    const addLoc = (loc: StorageLocationConfig) => {
      const folderKey = loc.folderId
        ? `${loc.provider}::id::${loc.folderId}`
        : `${loc.provider}::name::${(loc.folderName || '').trim().toLowerCase()}`;
      const existingIdByKey = locKeyToId.get(folderKey);
      if (existingIdByKey && existingIdByKey !== loc.id) {
        locIdRemap.set(loc.id, existingIdByKey);
        const existing = locById.get(existingIdByKey);
        if (existing && !existing.folderId && loc.folderId) {
          locById.set(existingIdByKey, { ...existing, folderId: loc.folderId });
        }
        return;
      }
      if (!locById.has(loc.id)) {
        locById.set(loc.id, loc);
        locKeyToId.set(folderKey, loc.id);
      } else {
        const existing = locById.get(loc.id)!;
        if (!existing.folderId && loc.folderId) {
          locById.set(loc.id, { ...existing, folderId: loc.folderId });
        }
      }
    };

    remoteLocs.forEach(addLoc);
    localCloudLocs.forEach(addLoc);

    // 2. Merge & deduplicate vault descriptors for this cloudProvider
    const descById = new Map<string, KeyVaultDescriptor>();
    [...remoteDescs, ...localCloudDescs].forEach((d) => {
      if (!d?.id) return;
      const existing = descById.get(d.id);
      if (!existing) {
        descById.set(d.id, d);
      } else {
        const incomingTime = Date.parse(d.updatedAt || d.createdAt || '') || 0;
        const existingTime = Date.parse(existing.updatedAt || existing.createdAt || '') || 0;
        if (incomingTime > existingTime) {
          descById.set(d.id, { ...existing, ...d });
        }
      }
    });

    // 3. Merge & deduplicate workspaces for this cloudProvider
    const wsById = new Map<string, WorkspaceConfig>();
    const wsKeyToId = new Map<string, string>();

    const addWs = (ws: WorkspaceConfig) => {
      if (!ws?.id) return;
      const mappedStorageId = locIdRemap.get(ws.storageId) || ws.storageId;
      if (!locById.has(mappedStorageId)) return;
      const normalized: WorkspaceConfig = { ...ws, storageId: mappedStorageId };
      const semanticKey = `${mappedStorageId}::${(ws.name || '').trim().toLowerCase()}`;

      const existingIdBySemantic = wsKeyToId.get(semanticKey);
      const targetId = wsById.has(normalized.id) ? normalized.id : existingIdBySemantic;

      if (targetId) {
        const existing = wsById.get(targetId)!;
        const incomingTime = Date.parse(normalized.updatedAt || '') || 0;
        const existingTime = Date.parse(existing.updatedAt || '') || 0;
        if (incomingTime > existingTime) {
          wsById.set(targetId, { ...existing, ...normalized, id: targetId });
        }
      } else {
        wsById.set(normalized.id, normalized);
        wsKeyToId.set(semanticKey, normalized.id);
      }
    };

    remoteWs.forEach(addWs);
    localCloudWs.forEach(addWs);

    const cloudLocs = Array.from(locById.values());
    const cloudDescs = Array.from(descById.values());
    const cloudWs = Array.from(wsById.values());

    // 4. Update per-auth-provider pointers strictly for currentAuth
    const localLastByProv = this.getLastVaultByProviderMap();
    const mergedLastByProv: LastVaultByProviderMap = { ...localLastByProv };
    const remVaultId =
      (remoteLastByProv[currentAuth] && descById.has(remoteLastByProv[currentAuth]!)
        ? remoteLastByProv[currentAuth]
        : null) ||
      (remote?.activeVaultDescriptorId && descById.has(remote.activeVaultDescriptorId)
        ? remote.activeVaultDescriptorId
        : null);
    if (remVaultId) {
      mergedLastByProv[currentAuth] = remVaultId;
    } else if (localLastByProv[currentAuth] && descById.has(localLastByProv[currentAuth]!)) {
      mergedLastByProv[currentAuth] = localLastByProv[currentAuth];
    } else if (cloudDescs[0]?.id) {
      mergedLastByProv[currentAuth] = cloudDescs[0].id;
    } else {
      delete mergedLastByProv[currentAuth];
    }

    const wsByProvMap = this.getActiveWorkspaceByProviderMap();
    const localProvActiveWsId = wsByProvMap[currentAuth] || null;
    const mergedActiveCloudWsId =
      (remote?.activeWorkspaceId && wsById.has(remote.activeWorkspaceId)
        ? remote.activeWorkspaceId
        : null) ||
      (localProvActiveWsId && wsById.has(localProvActiveWsId) ? localProvActiveWsId : null) ||
      cloudWs[0]?.id ||
      null;

    if (mergedActiveCloudWsId) {
      wsByProvMap[currentAuth] = mergedActiveCloudWsId;
    } else {
      delete wsByProvMap[currentAuth];
    }
    this.writeActiveWorkspaceByProviderMap(wsByProvMap);

    const mergedActiveVaultId = mergedLastByProv[currentAuth] || null;

    // Persist combined local cache (preserving other providers locally)
    this.writeMetadataCache(
      [...cloudLocs, ...otherLocs],
      [...cloudDescs, ...otherDescs],
      [...cloudWs, ...otherWs],
      mergedActiveCloudWsId,
      mergedActiveVaultId,
      mergedLastByProv
    );

    // Push ONLY this cloudProvider's clean, isolated data to this cloudProvider's saar_cache/workspaces.json
    const cloudPayload: CloudWorkspaceCachePayload = {
      version: '2.0',
      updatedAt: new Date().toISOString(),
      activeWorkspaceId: mergedActiveCloudWsId,
      activeVaultDescriptorId: mergedActiveVaultId,
      lastVaultByProvider: mergedActiveVaultId ? { [currentAuth]: mergedActiveVaultId } : {},
      storageLocations: cloudLocs,
      vaultDescriptors: cloudDescs,
      workspaces: cloudWs,
    };

    const remoteSignature = remote
      ? JSON.stringify({
          activeWorkspaceId: remote.activeWorkspaceId || null,
          activeVaultDescriptorId: remote.activeVaultDescriptorId || null,
          lastVaultByProvider: remote.lastVaultByProvider || {},
          storageLocations: remote.storageLocations || [],
          vaultDescriptors: remote.vaultDescriptors || [],
          workspaces: remote.workspaces || [],
        })
      : '';
    const cleanSignature = JSON.stringify({
      activeWorkspaceId: cloudPayload.activeWorkspaceId,
      activeVaultDescriptorId: cloudPayload.activeVaultDescriptorId,
      lastVaultByProvider: cloudPayload.lastVaultByProvider,
      storageLocations: cloudPayload.storageLocations,
      vaultDescriptors: cloudPayload.vaultDescriptors,
      workspaces: cloudPayload.workspaces,
    });

    if (!remote || remoteSignature !== cleanSignature) {
      try {
        await this.storage.writeJsonToRootFolder(
          this.cacheFolderName,
          CLOUD_CACHE_FILENAME,
          cloudPayload,
          cloudProvider
        );
      } catch {
        // keep merged state even if cloud write fails transiently
      }
    }

    return { workspaces: this.listWorkspaces(currentAuth), synced: true, provider: cloudProvider };
  }

  public async pushWorkspacesToCloud(): Promise<boolean> {
    const cloudProvider = this.getActiveCloudStorageProvider();
    if (!cloudProvider || !this.storage) return false;
    const currentAuth = this.getCurrentAuthProvider();

    const cloudLocs = this.listStorageLocations().filter((l) => l.provider === cloudProvider);
    const cloudLocIds = new Set(cloudLocs.map((l) => l.id));
    const cloudDescs = this.listVaultDescriptors().filter((d) => d.storageProvider === cloudProvider);
    const cloudWs = this.listAllWorkspacesRaw().filter((w) => cloudLocIds.has(w.storageId));
    const activeWs = this.getActiveWorkspace();
    const activeCloudWsId = activeWs && cloudLocIds.has(activeWs.storageId) ? activeWs.id : cloudWs[0]?.id || null;
    const activeVault = this.getActiveVaultDescriptor();
    const activeCloudVaultId =
      activeVault && activeVault.storageProvider === cloudProvider
        ? activeVault.id
        : cloudDescs[0]?.id || null;

    const payload: CloudWorkspaceCachePayload = {
      version: '2.0',
      updatedAt: new Date().toISOString(),
      activeWorkspaceId: activeCloudWsId,
      activeVaultDescriptorId: activeCloudVaultId,
      lastVaultByProvider: activeCloudVaultId ? { [currentAuth]: activeCloudVaultId } : {},
      storageLocations: cloudLocs,
      vaultDescriptors: cloudDescs,
      workspaces: cloudWs,
    };

    try {
      await this.storage.writeJsonToRootFolder(
        this.cacheFolderName,
        CLOUD_CACHE_FILENAME,
        payload,
        cloudProvider
      );
      return true;
    } catch {
      return false;
    }
  }

  public getActiveVaultId(): string | null {
    return this.activeVaultId;
  }

  /**
   * Resolves the Key Vault's independent storage location strictly from the unlocked vault
   * or saved per-provider KeyVaultDescriptor — never borrowing the active Workspace's folderId.
   */
  public getKeyVaultStorageConfig(preferredVaultId?: string): KeyVaultStorageConfig {
    if (preferredVaultId) {
      const specific = this.listVaultDescriptors().find((d) => d.id === preferredVaultId);
      if (specific) {
        return {
          provider: specific.storageProvider,
          folderName: specific.folderName || 'YantraVault',
          folderId: specific.folderId,
          fileId: specific.fileId,
          fileName: specific.fileName || 'my-key-vault',
        };
      }
    }

    if (this.activeVault?.keyVaultStorage) {
      return {
        provider: this.activeVault.keyVaultStorage.provider,
        folderName: this.activeVault.keyVaultStorage.folderName || 'YantraVault',
        folderId: this.activeVault.keyVaultStorage.folderId,
        fileId: this.activeVault.keyVaultStorage.fileId,
        fileName: this.activeVault.keyVaultStorage.fileName || 'my-key-vault',
      };
    }

    const desc = this.getActiveVaultDescriptor();
    if (desc) {
      return {
        provider: desc.storageProvider,
        folderName: desc.folderName || 'YantraVault',
        folderId: desc.folderId,
        fileId: desc.fileId,
        fileName: desc.fileName || 'my-key-vault',
      };
    }

    const authProv = this.getCurrentAuthProvider();
    return {
      provider:
        authProv === 'google'
          ? 'google-drive'
          : authProv === 'microsoft'
          ? 'onedrive'
          : this.auth?.getDefaultStorageProvider() || 'local',
      folderName: 'YantraVault',
      fileName: 'my-key-vault',
    };
  }

  // --- 1. GLOBAL MODEL CATALOG, WORKSPACE-SCOPED MODEL SELECTION & STAGE ROUTING ---

  private readLocalSelectedModelIds(): string[] | null {
    try {
      const raw = localStorage.getItem(LOCAL_SELECTED_MODELS_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : null;
    } catch {
      return null;
    }
  }

  private writeLocalSelectedModelIds(ids: string[]): void {
    try {
      localStorage.setItem(LOCAL_SELECTED_MODELS_KEY, JSON.stringify(ids));
    } catch {
      // ignore
    }
  }

  private readLocalStageAssignments(): VaultStageAssignments | null {
    try {
      const raw = localStorage.getItem(LOCAL_STAGE_ASSIGNMENTS_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? (parsed as VaultStageAssignments) : null;
    } catch {
      return null;
    }
  }

  private writeLocalStageAssignments(assignments: VaultStageAssignments): void {
    try {
      localStorage.setItem(LOCAL_STAGE_ASSIGNMENTS_KEY, JSON.stringify(assignments));
    } catch {
      // ignore
    }
  }

  private migrateLegacyVaultConfigToWorkspaceIfNeeded(): void {
    if (!this.activeVault || this.activeRole !== 'owner') return;

    const activeWs = this.getActiveWorkspace();
    const hasWsModels = Array.isArray(activeWs?.selectedModelIds) && activeWs.selectedModelIds.length > 0;
    const hasWsRouting =
      Boolean(activeWs?.stageAssignments) && Object.keys(activeWs!.stageAssignments!).length > 0;
    const localModels = this.readLocalSelectedModelIds();
    const localRouting = this.readLocalStageAssignments();

    let migrated = false;
    let nextSelected: string[] | undefined = activeWs?.selectedModelIds ?? localModels ?? undefined;
    let nextRouting: VaultStageAssignments | undefined =
      activeWs?.stageAssignments ?? localRouting ?? undefined;

    if (!hasWsRouting && (!localRouting || Object.keys(localRouting).length === 0)) {
      const legacyRouting = this.activeVault.stageAssignments;
      if (legacyRouting && Object.keys(legacyRouting).length > 0) {
        nextRouting = { ...legacyRouting };
        this.writeLocalStageAssignments(nextRouting);
        migrated = true;
      }
    }

    if (!hasWsModels && (!localModels || localModels.length === 0)) {
      const seeded = new Set<string>();
      const disabled = new Set(this.activeVault.modelOverrides?.disabledModelIds || []);

      const legacyRouting = nextRouting || this.activeVault.stageAssignments || {};
      for (const binding of Object.values(legacyRouting)) {
        if (binding?.modelId) {
          seeded.add(this.resolveModelIdAlias(binding.modelId));
        }
      }

      if (seeded.size === 0 && this.catalog?.labs) {
        for (const lab of this.catalog.labs) {
          if (!this.getProviderKey(lab.id)) continue;
          for (const m of lab.models) {
            if (m.enabled && !disabled.has(m.id)) {
              seeded.add(m.id);
            }
          }
        }
      }

      if (seeded.size > 0) {
        nextSelected = Array.from(seeded);
        this.writeLocalSelectedModelIds(nextSelected);
        migrated = true;
      }
    }

    if (migrated && activeWs) {
      this.saveWorkspace({
        ...activeWs,
        selectedModelIds: nextSelected,
        stageAssignments: nextRouting,
      });
    }
  }

  public getSelectedModelIds(): string[] {
    if (this.isReadOnlySharedSession() && this.activeVault) {
      const fromShared = new Set<string>();
      const sa = this.activeVault.stageAssignments || {};
      for (const b of Object.values(sa)) {
        if (b?.modelId) fromShared.add(this.resolveModelIdAlias(b.modelId));
      }
      if (fromShared.size > 0) return Array.from(fromShared);

      const disabled = new Set(this.activeVault.modelOverrides?.disabledModelIds || []);
      if (this.catalog?.labs) {
        for (const lab of this.catalog.labs) {
          if (lab.protocol !== 'local' && !this.getProviderKey(lab.id)) continue;
          for (const m of lab.models) {
            if (m.enabled && !disabled.has(m.id)) fromShared.add(m.id);
          }
        }
      }
      return Array.from(fromShared);
    }

    const activeWs = this.getActiveWorkspace();
    if (activeWs && Array.isArray(activeWs.selectedModelIds)) {
      return Array.from(new Set(activeWs.selectedModelIds.map((id) => this.resolveModelIdAlias(id))));
    }

    const localIds = this.readLocalSelectedModelIds();
    if (localIds) {
      return Array.from(new Set(localIds.map((id) => this.resolveModelIdAlias(id))));
    }

    return [];
  }

  public setSelectedModelIds(modelIds: string[]): void {
    if (this.isReadOnlySharedSession()) {
      throw new Error('Shared Access mode is read-only; model selection cannot be modified.');
    }
    const clean = Array.from(
      new Set(modelIds.map((id) => this.resolveModelIdAlias(id)).filter(Boolean))
    );
    this.writeLocalSelectedModelIds(clean);
    const activeWs = this.getActiveWorkspace();
    if (activeWs) {
      this.saveWorkspace({ ...activeWs, selectedModelIds: clean });
    }
  }

  public getModelOverrides(): ModelRegistryOverrides {
    const fromVault = this.activeVault?.modelOverrides;
    if (fromVault) {
      return {
        disabledModelIds: Array.isArray(fromVault.disabledModelIds)
          ? fromVault.disabledModelIds
          : [],
        customModels: Array.isArray(fromVault.customModels) ? fromVault.customModels : [],
      };
    }
    return { disabledModelIds: [], customModels: [] };
  }

  public toggleModelEnabled(modelId: string, enabled: boolean): void {
    if (this.isReadOnlySharedSession()) {
      throw new Error('Shared Access mode is read-only; model roster cannot be modified.');
    }
    const canonicalId = this.resolveModelIdAlias(modelId);
    const current = new Set(this.getSelectedModelIds());
    if (enabled) {
      current.add(canonicalId);
    } else {
      current.delete(canonicalId);
      current.delete(modelId);
    }
    this.setSelectedModelIds(Array.from(current));
  }

  public addCustomModel(entry: {
    labId: string;
    labName: string;
    baseUrl: string;
    protocol: ApiProtocol;
    model: ModelSpec;
  }): void {
    if (this.isReadOnlySharedSession()) {
      throw new Error('Shared Access mode is read-only.');
    }
    if (this.activeVault && this.activeRole === 'owner') {
      const overrides = this.getModelOverrides();
      const filtered = overrides.customModels.filter((c) => c.model.id !== entry.model.id);
      this.activeVault.modelOverrides = {
        ...overrides,
        customModels: [...filtered, entry],
      };
      this.activeVault.updatedAt = new Date().toISOString();
    }
    this.toggleModelEnabled(entry.model.id, true);
  }

  public getStageAssignments(): VaultStageAssignments {
    if (this.isReadOnlySharedSession() && this.activeVault?.stageAssignments) {
      return { ...this.activeVault.stageAssignments };
    }
    const activeWs = this.getActiveWorkspace();
    if (activeWs?.stageAssignments) {
      return { ...activeWs.stageAssignments };
    }
    const localRouting = this.readLocalStageAssignments();
    if (localRouting) {
      return { ...localRouting };
    }
    return { ...(this.activeVault?.stageAssignments || {}) };
  }

  public setStageAssignments(assignments: VaultStageAssignments): void {
    if (this.isReadOnlySharedSession()) {
      throw new Error('Shared Access mode is read-only; process-to-model mappings cannot be modified.');
    }
    const clean = { ...assignments };
    this.writeLocalStageAssignments(clean);
    const activeWs = this.getActiveWorkspace();
    if (activeWs) {
      this.saveWorkspace({ ...activeWs, stageAssignments: clean });
    }
  }

  private resolveProviderDefaults(
    providerId: string,
    rawBaseUrl?: string,
    rawProtocol?: ApiProtocol,
    rawAuthHeader?: string,
    rawAuthPrefix?: string
  ): ProviderEndpointSpec {
    const key = (providerId || '').toLowerCase().trim();
    const builtIn =
      PROVIDER_MAP[key] ||
      Object.entries(PROVIDER_MAP).find(([k]) => key.includes(k))?.[1];

    const baseUrl = (rawBaseUrl || builtIn?.baseUrl || '').replace(/\/+$/, '');
    const protocol: ApiProtocol =
      rawProtocol ||
      builtIn?.protocol ||
      (baseUrl.toLowerCase().includes('generativelanguage.googleapis.com')
        ? 'google-gemini'
        : baseUrl.toLowerCase().includes('sarvam.ai')
        ? 'sarvam'
        : baseUrl.toLowerCase().includes('anthropic.com')
        ? 'anthropic'
        : 'openai-compatible');

    const authHeader = rawAuthHeader || builtIn?.authHeader || 'Authorization';
    const authPrefix =
      rawAuthPrefix !== undefined
        ? rawAuthPrefix
        : builtIn
        ? builtIn.authPrefix
        : authHeader.toLowerCase() === 'authorization'
        ? 'Bearer'
        : '';

    return { baseUrl, protocol, authHeader, authPrefix };
  }

  public getProviderEndpointConfig(providerId: string): ProviderEndpointSpec | undefined {
    if (!providerId) return undefined;
    const direct = this.providerAuthMap.get(providerId);
    if (direct) return direct;
    const normalized = providerId.toLowerCase();
    for (const [id, spec] of this.providerAuthMap.entries()) {
      if (id.toLowerCase() === normalized || id.toLowerCase().includes(normalized)) {
        return spec;
      }
    }
    return this.resolveProviderDefaults(providerId);
  }

  public getProviderAuthConfig(
    providerId: string
  ): { authHeader: string; authPrefix: string } | undefined {
    const spec = this.getProviderEndpointConfig(providerId);
    if (!spec) return undefined;
    return { authHeader: spec.authHeader, authPrefix: spec.authPrefix };
  }

  public async fetchGlobalCatalog(forceRefresh = false): Promise<GlobalModelCatalog> {
    if (this.catalog && !forceRefresh) return this.catalog;
    const res = await fetch(`${this.registryUrl}?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error('Unable to load Global Model Catalog.');
    const raw = (await res.json()) as KoshCatalogRaw & Partial<GlobalModelCatalog>;

    if (Array.isArray(raw?.categories)) {
      this.catalogCategories = raw.categories;
    }

    if (Array.isArray(raw?.providers)) {
      this.providerAuthMap.clear();
      const labs = raw.providers.map((p) => {
        const spec = this.resolveProviderDefaults(
          p.id,
          p.baseUrl,
          p.protocol,
          p.authHeader,
          p.authPrefix
        );
        this.providerAuthMap.set(p.id, spec);

        const flattenedModels: ModelSpec[] = [];
        if (Array.isArray(p.families) && p.families.length > 0) {
          for (const fam of p.families) {
            const famCaps =
              Array.isArray(fam.capabilities) && fam.capabilities.length > 0
                ? fam.capabilities
                : ['chat'];
            for (const m of Array.isArray(fam.models) ? fam.models : []) {
              const caps =
                Array.isArray(m.capabilities) && m.capabilities.length > 0
                  ? m.capabilities
                  : famCaps;
              flattenedModels.push({
                id: m.id,
                label: m.name || m.id,
                tier: (
                  m.tier ||
                  (Array.isArray(m.tiers) && m.tiers.length > 0 ? m.tiers.join('/') : 'standard')
                ) as ModelSpec['tier'],
                enabled: m.active !== false,
                capabilities: caps as ModelCapability[],
              });
            }
          }
        } else if (Array.isArray(p.models)) {
          for (const m of p.models) {
            flattenedModels.push({
              id: m.id,
              label: m.name || m.id,
              tier: (
                m.tier ||
                (Array.isArray(m.tiers) && m.tiers.length > 0 ? m.tiers.join('/') : 'standard')
              ) as ModelSpec['tier'],
              enabled: m.active !== false,
              capabilities: (
                Array.isArray(m.capabilities) && m.capabilities.length > 0
                  ? m.capabilities
                  : ['chat']
              ) as ModelCapability[],
            });
          }
        }

        return {
          id: p.id,
          name: p.name,
          baseUrl: spec.baseUrl,
          protocol: spec.protocol,
          models: flattenedModels,
        };
      });

      this.catalog = {
        version: raw.schemaVersion || '2.0.0',
        updatedAt: raw.updatedAt || new Date().toISOString(),
        labs,
      } as GlobalModelCatalog;
      this.pruneRedundantCustomModels();
      this.migrateLegacyVaultConfigToWorkspaceIfNeeded();
      return this.catalog;
    }

    this.catalog = raw as GlobalModelCatalog;
    this.pruneRedundantCustomModels();
    this.migrateLegacyVaultConfigToWorkspaceIfNeeded();
    return this.catalog;
  }

  public getCachedCatalog(): GlobalModelCatalog | null {
    return this.catalog;
  }

  public getCatalogCategories(): CatalogCategory[] {
    return this.catalogCategories;
  }

  private getCatalogModelIdSet(): Set<string> {
    const ids = new Set<string>();
    if (!this.catalog?.labs) return ids;
    for (const lab of this.catalog.labs) {
      for (const m of lab.models) {
        ids.add(m.id);
        ids.add(this.resolveModelIdAlias(m.id));
      }
    }
    return ids;
  }

  private pruneRedundantCustomModels(): void {
    if (!this.activeVault?.modelOverrides?.customModels?.length || !this.catalog?.labs) return;
    const catalogIds = this.getCatalogModelIdSet();
    const filtered = this.activeVault.modelOverrides.customModels.filter((c) => {
      const id = c?.model?.id || '';
      if (!id) return false;
      const aliased = this.resolveModelIdAlias(id);
      return !catalogIds.has(id) && !catalogIds.has(aliased);
    });
    if (filtered.length !== this.activeVault.modelOverrides.customModels.length) {
      this.activeVault.modelOverrides.customModels = filtered;
    }
  }

  public listCatalogModels(): RegistryModel[] {
    if (!this.catalog) {
      void this.fetchGlobalCatalog().catch(() => {});
      return [];
    }
    const results: RegistryModel[] = [];
    const seen = new Set<string>();
    for (const lab of this.catalog.labs) {
      for (const model of lab.models) {
        if (!model.enabled || seen.has(model.id)) continue;
        seen.add(model.id);
        results.push({
          id: model.id,
          label: `${lab.name} — ${model.label}`,
          provider: lab.id,
          labId: lab.id,
          labName: lab.name,
          protocol: lab.protocol,
          tier: model.tier,
          enabled: model.enabled,
          capabilities: model.capabilities,
        });
      }
    }
    return results;
  }

  public listAllModels(): RegistryModel[] {
    const selectedIds = new Set(this.getSelectedModelIds());
    if (selectedIds.size === 0) return [];

    const results: RegistryModel[] = [];
    const seenIds = new Set<string>();

    if (!this.catalog) {
      void this.fetchGlobalCatalog().catch(() => {});
    } else {
      for (const lab of this.catalog.labs) {
        for (const model of lab.models) {
          const canonical = this.resolveModelIdAlias(model.id);
          if (
            !model.enabled ||
            seenIds.has(model.id) ||
            (!selectedIds.has(model.id) && !selectedIds.has(canonical))
          ) {
            continue;
          }
          seenIds.add(model.id);
          results.push({
            id: model.id,
            label: `${lab.name} — ${model.label}`,
            provider: lab.id,
            labId: lab.id,
            labName: lab.name,
            protocol: lab.protocol,
            tier: model.tier,
            enabled: model.enabled,
            capabilities: model.capabilities,
          });
        }
      }
    }

    const overrides = this.getModelOverrides();
    const catalogIds = this.getCatalogModelIdSet();
    for (const custom of overrides.customModels) {
      const canonical = this.resolveModelIdAlias(custom.model.id);
      if (
        !custom.model.enabled ||
        seenIds.has(custom.model.id) ||
        catalogIds.has(custom.model.id) ||
        catalogIds.has(canonical) ||
        (!selectedIds.has(custom.model.id) && !selectedIds.has(canonical))
      ) {
        continue;
      }
      seenIds.add(custom.model.id);
      results.push({
        id: custom.model.id,
        label: `${custom.labName} — ${custom.model.label}`,
        provider: custom.labId,
        labId: custom.labId,
        labName: custom.labName,
        protocol: custom.protocol,
        tier: custom.model.tier,
        enabled: custom.model.enabled,
        capabilities: custom.model.capabilities,
      });
    }

    return results;
  }

  public hasProviderKey(providerId: string): boolean {
    return Boolean(this.getProviderKey(providerId));
  }

  public getUnkeyedSelectedModels(): RegistryModel[] {
    return this.listAllModels().filter(
      (m) => m.protocol !== 'local' && !this.hasProviderKey(m.labId || m.provider)
    );
  }

  public getUnusedVaultKeyProviders(): string[] {
    if (!this.activeVault) return [];
    const selected = this.listAllModels();
    const configured = this.getConfiguredLabIds();
    return configured.filter(
      (labId) => !selected.some((m) => this.providerKeysMatch(m.labId || m.provider, labId))
    );
  }

  public isModelRunnable(modelId: string): ModelRunnabilityCheck {
    if (!modelId) {
      return { ok: false, reason: 'not_found', message: 'No model selected for this stage.' };
    }
    const selected = this.listAllModels();
    const canonical = this.resolveModelIdAlias(modelId);
    const model = selected.find((m) => m.id === modelId || m.id === canonical);
    if (!model) {
      return {
        ok: false,
        reason: 'not_selected',
        message: `Model "${modelId}" is not in this workspace's selected roster.`,
      };
    }
    if (model.protocol === 'local') {
      return { ok: true, labId: model.labId, labName: model.labName };
    }
    if (!this.isVaultUnlocked()) {
      return {
        ok: false,
        reason: 'vault_locked',
        labId: model.labId,
        labName: model.labName,
        message: 'Unlock your Key Vault to run cloud models.',
      };
    }
    if (!this.hasProviderKey(model.labId || model.provider)) {
      return {
        ok: false,
        reason: 'missing_key',
        labId: model.labId,
        labName: model.labName,
        message: `Missing API key for ${model.labName}. Add it in the API Keys tab.`,
      };
    }
    return { ok: true, labId: model.labId, labName: model.labName };
  }

  public getEnabledModelsForStage(
    capability?: ModelCapability
  ): Array<{ labId: string; labName: string; model: ModelSpec }> {
    const selected = this.listAllModels();
    const results: Array<{ labId: string; labName: string; model: ModelSpec }> = [];

    const matchesCap = (caps: string[]): boolean => {
      if (!capability) return true;
      if (capability === 'translation') {
        return caps.includes('translation') || caps.includes('chat') || caps.includes('reasoning');
      }
      if (capability === 'transcription') {
        return caps.includes('transcription') || caps.includes('audio');
      }
      return caps.includes(capability);
    };

    for (const m of selected) {
      if (!matchesCap(m.capabilities as string[])) continue;
      if (m.protocol !== 'local') {
        if (!this.isVaultUnlocked() || !this.hasProviderKey(m.labId || m.provider)) {
          continue;
        }
      }
      results.push({
        labId: m.labId,
        labName: m.labName,
        model: {
          id: m.id,
          label: m.label.replace(`${m.labName} — `, ''),
          tier: m.tier,
          enabled: m.enabled,
          capabilities: m.capabilities,
        },
      });
    }

    if (capability === 'translation') {
      results.sort((a, b) => {
        const aDed = (a.model.capabilities as string[]).includes('translation') ? 0 : 1;
        const bDed = (b.model.capabilities as string[]).includes('translation') ? 0 : 1;
        return aDed - bDed;
      });
    }

    return results;
  }

  private resolveModelIdAlias(modelId: string): string {
    const map: Record<string, string> = {
      'subq-savant': 'subq-savant-1.4',
      'subq-snap-1.2': 'subq-snap-1.3',
      'gemini-4-argon': 'gemini-4-carbon',
      saaras: 'saaras:v4',
      saarika: 'saaras:v4',
    };
    return map[(modelId || '').trim().toLowerCase()] || modelId;
  }

  public getModel(modelId: string): RegistryModel | undefined {
    if (!modelId) return undefined;
    const aliased = this.resolveModelIdAlias(modelId);
    const selected = this.listAllModels();
    const inSelected = selected.find((m) => m.id === modelId || m.id === aliased);
    if (inSelected) return inSelected;
    const allCatalog = this.listCatalogModels();
    return allCatalog.find((m) => m.id === modelId || m.id === aliased);
  }

  public getFunctionModels(_appId?: string, stageId?: string): RegistryModel[] {
    const selected = this.listAllModels();
    const runnable = selected.filter(
      (m) =>
        m.protocol === 'local' ||
        (this.isVaultUnlocked() && this.hasProviderKey(m.labId || m.provider))
    );
    if (!stageId) return runnable;

    const normalized = stageId.toLowerCase();
    const stageKey =
      normalized.includes('shruti') || normalized.includes('01')
        ? 'shruti'
        : normalized.includes('smaran') || normalized.includes('02')
        ? 'smaran'
        : normalized.includes('mannan') || normalized.includes('manan') || normalized.includes('03')
        ? 'mannan'
        : normalized.includes('manthan')
        ? 'manthan'
        : normalized.includes('translation') || normalized.includes('04')
        ? 'translation'
        : '';

    const sa = this.getStageAssignments();
    const rawAssignedId =
      stageKey === 'mannan'
        ? sa.mannan?.modelId || sa['03_mannan']?.modelId || sa.manan?.modelId || sa.manthan?.modelId || ''
        : stageKey === 'manthan'
        ? sa.manthan?.modelId || sa.mannan?.modelId || sa['03_mannan']?.modelId || ''
        : stageKey === 'shruti'
        ? sa.shruti?.modelId || sa['01_shruti']?.modelId || ''
        : stageKey === 'smaran'
        ? sa.smaran?.modelId || sa['02_smaran']?.modelId || ''
        : stageKey === 'translation'
        ? sa.translation?.modelId || sa['04_translation']?.modelId || ''
        : '';
    const assignedModelId = rawAssignedId ? this.resolveModelIdAlias(rawAssignedId) : '';

    let filtered: RegistryModel[];
    if (stageKey === 'shruti') {
      filtered = runnable.filter(
        (m) =>
          (m.capabilities.includes('transcription') || m.capabilities.includes('audio')) &&
          !this.providerKeysMatch(m.labId || m.provider, 'openrouter') &&
          !m.id.toLowerCase().startsWith('openrouter/')
      );
    } else if (stageKey === 'translation') {
      const dedicated = runnable.filter((m) => m.capabilities.includes('translation'));
      const chatFallback = runnable.filter(
        (m) =>
          !m.capabilities.includes('translation') &&
          (m.capabilities.includes('chat') || m.capabilities.includes('reasoning'))
      );
      filtered = [...dedicated, ...chatFallback];
    } else {
      filtered = runnable.filter(
        (m) => m.capabilities.includes('chat') || m.capabilities.includes('reasoning')
      );
    }

    const list = [...filtered];
    if (assignedModelId) {
      const idx = list.findIndex((m) => m.id === assignedModelId || m.id === rawAssignedId);
      if (idx > 0) {
        const [preferred] = list.splice(idx, 1);
        list.unshift(preferred);
      }
    }
    return list;
  }

  private canonicalizeProviderAlias(id: string): string {
    const lower = (id || '').toLowerCase().trim();
    if (lower === 'gemini' || lower === 'google-ai' || lower === 'google-gemini') return 'google';
    if (lower === 'sarvam-ai') return 'sarvam';
    if (lower === 'subq-ai') return 'subq';
    if (lower === 'z.ai' || lower === 'zhipu') return 'zai';
    if (lower === 'open-router' || lower === 'openrouter-ai') return 'openrouter';
    return lower;
  }

  private providerKeysMatch(a: string, b: string): boolean {
    const ca = this.canonicalizeProviderAlias(a);
    const cb = this.canonicalizeProviderAlias(b);
    if (!ca || !cb) return false;
    return (
      ca === cb ||
      (ca.length >= 3 && cb.includes(ca)) ||
      (cb.length >= 3 && ca.includes(cb))
    );
  }

  public getProviderKey(providerId: string): string {
    if (!this.activeVault || !providerId) return '';
    const direct = this.activeVault.labKeys[providerId]?.apiKey;
    if (direct) return direct;

    const normalized = this.canonicalizeProviderAlias(providerId);
    for (const [labId, entry] of Object.entries(this.activeVault.labKeys)) {
      if (!entry?.apiKey) continue;
      if (
        this.providerKeysMatch(labId, normalized) ||
        entry.customProtocol?.toLowerCase().includes(normalized)
      ) {
        return entry.apiKey;
      }
    }
    return '';
  }

  public getMaskedLabKeys(): Record<string, { masked: string; updatedAt: string }> {
    if (!this.activeVault) return {};
    const out: Record<string, { masked: string; updatedAt: string }> = {};
    for (const [labId, entry] of Object.entries(this.activeVault.labKeys)) {
      const k = entry.apiKey || '';
      const masked = k.length > 6 ? `${'•'.repeat(8)}${k.slice(-4)}` : k ? '••••••' : '';
      out[labId] = { masked, updatedAt: entry.updatedAt };
    }
    return out;
  }

  // --- 2. ECOSYSTEM KEY VAULT (OWNER: MY VAULT) ---

  public getRole(): VaultRole {
    return this.activeRole;
  }

  public isVaultUnlocked(): boolean {
    return this.activeVault !== null;
  }

  public createNewOwnerVault(passphrase: string, vaultId?: string): KeyVaultPayload {
    const email = this.auth?.getSession()?.email || 'local@device';
    this.activePassphrase = passphrase;
    this.activeRole = 'owner';
    this.activeVaultId = vaultId || `vlt_${Date.now()}`;
    this.activeVault = {
      version: '2.0',
      ownerEmail: email,
      updatedAt: new Date().toISOString(),
      labKeys: {},
      issuedInvites: [],
      wallets: {},
      walletLedger: [],
    };
    return this.activeVault;
  }

  public setLabApiKey(entry: Omit<LabKeyEntry, 'updatedAt'>): void {
    if (this.activeRole !== 'owner' || !this.activeVault) {
      throw new Error('Only the vault owner can modify API keys.');
    }
    this.activeVault.labKeys[entry.labId] = {
      ...entry,
      apiKey: (entry.apiKey || '').trim(),
      updatedAt: new Date().toISOString(),
    };
    this.activeVault.updatedAt = new Date().toISOString();
  }

  public getConfiguredLabIds(): string[] {
    if (!this.activeVault) return [];
    return Object.keys(this.activeVault.labKeys).filter((id) =>
      Boolean(this.activeVault?.labKeys[id]?.apiKey)
    );
  }

  public async saveOwnerVault(
    provider?: StorageProvider,
    suggestedFileName?: string,
    folderName?: string,
    folderId?: string
  ): Promise<string | undefined> {
    if (this.activeRole !== 'owner' || !this.activeVault || !this.activePassphrase) {
      throw new Error('Unlock your Key Vault before saving.');
    }
    const storage = this.requireStorage();
    const currentCfg = this.getKeyVaultStorageConfig(this.activeVaultId || undefined);

    const resolvedProvider =
      provider || currentCfg.provider || this.auth?.getDefaultStorageProvider() || 'local';
    const resolvedFolder = this.normalizeLeafFolderName(
      folderName ?? currentCfg.folderName ?? DESIGNATED_VAULT_FOLDER
    );
    const folderChanged =
      Boolean(folderName) &&
      Boolean(currentCfg.folderName) &&
      folderName!.trim().toLowerCase() !== currentCfg.folderName.trim().toLowerCase();
    const resolvedFolderId =
      folderId !== undefined ? folderId : folderChanged ? undefined : currentCfg.folderId;
    const resolvedFileName = (suggestedFileName || currentCfg.fileName || 'my-key-vault').trim();

    this.activeVault.keyVaultStorage = {
      provider: resolvedProvider,
      folderName: resolvedFolder,
      folderId: resolvedFolderId,
      fileId: currentCfg.fileId,
      fileName: resolvedFileName,
    };

    const payloadToEncrypt: ExtendedKeyVaultPayload = {
      version: '2.0',
      ownerEmail: this.activeVault.ownerEmail,
      updatedAt: new Date().toISOString(),
      labKeys: this.activeVault.labKeys,
      issuedInvites: this.activeVault.issuedInvites,
      standaloneModelKeys: this.activeVault.standaloneModelKeys,
      keyVaultStorage: this.activeVault.keyVaultStorage,
      wallets: this.activeVault.wallets || {},
      walletLedger: (this.activeVault.walletLedger || []).slice(0, this.MAX_LEDGER_ENTRIES),
    };

    const envelope = await encryptEnvelope(payloadToEncrypt, this.activePassphrase, 'yantra-vault');
    const saved = await storage.saveVaultOrFile(
      JSON.stringify(envelope, null, 2),
      'yantra-vault',
      {
        purpose: 'key-vault',
        preferredProvider: resolvedProvider,
        folderId: resolvedFolderId,
        folderName: resolvedFolder,
        suggestedFileName: resolvedFileName,
      }
    );

    const finalFolderId = saved.folderId || resolvedFolderId;
    const finalFileId = saved.fileId || currentCfg.fileId;
    this.activeVault.keyVaultStorage.folderId = finalFolderId;
    this.activeVault.keyVaultStorage.fileId = finalFileId;
    if (saved.shareUrl) this.activeVaultUrl = saved.shareUrl;

    const desc = this.saveVaultDescriptor({
      id: this.activeVaultId || undefined,
      name: `${resolvedFileName} (${resolvedProvider} / ${resolvedFolder})`,
      role: 'owner',
      storageProvider: resolvedProvider,
      folderName: resolvedFolder,
      folderId: finalFolderId,
      fileId: finalFileId,
      fileName: resolvedFileName,
      shareUrl: saved.shareUrl || this.activeVaultUrl || undefined,
    });
    this.activeVaultId = desc.id;

    // Persist last-used vault separately for the storage's auth provider (Google vs. Microsoft)
    const storageAuthProv = this.getAuthProviderForStorage(resolvedProvider);
    this.setActiveVaultDescriptorId(desc.id, storageAuthProv);
    const currentAuthProv = this.getCurrentAuthProvider();
    if (currentAuthProv !== storageAuthProv && resolvedProvider === 'local') {
      this.setLastVaultIdForProvider(desc.id, currentAuthProv);
    }

    void this.pushWorkspacesToCloud().catch(() => {});

    return saved.shareUrl;
  }

  public async unlockOwnerVault(
    passphrase: string,
    provider?: StorageProvider,
    vaultId?: string,
    suggestedFileName?: string,
    folderName?: string,
    folderId?: string
  ): Promise<void> {
    const storage = this.requireStorage();
    const existingDesc = vaultId
      ? this.listVaultDescriptors().find((d) => d.id === vaultId)
      : this.getActiveVaultDescriptor();

    const authProv = this.getCurrentAuthProvider();
    const fallbackCloudProvider: StorageProvider =
      authProv === 'google'
        ? 'google-drive'
        : authProv === 'microsoft'
        ? 'onedrive'
        : this.auth?.getDefaultStorageProvider() || 'local';
    const resolvedProvider =
      provider || existingDesc?.storageProvider || fallbackCloudProvider;
    let resolvedFolder: string | undefined = this.normalizeLeafFolderName(
      folderName ?? existingDesc?.folderName ?? DESIGNATED_VAULT_FOLDER
    );
    const folderChanged =
      Boolean(folderName) &&
      Boolean(existingDesc?.folderName) &&
      this.normalizeLeafFolderName(folderName).toLowerCase() !==
        this.normalizeLeafFolderName(existingDesc?.folderName).toLowerCase();
    let resolvedFolderId =
      folderId !== undefined ? folderId : folderChanged ? undefined : existingDesc?.folderId;
    let resolvedFileName = (suggestedFileName || existingDesc?.fileName || 'my-key-vault')
      .trim()
      .replace(/\.yantra-vault$/i, '');

    let picked;
    try {
      picked = await storage.openVaultOrFile({
        purpose: 'key-vault',
        preferredProvider: resolvedProvider,
        folderId: resolvedFolderId,
        folderName: resolvedFolder,
        acceptFormats: ['yantra-vault'],
        suggestedFileName: resolvedFileName,
      });
    } catch (directErr) {
      if (resolvedProvider === 'local') throw directErr;
      // Self-healing fallback: locate the .yantra-vault in the designated folder (or anywhere in cloud drive)
      const cloudFiles = await storage.listVaultFilesInCloud(resolvedProvider).catch(() => []);
      if (cloudFiles.length === 0) throw directErr;
      const designatedLow = DESIGNATED_VAULT_FOLDER.toLowerCase();
      const targetNameLow = resolvedFileName.toLowerCase();
      const matched =
        cloudFiles.find(
          (f) =>
            this.normalizeLeafFolderName(f.folderName).toLowerCase() === designatedLow &&
            f.name.replace(/\.yantra-vault$/i, '').toLowerCase() === targetNameLow
        ) ||
        cloudFiles.find(
          (f) => this.normalizeLeafFolderName(f.folderName).toLowerCase() === designatedLow
        ) ||
        cloudFiles.find(
          (f) => f.name.replace(/\.yantra-vault$/i, '').toLowerCase() === targetNameLow
        ) ||
        cloudFiles[0];

      resolvedFolder = this.normalizeLeafFolderName(matched.folderName);
      resolvedFolderId = matched.folderId;
      resolvedFileName = matched.name.replace(/\.yantra-vault$/i, '') || resolvedFileName;

      picked = await storage.openVaultOrFile({
        purpose: 'key-vault',
        preferredProvider: resolvedProvider,
        folderId: resolvedFolderId,
        folderName: resolvedFolder,
        acceptFormats: ['yantra-vault'],
        suggestedFileName: resolvedFileName,
      });
    }
    if (!picked.contentText) throw new Error('Selected vault file is empty.');
    const envelope = JSON.parse(picked.contentText) as EncryptedEnvelope;
    const decrypted = await decryptEnvelope<ExtendedKeyVaultPayload>(envelope, passphrase);

    const finalFolderName = resolvedFolder || decrypted.keyVaultStorage?.folderName || 'YantraVault';
    const finalFolderId = picked.folderId || resolvedFolderId || decrypted.keyVaultStorage?.folderId;
    const finalFileId = picked.fileId || existingDesc?.fileId || decrypted.keyVaultStorage?.fileId;
    const finalFileName =
      picked.name.replace(/\.yantra-vault$/i, '') || resolvedFileName || 'my-key-vault';

    decrypted.keyVaultStorage = {
      provider: resolvedProvider,
      folderName: finalFolderName,
      folderId: finalFolderId,
      fileId: finalFileId,
      fileName: finalFileName,
    };

    this.activeVault = decrypted;
    this.activePassphrase = passphrase;
    this.activeRole = 'owner';
    if (picked.shareUrl) this.activeVaultUrl = picked.shareUrl;

    const desc = this.saveVaultDescriptor({
      id: vaultId || existingDesc?.id || undefined,
      name: `${finalFileName} (${resolvedProvider} / ${finalFolderName})`,
      role: 'owner',
      storageProvider: resolvedProvider,
      folderName: finalFolderName,
      folderId: finalFolderId,
      fileId: finalFileId,
      fileName: finalFileName,
      shareUrl: picked.shareUrl || existingDesc?.shareUrl,
    });
    this.activeVaultId = desc.id;

    // Persist last-used vault separately for the storage's auth provider (Google vs. Microsoft)
    const storageAuthProv = this.getAuthProviderForStorage(resolvedProvider);
    this.setActiveVaultDescriptorId(desc.id, storageAuthProv);
    const currentAuthProv = this.getCurrentAuthProvider();
    if (currentAuthProv !== storageAuthProv && resolvedProvider === 'local') {
      this.setLastVaultIdForProvider(desc.id, currentAuthProv);
    }

    this.pruneRedundantCustomModels();
    this.migrateLegacyVaultConfigToWorkspaceIfNeeded();
    void this.pushWorkspacesToCloud().catch(() => {});
    if (this.hasProviderKey('openrouter')) {
      void this.refreshOpenRouterWallet('openrouter').catch(() => {});
    }
    this.emitWalletUpdated();
  }

  // --- 2D. ENCRYPTED PROVIDER WALLETS & RUNNING CREDIT LEDGER ---

  private emitWalletUpdated(): void {
    if (typeof window !== 'undefined') {
      try {
        window.dispatchEvent(new CustomEvent('yantra:wallet-updated'));
      } catch {
        // ignore
      }
    }
  }

  private resolveWalletKey(labId: string): string {
    const clean = (labId || '').trim();
    if (!clean) return 'unknown';
    const wallets = this.activeVault?.wallets || {};
    if (wallets[clean]) return clean;
    for (const existingKey of Object.keys(wallets)) {
      if (this.providerKeysMatch(existingKey, clean)) return existingKey;
    }
    const labKeys = this.activeVault?.labKeys || {};
    for (const keyLab of Object.keys(labKeys)) {
      if (this.providerKeysMatch(keyLab, clean)) return keyLab;
    }
    return clean;
  }

  private scheduleCloudWalletPersist(): void {
    if (this.activeRole !== 'owner' || !this.activeVault || !this.activePassphrase) return;
    const cfg = this.getKeyVaultStorageConfig(this.activeVaultId || undefined);
    // Only auto-sync silently to cloud drives (Google Drive / OneDrive). Never pop a local download dialog!
    if (cfg.provider !== 'google-drive' && cfg.provider !== 'onedrive') return;
    if (this.walletSyncTimer !== null) {
      clearTimeout(this.walletSyncTimer);
    }
    this.walletSyncTimer = setTimeout(() => {
      this.walletSyncTimer = null;
      void this.saveOwnerVault(cfg.provider, cfg.fileName, cfg.folderName, cfg.folderId).catch(() => {});
    }, 1500);
  }

  public getProviderWallets(): Record<string, ProviderWalletState> {
    if (!this.activeVault?.wallets) return {};
    return { ...this.activeVault.wallets };
  }

  public getProviderWallet(labId: string): ProviderWalletState | undefined {
    if (!this.activeVault?.wallets || !labId) return undefined;
    const key = this.resolveWalletKey(labId);
    return this.activeVault.wallets[key];
  }

  public setProviderWalletBudget(
    labId: string,
    opts: {
      currency?: WalletCurrency;
      startingBalance: number;
      label?: string;
      usdPerUnit?: number;
      resetPolicy?: 'prepaid' | 'monthly_reset';
    }
  ): ProviderWalletState {
    if (this.activeRole !== 'owner' || !this.activeVault) {
      throw new Error('Unlock your owner Key Vault to set a provider wallet balance.');
    }
    if (!this.activeVault.wallets) this.activeVault.wallets = {};
    const key = this.resolveWalletKey(labId);
    const existing = this.activeVault.wallets[key];
    const currency: WalletCurrency =
      opts.currency || (this.providerKeysMatch(key, 'sarvam') ? 'INR' : 'USD');
    const cleanBalance = Math.max(0, Number(opts.startingBalance) || 0);
    const cleanUsdPerUnit =
      typeof opts.usdPerUnit === 'number' && Number.isFinite(opts.usdPerUnit) && opts.usdPerUnit > 0
        ? opts.usdPerUnit
        : existing?.usdPerUnit;

    let remainingUsd: number | undefined;
    if (currency === 'USD') {
      remainingUsd = Number(cleanBalance.toFixed(6));
    } else if (currency === 'INR') {
      remainingUsd = Number((cleanBalance / this.INR_PER_USD).toFixed(6));
    } else if (cleanUsdPerUnit) {
      remainingUsd = Number((cleanBalance * cleanUsdPerUnit).toFixed(6));
    }
    const now = new Date().toISOString();

    const updated: ProviderWalletState = {
      labId: key,
      label: opts.label || existing?.label || key,
      currency,
      mode: 'self_tracked',
      startingBalance: cleanBalance,
      remainingInCurrency: Number(cleanBalance.toFixed(4)),
      remainingUsd,
      usdPerUnit: currency === 'CREDITS' || currency === 'MINUTES' ? cleanUsdPerUnit : undefined,
      resetPolicy: opts.resetPolicy || existing?.resetPolicy || 'prepaid',
      spentTotalUsd: existing?.spentTotalUsd || 0,
      exhausted: cleanBalance <= 0,
      exhaustedReason: cleanBalance <= 0 ? 'zero_balance' : undefined,
      updatedAt: now,
    };

    this.activeVault.wallets[key] = updated;
    this.activeVault.updatedAt = now;
    this.emitWalletUpdated();
    this.scheduleCloudWalletPersist();
    return updated;
  }

  public markProviderWalletExhausted(labId: string, reason = 'http_402'): void {
    if (!this.activeVault) return;
    if (!this.activeVault.wallets) this.activeVault.wallets = {};
    const key = this.resolveWalletKey(labId);
    const existing = this.activeVault.wallets[key];
    const now = new Date().toISOString();
    this.activeVault.wallets[key] = {
      labId: key,
      label: existing?.label || key,
      currency: existing?.currency || (this.providerKeysMatch(key, 'sarvam') ? 'INR' : 'USD'),
      mode: existing?.mode || 'self_tracked',
      startingBalance: existing?.startingBalance,
      remainingUsd: 0,
      remainingInCurrency: 0,
      spentTotalUsd: existing?.spentTotalUsd || 0,
      spentTodayUsd: existing?.spentTodayUsd,
      creditLimitUsd: existing?.creditLimitUsd,
      isFreeTier: existing?.isFreeTier,
      exhausted: true,
      exhaustedReason: reason,
      lastSyncedAt: existing?.lastSyncedAt,
      updatedAt: now,
    };
    this.activeVault.updatedAt = now;
    this.emitWalletUpdated();
    this.scheduleCloudWalletPersist();
  }

  /**
   * Queries OpenRouter's live GET /api/v1/key endpoint to reconcile exact remaining credits,
   * total spend, daily spend, and free-tier status inside the encrypted vault.
   */
  public async refreshOpenRouterWallet(
    labId = 'openrouter'
  ): Promise<ProviderWalletState | null> {
    if (!this.activeVault) return null;
    const apiKey = this.getProviderKey(labId);
    if (!apiKey) return null;

    const res = await fetch('https://openrouter.ai/api/v1/key', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey.trim()}`,
      },
    });
    if (!res.ok) {
      throw new Error(`OpenRouter /api/v1/key returned HTTP ${res.status}`);
    }
    const json = (await res.json()) as {
      data?: {
        label?: string;
        limit?: number | null;
        limit_remaining?: number | null;
        limit_reset?: string | null;
        usage?: number;
        usage_daily?: number;
        is_free_tier?: boolean;
      };
    };
    const data = json?.data;
    if (!data) return null;

    if (!this.activeVault.wallets) this.activeVault.wallets = {};
    const key = this.resolveWalletKey(labId);
    const now = new Date().toISOString();
    let remainingUsd =
      typeof data.limit_remaining === 'number'
        ? Number(data.limit_remaining.toFixed(6))
        : undefined;
    let spentTotalUsd =
      typeof data.usage === 'number' ? Number(data.usage.toFixed(6)) : 0;

    // If per-key limit is uncapped, opportunistically probe /api/v1/credits (works for owner/management keys, 403 ignored for standard keys)
    if (remainingUsd === undefined) {
      try {
        const crRes = await fetch('https://openrouter.ai/api/v1/credits', {
          method: 'GET',
          headers: { Authorization: `Bearer ${apiKey.trim()}` },
        });
        if (crRes.ok) {
          const crJson = (await crRes.json()) as {
            data?: { total_credits?: number; total_usage?: number };
          };
          if (
            typeof crJson?.data?.total_credits === 'number' &&
            typeof crJson?.data?.total_usage === 'number'
          ) {
            remainingUsd = Number(
              Math.max(0, crJson.data.total_credits - crJson.data.total_usage).toFixed(6)
            );
            spentTotalUsd = Number(crJson.data.total_usage.toFixed(6));
          }
        }
      } catch {
        // ignore if /api/v1/credits is not permitted for this key
      }
    }

    const spentTodayUsd =
      typeof data.usage_daily === 'number' ? Number(data.usage_daily.toFixed(6)) : undefined;
    const isFreeTier = Boolean(data.is_free_tier);
    const exhausted =
      typeof remainingUsd === 'number' && remainingUsd <= 0 && !isFreeTier;

    const updated: ProviderWalletState = {
      labId: key,
      label:
        data.label && !/^sk-or-/i.test(data.label.trim())
          ? `OpenRouter (${data.label.trim()})`
          : 'OpenRouter',
      currency: 'USD',
      mode: 'live_api',
      remainingUsd,
      remainingInCurrency: remainingUsd,
      spentTotalUsd,
      spentTodayUsd,
      creditLimitUsd: data.limit ?? null,
      limitReset: data.limit_reset ?? null,
      isFreeTier,
      exhausted,
      exhaustedReason: exhausted ? 'openrouter_credits' : undefined,
      lastSyncedAt: now,
      updatedAt: now,
    };

    this.activeVault.wallets[key] = updated;
    this.activeVault.updatedAt = now;
    this.emitWalletUpdated();
    this.scheduleCloudWalletPersist();
    return updated;
  }

  public recordWalletLedgerEntry(
    input: Omit<WalletLedgerEntry, 'id' | 'timestamp' | 'balanceAfterUsd'> & {
      id?: string;
      timestamp?: string;
    }
  ): WalletLedgerEntry | null {
    if (!this.activeVault) return null;
    if (!this.activeVault.wallets) this.activeVault.wallets = {};
    if (!this.activeVault.walletLedger) this.activeVault.walletLedger = [];

    const now = input.timestamp || new Date().toISOString();
    const costUsd = Math.max(0, Number(input.actualCostUsd) || 0);
    const providerKey = this.resolveWalletKey(input.providerId);
    const isLocal = providerKey === 'local';

    let balanceAfterUsd: number | undefined;
    let derivedNativeUnitsSpent = input.nativeUnitsSpent;
    let derivedNativeUnit = input.nativeUnit;

    if (!isLocal) {
      const existing = this.activeVault.wallets[providerKey];
      const currency: WalletCurrency =
        existing?.currency || (this.providerKeysMatch(providerKey, 'sarvam') ? 'INR' : 'USD');
      derivedNativeUnit = derivedNativeUnit || currency;
      const nextSpent = Number(((existing?.spentTotalUsd || 0) + costUsd).toFixed(6));

      let nextRemainingUsd = existing?.remainingUsd;
      let nextRemainingInCur = existing?.remainingInCurrency;

      if (currency === 'CREDITS' || currency === 'MINUTES') {
        const unitBurn =
          typeof derivedNativeUnitsSpent === 'number' && derivedNativeUnitsSpent > 0
            ? derivedNativeUnitsSpent
            : existing?.usdPerUnit && existing.usdPerUnit > 0 && costUsd > 0
            ? Number((costUsd / existing.usdPerUnit).toFixed(4))
            : 0;
        derivedNativeUnitsSpent = unitBurn > 0 ? unitBurn : derivedNativeUnitsSpent;
        if (typeof nextRemainingInCur === 'number' && unitBurn > 0) {
          nextRemainingInCur = Math.max(0, Number((nextRemainingInCur - unitBurn).toFixed(4)));
          if (existing?.usdPerUnit && existing.usdPerUnit > 0) {
            nextRemainingUsd = Number((nextRemainingInCur * existing.usdPerUnit).toFixed(6));
          }
        }
      } else if (typeof nextRemainingUsd === 'number') {
        nextRemainingUsd = Math.max(0, Number((nextRemainingUsd - costUsd).toFixed(6)));
        nextRemainingInCur =
          currency === 'INR'
            ? Number((nextRemainingUsd * this.INR_PER_USD).toFixed(4))
            : nextRemainingUsd;
        derivedNativeUnitsSpent =
          currency === 'INR' ? Number((costUsd * this.INR_PER_USD).toFixed(4)) : costUsd;
      }

      const updatedWallet: ProviderWalletState = {
        labId: providerKey,
        label: existing?.label || providerKey,
        currency,
        mode: existing?.mode || 'spend_only',
        startingBalance: existing?.startingBalance,
        remainingUsd: nextRemainingUsd,
        remainingInCurrency: nextRemainingInCur,
        usdPerUnit: existing?.usdPerUnit,
        resetPolicy: existing?.resetPolicy,
        spentTotalUsd: nextSpent,
        spentTodayUsd:
          typeof existing?.spentTodayUsd === 'number'
            ? Number((existing.spentTodayUsd + costUsd).toFixed(6))
            : undefined,
        creditLimitUsd: existing?.creditLimitUsd,
        limitReset: existing?.limitReset,
        isFreeTier: existing?.isFreeTier,
        exhausted:
          existing?.exhausted ||
          (existing?.mode === 'self_tracked' &&
            ((typeof nextRemainingInCur === 'number' && nextRemainingInCur <= 0) ||
              (typeof nextRemainingUsd === 'number' && nextRemainingUsd <= 0))),
        exhaustedReason: existing?.exhaustedReason,
        lastSyncedAt: existing?.lastSyncedAt,
        updatedAt: now,
      };
      this.activeVault.wallets[providerKey] = updatedWallet;
      balanceAfterUsd = nextRemainingUsd;
    }

    const entry: WalletLedgerEntry = {
      id: input.id || `led_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: now,
      appId: input.appId || 'yantra-app',
      capability: input.capability,
      providerId: providerKey,
      modelId: input.modelId,
      goal: input.goal,
      strategy: input.strategy,
      predictedCostUsd: input.predictedCostUsd,
      actualCostUsd: Number(costUsd.toFixed(6)),
      inputTokens: input.inputTokens,
      outputTokens: input.outputTokens,
      durationMs: input.durationMs,
      balanceAfterUsd,
      nativeUnitsSpent: derivedNativeUnitsSpent,
      nativeUnit: derivedNativeUnit,
      note: input.note,
    };

    this.activeVault.walletLedger = [
      entry,
      ...this.activeVault.walletLedger.slice(0, this.MAX_LEDGER_ENTRIES - 1),
    ];
    this.activeVault.updatedAt = now;
    this.emitWalletUpdated();
    this.scheduleCloudWalletPersist();

    if (this.providerKeysMatch(providerKey, 'openrouter')) {
      void this.refreshOpenRouterWallet(providerKey).catch(() => {});
    }

    return entry;
  }

  public listWalletLedger(limit = 50): WalletLedgerEntry[] {
    if (!this.activeVault?.walletLedger) return [];
    return this.activeVault.walletLedger.slice(0, Math.max(1, limit));
  }

  public clearWalletLedger(): void {
    if (this.activeRole !== 'owner' || !this.activeVault) {
      throw new Error('Only the vault owner can clear the credit ledger.');
    }
    this.activeVault.walletLedger = [];
    this.activeVault.updatedAt = new Date().toISOString();
    this.emitWalletUpdated();
    this.scheduleCloudWalletPersist();
  }

  public getWalletSummary(): {
    totalRemainingUsd: number | null;
    totalSpentUsd: number;
    providerCount: number;
    ledgerCount: number;
    hasLiveBalance: boolean;
  } {
    const wallets = Object.values(this.activeVault?.wallets || {});
    const ledger = this.activeVault?.walletLedger || [];
    let hasRem = false;
    let totalRem = 0;
    let totalSpent = 0;
    let hasLive = false;

    for (const w of wallets) {
      totalSpent += w.spentTotalUsd || 0;
      if (w.mode === 'live_api') hasLive = true;
      if (typeof w.remainingUsd === 'number') {
        hasRem = true;
        totalRem += w.remainingUsd;
      }
    }

    return {
      totalRemainingUsd: hasRem ? Number(totalRem.toFixed(6)) : null,
      totalSpentUsd: Number(totalSpent.toFixed(6)),
      providerCount: wallets.length,
      ledgerCount: ledger.length,
      hasLiveBalance: hasLive,
    };
  }

  // --- 3. SHARED ACCESS INVITES & REVOCATION ---

  public listIssuedInvites(): IssuedInviteRecord[] {
    return this.activeVault?.issuedInvites || [];
  }

  public buildPullAccessRequestMessage(ownerHint?: string): string {
    const session = this.auth?.getSession();
    const requester = session ? `${session.name} (${session.email})` : 'A team/family member';
    return [
      `Hi${ownerHint ? ` ${ownerHint}` : ''},`,
      `${requester} is requesting Shared Access to your Key Vault.`,
      `Please generate an encrypted invite bundle and share your vault file as View-Only.`,
    ].join('\n');
  }

  public async generatePushInviteBundle(
    invitePasscode: string,
    overrideVaultShareUrl?: string,
    allowedLabs?: string[],
    recipientLabel = 'Shared Member'
  ): Promise<void> {
    if (this.activeRole !== 'owner' || !this.activeVault || !this.activePassphrase) {
      throw new Error('Unlock your own vault first to share access.');
    }
    const vaultUrl = overrideVaultShareUrl || this.activeVaultUrl;
    if (!vaultUrl) {
      throw new Error('Save your vault to Google Drive or OneDrive first so it has a cloud link.');
    }
    const storage = this.requireStorage();

    const invitePayload: InviteDecryptedPayload = {
      ownerEmail: this.activeVault.ownerEmail,
      vaultUrl,
      vaultPassphrase: this.activePassphrase,
      sourceCloud: this.activeVault.keyVaultStorage?.provider || this.auth?.getDefaultStorageProvider() || 'local',
      allowedLabs,
      issuedAt: new Date().toISOString(),
    };

    const envelope = await encryptEnvelope(invitePayload, invitePasscode, 'yantra-invite');
    await storage.saveVaultOrFile(JSON.stringify(envelope, null, 2), 'yantra-invite', {
      purpose: 'invite-bundle',
      preferredProvider: 'local',
      suggestedFileName: 'shared-access-invite',
    });

    const record: IssuedInviteRecord = {
      id: `inv_${Date.now()}`,
      label: recipientLabel.trim() || 'Shared Member',
      allowedLabs,
      issuedAt: invitePayload.issuedAt,
    };
    this.activeVault.issuedInvites = [record, ...(this.activeVault.issuedInvites || [])];
    this.activeVault.updatedAt = new Date().toISOString();
  }

  public async revokeAndRotatePassphrase(
    newPassphrase: string,
    provider?: StorageProvider,
    suggestedFileName?: string
  ): Promise<void> {
    if (this.activeRole !== 'owner' || !this.activeVault) {
      throw new Error('Only the vault owner can revoke invites and rotate the passphrase.');
    }
    if (!newPassphrase || newPassphrase.trim().length < 4) {
      throw new Error('Enter a new passphrase (at least 4 characters) to rotate your vault.');
    }
    this.activePassphrase = newPassphrase;
    this.activeVault.issuedInvites = [];
    this.activeVault.updatedAt = new Date().toISOString();
    const cfg = this.getKeyVaultStorageConfig(this.activeVaultId || undefined);
    await this.saveOwnerVault(
      provider || cfg.provider,
      suggestedFileName || cfg.fileName,
      cfg.folderName,
      cfg.folderId
    );
  }

  public async acceptSharedAccessInvite(
    invitePasscode: string,
    provider?: StorageProvider,
    vaultId?: string
  ): Promise<void> {
    const storage = this.requireStorage();
    const picked = await storage.openVaultOrFile({
      purpose: 'invite-bundle',
      preferredProvider: provider || 'local',
      acceptFormats: ['yantra-invite'],
      suggestedFileName: 'shared-access-invite',
    });
    if (!picked.contentText) throw new Error('Selected invite file is empty.');

    const inviteEnvelope = JSON.parse(picked.contentText) as EncryptedEnvelope;
    const invite = await decryptEnvelope<InviteDecryptedPayload>(inviteEnvelope, invitePasscode);

    const remoteRes = await this.fetchCrossCloudVault(invite.vaultUrl);
    const vaultEnvelope = (await remoteRes.json()) as EncryptedEnvelope;
    const decryptedVault = await decryptEnvelope<ExtendedKeyVaultPayload>(
      vaultEnvelope,
      invite.vaultPassphrase
    );

    if (invite.allowedLabs?.length) {
      const filtered: Record<string, LabKeyEntry> = {};
      for (const labId of invite.allowedLabs) {
        if (decryptedVault.labKeys[labId]) filtered[labId] = decryptedVault.labKeys[labId];
      }
      decryptedVault.labKeys = filtered;
    }

    this.activeVault = decryptedVault;
    this.activeRole = 'beneficiary';
    this.activePassphrase = null;
    this.activeVaultUrl = null;
    this.activeVaultId = vaultId || `shared_${Date.now()}`;
  }

  private async fetchCrossCloudVault(vaultUrl: string): Promise<Response> {
    const normalizedUrl = this.normalizeDirectDownloadUrl(vaultUrl);
    const res = await fetch(normalizedUrl, { mode: 'cors' });
    if (!res.ok) {
      throw new Error(
        'Could not reach the shared cloud vault. Confirm View-Only link sharing is enabled.'
      );
    }
    return res;
  }

  private normalizeDirectDownloadUrl(url: string): string {
    const driveMatch = url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
    if (driveMatch?.[1]) {
      return `https://drive.google.com/uc?export=download&id=${driveMatch[1]}`;
    }
    if (url.includes('1drv.ms') || url.includes('onedrive.live.com')) {
      return url.includes('?') ? `${url}&download=1` : `${url}?download=1`;
    }
    return url;
  }

  // --- 4. OPAQUE AI EXECUTION ---

  public async executeModelRequest(params: {
    labId: string;
    modelId: string;
    endpointPath: string;
    body: unknown;
  }): Promise<Response> {
    if (!this.activeVault) throw new Error('Unlock My Vault or connect Shared Access first.');
    const catalog = await this.fetchGlobalCatalog();
    const lab = catalog.labs.find((l) => l.id === params.labId);
    const apiKey = this.getProviderKey(params.labId);
    const keyEntry = this.activeVault.labKeys[params.labId];

    if (!lab || !apiKey) {
      throw new Error(`No active API key configured for ${lab?.name || params.labId}.`);
    }

    const spec = this.getProviderEndpointConfig(params.labId);
    const baseUrl = (keyEntry?.customBaseUrl || lab.baseUrl || spec?.baseUrl || '').replace(/\/$/, '');
    const protocol = keyEntry?.customProtocol || lab.protocol || spec?.protocol;
    const url = `${baseUrl}${params.endpointPath.startsWith('/') ? '' : '/'}${params.endpointPath}`;

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (spec?.authHeader) {
      const prefix = (spec.authPrefix ?? '').trim();
      headers[spec.authHeader] = prefix ? `${prefix} ${apiKey.trim()}` : apiKey.trim();
      if (protocol === 'anthropic') {
        headers['anthropic-version'] = '2023-06-01';
      }
    } else if (protocol === 'anthropic') {
      headers['x-api-key'] = apiKey.trim();
      headers['anthropic-version'] = '2023-06-01';
    } else if (protocol === 'sarvam') {
      headers['api-subscription-key'] = apiKey.trim();
    } else if (protocol === 'google-gemini') {
      headers['x-goog-api-key'] = apiKey.trim();
    } else {
      headers['Authorization'] = `Bearer ${apiKey.trim()}`;
    }

    return fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(params.body),
    });
  }

  // --- 5. CONTENT VAULT (PRIVATE DRAFT -> 1-TAP PUBLISH) ---

  public async savePrivateDraft(
    item: Omit<ContentManifestItem, 'visibility' | 'updatedAt' | 'authorEmail' | 'authorName'>,
    content: string | Blob | ArrayBuffer
  ): Promise<ContentManifestItem> {
    const storage = this.requireStorage();
    const session = this.auth?.getSession();
    const record: ContentManifestItem = {
      ...item,
      authorEmail: session?.email || 'local@device',
      authorName: session?.name || 'Local User',
      visibility: 'private-draft',
      updatedAt: new Date().toISOString(),
    };

    await storage.saveVaultOrFile(content, item.format, {
      purpose: 'content',
      suggestedFileName: `draft-${item.fileName}`,
    });

    return record;
  }

  public async publishDraftToSharedFolder(
    draft: ContentManifestItem,
    content: string | Blob | ArrayBuffer,
    sharedFolderId: string,
    targetProvider?: StorageProvider
  ): Promise<ContentManifestItem> {
    const storage = this.requireStorage();
    const publishedName = `${draft.stage}-${draft.authorName.replace(/\s+/g, '_')}-${Date.now()}.${draft.format}`;
    await storage.saveVaultOrFile(content, draft.format, {
      purpose: 'content',
      preferredProvider: targetProvider,
      folderId: sharedFolderId,
      suggestedFileName: publishedName,
    });

    return {
      ...draft,
      fileName: publishedName,
      visibility: 'shared',
      updatedAt: new Date().toISOString(),
    };
  }
}
