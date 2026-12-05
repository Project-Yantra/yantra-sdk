export type ModelProvider =
  | 'subq-savant'
  | 'openai'
  | 'anthropic'
  | 'gemini'
  | 'sarvam'
  | 'openai-compatible';

export type ModelCategory =
  | 'long-context-synthesis'
  | 'fast-reasoning'
  | 'translation'
  | 'general-chat'
  | 'embedding'
  | 'custom';

export interface ModelGuardrails {
  /** Force a specific temperature or omit it entirely */
  fixedTemperature?: number | 'omit';
  /** Use `max_tokens` instead of `max_completion_tokens` */
  useMaxTokensParam?: boolean;
  /** Recommended minimum max_tokens (e.g., >16000 for reasoning models) */
  recommendedMinMaxTokens?: number;
  /** Default value for `store` flag in chat completion requests */
  defaultStore?: boolean;
  /** Default reasoning effort for reasoning models */
  defaultReasoningEffort?: 'low' | 'high' | 'max';
}

export interface KeyringModelProfile {
  id: string;
  label: string;
  provider: ModelProvider;
  category: ModelCategory;
  baseUrl: string;
  modelId: string;
  apiKey: string;
  contextWindow?: number;
  guardrails?: ModelGuardrails;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  metadata?: Record<string, unknown>;
}

/**
 * Maps product -> stage/task -> KeyringModelProfile.id
 * Example: { "saar": { "03_mannan": "subq-savant-default" }, "medhava": { "brief": "subq-savant-default" } }
 */
export type ProductStageAssignments = Record<string, Record<string, string>>;

export interface KeyringRegistryData {
  schemaVersion: string;
  updatedAt: string;
  profiles: KeyringModelProfile[];
  assignments: ProductStageAssignments;
}

export interface EncryptedKeyringBlob {
  schemaVersion: string;
  algorithm: 'AES-GCM';
  kdf: 'PBKDF2';
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
  updatedAt: string;
}

export interface KeyValidationResult {
  valid: boolean;
  status: number;
  latencyMs: number;
  availableModels?: string[];
  message: string;
}
