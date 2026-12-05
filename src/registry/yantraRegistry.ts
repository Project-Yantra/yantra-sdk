import { EncryptedPayload, YantraAuth } from '../auth/yantraAuth';
import { StorageLocation, YantraStorage } from '../storage/yantraStorage';

export type YantraProvider =
  | 'sarvam'
  | 'gemini'
  | 'subq-savant'
  | 'anthropic'
  | 'openai'
  | 'whisper-local'
  | 'openai-compatible';

export type ModelCapability =
  | 'transcription'
  | 'reflection'
  | 'synthesis'
  | 'translation'
  | 'chat';

export interface CatalogModel {
  id: string;
  label: string;
  provider: YantraProvider;
  modelId: string;
  baseUrl: string;
  capabilities: ModelCapability[];
  contextWindow?: number;
  notes?: string;
  guardrails?: {
    store?: boolean;
    maxTokens?: number;
    temperature?: number;
  };
  isCustom?: boolean;
}

export interface RegistryState {
  version: 1;
  /** 1 API key per provider */
  providerKeys: Partial<Record<YantraProvider, string>>;
  /** Optional per-model key override */
  modelKeyOverrides: Record<string, string>;
  /** User-added custom models */
  customModels: CatalogModel[];
  /** Enabled model IDs per app & function: assignments["saar"]["01_shruti"] = ["sarvam-saaras-v4", "whisper-base"] */
  assignments: Record<string, Record<string, string[]>>;
}

export const MASTER_MODEL_CATALOG: CatalogModel[] = [
  // --- Sarvam AI ---
  {
    id: 'sarvam-saaras-v4',
    label: 'Sarvam Saaras v4 (Indic / Hinglish STT)',
    provider: 'sarvam',
    modelId: 'saaras:v4',
    baseUrl: 'https://api.sarvam.ai',
    capabilities: ['transcription'],
    notes: '22 Indian languages + Global English, codemix & keyterm prompting.',
  },
  {
    id: 'sarvam-105b',
    label: 'Sarvam 105B (Flagship Reasoning)',
    provider: 'sarvam',
    modelId: 'sarvam-105b',
    baseUrl: 'https://api.sarvam.ai/v2',
    capabilities: ['reflection', 'synthesis', 'chat'],
    contextWindow: 128_000,
  },
  {
    id: 'sarvam-105b-conv',
    label: 'Sarvam 105B Conversations (Fast)',
    provider: 'sarvam',
    modelId: 'sarvam-105b-conversations',
    baseUrl: 'https://api.sarvam.ai/v1',
    capabilities: ['reflection', 'chat'],
    contextWindow: 32_000,
  },
  {
    id: 'sarvam-translate',
    label: 'Sarvam Translate (22 Indic Languages)',
    provider: 'sarvam',
    modelId: 'sarvam-translate:v1',
    baseUrl: 'https://api.sarvam.ai',
    capabilities: ['translation'],
  },
  {
    id: 'sarvam-mayura',
    label: 'Sarvam Mayura (Colloquial / Hinglish Translate)',
    provider: 'sarvam',
    modelId: 'mayura:v1',
    baseUrl: 'https://api.sarvam.ai',
    capabilities: ['translation'],
  },

  // --- Google Gemini ---
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen (Fast General)',
    provider: 'gemini',
    modelId: 'gemini-4-hydrogen',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    capabilities: ['transcription', 'reflection', 'synthesis', 'translation', 'chat'],
  },
  {
    id: 'gemini-4-neon',
    label: 'Gemini 4 Neon (Deep Reasoning)',
    provider: 'gemini',
    modelId: 'gemini-4-neon',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    capabilities: ['reflection', 'synthesis', 'chat'],
  },
  {
    id: 'gemini-4-carbon',
    label: 'Gemini 4 Carbon (Flagship)',
    provider: 'gemini',
    modelId: 'gemini-4-carbon',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    capabilities: ['synthesis', 'chat'],
  },
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash-Lite (Low-Cost High Speed)',
    provider: 'gemini',
    modelId: 'gemini-3.5-flash-lite',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    capabilities: ['transcription', 'reflection', 'translation', 'chat'],
  },

  // --- SubQ Savant (4M Context) ---
  {
    id: 'subq-savant-1.4',
    label: 'SubQ Savant 1.4 (4M Context · Pinned)',
    provider: 'subq-savant',
    modelId: 'subq-savant-1.4',
    baseUrl: 'https://api.subq.ai/v1',
    capabilities: ['synthesis', 'reflection', 'chat'],
    contextWindow: 4_000_000,
    guardrails: { store: false, temperature: 0.3 },
  },
  {
    id: 'subq-savant-latest',
    label: 'SubQ Savant Latest (4M Context)',
    provider: 'subq-savant',
    modelId: 'subq-savant-latest',
    baseUrl: 'https://api.subq.ai/v1',
    capabilities: ['synthesis', 'reflection', 'chat'],
    contextWindow: 4_000_000,
    guardrails: { store: false, temperature: 0.3 },
  },

  // --- Offline Whisper ---
  {
    id: 'whisper-base',
    label: 'Whisper Base (Offline On-Device)',
    provider: 'whisper-local',
    modelId: 'whisper-base',
    baseUrl: 'local://whisper',
    capabilities: ['transcription'],
  },
  {
    id: 'whisper-small',
    label: 'Whisper Small (Offline Hinglish)',
    provider: 'whisper-local',
    modelId: 'whisper-small',
    baseUrl: 'local://whisper',
    capabilities: ['transcription'],
  },
];

