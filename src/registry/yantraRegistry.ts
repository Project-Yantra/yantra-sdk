import { EncryptedPayload, YantraAuth } from '../auth/yantraAuth';
import { StorageLocation, YantraStorage } from '../storage/yantraStorage';

export type ApiProtocol = 'openai-compatible' | 'gemini' | 'sarvam' | 'anthropic' | 'local';

export interface RegistryModel {
  id: string;
  label: string;
  provider: string;
  protocol: ApiProtocol;
  modelId: string;
  baseUrl: string;
  guardrails?: {
    store?: boolean;
    maxTokens?: number;
    temperature?: number;
  };
  isPrivate?: boolean;
}

export interface UserProfile {
  displayName: string;
  createdAt: string;
}

export interface UserVaultState {
  version: 2;
  profile?: UserProfile;
  providerKeys: Record<string, string>;
  modelKeyOverrides: Record<string, string>;
  privateModels: RegistryModel[];
  assignments: Record<string, Record<string, string[]>>;
}

export const DEFAULT_GLOBAL_REGISTRY_URL =
  'https://project-yantra.github.io/yantra-sdk/global-models.json';

const GLOBAL_CACHE_KEY = 'yantra_global_models_cache_v1';
const VAULT_FILENAME = 'yantra-vault.enc.json';

export class YantraRegistry {
  private globalModels: RegistryModel[] = [];
  private vault: UserVaultState = {
    version: 2,
    providerKeys: {},
    modelKeyOverrides: {},
    privateModels: [],
    assignments: {},
  };

  constructor() {
    this.loadCachedGlobalModels();
  }

  private loadCachedGlobalModels(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      const raw = localStorage.getItem(GLOBAL_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) this.globalModels = parsed;
      }
    } catch {
      // ignore cache errors
    }
  }

  /** Fetches the live, unencrypted global model catalog (zero static entries). */
  async syncGlobalRegistry(url = DEFAULT_GLOBAL_REGISTRY_URL): Promise<RegistryModel[]> {
    const res = await fetch(`${url}?t=${Date.now()}`);
    if (!res.ok) throw new Error(`Global registry fetch failed (HTTP ${res.status}).`);
    const data = await res.json();
    if (!Array.isArray(data)) throw new Error('Invalid global registry format.');
    this.globalModels = data as RegistryModel[];
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(GLOBAL_CACHE_KEY, JSON.stringify(this.globalModels));
      }
    } catch {
      // ignore storage quota errors
    }
    return this.globalModels;
  }

  listGlobalModels(): RegistryModel[] {
    return [...this.globalModels];
  }

  listPrivateModels(): RegistryModel[] {
    return [...this.vault.privateModels];
  }

  listAllModels(): RegistryModel[] {
    return [...this.globalModels, ...this.vault.privateModels];
  }

  getModel(id: string): RegistryModel | undefined {
    return this.listAllModels().find((m) => m.id === id);
  }

  listProviders(): string[] {
    const set = new Set<string>();
    for (const m of this.listAllModels()) {
      if (m.protocol !== 'local') set.add(m.provider.toLowerCase());
    }
    return Array.from(set);
  }

  setProfile(displayName: string): void {
    this.vault.profile = {
      displayName: displayName.trim(),
      createdAt: this.vault.profile?.createdAt || new Date().toISOString(),
    };
  }

  getProfile(): UserProfile | undefined {
    return this.vault.profile;
  }

  setProviderKey(provider: string, apiKey: string): void {
    const k = provider.trim().toLowerCase();
    if (!k) return;
    if (apiKey.trim()) this.vault.providerKeys[k] = apiKey.trim();
    else delete this.vault.providerKeys[k];
  }

  getProviderKey(provider: string): string {
    return this.vault.providerKeys[provider.trim().toLowerCase()] || '';
  }

  resolveApiKey(model: RegistryModel): string {
    return (
      this.vault.modelKeyOverrides[model.id] ||
      this.vault.providerKeys[model.provider.trim().toLowerCase()] ||
      ''
    ).trim();
  }

  upsertPrivateModel(model: Omit<RegistryModel, 'isPrivate'>): void {
    const entry: RegistryModel = {
      ...model,
      provider: model.provider.trim().toLowerCase(),
      isPrivate: true,
    };
    const idx = this.vault.privateModels.findIndex((m) => m.id === entry.id);
    if (idx >= 0) this.vault.privateModels[idx] = entry;
    else this.vault.privateModels.push(entry);
  }

  deletePrivateModel(id: string): void {
    this.vault.privateModels = this.vault.privateModels.filter((m) => m.id !== id);
    for (const app of Object.keys(this.vault.assignments)) {
      for (const fn of Object.keys(this.vault.assignments[app])) {
        this.vault.assignments[app][fn] = this.vault.assignments[app][fn].filter((mId) => mId !== id);
      }
    }
  }

  setFunctionModels(appId: string, fnId: string, modelIds: string[]): void {
    if (!this.vault.assignments[appId]) this.vault.assignments[appId] = {};
    this.vault.assignments[appId][fnId] = Array.from(new Set(modelIds));
  }

  toggleFunctionModel(appId: string, fnId: string, modelId: string): void {
    const current = this.getFunctionModelIds(appId, fnId);
    const next = current.includes(modelId)
      ? current.filter((id) => id !== modelId)
      : [...current, modelId];
    this.setFunctionModels(appId, fnId, next);
  }

  getFunctionModelIds(appId: string, fnId: string): string[] {
    return this.vault.assignments[appId]?.[fnId] || [];
  }

  getFunctionModels(appId: string, fnId: string): RegistryModel[] {
    return this.getFunctionModelIds(appId, fnId)
      .map((id) => this.getModel(id))
      .filter((m): m is RegistryModel => Boolean(m));
  }

  async hasExistingVault(storage: YantraStorage, loc: StorageLocation): Promise<boolean> {
    try {
      const raw = await storage.readText(loc, VAULT_FILENAME);
      return Boolean(raw);
    } catch {
      return false;
    }
  }

  async saveEncrypted(auth: YantraAuth, storage: YantraStorage, loc: StorageLocation): Promise<void> {
    const encrypted = await auth.encryptJson(this.vault);
    await storage.saveText(loc, VAULT_FILENAME, JSON.stringify(encrypted));
  }

  async loadEncrypted(
    auth: YantraAuth,
    storage: YantraStorage,
    loc: StorageLocation,
    passwordIfLocked?: string
  ): Promise<boolean> {
    const raw = await storage.readText(loc, VAULT_FILENAME);
    if (!raw) return false;
    const payload = JSON.parse(raw) as EncryptedPayload;
    this.vault = await auth.decryptJson<UserVaultState>(payload, passwordIfLocked);
    return true;
  }
}
