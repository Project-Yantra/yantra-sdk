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

const STORAGE_LOCS_CACHE_KEY = 'sutra_storage_locations_v2';
const VAULT_DESCS_CACHE_KEY = 'sutra_vault_descriptors_v2';
const WORKSPACES_CACHE_KEY = 'sutra_workspaces_v2';
const ACTIVE_WORKSPACE_KEY = 'sutra_active_workspace_id_v2';
const MODEL_OVERRIDES_KEY = 'sutra_model_overrides_v2';

export class VaultManager {
  private catalog: GlobalModelCatalog | null = null;
  private activeVault: KeyVaultPayload | null = null;
  private activeRole: VaultRole = 'owner';
  private activePassphrase: string | null = null;
  private activeVaultUrl: string | null = null;
  private activeVaultId: string | null = null;

  constructor(
    private auth?: YantraAuth,
    private storage?: ByodStorage,
    private registryUrl = 'https://project-yantra.github.io/yantra-sdk/global-models.json'
  ) {}

  private requireStorage(): ByodStorage {
    if (!this.storage) {
      throw new Error('Storage adapter is not initialized.');
    }
    return this.storage;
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
      folderName: loc.folderName.trim() || 'SaarWorkspace',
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
      localStorage.setItem(ACTIVE_WORKSPACE_KEY, match.id);
      const storageLoc = this.listStorageLocations().find((s) => s.id === match.storageId);
      if (storageLoc && this.auth) {
        this.auth.setDefaultStorageProvider(storageLoc.provider);
      }
    }
    return match;
  }

  public getActiveVaultId(): string | null {
    return this.activeVaultId;
  }

  // --- 1. GLOBAL MODEL REGISTRY & OVERRIDES ---

  public getModelOverrides(): ModelRegistryOverrides {
    try {
      const raw = localStorage.getItem(MODEL_OVERRIDES_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as ModelRegistryOverrides;
        return {
          disabledModelIds: Array.isArray(parsed.disabledModelIds) ? parsed.disabledModelIds : [],
          customModels: Array.isArray(parsed.customModels) ? parsed.customModels : [],
        };
      }
    } catch {
      // ignore
    }
    return { disabledModelIds: [], customModels: [] };
  }

  private saveModelOverrides(overrides: ModelRegistryOverrides): void {
    localStorage.setItem(MODEL_OVERRIDES_KEY, JSON.stringify(overrides));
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

  public async fetchGlobalCatalog(forceRefresh = false): Promise<GlobalModelCatalog> {
    if (this.catalog && !forceRefresh) return this.catalog;
    const res = await fetch(`${this.registryUrl}?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error('Unable to load Global Model Catalog.');
    this.catalog = (await res.json()) as GlobalModelCatalog;
    return this.catalog;
  }

  public getCachedCatalog(): GlobalModelCatalog | null {
    return this.catalog;
  }

  public getEnabledModelsForStage(
    capability?: 'chat' | 'audio' | 'transcription' | 'vision' | 'reasoning'
  ): Array<{ labId: string; labName: string; model: ModelSpec }> {
    const overrides = this.getModelOverrides();
    const disabled = new Set(overrides.disabledModelIds);
    const results: Array<{ labId: string; labName: string; model: ModelSpec }> = [];

    if (!this.catalog) {
      void this.fetchGlobalCatalog().catch(() => {});
    } else {
      for (const lab of this.catalog.labs) {
        const hasKey = this.activeVault ? Boolean(this.activeVault.labKeys[lab.id]?.apiKey) : true;
        if (!hasKey && lab.protocol !== 'local') continue;

        for (const model of lab.models) {
          if (!model.enabled || disabled.has(model.id)) continue;
          if (capability && !model.capabilities.includes(capability)) continue;
          results.push({ labId: lab.id, labName: lab.name, model });
        }
      }
    }

    for (const custom of overrides.customModels) {
      if (!custom.model.enabled || disabled.has(custom.model.id)) continue;
      if (capability && !custom.model.capabilities.includes(capability)) continue;
      results.push({ labId: custom.labId, labName: custom.labName, model: custom.model });
    }

    return results;
  }

  public listAllModels(): RegistryModel[] {
    const overrides = this.getModelOverrides();
    const disabled = new Set(overrides.disabledModelIds);
    const results: RegistryModel[] = [];

    if (!this.catalog) {
      void this.fetchGlobalCatalog().catch(() => {});
    } else {
      for (const lab of this.catalog.labs) {
        for (const model of lab.models) {
          if (!model.enabled || disabled.has(model.id)) continue;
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
      if (!custom.model.enabled || disabled.has(custom.model.id)) continue;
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

  public getModel(modelId: string): RegistryModel | undefined {
    if (!modelId) return undefined;
    return this.listAllModels().find((m) => m.id === modelId);
  }

  public getFunctionModels(_appId?: string, stageId?: string): RegistryModel[] {