const REGISTRY_FILENAME = 'yantra-registry.enc.json';

export class YantraRegistry {
  private state: RegistryState = {
    version: 1,
    providerKeys: {},
    modelKeyOverrides: {},
    customModels: [],
    assignments: {},
  };

  /** Returns Master Catalog + user's custom models, optionally filtered by capability. */
  listCatalog(capability?: ModelCapability): CatalogModel[] {
    const all = [...MASTER_MODEL_CATALOG, ...this.state.customModels];
    return capability ? all.filter((m) => m.capabilities.includes(capability)) : all;
  }

  getModel(id: string): CatalogModel | undefined {
    return this.listCatalog().find((m) => m.id === id);
  }

  /** Set or clear the single API key for a provider. */
  setProviderKey(provider: YantraProvider, apiKey: string): void {
    if (apiKey.trim()) {
      this.state.providerKeys[provider] = apiKey.trim();
    } else {
      delete this.state.providerKeys[provider];
    }
  }

  getProviderKey(provider: YantraProvider): string {
    return this.state.providerKeys[provider] || '';
  }

  /** Resolve the effective API key for a specific model (override -> provider key). */
  resolveApiKey(model: CatalogModel): string {
    return (this.state.modelKeyOverrides[model.id] || this.state.providerKeys[model.provider] || '').trim();
  }

  setModelKeyOverride(modelId: string, apiKey: string): void {
    if (apiKey.trim()) this.state.modelKeyOverrides[modelId] = apiKey.trim();
    else delete this.state.modelKeyOverrides[modelId];
  }

  /** CRUD for user-added custom models */
  upsertCustomModel(model: CatalogModel): void {
    const entry: CatalogModel = { ...model, isCustom: true };
    const idx = this.state.customModels.findIndex((m) => m.id === entry.id);
    if (idx >= 0) this.state.customModels[idx] = entry;
    else this.state.customModels.push(entry);
  }

  deleteCustomModel(id: string): void {
    this.state.customModels = this.state.customModels.filter((m) => m.id !== id);
    for (const app of Object.keys(this.state.assignments)) {
      for (const fn of Object.keys(this.state.assignments[app])) {
        this.state.assignments[app][fn] = this.state.assignments[app][fn].filter((mId) => mId !== id);
      }
    }
  }

  /** Multi-model assignment per app & function (e.g. Saar -> 01_shruti -> [Sarvam, Gemini, Whisper]) */
  setFunctionModels(appId: string, fnId: string, modelIds: string[]): void {
    if (!this.state.assignments[appId]) this.state.assignments[appId] = {};
    this.state.assignments[appId][fnId] = Array.from(new Set(modelIds));
  }

  toggleFunctionModel(appId: string, fnId: string, modelId: string): void {
    const current = this.getFunctionModelIds(appId, fnId);
    const next = current.includes(modelId)
      ? current.filter((id) => id !== modelId)
      : [...current, modelId];
    this.setFunctionModels(appId, fnId, next);
  }

  getFunctionModelIds(appId: string, fnId: string): string[] {
    return this.state.assignments[appId]?.[fnId] || [];
  }

  getFunctionModels(appId: string, fnId: string): CatalogModel[] {
    return this.getFunctionModelIds(appId, fnId)
      .map((id) => this.getModel(id))
      .filter((m): m is CatalogModel => Boolean(m));
  }

  /** Encrypts and saves the entire registry to Local / Google Drive / OneDrive. */
  async saveEncrypted(auth: YantraAuth, storage: YantraStorage, loc: StorageLocation): Promise<void> {
    const encrypted = await auth.encryptJson(this.state);
    await storage.saveText(loc, REGISTRY_FILENAME, JSON.stringify(encrypted));
  }

  /** Loads and decrypts the registry from Local / Google Drive / OneDrive. */
  async loadEncrypted(
    auth: YantraAuth,
    storage: YantraStorage,
    loc: StorageLocation,
    passwordIfLocked?: string
  ): Promise<boolean> {
    const raw = await storage.readText(loc, REGISTRY_FILENAME);
    if (!raw) return false;
    const payload = JSON.parse(raw) as EncryptedPayload;
    this.state = await auth.decryptJson<RegistryState>(payload, passwordIfLocked);
    return true;
  }
}
