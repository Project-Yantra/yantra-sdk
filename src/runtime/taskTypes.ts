export type MediaModality = 'audio' | 'text' | 'document' | 'image' | 'video';

export type MediaStorageTier =
  | 'memory'
  | 'native_fs'
  | 'idb'
  | 'cloud_only';

export type WireProtocol =
  | 'gemini_interactions'
  | 'gemini_generate'
  | 'multipart_stt'
  | 'openai_chat'
  | 'local_onnx';

export type RuntimeModelCapability =
  | 'stt'
  | 'multimodal_audio'
  | 'polish'
  | 'polish_dual_output'
  | 'translate'
  | 'text'
  | 'diarize'
  | 'offline'
  | 'vision'
  | 'document'
  | 'video';

export type RoutingGoal = 'cheapest' | 'fastest' | 'best_quality';

export type ExecutionStrategy =
  | 'native_dual_1pass'
  | 'multimodal_1pass_polished'
  | 'multimodal_1pass_dual'
  | 'chained_2pass'
  | 'cached_text_shortcut'
  | 'offline_local_onnx'
  | 'direct_single_pass';

export type CapabilityTaskKind =
  | 'ramble'
  | 'smaran'
  | 'transcribe'
  | 'polish'
  | 'translate'
  | 'synthesize'
  | 'analyze_media';

export interface YantraMediaDescriptor {
  id: string;
  title: string;
  mimeType: string;
  sizeBytes: number;
  durationSec?: number;
  modality?: MediaModality;
  localPath?: string;
  cloudFileId?: string;
  createdAtIso?: string;
  createdAt?: string;
  storageTier?: MediaStorageTier;
  /** Optional cached verbatim transcript (Shruti) so Smaran/Manan can skip audio re-upload */
  cachedTranscript?: string;
}

export interface YantraMediaStore {
  ingestAsset(
    input: Blob | File,
    meta: { title: string; modality: MediaModality }
  ): Promise<YantraMediaDescriptor>;
  ingestAudio(
    input: Blob | File,
    meta: { title: string; normalizeToWav?: boolean }
  ): Promise<YantraMediaDescriptor>;
  resolveBlob(
    descriptor: YantraMediaDescriptor,
    opts?: {
      allowCloudFetch?: boolean;
      onProgress?: (msg: string) => void;
    }
  ): Promise<{
    blob: Blob;
    sourceTier: MediaStorageTier;
  }>;
  evictLocalCache(descriptor: YantraMediaDescriptor): Promise<void>;
  deleteLocal(descriptor: YantraMediaDescriptor): Promise<void>;
}

export interface KoshModelPricing {
  inputPer1MTokensUsd?: number;
  outputPer1MTokensUsd?: number;
  audioInputPer1MTokensUsd?: number;
  audioPerMinUsd?: number;
  audioTokensPerSec?: number;
  isFree?: boolean;
}

export interface KoshModelSpec {
  id: string;
  label: string;
  providerId: string;
  wireProtocol: WireProtocol;
  endpointPath?: string;
  capabilities: RuntimeModelCapability[];
  supportedLanguagePrefixes?: string[];
  chunking?: {
    chunkSec: number;
    overlapSec: number;
    concurrency: number;
  };
  constraints?: {
    asyncThresholdSec?: number;
    diarizationMaxSec?: number;
  };
  requestDefaults?: Record<string, unknown>;
  pricing?: KoshModelPricing;
}

export interface KoshProviderSpec {
  id: string;
  label: string;
  baseUrl: string;
  authHeader: string;
  authPrefix: string;
  defaultWireProtocol: WireProtocol;
  filesApi?: {
    enabled: boolean;
    inlineMaxBytes: number;
    chunkBytes: number;
  };
  timeoutMs?: number;
  models: KoshModelSpec[];
}

export interface KoshCatalog {
  version: string;
  updatedAt?: string;
  providers: KoshProviderSpec[];
}

