import {
  ApiProtocol,
  ContentManifestItem,
  EncryptedEnvelope,
  GlobalModelCatalog,
  InviteDecryptedPayload,
  IssuedInviteRecord,
  KeyVaultDescriptor,
  KeyVaultPayload,
  LabKeyEntry,
  ModelRegistryOverrides,
  ModelSpec,
  RegistryModel,
  StorageLocationConfig,
  StorageProvider,
  VaultRole,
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

export type VaultStageAssignments = Record<string, { labId: string; modelId: string }>;

type ExtendedKeyVaultPayload = KeyVaultPayload & {
  modelOverrides?: ModelRegistryOverrides;
  stageAssignments?: VaultStageAssignments;
  keyVaultStorage?: {
    provider: StorageProvider;
    folderName: string;
    fileName: string;
  };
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

// Built-in provider endpoint & auth map so catalog.json never needs hardcoded URLs
const PROVIDER_MAP: Record<string, ProviderEndpointSpec> = {
  sarvam: {
    baseUrl: 'https://api.sarvam.ai',
    protocol: 'sarvam' as ApiProtocol,
    authHeader: 'api-subscription-key',
    authPrefix: '',
  },
  google: {
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    protocol: 'google-gemini' as ApiProtocol,
    authHeader: 'x-goog-api-key',
    authPrefix: '',
  },
  gemini: {
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    protocol: 'google-gemini' as ApiProtocol,
    authHeader: 'x-goog-api-key',
    authPrefix: '',
  },
  subq: {
    baseUrl: 'https://api.subq.ai/v1',
    protocol: 'openai-compatible' as ApiProtocol,
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  openai: {
    baseUrl: 'https://api.openai.com/v1',
    protocol: 'openai-compatible' as ApiProtocol,
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  anthropic: {
    baseUrl: 'https://api.anthropic.com/v1',
    protocol: 'anthropic' as ApiProtocol,
    authHeader: 'x-api-key',
    authPrefix: '',
  },
  groq: {
    baseUrl: 'https://api.groq.com/openai/v1',
    protocol: 'openai-compatible' as ApiProtocol,
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  zai: {
    baseUrl: 'https://api.z.ai/api/paas/v4',
    protocol: 'openai-compatible' as ApiProtocol,
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  deepseek: {
    baseUrl: 'https://api.deepseek.com/v1',
    protocol: 'openai-compatible' as ApiProtocol,
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  alibaba: {
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    protocol: 'openai-compatible' as ApiProtocol,
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  mistral: {
    baseUrl: 'https://api.mistral.ai/v1',
    protocol: 'openai-compatible' as ApiProtocol,
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  moonshot: {
    baseUrl: 'https://api.moonshot.ai/v1',
    protocol: 'openai-compatible' as ApiProtocol,
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  minimax: {
    baseUrl: 'https://api.minimax.io/v1',
    protocol: 'openai-compatible' as ApiProtocol,
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  xai: {
    baseUrl: 'https://api.x.ai/v1',
    protocol: 'openai-compatible' as ApiProtocol,
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  liquid: {
    baseUrl: 'https://api.liquid.ai/openai/v1',
    protocol: 'openai-compatible' as ApiProtocol,
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  voyage: {
    baseUrl: 'https://api.voyageai.com/v1',
    protocol: 'openai-compatible' as ApiProtocol,
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
};

const STORAGE_LOCS_CACHE_KEY = 'sutra_storage_locations_v2';
const VAULT_DESCS_CACHE_KEY = 'sutra_vault_descriptors_v2';
const WORKSPACES_CACHE_KEY = 'sutra_workspaces_v2';
const ACTIVE_WORKSPACE_KEY = 'sutra_active_workspace_id_v2';
const DEFAULT_CLOUD_CACHE_FOLDER = 'saar_cache';
const CLOUD_CACHE_FILENAME = 'workspaces.json';

export interface CloudWorkspaceCachePayload {
  version: string;
  updatedAt: string;
  activeWorkspaceId: string | null;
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

  public lockVault(): void {
    this.activeVault = null;
    this.activePassphrase = null;
    this.activeVaultUrl = null;
    this.activeVaultId = null;
    this.activeRole = 'owner';
  }

  // --- 0. LOCAL METADATA CACHE (WORKSPACES, STORAGES, VAULT DESCRIPTORS) ---

  public listStorageLocations(): StorageLocationConfig[] {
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
    const record: StorageLocationConfig = {
      id: loc.id || `stor_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label: loc.label.trim() || `${loc.provider} / ${loc.folderName}`,
      provider: loc.provider,
      folderName: loc.folderName.trim() || 'YantraVault',
      folderId: loc.folderId,
      createdAt: new Date().toISOString(),
    };
    const next = [record, ...existing.filter((x) => x.id !== record.id)];
    localStorage.setItem(STORAGE_LOCS_CACHE_KEY, JSON.stringify(next));
    return record;
  }

  public listVaultDescriptors(): KeyVaultDescriptor[] {
    try {
      const raw = localStorage.getItem(VAULT_DESCS_CACHE_KEY);
      return raw ? (JSON.parse(raw) as KeyVaultDescriptor[]) : [];
    } catch {
      return [];
    }
  }

  public saveVaultDescriptor(
    desc: Omit<KeyVaultDescriptor, 'id' | 'createdAt'> & { id?: string }
  ): KeyVaultDescriptor {
    const existing = this.listVaultDescriptors();
    const record: KeyVaultDescriptor = {
      id: desc.id || `vlt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: desc.name.trim() || 'Personal Vault',
      role: desc.role,
      storageProvider: desc.storageProvider,
      fileName: desc.fileName.trim() || 'my-key-vault',
      shareUrl: desc.shareUrl,
      createdAt: new Date().toISOString(),
    };
    const next = [record, ...existing.filter((x) => x.id !== record.id)];
    localStorage.setItem(VAULT_DESCS_CACHE_KEY, JSON.stringify(next));
    return record;
  }

  public listWorkspaces(): WorkspaceConfig[] {
    try {
      const raw = localStorage.getItem(WORKSPACES_CACHE_KEY);
      return raw ? (JSON.parse(raw) as WorkspaceConfig[]) : [];
    } catch {
      return [];
    }
  }

  public saveWorkspace(
    ws: Omit<WorkspaceConfig, 'id' | 'updatedAt'> & { id?: string }
  ): WorkspaceConfig {
    const existing = this.listWorkspaces();
    const record: WorkspaceConfig = {
      id: ws.id || `ws_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: ws.name.trim() || 'Personal Workspace',
      storageId: ws.storageId,
      vaultId: ws.vaultId,
      updatedAt: new Date().toISOString(),
    };
    const next = [record, ...existing.filter((x) => x.id !== record.id)];
    localStorage.setItem(WORKSPACES_CACHE_KEY, JSON.stringify(next));
    this.setActiveWorkspace(record.id);
    return record;
  }

  public deleteWorkspace(workspaceId: string): void {
    const next = this.listWorkspaces().filter((w) => w.id !== workspaceId);
    localStorage.setItem(WORKSPACES_CACHE_KEY, JSON.stringify(next));
    if (localStorage.getItem(ACTIVE_WORKSPACE_KEY) === workspaceId) {
      localStorage.removeItem(ACTIVE_WORKSPACE_KEY);
    }
  }

  public getActiveWorkspace(): WorkspaceConfig | null {
    const activeId = localStorage.getItem(ACTIVE_WORKSPACE_KEY);
    const all = this.listWorkspaces();
    if (activeId) {
      const match = all.find((w) => w.id === activeId);
      if (match) return match;
    }
    return all[0] || null;
  }

  public setActiveWorkspace(workspaceId: string): WorkspaceConfig | null {
    const match = this.listWorkspaces().find((w) => w.id === workspaceId) || null;
    if (match) {
      this.memActiveWorkspaceId = match.id;
      if (this.shouldUseLocalStorage()) {
        localStorage.setItem(ACTIVE_WORKSPACE_KEY, match.id);
      }
      const storageLoc = this.listStorageLocations().find((s) => s.id === match.storageId);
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
    activeWorkspaceId: string | null
  ): void {
    this.memStorageLocations = storageLocations;
    this.memVaultDescriptors = vaultDescriptors;
    this.memWorkspaces = workspaces;
    this.memActiveWorkspaceId = activeWorkspaceId;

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
      } catch {
        // ignore storage errors
      }
    }
  }

  /**
   * Ensure the root cloud cache folder (default: saar_cache) exists on the signed-in cloud drive,
   * read workspaces.json, merge with any existing local cache (Phase 1 migration), and write back.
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

    await this.storage.ensureRootCloudFolder(this.cacheFolderName, cloudProvider);
    const remote = await this.storage.readJsonFromRootFolder<CloudWorkspaceCachePayload>(
      this.cacheFolderName,
      CLOUD_CACHE_FILENAME,
      cloudProvider
    );

    const localLocs = this.shouldUseLocalStorage() ? this.listStorageLocations() : this.memStorageLocations || [];
    const localDescs = this.shouldUseLocalStorage() ? this.listVaultDescriptors() : this.memVaultDescriptors || [];
    const localWs = this.shouldUseLocalStorage() ? this.listWorkspaces() : this.memWorkspaces || [];
    const localActiveId = this.shouldUseLocalStorage()
      ? localStorage.getItem(ACTIVE_WORKSPACE_KEY)
      : this.memActiveWorkspaceId;

    const remoteLocs = Array.isArray(remote?.storageLocations) ? remote.storageLocations : [];
    const remoteDescs = Array.isArray(remote?.vaultDescriptors) ? remote.vaultDescriptors : [];
    const remoteWs = Array.isArray(remote?.workspaces) ? remote.workspaces : [];

    // 1. Merge & deduplicate storage locations (by id AND by provider+folderId/folderName)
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
    localLocs.forEach(addLoc);

    // 2. Merge & deduplicate vault descriptors
    const descById = new Map<string, KeyVaultDescriptor>();
    [...remoteDescs, ...localDescs].forEach((d) => {
      if (d?.id && !descById.has(d.id)) descById.set(d.id, d);
    });

    // 3. Merge & deduplicate workspaces (by id AND by storageId + lowercase name)
    const wsById = new Map<string, WorkspaceConfig>();
    const wsKeyToId = new Map<string, string>();

    const addWs = (ws: WorkspaceConfig) => {
      if (!ws?.id) return;
      const mappedStorageId = locIdRemap.get(ws.storageId) || ws.storageId;
      const normalized: WorkspaceConfig = { ...ws, storageId: mappedStorageId };
      const semanticKey = `${mappedStorageId}::${(ws.name || '').trim().toLowerCase()}`;

      const existingIdBySemantic = wsKeyToId.get(semanticKey);
      const targetId = wsById.has(normalized.id) ? normalized.id : existingIdBySemantic;

      if (targetId) {
        const existing = wsById.get(targetId)!;
        const incomingTime = Date.parse(normalized.updatedAt || '') || 0;
        const existingTime = Date.parse(existing.updatedAt || '') || 0;
        if (incomingTime > existingTime) {
          wsById.set(targetId, { ...normalized, id: targetId });
        }
      } else {
        wsById.set(normalized.id, normalized);
        wsKeyToId.set(semanticKey, normalized.id);
      }
    };

    remoteWs.forEach(addWs);
    localWs.forEach(addWs);

    const mergedLocs = Array.from(locById.values());
    const mergedDescs = Array.from(descById.values());
    const mergedWs = Array.from(wsById.values());
    const mergedActiveId =
      (remote?.activeWorkspaceId && wsById.has(remote.activeWorkspaceId)
        ? remote.activeWorkspaceId
        : null) ||
      (localActiveId && wsById.has(localActiveId) ? localActiveId : null) ||
      mergedWs[0]?.id ||
      null;

    this.writeMetadataCache(mergedLocs, mergedDescs, mergedWs, mergedActiveId);

    const payload: CloudWorkspaceCachePayload = {
      version: '1.0',
      updatedAt: new Date().toISOString(),
      activeWorkspaceId: mergedActiveId,
      storageLocations: mergedLocs,
      vaultDescriptors: mergedDescs,
      workspaces: mergedWs,
    };

    const remoteSignature = remote
      ? JSON.stringify({
          activeWorkspaceId: remote.activeWorkspaceId || null,
          storageLocations: remote.storageLocations || [],
          vaultDescriptors: remote.vaultDescriptors || [],
          workspaces: remote.workspaces || [],
        })
      : '';
    const mergedSignature = JSON.stringify({
      activeWorkspaceId: mergedActiveId,
      storageLocations: mergedLocs,
      vaultDescriptors: mergedDescs,
      workspaces: mergedWs,
    });

    if (!remote || remoteSignature !== mergedSignature) {
      try {
        await this.storage.writeJsonToRootFolder(
          this.cacheFolderName,
          CLOUD_CACHE_FILENAME,
          payload,
          cloudProvider
        );
      } catch {
        // keep merged state even if cloud write fails transiently
      }
    }

    return { workspaces: mergedWs, synced: true, provider: cloudProvider };
  }

  /** Push the current workspace & storage location metadata to saar_cache/workspaces.json. */
  public async pushWorkspacesToCloud(): Promise<boolean> {
    const cloudProvider = this.getActiveCloudStorageProvider();
    if (!cloudProvider || !this.storage) return false;

    const payload: CloudWorkspaceCachePayload = {
      version: '1.0',
      updatedAt: new Date().toISOString(),
      activeWorkspaceId: this.getActiveWorkspace()?.id || null,
      storageLocations: this.listStorageLocations(),
      vaultDescriptors: this.listVaultDescriptors(),
      workspaces: this.listWorkspaces(),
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

  public getKeyVaultStorageConfig(): {
    provider: StorageProvider;
    folderName: string;
    fileName: string;
  } {
    if (this.activeVault?.keyVaultStorage) {
      return this.activeVault.keyVaultStorage;
    }
    const activeWs = this.getActiveWorkspace();
    const loc = activeWs
      ? this.listStorageLocations().find((s) => s.id === activeWs.storageId)
      : undefined;
    return {
      provider: loc?.provider || this.auth?.getDefaultStorageProvider() || 'local',
      folderName: loc?.folderName || 'YantraVault',
      fileName: 'my-key-vault',
    };
  }

  // --- 1. GLOBAL MODEL REGISTRY, PROVIDER MAP & VAULT-SCOPED OVERRIDES ---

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

  private saveModelOverrides(overrides: ModelRegistryOverrides): void {
    if (this.activeRole !== 'owner' || !this.activeVault) {
      throw new Error('Only the Key Vault owner can modify Model Registry settings.');
    }
    this.activeVault.modelOverrides = overrides;
    this.activeVault.updatedAt = new Date().toISOString();
  }

  public toggleModelEnabled(modelId: string, enabled: boolean): void {
    const overrides = this.getModelOverrides();
    const set = new Set(overrides.disabledModelIds);
    if (enabled) {
      set.delete(modelId);
    } else {
      set.add(modelId);
    }
    this.saveModelOverrides({ ...overrides, disabledModelIds: Array.from(set) });
  }

  public addCustomModel(entry: {
    labId: string;
    labName: string;
    baseUrl: string;
    protocol: ApiProtocol;
    model: ModelSpec;
  }): void {
    const overrides = this.getModelOverrides();
    const filtered = overrides.customModels.filter((c) => c.model.id !== entry.model.id);
    this.saveModelOverrides({
      ...overrides,
      customModels: [...filtered, entry],
    });
  }

  public getStageAssignments(): VaultStageAssignments {
    return { ...(this.activeVault?.stageAssignments || {}) };
  }

  public setStageAssignments(assignments: VaultStageAssignments): void {
    if (this.activeRole !== 'owner' || !this.activeVault) {
      throw new Error('Only the Key Vault owner can modify process-to-model mappings.');
    }
    this.activeVault.stageAssignments = { ...assignments };
    this.activeVault.updatedAt = new Date().toISOString();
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
    const protocol =
      rawProtocol ||
      builtIn?.protocol ||
      (baseUrl.toLowerCase().includes('generativelanguage.googleapis.com')
        ? ('google-gemini' as ApiProtocol)
        : baseUrl.toLowerCase().includes('sarvam.ai')
        ? ('sarvam' as ApiProtocol)
        : baseUrl.toLowerCase().includes('anthropic.com')
        ? ('anthropic' as ApiProtocol)
        : ('openai-compatible' as ApiProtocol));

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
                capabilities: caps as ModelSpec['capabilities'],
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
              ) as ModelSpec['capabilities'],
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
      return this.catalog;
    }

    this.catalog = raw as GlobalModelCatalog;
    this.pruneRedundantCustomModels();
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

  public getEnabledModelsForStage(
    capability?: 'chat' | 'audio' | 'transcription' | 'vision' | 'reasoning' | 'translation'
  ): Array<{ labId: string; labName: string; model: ModelSpec }> {
    const overrides = this.getModelOverrides();
    const disabled = new Set(overrides.disabledModelIds);
    const results: Array<{ labId: string; labName: string; model: ModelSpec }> = [];
    const seenIds = new Set<string>();

    const matchesCap = (caps: string[]): boolean => {
      if (!capability) return true;
      if (capability === 'translation') {
        return caps.includes('translation') || caps.includes('chat') || caps.includes('reasoning');
      }
      return caps.includes(capability);
    };

    if (!this.catalog) {
      void this.fetchGlobalCatalog().catch(() => {});
    } else {
      for (const lab of this.catalog.labs) {
        const hasKey = this.activeVault ? Boolean(this.getProviderKey(lab.id)) : true;
        if (!hasKey && lab.protocol !== 'local') continue;

        for (const model of lab.models) {
          if (!model.enabled || disabled.has(model.id) || seenIds.has(model.id)) continue;
          if (!matchesCap(model.capabilities as string[])) continue;
          seenIds.add(model.id);
          results.push({ labId: lab.id, labName: lab.name, model });
        }
      }
    }

    const catalogIds = this.getCatalogModelIdSet();
    for (const custom of overrides.customModels) {
      const aliasedId = this.resolveModelIdAlias(custom.model.id);
      if (
        !custom.model.enabled ||
        disabled.has(custom.model.id) ||
        disabled.has(aliasedId) ||
        seenIds.has(custom.model.id) ||
        seenIds.has(aliasedId) ||
        catalogIds.has(custom.model.id) ||
        catalogIds.has(aliasedId)
      ) {
        continue;
      }
      if (!matchesCap(custom.model.capabilities as string[])) continue;
      seenIds.add(custom.model.id);
      results.push({ labId: custom.labId, labName: custom.labName, model: custom.model });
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

  public listAllModels(): RegistryModel[] {
    const overrides = this.getModelOverrides();
    const disabled = new Set(overrides.disabledModelIds);
    const results: RegistryModel[] = [];
    const seenIds = new Set<string>();
    const catalogIds = this.getCatalogModelIdSet();

    if (!this.catalog) {
      void this.fetchGlobalCatalog().catch(() => {});
    } else {
      for (const lab of this.catalog.labs) {
        for (const model of lab.models) {
          if (!model.enabled || disabled.has(model.id) || seenIds.has(model.id)) continue;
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

    for (const custom of overrides.customModels) {
      const aliasedId = this.resolveModelIdAlias(custom.model.id);
      if (
        !custom.model.enabled ||
        disabled.has(custom.model.id) ||
        disabled.has(aliasedId) ||
        seenIds.has(custom.model.id) ||
        seenIds.has(aliasedId) ||
        catalogIds.has(custom.model.id) ||
        catalogIds.has(aliasedId)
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
    const all = this.listAllModels();
    const direct = all.find((m) => m.id === modelId);
    if (direct) return direct;
    const aliased = this.resolveModelIdAlias(modelId);
    return all.find((m) => m.id === aliased);
  }

  public getFunctionModels(_appId?: string, stageId?: string): RegistryModel[] {
    const all = this.listAllModels();
    if (!stageId) return all;

    const normalized = stageId.toLowerCase();
    const stageKey = normalized.includes('shruti') || normalized.includes('01')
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

    const sa = this.activeVault?.stageAssignments || {};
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

    const keyFiltered = this.activeVault
      ? all.filter((m) => m.protocol === 'local' || Boolean(this.getProviderKey(m.labId || m.provider)))
      : all;
    const pool = keyFiltered.length > 0 ? keyFiltered : all;

    let filtered: RegistryModel[];
    if (stageKey === 'shruti') {
      filtered = pool.filter(
        (m) => m.capabilities.includes('transcription') || m.capabilities.includes('audio')
      );
    } else if (stageKey === 'translation') {
      const dedicated = pool.filter((m) => (m.capabilities as string[]).includes('translation'));
      const chatFallback = pool.filter(
        (m) =>
          !(m.capabilities as string[]).includes('translation') &&
          (m.capabilities.includes('chat') || m.capabilities.includes('reasoning'))
      );
      filtered = [...dedicated, ...chatFallback];
    } else {
      filtered = pool.filter(
        (m) => m.capabilities.includes('chat') || m.capabilities.includes('reasoning')
      );
    }

    const list = [...(filtered.length > 0 ? filtered : pool)];
    if (assignedModelId) {
      const idx = list.findIndex((m) => m.id === assignedModelId || m.id === rawAssignedId);
      if (idx > 0) {
        const [preferred] = list.splice(idx, 1);
        list.unshift(preferred);
      } else if (idx === -1) {
        const fallbackMatch = all.find((m) => m.id === assignedModelId || m.id === rawAssignedId);
        if (fallbackMatch) list.unshift(fallbackMatch);
      }
    }
    return list;
  }

  public getProviderKey(providerId: string): string {
    if (!this.activeVault || !providerId) return '';
    const direct = this.activeVault.labKeys[providerId]?.apiKey;
    if (direct) return direct;

    const aliasCanon = (id: string): string => {
      const lower = id.toLowerCase().trim();
      if (lower === 'gemini' || lower === 'google-ai' || lower === 'google-gemini') return 'google';
      if (lower === 'sarvam-ai') return 'sarvam';
      if (lower === 'subq-ai') return 'subq';
      if (lower === 'z.ai' || lower === 'zhipu') return 'zai';
      return lower;
    };

    const normalized = aliasCanon(providerId);
    for (const [labId, entry] of Object.entries(this.activeVault.labKeys)) {
      if (!entry?.apiKey) continue;
      const canonLab = aliasCanon(labId);
      if (
        canonLab === normalized ||
        (normalized.length >= 3 && canonLab.includes(normalized)) ||
        (canonLab.length >= 3 && normalized.includes(canonLab)) ||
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

  // --- 2. KEY VAULT (OWNER: MY VAULT) ---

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
      modelOverrides: { disabledModelIds: [], customModels: [] },
      stageAssignments: {},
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
    folderName?: string
  ): Promise<string | undefined> {
    if (this.activeRole !== 'owner' || !this.activeVault || !this.activePassphrase) {
      throw new Error('Unlock your vault before saving.');
    }
    const storage = this.requireStorage();
    const activeWs = this.getActiveWorkspace();
    const loc = activeWs
      ? this.listStorageLocations().find((s) => s.id === activeWs.storageId)
      : undefined;

    const currentCfg = this.getKeyVaultStorageConfig();
    const resolvedProvider = provider || currentCfg.provider || loc?.provider || this.auth?.getDefaultStorageProvider() || 'local';
    const resolvedFolder = (folderName ?? currentCfg.folderName ?? loc?.folderName ?? 'YantraVault').trim() || 'YantraVault';
    const resolvedFileName = (suggestedFileName || currentCfg.fileName || 'my-key-vault').trim();

    this.activeVault.keyVaultStorage = {
      provider: resolvedProvider,
      folderName: resolvedFolder,
      fileName: resolvedFileName,
    };

    const envelope = await encryptEnvelope(this.activeVault, this.activePassphrase, 'yantra-vault');
    const saved = await storage.saveVaultOrFile(
      JSON.stringify(envelope, null, 2),
      'yantra-vault',
      {
        purpose: 'key-vault',
        preferredProvider: resolvedProvider,
        folderId: resolvedFolder === loc?.folderName ? loc?.folderId : undefined,
        folderName: resolvedFolder,
        suggestedFileName: resolvedFileName,
      }
    );
    if (saved.folderId && loc && !loc.folderId) {
      this.saveStorageLocationConfig({ ...loc, folderId: saved.folderId });
    }
    if (saved.shareUrl) this.activeVaultUrl = saved.shareUrl;
    return saved.shareUrl;
  }

  public async unlockOwnerVault(
    passphrase: string,
    provider?: StorageProvider,
    vaultId?: string,
    suggestedFileName = 'my-key-vault',
    folderName?: string
  ): Promise<void> {
    const storage = this.requireStorage();
    const activeWs = this.getActiveWorkspace();
    const loc = activeWs
      ? this.listStorageLocations().find((s) => s.id === activeWs.storageId)
      : undefined;
    const resolvedProvider = provider || loc?.provider || this.auth?.getDefaultStorageProvider();
    const resolvedFolder = (folderName || loc?.folderName || '').trim() || undefined;

    const picked = await storage.openVaultOrFile({
      purpose: 'key-vault',
      preferredProvider: resolvedProvider,
      folderId: loc?.folderId,
      folderName: resolvedFolder,
      acceptFormats: ['yantra-vault'],
      suggestedFileName,
    });
    if (!picked.contentText) throw new Error('Selected vault file is empty.');
    const envelope = JSON.parse(picked.contentText) as EncryptedEnvelope;
    this.activeVault = await decryptEnvelope<ExtendedKeyVaultPayload>(envelope, passphrase);
    this.activePassphrase = passphrase;
    this.activeRole = 'owner';
    this.activeVaultId = vaultId || this.activeVaultId || `vlt_${Date.now()}`;
    if (picked.shareUrl) this.activeVaultUrl = picked.shareUrl;
    this.pruneRedundantCustomModels();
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
      sourceCloud: this.auth?.getDefaultStorageProvider() || 'local',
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
    suggestedFileName = 'my-key-vault'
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
    await this.saveOwnerVault(provider, suggestedFileName);
  }

  public async acceptSharedAccessInvite(
    invitePasscode: string,
    provider?: StorageProvider,
    vaultId?: string
  ): Promise<void> {
    const storage = this.requireStorage();
    const picked = await storage.openVaultOrFile({
      purpose: 'invite-bundle',
      preferredProvider: provider,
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
    const keyEntry = this.activeVault.labKeys[params.labId];

    if (!lab || !keyEntry?.apiKey) {
      throw new Error(`No active API key configured for ${lab?.name || params.labId}.`);
    }

    const spec = this.getProviderEndpointConfig(params.labId);
    const baseUrl = (keyEntry.customBaseUrl || lab.baseUrl || spec?.baseUrl || '').replace(/\/$/, '');
    const protocol = keyEntry.customProtocol || lab.protocol || spec?.protocol;
    const url = `${baseUrl}${params.endpointPath.startsWith('/') ? '' : '/'}${params.endpointPath}`;

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (spec?.authHeader) {
      const prefix = (spec.authPrefix ?? '').trim();
      headers[spec.authHeader] = prefix
        ? `${prefix} ${keyEntry.apiKey.trim()}`
        : keyEntry.apiKey.trim();
      if (protocol === 'anthropic') {
        headers['anthropic-version'] = '2023-06-01';
      }
    } else if (protocol === 'anthropic') {
      headers['x-api-key'] = keyEntry.apiKey.trim();
      headers['anthropic-version'] = '2023-06-01';
    } else if (protocol === 'sarvam') {
      headers['api-subscription-key'] = keyEntry.apiKey.trim();
    } else if (protocol === 'google-gemini') {
      headers['x-goog-api-key'] = keyEntry.apiKey.trim();
    } else {
      headers['Authorization'] = `Bearer ${keyEntry.apiKey.trim()}`;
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
