/**
 * Standard result wrapper for all stateless SDK operations.
 */
export type YantraResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code: string; message: string; cause?: unknown } };

/**
 * Standardized cross-app JSON container.
 * Enables any consuming app to export, sync, or hand off structured payloads
 * without coupling app-specific schemas to Yantra.
 */
export interface YantraEnvelope<TPayload = unknown> {
  /** Semver of the envelope format itself (e.g., "1.0.0") */
  schemaVersion: string;
  /** Globally unique identifier (UUID v4) */
  id: string;
  /** Identifier of the producing app (e.g., "saar", "sutramandal", "atlas") */
  sourceApp: string;
  /** Semantic payload type (e.g., "reflection.note", "mindmap.graph", "brief.report") */
  contentType: string;
  /** ISO-8601 UTC timestamps */
  createdAt: string;
  updatedAt: string;
  /** Optional BCP-47 language tag (e.g., "en-IN", "hi-IN", "mr-IN", "fr-FR") */
  language?: string;
  /** Optional freeform tags for cross-app filtering */
  tags?: string[];
  /** Optional app-specific metadata */
  metadata?: Record<string, unknown>;
  /** The domain payload owned by the consuming app */
  payload: TPayload;
}

/**
 * Portable voice synthesis configuration for a persona.
 */
export interface YantraVoiceConfig {
  provider: 'sarvam' | 'google' | 'elevenlabs' | 'native' | 'custom';
  voiceId: string;
  language: string;
  speed?: number;
  pitch?: number;
  extra?: Record<string, unknown>;
}

/**
 * Portable visual presentation metadata for a persona.
 */
export interface YantraVisualConfig {
  avatarUrl?: string;
  accentColor?: string;
  style?: string;
}

/**
 * Portable persona & voice runtime contract.
 * Stored as JSON in YantraVault and consumed by any app that renders an AI persona.
 */
export interface YantraPersona {
  schemaVersion: string;
  id: string;
  name: string;
  role: string;
  systemPrompt: string;
  voice?: YantraVoiceConfig;
  visual?: YantraVisualConfig;
  /** Preferred model category or profile ID from YantraKeyring */
  preferredModelCategory?: string;
  createdAt: string;
  updatedAt: string;
  metadata?: Record<string, unknown>;
}

/**
 * Helper to wrap any app payload in a valid YantraEnvelope.
 */
export function createEnvelope<TPayload>(
  params: Omit<YantraEnvelope<TPayload>, 'schemaVersion' | 'id' | 'createdAt' | 'updatedAt'> & {
    id?: string;
  }
): YantraEnvelope<TPayload> {
  const now = new Date().toISOString();
  return {
    schemaVersion: '1.0.0',
    id: params.id ?? crypto.randomUUID(),
    sourceApp: params.sourceApp,
    contentType: params.contentType,
    createdAt: now,
    updatedAt: now,
    language: params.language,
    tags: params.tags,
    metadata: params.metadata,
    payload: params.payload,
  };
}