export interface TokenUsageMetrics {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface TaskAttemptTrace {
  providerId: string;
  modelId: string;
  wireProtocol: WireProtocol;
  reason:
    | 'primary'
    | 'capability_escalation'
    | 'script_retry'
    | 'offline_route'
    | 'caas_plan'
    | 'or_402_in_flight_retry'
    | 'or_402_free_collapse';
  durationMs: number;
  outcome: 'success' | 'error' | 'empty_output' | 'script_mismatch';
  detail?: string;
  usageTokens?: TokenUsageMetrics;
  actualCostUsd?: number;
  openRouterLimitSource?: string;
}

export interface YantraTaskResult<T> {
  data: T;
  resolvedModelId: string;
  resolvedProviderId: string;
  wireProtocol: WireProtocol;
  isAggregator: boolean;
  displayLabel: string;
  trace: TaskAttemptTrace[];
  usageTokens?: TokenUsageMetrics;
  actualCostUsd?: number;
  estimatedCostUsd?: number | null;
  goalApplied?: RoutingGoal;
  strategyUsed?: ExecutionStrategy;
}

export interface CapabilityPlanStep {
  role: string;
  providerId: string;
  modelId: string;
  modelLabel: string;
  wireProtocol: WireProtocol;
  routingModifier?: ':floor' | ':nitro';
}

export interface CapabilityPlanOption {
  id: string;
  label: string;
  strategy: ExecutionStrategy;
  recommendedFor: RoutingGoal[];
  hops: number;
  steps: CapabilityPlanStep[];
  predictedInputTokens: number;
  predictedOutputTokens: number;
  predictedAudioSec?: number;
  estimatedCostUsd: number | null;
  estimatedCostInr: number | null;
  pricingConfidence: 'free' | 'catalog' | 'heuristic' | 'unlisted';
  estimatedLatencySec: number;
  tradeoffNote: string;
  skipsShruti?: boolean;
}

export interface PlanCapabilityInput {
  task: CapabilityTaskKind;
  goal?: RoutingGoal;
  media?: YantraMediaDescriptor;
  text?: string;
  cachedTranscript?: string;
  includeRawTranscript?: boolean;
  targetLangCode?: string;
  diarize?: boolean;
  offlineMode?: boolean;
  preferredModelId?: string;
  /** Optional explicit LLM model preference for 2-pass Ramble/Smaran (e.g. OpenRouter model) */
  preferredLlmModelId?: string;
  /** When true, prioritize the plan that uses preferredModelId / preferredLlmModelId over cost-only sorting */
  strictPreferredModel?: boolean;
}

export interface CapabilityPlanResult {
  task: CapabilityTaskKind;
  goal: RoutingGoal;
  selectedPlanId: string;
  plans: CapabilityPlanOption[];
  workloadSummary: string;
  openRouterFreeOnlyActive: boolean;
}

export interface TranscribeTaskInput {
  media: YantraMediaDescriptor;
  preferredModelId?: string;
  goal?: RoutingGoal;
  languageHint?: string;
  diarize?: boolean;
  offlineMode?: boolean;
  whisperSize?: 'base' | 'small';
  signal?: AbortSignal;
  onProgress?: (msg: string) => void;
}

export interface TranscribeTaskOutput {
  rawText: string;
  polishedText?: string;
  speakerSegments?: Array<{ speakerId: string; text: string }>;
}

export interface PolishTaskInput {
  rawText: string;
  precomputedPolishedText?: string;
  preferredModelId?: string;
  goal?: RoutingGoal;
  style?: 'rambler' | 'concise';
  signal?: AbortSignal;
}

export interface TranslateTaskInput {
  text: string;
  targetLangCode: string;
  targetLangLabel: string;
  targetScriptName?: string;
  preferredModelId?: string;
  goal?: RoutingGoal;
  signal?: AbortSignal;
}

export interface SynthesizeTaskInput {
  systemPrompt: string;
  userContent: string;
  preferredModelId?: string;
  goal?: RoutingGoal;
  signal?: AbortSignal;
}

export interface AnalyzeMediaTaskInput {
  media: YantraMediaDescriptor;
  modality: MediaModality;
  systemPrompt: string;
  userPrompt?: string;
  preferredModelId?: string;
  goal?: RoutingGoal;
  signal?: AbortSignal;
  onProgress?: (msg: string) => void;
}

export interface RambleTaskInput {
  media: YantraMediaDescriptor;
  mode?: 'polished_only' | 'dual';
  goal?: RoutingGoal;
  planId?: string;
  style?: 'rambler' | 'concise';
  languageHint?: string;
  offlineMode?: boolean;
  whisperSize?: 'base' | 'small';
  preferredModelId?: string;
  preferredLlmModelId?: string;
  strictPreferredModel?: boolean;
  signal?: AbortSignal;
  onProgress?: (msg: string) => void;
}

export interface RambleTaskOutput {
  polishedText: string;
  rawText?: string;
  strategy: ExecutionStrategy;
  hopsExecuted: number;
}

export interface SmaranTaskInput {
  media?: YantraMediaDescriptor;
  text?: string;
  cachedTranscript?: string;
  includeShruti?: boolean;
  systemPrompt?: string;
  goal?: RoutingGoal;
  planId?: string;
  languageHint?: string;
  offlineMode?: boolean;
  preferredModelId?: string;
  preferredLlmModelId?: string;
  strictPreferredModel?: boolean;
  signal?: AbortSignal;
  onProgress?: (msg: string) => void;
}

export interface SmaranTaskOutput {
  summaryMarkdown: string;
  shrutiText?: string;
  skippedShruti: boolean;
  usedCachedTranscript: boolean;
  strategy: ExecutionStrategy;
  hopsExecuted: number;
}

export interface YantraTaskRunner {
  planCapability(input: PlanCapabilityInput): Promise<CapabilityPlanResult>;
  captureRamble(input: RambleTaskInput): Promise<YantraTaskResult<RambleTaskOutput>>;
  runSmaran(input: SmaranTaskInput): Promise<YantraTaskResult<SmaranTaskOutput>>;
  transcribe(input: TranscribeTaskInput): Promise<YantraTaskResult<TranscribeTaskOutput>>;
  polish(
    input: PolishTaskInput
  ): Promise<YantraTaskResult<{ polishedText: string; skippedSecondPass: boolean }>>;
  translate(
    input: TranslateTaskInput
  ): Promise<YantraTaskResult<{ translatedText: string; scriptVerified: boolean }>>;
  synthesize(
    input: SynthesizeTaskInput
  ): Promise<YantraTaskResult<{ markdownText: string }>>;
  analyzeMedia(
    input: AnalyzeMediaTaskInput
  ): Promise<YantraTaskResult<{ markdownText: string }>>;
}
