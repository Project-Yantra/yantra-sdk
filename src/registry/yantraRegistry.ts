import { EncryptedPayload, YantraAuth } from '../auth/yantraAuth';
import { StorageLocation, YantraStorage } from '../storage/yantraStorage';

export type ApiProtocol = 'openai-compatible' | 'gemini' | 'sarvam' | 'anthropic' | 'local';

export interface RegistryModel {
  id: string;
  label: string;
  provider: string; // Free-form: "sarvam", "gemini", "subq", "anthropic", "openai", "lfm", "jev", etc.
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

export interface UserVaultState {
  version: 2;
  /** 1 API key per provider name (case-insensitive key stored lowercase) */
  providerKeys: Record<string, string>;
  /** Optional per-model key override */
  modelKeyOverrides: Record<string, string>;
  /** User's private/unlisted models (LFM, JEV, custom endpoints, etc.) */
  privateModels: RegistryModel[];
  /** Per-app, per-function model assignments: assignments["saar"]["01_shruti"] = ["sarvam-saaras-v4", "gemini-4-hydrogen"] */
  assignments: Record<string, Record<string, string[]>>;
}

/**
 * Unencrypted, non-sensitive global starter catalog (no API keys, no capability cages).
 * Any model here can be assigned to any function inside any app.
 */
export const GLOBAL_MODEL_CATALOG: RegistryModel[] = [
  {
    id: 'sarvam-saaras-v4',
    label: 'Sarvam Saaras v4',
    provider: 'sarvam',
    protocol: 'sarvam',
    modelId: 'saaras:v4',
    baseUrl: 'https://api.sarvam.ai',
  },
  {
    id: 'sarvam-105b',
    label: 'Sarvam 105B',
    provider: 'sarvam',
    protocol: 'sarvam',
    modelId: 'sarvam-105b',
    baseUrl: 'https://api.sarvam.ai/v2',
  },
  {
    id: 'sarvam-translate',
    label: 'Sarvam Translate',
    provider: 'sarvam',
    protocol: 'sarvam',
    modelId: 'sarvam-translate:v1',
    baseUrl: 'https://api.sarvam.ai',
  },
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    provider: 'gemini',
    protocol: 'gemini',
    modelId: 'gemini-4-hydrogen',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  },
  {
    id: 'gemini-4-neon',
    label: 'Gemini 4 Neon',
    provider: 'gemini',
    protocol: 'gemini',
    modelId: 'gemini-4-neon',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  },
  {
    id: 'gemini-4-carbon',
    label: 'Gemini 4 Carbon',
    provider: 'gemini',
    protocol: 'gemini',
    modelId: 'gemini-4-carbon',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  },
  {
    id: 'subq-savant-1.4',
    label: 'SubQ Savant 1.4 (4M Context)',
    provider: 'subq',
    protocol: 'openai-compatible',
    modelId: 'subq-savant-1.4',
    baseUrl: 'https://api.subq.ai/v1',
    guardrails: { store: false, temperature: 0.3 },
  },
  {
    id: 'claude-sonnet-4-6',
    label: 'Anthropic Claude Sonnet 4.6',
    provider: 'anthropic',
    protocol: 'anthropic',
    modelId: 'claude-sonnet-4-6',
    baseUrl: 'https://api.anthropic.com/v1',
  },
  {
    id: 'openai-gpt-5-mini',
    label: 'OpenAI GPT-5 Mini',
    provider: 'openai',
    protocol: 'openai-compatible',
    modelId: 'gpt-5-mini',
    baseUrl: 'https://api.openai.com/v1',
  },
  {
    id: 'whisper-local-base',
    label: 'Whisper Base (Offline)',
    provider: 'local',
    protocol: 'local',
    modelId: 'whisper-base',
    baseUrl: 'local://whisper',
  },
];

const VAULT_FILENAME = 'yantra-vault.enc.json';

export class YantraRegistry {
  private vault: UserVaultState = {
    version: 2,
    providerKeys: {},
    modelKeyOverrides: {},
    privateModels: [],
    assignments: {},
  };

  /** Returns Global Catalog + User's Private Models merged together. */
  listAllModels(): RegistryModel[] {
    return [...GLOBAL_MODEL_CATALOG, ...this.vault.privateModels];
  }

  getModel(id: string): RegistryModel | undefined {
    return this.listAllModels().find((m) => m.id === id);
  }

  /** Distinct provider names currently present across Global + Private models. */
  listProviders(): string[] {
    const set = new Set<string>();
    for (const m of this.listAllModels()) {
      if (m.protocol !== 'local') set.add(m.provider.toLowerCase());
    }
    return Array.from(set);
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
    const raw = await storage.readText(loc, VAULT_FILENAME);
    return Boolean(raw);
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
