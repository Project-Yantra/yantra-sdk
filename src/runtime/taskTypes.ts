export type WireProtocol =
  | 'openai_chat'
  | 'gemini_generate'
  | 'gemini_interactions'
  | 'multipart_stt'
  | 'local_onnx';

export type MediaModality = 'audio' | 'text' | 'document' | 'image' | 'video';

export type RuntimeModelCapability =
  | 'stt'
  | 'multimodal_audio'
  | 'diarize'
  | 'text'
  | 'translate'
  | 'polish'
  | 'polish_dual_output'
  | 'vision'
  | 'document'
  | 'video'
  | 'offline';

export interface KoshChunkingPolicy {
  chunkSec: number;
  overlapSec: number;
  concurrency: number;
}

export interface KoshModelConstraints {
  asyncThresholdSec?: number;
  diarizationMaxSec?: number;
  normalizeContainers?: string[];
}

export interface KoshModelSpec {
  id: string;
  label: string;
  providerId: string;
  wireProtocol: WireProtocol;
  endpointPath?: string;
  capabilities: RuntimeModelCapability[];
  constraints?: KoshModelConstraints;
  chunking?: KoshChunkingPolicy;
  supportedLanguagePrefixes?: string[];
  requestDefaults?: Record<string, unknown>;
}

export interface KoshProviderSpec {
  id: string;
  label: string;
  baseUrl: string;
  authHeader: string;
  authPrefix: string;
  defaultWireProtocol: WireProtocol;
  timeoutMs?: number;
  filesApi?: {
    enabled: boolean;
    inlineMaxBytes: number;
    chunkBytes: number;
  };
  models: KoshModelSpec[];
}

export interface KoshCatalog {
  version: string;
  updatedAt?: string;
  providers: KoshProviderSpec[];
}

// ============================================================================
// 1. Canonical Media Store (Local IndexedDB/Filesystem + Cloud Drive Hydration)
// ============================================================================

export type MediaStorageTier = 'memory' | 'idb' | 'native_fs' | 'cloud_only';

export interface YantraMediaDescriptor {
  id: string;
  title: string;
  modality?: MediaModality;
  mimeType: string;
  sizeBytes: number;
  durationSec?: number;
  /** Local handle ('idb:...' on Web/PWA or relative path on Capacitor Filesystem) */
  localPath?: string;
  /** Cloud file ID (Google Drive / OneDrive) for cross-device & post-reload hydration */
  cloudFileId?: string;
  cloudFileName?: string;
  createdAtIso: string;
}

export interface YantraMediaStore {
  /**
   * Normalizes browser-fragmented audio recordings into a canonical container once at ingress
   * and persists to IndexedDB / Filesystem.
   */
  ingestAudio(
    input: Blob | File,
    meta: { title: string; normalizeToWav?: boolean }
  ): Promise<YantraMediaDescriptor>;

  /**
   * Ingests any binary asset (audio, document/PDF, image, video) into IndexedDB / Filesystem.
   */
  ingestAsset(
    input: Blob | File,
    meta: { title: string; modality: MediaModality }
  ): Promise<YantraMediaDescriptor>;

  /**
   * Resolves a playable/readable Blob using tiered lookup:
   * 1. In-memory cache -> 2. IndexedDB / Native FS -> 3. Cloud Drive download (caches locally).
   */
  resolveBlob(
    descriptor: YantraMediaDescriptor,
    opts?: { allowCloudFetch?: boolean; onProgress?: (msg: string) => void }
  ): Promise<{ blob: Blob; sourceTier: MediaStorageTier }>;

  /** Removes local binary bytes while keeping metadata + cloudFileId intact */
  evictLocalCache(descriptor: YantraMediaDescriptor): Promise<void>;

  /** Permanently deletes local binary bytes */
  deleteLocal(descriptor: YantraMediaDescriptor): Promise<void>;
}

// ============================================================================
// 2. Contract-Based Task Execution & Diagnostic Trace (For Workbench & Apps)
// ============================================================================

export interface TaskAttemptTrace {
  providerId: string;
  modelId: string;
  wireProtocol: WireProtocol;
  reason: 'primary' | 'capability_escalation' | 'script_retry' | 'offline_route';
  durationMs: number;
  outcome: 'success' | 'empty_output' | 'script_mismatch' | 'error';
  detail?: string;
}

export interface YantraTaskResult<T> {
  data: T;
  /** Final model that satisfied the post-condition contract */
  resolvedModelId: string;
  resolvedProviderId: string;
  wireProtocol: WireProtocol;
  /** True when routed through an aggregator such as OpenRouter */
  isAggregator: boolean;
  displayLabel: string;
  /** Full audit trail of adapters & escalations (displayed in Yantra Workbench) */
  trace: TaskAttemptTrace[];
}

export interface TranscribeTaskInput {
  media: YantraMediaDescriptor;
  preferredModelId?: string;
  languageHint?: string;
  diarize?: boolean;
  offlineMode?: boolean;
  whisperSize?: 'base' | 'small';
  signal?: AbortSignal;
  onProgress?: (msg: string) => void;
}

export interface TranscribeTaskOutput {
  rawText: string;
  /** Populated automatically in 1 pass when model supports 'polish_dual_output' (e.g. dictate-v1) */
  polishedText?: string;
  speakerSegments?: Array<{ speakerId: string; text: string }>;
}

export interface PolishTaskInput {
  rawText: string;
  /** If already computed in 1 pass during transcription, returns immediately with 0 tokens */
  precomputedPolishedText?: string;
  preferredModelId?: string;
  style?: 'rambler' | 'concise';
  signal?: AbortSignal;
}

export interface TranslateTaskInput {
  text: string;
  targetLangCode: string;
  targetLangLabel: string;
  targetScriptName?: string;
  sourceLangHint?: string;
  preferredModelId?: string;
  signal?: AbortSignal;
}

export interface SynthesizeTaskInput {
  systemPrompt: string;
  userContent: string;
  preferredModelId?: string;
  signal?: AbortSignal;
}

export interface AnalyzeMediaTaskInput {
  media: YantraMediaDescriptor;
  modality: Exclude<MediaModality, 'text'>;
  systemPrompt: string;
  userPrompt?: string;
  preferredModelId?: string;
  signal?: AbortSignal;
  onProgress?: (msg: string) => void;
}

export interface YantraTaskRunner {
  transcribe(input: TranscribeTaskInput): Promise<YantraTaskResult<TranscribeTaskOutput>>;
  polish(input: PolishTaskInput): Promise<YantraTaskResult<{ polishedText: string; skippedSecondPass: boolean }>>;
  translate(input: TranslateTaskInput): Promise<YantraTaskResult<{ translatedText: string; scriptVerified: boolean }>>;
  synthesize(input: SynthesizeTaskInput): Promise<YantraTaskResult<{ markdownText: string }>>;
  analyzeMedia(input: AnalyzeMediaTaskInput): Promise<YantraTaskResult<{ markdownText: string }>>;
}