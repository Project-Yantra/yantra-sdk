import {
  decodeBlobTo16kMonoFloat32,
  sliceAudioToWavChunks
} from './mediaStore';
import type { VaultManager } from '../vault/VaultManager.js';
import {
  AnalyzeMediaTaskInput,
  CapabilityPlanOption,
  CapabilityPlanResult,
  KoshCatalog,
  KoshModelPricing,
  KoshModelSpec,
  KoshProviderSpec,
  PlanCapabilityInput,
  PolishTaskInput,
  RambleTaskInput,
  RambleTaskOutput,
  RoutingGoal,
  RuntimeModelCapability,
  SmaranTaskInput,
  SmaranTaskOutput,
  SynthesizeTaskInput,
  TaskAttemptTrace,
  TokenUsageMetrics,
  TranscribeTaskInput,
  TranscribeTaskOutput,
  TranslateTaskInput,
  WireProtocol,
  YantraMediaDescriptor,
  YantraMediaStore,
  YantraTaskResult,
  YantraTaskRunner
} from './taskTypes';

export interface YantraTaskRunnerOptions {
  /** Preferred: bind directly to VaultManager (live Kosh catalog + selected roster + Vault keys) */
  vaultManager?: VaultManager;
  /** Optional override catalog supplier (used only if vaultManager is not passed) */
  getCatalog?: () => KoshCatalog | Promise<KoshCatalog>;
  /** Optional override key lookup (used only if vaultManager is not passed) */
  getProviderKey?: (providerId: string) => string | undefined;
  /** Optional roster filter: when provided, only models toggled ON in ModelRegistryPanel are considered */
  isModelSelected?: (modelId: string) => boolean;
  /** Canonical media store for resolving audio/document/image/video blobs */
  mediaStore: YantraMediaStore;
  /** Optional offline override check */
  isOffline?: () => boolean;
  /** App identifier stamped into WalletLedgerEntry rows (e.g. 'saar', 'yantra-workbench') */
  appId?: string;
  /** Automatically record actual spend & tokens into VaultManager's encrypted ledger (defaults to true) */
  autoRecordWalletLedger?: boolean;
}

const INR_PER_USD = 85;

interface ResolvedModelTarget {
  provider: KoshProviderSpec;
  model: KoshModelSpec;
  apiKey: string;
}

interface AdapterExecutionOutput {
  text: string;
  secondaryText?: string;
  speakerSegments?: Array<{ speakerId: string; text: string }>;
  resolvedModelId?: string;
  usageTokens?: TokenUsageMetrics;
  actualCostUsd?: number;
  openRouterLimitSource?: string;
}

class OpenRouterCreditExhaustedError extends Error {
  limitSource: string;
  constructor(message: string, limitSource: string) {
    super(message);
    this.name = 'OpenRouterCreditExhaustedError';
    this.limitSource = limitSource;
  }
}

async function catalogFromVaultManager(vault: VaultManager): Promise<KoshCatalog> {
  const globalCat = await vault.fetchGlobalCatalog(false);
  const providers: KoshProviderSpec[] = [];

  for (const lab of globalCat.labs || []) {
    const ep = vault.getProviderEndpointConfig(lab.id);
    const defaultWireProtocol: WireProtocol =
      lab.protocol === 'local'
        ? 'local_onnx'
        : lab.protocol === 'sarvam'
        ? 'multipart_stt'
        : lab.protocol === 'google-gemini'
        ? 'gemini_generate'
        : 'openai_chat';

    const models: KoshModelSpec[] = (lab.models || [])
      .filter((m) => m.enabled)
      .map((m) => {
        const idLow = m.id.toLowerCase();
        const caps = new Set<RuntimeModelCapability>();
        for (const c of (m.capabilities || []) as string[]) {
          if (c === 'transcription') caps.add('stt');
          if (c === 'audio') caps.add('multimodal_audio');
          if (c === 'vision') {
            caps.add('vision');
            caps.add('document');
            caps.add('video');
          }
          if (c === 'chat' || c === 'reasoning') {
            caps.add('text');
            caps.add('polish');
            if (lab.protocol === 'google-gemini') {
              caps.add('vision');
              caps.add('document');
              caps.add('video');
            }
          }
          if (c === 'translation') caps.add('translate');
          if (c === 'offline') caps.add('offline');
        }
        if (lab.protocol === 'local') {
          caps.add('stt');
          caps.add('offline');
        }

        let wireProtocol: WireProtocol = defaultWireProtocol;
        let endpointPath: string | undefined;
        let requestDefaults: Record<string, unknown> | undefined;
        let chunking: { chunkSec: number; overlapSec: number; concurrency: number } | undefined;

        if (idLow.includes('transcribe')) {
          wireProtocol = 'gemini_interactions';
          caps.add('stt');
          caps.add('diarize');
          requestDefaults = {
            mode: { type: 'verbatim', timestamp_granularities: ['word'] },
            diarizationField: 'diarization_mode',
            diarizationValue: 'speaker'
          };
        } else if (lab.protocol === 'sarvam') {
          if (idLow.includes('dictate')) {
            wireProtocol = 'multipart_stt';
            endpointPath = '/v2/dictate';
            caps.add('stt');
            caps.add('polish_dual_output');
            chunking = { chunkSec: 25, overlapSec: 1.5, concurrency: 3 };
            requestDefaults = { mode: 'codemix', languageFallback: 'auto' };
          } else if (idLow.includes('saaras') || idLow.includes('saarika') || caps.has('stt')) {
            wireProtocol = 'multipart_stt';
            endpointPath = '/speech-to-text';
            caps.add('stt');
            caps.add('diarize');
            chunking = { chunkSec: 25, overlapSec: 1.5, concurrency: 3 };
            requestDefaults = {
              mode: 'codemix',
              languageFallback: 'unknown',
              diarizationField: 'with_diarization'
            };
          } else {
            wireProtocol = 'openai_chat';
            endpointPath = '/v1/chat/completions';
            caps.add('text');
            caps.add('polish');
          }
        }

        const rawPricing = (m as unknown as { pricing?: KoshModelPricing }).pricing;

        return {
          id: m.id,
          label: m.label,
          providerId: lab.id,
          wireProtocol,
          endpointPath,
          capabilities: Array.from(caps),
          chunking,
          requestDefaults,
          pricing: rawPricing
        };
      });

    providers.push({
      id: lab.id,
      label: lab.name,
      baseUrl: ep?.baseUrl || lab.baseUrl || '',
      authHeader: ep?.authHeader || '',
      authPrefix: ep?.authPrefix || '',
      defaultWireProtocol,
      filesApi:
        lab.protocol === 'google-gemini'
          ? { enabled: true, inlineMaxBytes: 12582912, chunkBytes: 8388608 }
          : undefined,
      timeoutMs: lab.id.includes('openrouter') ? 25000 : undefined,
      models
    });
  }

  return {
    version: globalCat.version || '2.0.0',
    updatedAt: globalCat.updatedAt,
    providers
  };
}

// ============================================================================
// Pricing, Quality, and Latency Heuristics for CaaS Pre-Flight Planning
// ============================================================================

interface ResolvedPricing {
  inputPer1MTokensUsd: number;
  outputPer1MTokensUsd: number;
  audioInputPer1MTokensUsd: number;
  audioPerMinUsd: number;
  audioTokensPerSec: number;
  confidence: 'free' | 'catalog' | 'heuristic' | 'unlisted';
}

function isFreeModel(model: KoshModelSpec): boolean {
  const idLow = model.id.toLowerCase();
  return (
    model.wireProtocol === 'local_onnx' ||
    Boolean(model.pricing?.isFree) ||
    idLow.endsWith(':free') ||
    idLow === 'openrouter/free'
  );
}

function resolveModelPricing(model: KoshModelSpec): ResolvedPricing {
  if (isFreeModel(model)) {
    return {
      inputPer1MTokensUsd: 0,
      outputPer1MTokensUsd: 0,
      audioInputPer1MTokensUsd: 0,
      audioPerMinUsd: 0,
      audioTokensPerSec: 25,
      confidence: 'free'
    };
  }

  if (
    model.pricing &&
    (typeof model.pricing.inputPer1MTokensUsd === 'number' ||
      typeof model.pricing.audioPerMinUsd === 'number')
  ) {
    return {
      inputPer1MTokensUsd: model.pricing.inputPer1MTokensUsd ?? 0,
      outputPer1MTokensUsd: model.pricing.outputPer1MTokensUsd ?? 0,
      audioInputPer1MTokensUsd:
        model.pricing.audioInputPer1MTokensUsd ?? model.pricing.inputPer1MTokensUsd ?? 0,
      audioPerMinUsd: model.pricing.audioPerMinUsd ?? 0,
      audioTokensPerSec: model.pricing.audioTokensPerSec ?? 25,
      confidence: 'catalog'
    };
  }

  const idLow = model.id.toLowerCase();
  if (model.wireProtocol === 'multipart_stt' && (idLow.includes('saaras') || idLow.includes('dictate') || idLow.includes('saarika'))) {
    return {
      inputPer1MTokensUsd: 0,
      outputPer1MTokensUsd: 0,
      audioInputPer1MTokensUsd: 0,
      audioPerMinUsd: idLow.includes('dictate') ? 0.008 : 0.006,
      audioTokensPerSec: 0,
      confidence: 'heuristic'
    };
  }
  if (idLow.includes('flash-lite') || idLow.includes('flash-8b')) {
    return {
      inputPer1MTokensUsd: 0.1,
      outputPer1MTokensUsd: 0.4,
      audioInputPer1MTokensUsd: 0.3,
      audioPerMinUsd: 0,
      audioTokensPerSec: 25,
      confidence: 'heuristic'
    };
  }
  if (idLow.includes('gemini') && idLow.includes('flash')) {
    return {
      inputPer1MTokensUsd: 0.3,
      outputPer1MTokensUsd: 2.0,
      audioInputPer1MTokensUsd: 0.5,
      audioPerMinUsd: 0,
      audioTokensPerSec: 25,
      confidence: 'heuristic'
    };
  }
  if (idLow.includes('gemini') && idLow.includes('pro')) {
    return {
      inputPer1MTokensUsd: 1.25,
      outputPer1MTokensUsd: 10.0,
      audioInputPer1MTokensUsd: 1.25,
      audioPerMinUsd: 0,
      audioTokensPerSec: 25,
      confidence: 'heuristic'
    };
  }
  if (idLow.includes('gemini') && idLow.includes('transcribe')) {
    return {
      inputPer1MTokensUsd: 0,
      outputPer1MTokensUsd: 0,
      audioInputPer1MTokensUsd: 0,
      audioPerMinUsd: 0.006,
      audioTokensPerSec: 25,
      confidence: 'heuristic'
    };
  }
  if (idLow.includes('gpt-4o-mini') || idLow.includes('gpt-4.1-mini') || idLow.includes('haiku')) {
    return {
      inputPer1MTokensUsd: 0.15,
      outputPer1MTokensUsd: 0.6,
      audioInputPer1MTokensUsd: 0.5,
      audioPerMinUsd: 0,
      audioTokensPerSec: 25,
      confidence: 'heuristic'
    };
  }
  if (idLow.includes('sonnet') || idLow.includes('gpt-4o') || idLow.includes('gpt-4.1')) {
    return {
      inputPer1MTokensUsd: 2.5,
      outputPer1MTokensUsd: 10.0,
      audioInputPer1MTokensUsd: 3.0,
      audioPerMinUsd: 0,
      audioTokensPerSec: 25,
      confidence: 'heuristic'
    };
  }
  if (idLow.includes('sarvam')) {
    return {
      inputPer1MTokensUsd: 0.25,
      outputPer1MTokensUsd: 0.75,
      audioInputPer1MTokensUsd: 0,
      audioPerMinUsd: 0,
      audioTokensPerSec: 0,
      confidence: 'heuristic'
    };
  }

  return {
    inputPer1MTokensUsd: 0,
    outputPer1MTokensUsd: 0,
    audioInputPer1MTokensUsd: 0,
    audioPerMinUsd: 0,
    audioTokensPerSec: 25,
    confidence: 'unlisted'
  };
}

function estimateAudioDurationSec(media?: YantraMediaDescriptor): number {
  if (!media) return 30;
  if (typeof media.durationSec === 'number' && Number.isFinite(media.durationSec) && media.durationSec > 0) {
    return Math.max(3, Math.round(media.durationSec));
  }
  const bytes = media.sizeBytes || 0;
  if (bytes <= 0) return 30;
  const isWav = (media.mimeType || '').includes('wav');
  const bytesPerSec = isWav ? 32000 : 16000;
  return Math.max(5, Math.min(3600, Math.round(bytes / bytesPerSec)));
}

function estimateTextTokens(text?: string): number {
  const len = (text || '').trim().length;
  if (!len) return 0;
  return Math.max(1, Math.ceil(len / 4));
}

function estimateCostUsdForStep(
  model: KoshModelSpec,
  params: { textInputTokens: number; outputTokens: number; audioSec?: number }
): { costUsd: number | null; confidence: 'free' | 'catalog' | 'heuristic' | 'unlisted'; audioTokens: number } {
  const pricing = resolveModelPricing(model);
  if (pricing.confidence === 'free') {
    return { costUsd: 0, confidence: 'free', audioTokens: 0 };
  }
  if (pricing.confidence === 'unlisted') {
    const audioTokens = params.audioSec ? Math.round(params.audioSec * pricing.audioTokensPerSec) : 0;
    return { costUsd: null, confidence: 'unlisted', audioTokens };
  }

  const audioSec = params.audioSec || 0;
  let total = 0;
  let audioTokens = 0;

  if (pricing.audioPerMinUsd > 0 && audioSec > 0) {
    total += (audioSec / 60) * pricing.audioPerMinUsd;
  } else if (audioSec > 0 && pricing.audioTokensPerSec > 0) {
    audioTokens = Math.round(audioSec * pricing.audioTokensPerSec);
    total += (audioTokens / 1_000_000) * pricing.audioInputPer1MTokensUsd;
  }

  total += (params.textInputTokens / 1_000_000) * pricing.inputPer1MTokensUsd;
  total += (params.outputTokens / 1_000_000) * pricing.outputPer1MTokensUsd;

  return {
    costUsd: Number(total.toFixed(6)),
    confidence: pricing.confidence,
    audioTokens
  };
}

function estimateModelQualityScore(model: KoshModelSpec): number {
  const idLow = model.id.toLowerCase();
  let score = 50;
  if (idLow.includes('pro') || idLow.includes('sonnet') || idLow.includes('opus') || idLow.includes('gpt-5') || idLow.includes('gpt-4.1')) {
    score += 35;
  } else if (idLow.includes('gemini-2.5-flash') || idLow.includes('gemini-3') || idLow.includes('saaras:v4') || idLow.includes('transcribe')) {
    score += 24;
  } else if (idLow.includes('flash') || idLow.includes('mini') || idLow.includes('dictate')) {
    score += 15;
  }
  if (isFreeModel(model)) score -= 12;
  if (model.wireProtocol === 'local_onnx') score -= 25;
  return score;
}

function estimateModelBaseLatencySec(model: KoshModelSpec, audioSec = 0): number {
  const idLow = model.id.toLowerCase();
  if (model.wireProtocol === 'local_onnx') return Number((3.5 + audioSec * 0.18).toFixed(1));
  if (model.wireProtocol === 'multipart_stt') return Number((0.9 + Math.min(4, audioSec / 30)).toFixed(1));
  if (model.wireProtocol === 'gemini_interactions') return Number((1.6 + audioSec * 0.04).toFixed(1));
  if (idLow.includes('flash-lite') || idLow.includes('mini') || idLow.includes('haiku')) {
    return Number((0.9 + audioSec * 0.015).toFixed(1));
  }
  if (idLow.includes('flash')) return Number((1.2 + audioSec * 0.02).toFixed(1));
  if (idLow.includes('pro') || idLow.includes('sonnet') || idLow.includes('opus')) {
    return Number((2.4 + audioSec * 0.03).toFixed(1));
  }
  return Number((1.8 + audioSec * 0.025).toFixed(1));
}

function compareByCheapest(a: CapabilityPlanOption, b: CapabilityPlanOption): number {
  // Explicitly priced / free options always rank ahead of unlisted options
  const aCost = a.estimatedCostUsd === null ? Number.POSITIVE_INFINITY : a.estimatedCostUsd;
  const bCost = b.estimatedCostUsd === null ? Number.POSITIVE_INFINITY : b.estimatedCostUsd;
  if (aCost !== bCost) return aCost - bCost;
  return a.estimatedLatencySec - b.estimatedLatencySec;
}

function parseDualJsonOutput(
  raw: string,
  primaryKey: string,
  secondaryKey: string
): { primary: string; secondary?: string; parsedJson: boolean } {
  const trimmed = (raw || '').trim();
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const tryParse = (candidate: string): Record<string, unknown> | null => {
    try {
      const obj = JSON.parse(candidate);
      return obj && typeof obj === 'object' ? (obj as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };

  let parsed = tryParse(unfenced);
  if (!parsed) {
    const start = unfenced.indexOf('{');
    const end = unfenced.lastIndexOf('}');
    if (start >= 0 && end > start) {
      parsed = tryParse(unfenced.slice(start, end + 1));
    }
  }

  if (parsed) {
    const pVal = typeof parsed[primaryKey] === 'string' ? (parsed[primaryKey] as string).trim() : '';
    const sVal = typeof parsed[secondaryKey] === 'string' ? (parsed[secondaryKey] as string).trim() : '';
    if (pVal || sVal) {
      return {
        primary: pVal || sVal,
        secondary: sVal || undefined,
        parsedJson: true
      };
    }
  }

  return { primary: trimmed, parsedJson: false };
}

const SCRIPT_REGEX_MAP: Record<string, RegExp> = {
  hi: /[\u0900-\u097F]/g,
  mr: /[\u0900-\u097F]/g,
  ta: /[\u0B80-\u0BFF]/g,
  te: /[\u0C00-\u0C7F]/g,
  kn: /[\u0C80-\u0CFF]/g,
  ml: /[\u0D00-\u0D7F]/g,
  bn: /[\u0980-\u09FF]/g,
  as: /[\u0980-\u09FF]/g,
  gu: /[\u0A80-\u0AFF]/g,
  pa: /[\u0A00-\u0A7F]/g,
  od: /[\u0B00-\u0B7F]/g,
  or: /[\u0B00-\u0B7F]/g,
  ur: /[\u0600-\u06FF]/g,
  zh: /[\u4E00-\u9FFF]/g,
  ja: /[\u3040-\u30FF\u4E00-\u9FFF]/g
};

function isAbortError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof DOMException && err.name === 'AbortError') return true;
  if (typeof err === 'object' && (err as { name?: string }).name === 'AbortError') return true;
  return err instanceof Error && err.message.toLowerCase().includes('aborted');
}

function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Operation aborted by user.', 'AbortError'));
  }
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Operation aborted by user.', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function createTimeoutSignal(
  parentSignal: AbortSignal | undefined,
  timeoutMs?: number
): { signal?: AbortSignal; cleanup: () => void; didTimeout: () => boolean } {
  if (!timeoutMs || timeoutMs <= 0) {
    return { signal: parentSignal, cleanup: () => {}, didTimeout: () => false };
  }
  const ctrl = new AbortController();
  let timedOut = false;
  const onAbort = () => ctrl.abort();
  if (parentSignal?.aborted) {
    ctrl.abort();
  } else if (parentSignal) {
    parentSignal.addEventListener('abort', onAbort, { once: true });
  }
  const timer = window.setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, timeoutMs);
  return {
    signal: ctrl.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      window.clearTimeout(timer);
      parentSignal?.removeEventListener('abort', onAbort);
    }
  };
}

function buildAuthHeaders(provider: KoshProviderSpec, apiKey: string): Record<string, string> {
  if (!provider.authHeader || !apiKey) return {};
  return {
    [provider.authHeader]: provider.authPrefix
      ? `${provider.authPrefix} ${apiKey}`
      : apiKey
  };
}

function isAggregatorProvider(provider: KoshProviderSpec): boolean {
  const id = provider.id.toLowerCase();
  const url = provider.baseUrl.toLowerCase();
  return id.includes('openrouter') || url.includes('openrouter.ai');
}

function formatDisplayLabel(
  resolvedModelId: string,
  provider: KoshProviderSpec
): string {
  if (isAggregatorProvider(provider)) {
    return resolvedModelId.endsWith('(OR)') ? resolvedModelId : `${resolvedModelId} (OR)`;
  }
  return resolvedModelId;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunk = 0x8000;
  let bin = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function unpackCanonicalText(payload: unknown): string {
  if (!payload) return '';
  if (typeof payload === 'string') return payload.trim();

  const root = payload as Record<string, unknown>;
  if (typeof root.output_text === 'string' && root.output_text.trim()) {
    return root.output_text.trim();
  }
  if (typeof root.translated_text === 'string' && root.translated_text.trim()) {
    return root.translated_text.trim();
  }

  const collected: string[] = [];
  const walk = (node: unknown, depth = 0) => {
    if (!node || depth > 7) return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }
    if (typeof node === 'object') {
      const obj = node as Record<string, unknown>;
      if (typeof obj.transcript === 'string' && obj.transcript.trim()) {
        collected.push(obj.transcript.trim());
      } else if (typeof obj.text === 'string' && obj.text.trim()) {
        collected.push(obj.text.trim());
      }
      for (const [k, v] of Object.entries(obj)) {
        if (
          k === 'text' ||
          k === 'transcript' ||
          k === 'uri' ||
          k === 'mime_type' ||
          k === 'mimeType' ||
          k === 'type' ||
          k === 'id' ||
          k === 'status' ||
          k === 'model'
        ) {
          continue;
        }
        walk(v, depth + 1);
      }
    }
  };

  if (Array.isArray(root.outputs)) {
    walk(root.outputs);
  } else if (Array.isArray(root.candidates)) {
    walk(root.candidates);
  } else if (Array.isArray(root.choices)) {
    walk(root.choices);
  } else {
    walk(root);
  }

  return collected.join('\n\n').trim();
}

function stitchChunkStrings(chunks: string[]): string {
  let merged = '';
  for (const raw of chunks) {
    const part = raw.trim();
    if (!part) continue;
    if (!merged) {
      merged = part;
      continue;
    }
    const tailWords = merged.split(/\s+/).slice(-6).join(' ').toLowerCase();
    const headWords = part.split(/\s+/).slice(0, 6).join(' ').toLowerCase();
    if (tailWords && headWords && tailWords === headWords) {
      const rest = part.split(/\s+/).slice(6).join(' ');
      merged = rest ? `${merged} ${rest}` : merged;
    } else {
      merged = `${merged} ${part}`;
    }
  }
  return merged.trim();
}

export function verifyUnicodeScript(
  text: string,
  targetLangCode: string,
  targetLangLabel: string,
  targetScriptName?: string
): { ok: boolean; reason?: string } {
  const cleaned = (text || '').trim();
  if (!cleaned) return { ok: false, reason: 'Empty translation output.' };

  const prefix = (targetLangCode || '').toLowerCase().split('-')[0];
  if (prefix === 'en' || prefix === 'fr' || prefix === 'de' || prefix === 'es') {
    return { ok: true };
  }

  const targetRegex = SCRIPT_REGEX_MAP[prefix];
  if (!targetRegex) return { ok: true };

  const targetCount = (cleaned.match(targetRegex) || []).length;
  const devanagariCount = (cleaned.match(/[\u0900-\u097F]/g) || []).length;

  if (prefix !== 'hi' && prefix !== 'mr') {
    if (devanagariCount > targetCount && devanagariCount >= 6) {
      return {
        ok: false,
        reason: `Output drifted into Devanagari instead of ${targetLangLabel} (${targetScriptName || prefix}).`
      };
    }
    if (cleaned.length >= 24 && targetCount < 4) {
      return {
        ok: false,
        reason: `Output lacks ${targetLangLabel} (${targetScriptName || prefix}) script characters.`
      };
    }
  }

  return { ok: true };
}

// ============================================================================
// On-Device ONNX Runtime Cache (local_onnx wire protocol)
// ============================================================================

export type OnnxTransformersLoader = () => Promise<{
  pipeline?: (
    task: string,
    model: string,
    opts?: Record<string, unknown>
  ) => Promise<(audio: Float32Array, opts?: Record<string, unknown>) => Promise<{ text?: string }>>;
}>;

let registeredOnnxLoader: OnnxTransformersLoader | null = null;
let cachedOnnxModelId = '';
let cachedOnnxPipeline:
  | ((audio: Float32Array, opts?: Record<string, unknown>) => Promise<{ text?: string }>)
  | null = null;

export function registerLocalOnnxLoader(loader: OnnxTransformersLoader): void {
  registeredOnnxLoader = loader;
}

export async function preloadLocalOnnxModel(
  modelId: string,
  onProgress?: (msg: string) => void
): Promise<string> {
  let transformers;
  try {
    if (registeredOnnxLoader) {
      transformers = await registeredOnnxLoader();
    } else {
      const dynamicImport = new Function('m', 'return import(m)') as (
        mod: string
      ) => ReturnType<OnnxTransformersLoader>;
      transformers = await dynamicImport('@huggingface/transformers');
    }
  } catch {
    throw new Error(
      'On-device ONNX runtime (@huggingface/transformers) is not registered or bundled in this app.'
    );
  }
  if (!transformers?.pipeline) {
    throw new Error('ONNX ASR pipeline unavailable.');
  }

  if (!cachedOnnxPipeline || cachedOnnxModelId !== modelId) {
    onProgress?.(`ONNX (${modelId}): Downloading & caching model weights...`);
    cachedOnnxPipeline = await transformers.pipeline('automatic-speech-recognition', modelId, {
      dtype: 'q8',
      progress_callback: (info: { status?: string; progress?: number }) => {
        if (info?.status === 'progress' && typeof info.progress === 'number') {
          onProgress?.(`ONNX (${modelId}): Caching ${Math.round(info.progress)}%...`);
        }
      }
    });
    cachedOnnxModelId = modelId;
  }

  return `${modelId} cached for offline execution.`;
}

// ============================================================================
// Wire Protocol Adapters (5 Uniform Adapters + OpenRouter 402 & Usage Tracking)
// ============================================================================

async function runOpenAiChatAdapter(
  target: ResolvedModelTarget,
  systemPrompt: string,
  userContent: string,
  signal?: AbortSignal,
  opts?: {
    goal?: RoutingGoal;
    onOpenRouterCreditExhausted?: (limitSource: string) => void;
    onInFlightRetry?: (retryAfterSec: number) => void;
  }
): Promise<AdapterExecutionOutput> {
  const { provider, model, apiKey } = target;
  const cleanBase = provider.baseUrl.replace(/\/+$/, '');
  const endpointPath = model.endpointPath || '/chat/completions';
  const endpoint = endpointPath.startsWith('http')
    ? endpointPath
    : cleanBase.endsWith('/v1') && endpointPath.startsWith('/v1/')
    ? `${cleanBase}${endpointPath.slice(3)}`
    : `${cleanBase}${endpointPath.startsWith('/') ? '' : '/'}${endpointPath}`;

  const isOR = isAggregatorProvider(provider);
  const bodyObj: Record<string, unknown> = {
    model: model.id,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userContent }
    ],
    temperature: 0.2,
    ...(model.requestDefaults || {})
  };

  if (isOR && !isFreeModel(model)) {
    if (opts?.goal === 'cheapest') {
      bodyObj.provider = { sort: 'price' };
    } else if (opts?.goal === 'fastest') {
      bodyObj.provider = { sort: 'throughput' };
    }
  }

  let attempts = 0;
  while (attempts < 2) {
    attempts++;
    const guarded = createTimeoutSignal(signal, provider.timeoutMs);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        signal: guarded.signal,
        headers: {
          'Content-Type': 'application/json',
          ...buildAuthHeaders(provider, apiKey)
        },
        body: JSON.stringify(bodyObj)
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        if (isOR && res.status === 402) {
          let limitSource = 'openrouter_credits';
          try {
            const parsedErr = JSON.parse(errText) as {
              error?: { metadata?: { limit_source?: string } };
            };
            if (parsedErr?.error?.metadata?.limit_source) {
              limitSource = parsedErr.error.metadata.limit_source;
            }
          } catch {
            // fallback to default limitSource
          }

          if (limitSource === 'openrouter_in_flight_budget' && attempts === 1) {
            const retryHeader = Number(res.headers.get('Retry-After'));
            const waitSec = Number.isFinite(retryHeader) && retryHeader > 0 ? Math.min(5, retryHeader) : 2;
            opts?.onInFlightRetry?.(waitSec);
            guarded.cleanup();
            await abortableDelay(waitSec * 1000, signal);
            continue;
          }

          opts?.onOpenRouterCreditExhausted?.(limitSource);
          throw new OpenRouterCreditExhaustedError(
            `${provider.label} HTTP 402 (${limitSource}): ${errText.slice(0, 160) || 'Insufficient credits'}`,
            limitSource
          );
        }

        throw new Error(
          `${provider.label} HTTP ${res.status}: ${errText.slice(0, 180) || res.statusText}`
        );
      }

      const json = (await res.json()) as {
        model?: string;
        choices?: Array<{ message?: { content?: string } }>;
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          total_tokens?: number;
          cost?: number;
        };
      };
      const text = (json.choices?.[0]?.message?.content || unpackCanonicalText(json)).trim();
      const inputTokens = json.usage?.prompt_tokens ?? estimateTextTokens(`${systemPrompt}\n${userContent}`);
      const outputTokens = json.usage?.completion_tokens ?? estimateTextTokens(text);
      const usageTokens: TokenUsageMetrics = {
        inputTokens,
        outputTokens,
        totalTokens: json.usage?.total_tokens ?? inputTokens + outputTokens
      };
      const est = estimateCostUsdForStep(model, {
        textInputTokens: inputTokens,
        outputTokens
      });
      const actualCostUsd =
        typeof json.usage?.cost === 'number'
          ? Number(json.usage.cost.toFixed(6))
          : est.costUsd ?? undefined;

      return {
        text,
        resolvedModelId:
          typeof json.model === 'string' && json.model.trim() ? json.model.trim() : model.id,
        usageTokens,
        actualCostUsd
      };
    } catch (err) {
      if (guarded.didTimeout() && !signal?.aborted) {
        throw new Error(
          `${provider.label} timed out after ${Math.round((provider.timeoutMs || 25000) / 1000)}s.`
        );
      }
      throw err;
    } finally {
      guarded.cleanup();
    }
  }

  throw new Error(`${provider.label} failed after retry.`);
}

async function uploadToFilesApi(
  provider: KoshProviderSpec,
  apiKey: string,
  blob: Blob,
  displayName: string,
  signal?: AbortSignal,
  onProgress?: (msg: string) => void
): Promise<{ name: string; uri: string; mimeType: string }> {
  const cleanBase = provider.baseUrl.replace(/\/+$/, '');
  const urlObj = new URL(cleanBase);
  const apiVer = urlObj.pathname.replace(/^\/+|\/+$/g, '') || 'v1beta';
  const startUrl = `${urlObj.origin}/upload/${apiVer}/files`;
  const mimeType = (blob.type || 'audio/wav').split(';')[0].trim() || 'audio/wav';
  const chunkBytes = provider.filesApi?.chunkBytes || 8 * 1024 * 1024;

  onProgress?.(`Uploading ${(blob.size / (1024 * 1024)).toFixed(1)} MB to ${provider.label} Files API...`);

  const startRes = await fetch(startUrl, {
    method: 'POST',
    signal,
    headers: {
      ...buildAuthHeaders(provider, apiKey),
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(blob.size),
      'X-Goog-Upload-Header-Content-Type': mimeType,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ file: { display_name: displayName.slice(0, 120) || 'yantra-media' } })
  });

  if (!startRes.ok) {
    const errText = await startRes.text().catch(() => '');
    throw new Error(`Files API init failed (${startRes.status}): ${errText.slice(0, 160)}`);
  }

  const uploadUrl = startRes.headers.get('x-goog-upload-url');
  if (!uploadUrl) throw new Error('Files API did not return x-goog-upload-url.');

  let offset = 0;
  let finalMeta: Record<string, unknown> | null = null;
  while (offset < blob.size) {
    const end = Math.min(blob.size, offset + chunkBytes);
    const isLast = end >= blob.size;
    const res = await fetch(uploadUrl, {
      method: 'POST',
      signal,
      headers: {
        'X-Goog-Upload-Offset': String(offset),
        'X-Goog-Upload-Command': isLast ? 'upload, finalize' : 'upload'
      },
      body: blob.slice(offset, end)
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Files API chunk failed (${res.status}): ${errText.slice(0, 160)}`);
    }
    offset = end;
    if (isLast) {
      finalMeta = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    }
  }

  const fileObj = ((finalMeta?.file as Record<string, unknown>) || finalMeta || {}) as {
    name?: string;
    uri?: string;
    mimeType?: string;
    state?: string;
  };
  if (!fileObj.uri || !fileObj.name) {
    throw new Error('Files API finalized without file URI.');
  }

  let state = fileObj.state || 'ACTIVE';
  const statusUrl = `${urlObj.origin}/${apiVer}/${fileObj.name}`;
  let attempts = 0;
  while (state === 'PROCESSING') {
    attempts++;
    await abortableDelay(Math.min(3000, 1000 + attempts * 350), signal);
    const poll = await fetch(statusUrl, {
      method: 'GET',
      signal,
      headers: buildAuthHeaders(provider, apiKey)
    });
    if (!poll.ok) break;
    const polled = (await poll.json()) as { state?: string; error?: { message?: string } };
    state = polled.state || 'ACTIVE';
    if (state === 'FAILED') {
      throw new Error(polled.error?.message || 'Uploaded file processing failed.');
    }
  }

  return { name: fileObj.name, uri: fileObj.uri, mimeType: fileObj.mimeType || mimeType };
}

async function deleteUploadedFile(provider: KoshProviderSpec, apiKey: string, fileName: string) {
  if (!fileName) return;
  try {
    const urlObj = new URL(provider.baseUrl.replace(/\/+$/, ''));
    const apiVer = urlObj.pathname.replace(/^\/+|\/+$/g, '') || 'v1beta';
    await fetch(`${urlObj.origin}/${apiVer}/${fileName}`, {
      method: 'DELETE',
      headers: buildAuthHeaders(provider, apiKey)
    });
  } catch {
    // ignore cleanup failures
  }
}

async function runGeminiGenerateAdapter(
  target: ResolvedModelTarget,
  opts: {
    systemPrompt: string;
    userText?: string;
    audioBlob?: Blob;
    audioTitle?: string;
    durationSec?: number;
    responseMimeType?: string;
    signal?: AbortSignal;
    onProgress?: (msg: string) => void;
  }
): Promise<AdapterExecutionOutput> {
  const { provider, model, apiKey } = target;
  const cleanBase = provider.baseUrl.replace(/\/+$/, '');
  const endpoint = `${cleanBase}/models/${encodeURIComponent(model.id)}:generateContent`;

  const parts: Array<Record<string, unknown>> = [
    { text: opts.userText ? `${opts.systemPrompt}\n\n${opts.userText}` : opts.systemPrompt }
  ];

  let uploadedName = '';
  try {
    if (opts.audioBlob) {
      const inlineMax = provider.filesApi?.inlineMaxBytes ?? 12 * 1024 * 1024;
      const asyncSec = model.constraints?.asyncThresholdSec ?? 600;
      const needsFilesApi =
        Boolean(provider.filesApi?.enabled) &&
        (opts.audioBlob.size > inlineMax ||
          (typeof opts.durationSec === 'number' && opts.durationSec > asyncSec));

      if (needsFilesApi) {
        const uploaded = await uploadToFilesApi(
          provider,
          apiKey,
          opts.audioBlob,
          opts.audioTitle || 'yantra-audio',
          opts.signal,
          opts.onProgress
        );
        uploadedName = uploaded.name;
        parts.push({ fileData: { mimeType: uploaded.mimeType, fileUri: uploaded.uri } });
      } else {
        const mimeType = (opts.audioBlob.type || 'audio/wav').split(';')[0].trim() || 'audio/wav';
        const base64 = arrayBufferToBase64(await opts.audioBlob.arrayBuffer());
        parts.push({ inlineData: { mimeType, data: base64 } });
      }
    }

    const generationConfig: Record<string, unknown> = {
      temperature: 0.15,
      ...(model.requestDefaults || {})
    };
    if (opts.responseMimeType) {
      generationConfig.responseMimeType = opts.responseMimeType;
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      signal: opts.signal,
      headers: {
        'Content-Type': 'application/json',
        ...buildAuthHeaders(provider, apiKey)
      },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig
      })
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`${provider.label} HTTP ${res.status}: ${errText.slice(0, 180) || res.statusText}`);
    }

    const json = (await res.json()) as {
      modelVersion?: string;
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        totalTokenCount?: number;
      };
    };
    const text =
      (json.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') ||
        unpackCanonicalText(json)).trim();

    const inputTokens =
      json.usageMetadata?.promptTokenCount ??
      estimateTextTokens(`${opts.systemPrompt} ${opts.userText || ''}`) +
        (opts.audioBlob ? Math.round((opts.durationSec || 30) * 25) : 0);
    const outputTokens = json.usageMetadata?.candidatesTokenCount ?? estimateTextTokens(text);
    const usageTokens: TokenUsageMetrics = {
      inputTokens,
      outputTokens,
      totalTokens: json.usageMetadata?.totalTokenCount ?? inputTokens + outputTokens
    };

    const pricing = resolveModelPricing(model);
    let actualCostUsd: number | undefined;
    if (pricing.confidence !== 'unlisted') {
      const inputRate = opts.audioBlob ? pricing.audioInputPer1MTokensUsd : pricing.inputPer1MTokensUsd;
      actualCostUsd = Number(
        (
          (inputTokens / 1_000_000) * inputRate +
          (outputTokens / 1_000_000) * pricing.outputPer1MTokensUsd
        ).toFixed(6)
      );
    }

    return {
      text,
      resolvedModelId:
        typeof json.modelVersion === 'string' && json.modelVersion.trim()
          ? json.modelVersion.trim()
          : model.id,
      usageTokens,
      actualCostUsd
    };
  } finally {
    if (uploadedName) {
      await deleteUploadedFile(provider, apiKey, uploadedName);
    }
  }
}

async function runGeminiInteractionsAdapter(
  target: ResolvedModelTarget,
  opts: {
    audioBlob: Blob;
    audioTitle: string;
    durationSec?: number;
    languageHint?: string;
    diarize?: boolean;
    signal?: AbortSignal;
    onProgress?: (msg: string) => void;
  }
): Promise<AdapterExecutionOutput> {
  const { provider, model, apiKey } = target;
  const urlObj = new URL(provider.baseUrl.replace(/\/+$/, ''));
  const apiVer = urlObj.pathname.replace(/^\/+|\/+$/g, '') || 'v1beta';
  const endpoint = `${urlObj.origin}/${apiVer}/interactions`;

  const uploaded = await uploadToFilesApi(
    provider,
    apiKey,
    opts.audioBlob,
    opts.audioTitle,
    opts.signal,
    opts.onProgress
  );

  try {
    const asyncThreshold = model.constraints?.asyncThresholdSec ?? 600;
    const diarizeCap = model.constraints?.diarizationMaxSec ?? 900;
    const useBackground =
      typeof opts.durationSec === 'number' && opts.durationSec > asyncThreshold;
    const allowDiarize =
      Boolean(opts.diarize) &&
      (typeof opts.durationSec !== 'number' || opts.durationSec <= diarizeCap);

    const defaults = (model.requestDefaults || {}) as Record<string, unknown>;
    const baseMode: Record<string, unknown> =
      typeof defaults.mode === 'object' && defaults.mode !== null
        ? { ...(defaults.mode as Record<string, unknown>) }
        : { type: 'verbatim', timestamp_granularities: ['word'] };

    if (allowDiarize) {
      const dField = typeof defaults.diarizationField === 'string' ? defaults.diarizationField : 'diarization_mode';
      const dVal = defaults.diarizationValue ?? 'speaker';
      baseMode[dField] = dVal;
    }

    const transcriptionConfig: Record<string, unknown> = { mode: baseMode };
    if (opts.languageHint && opts.languageHint !== 'auto') {
      transcriptionConfig.language_codes = [opts.languageHint];
    }

    const parts: string[] = [];
    let continuationToken: string | undefined;
    let resolvedModel = model.id;
    let rounds = 0;

    while (rounds < 12) {
      rounds++;
      const reqBody: Record<string, unknown> = {
        model: model.id,
        input: [{ type: 'audio', uri: uploaded.uri, mime_type: uploaded.mimeType }],
        generation_config: { transcription_config: transcriptionConfig }
      };
      if (useBackground) reqBody.background = true;
      if (continuationToken) reqBody.continuation_token = continuationToken;

      opts.onProgress?.(
        `${model.label}: ${useBackground ? 'Running background transcription' : 'Transcribing'}...`
      );

      const res = await fetch(endpoint, {
        method: 'POST',
        signal: opts.signal,
        headers: {
          'Content-Type': 'application/json',
          ...buildAuthHeaders(provider, apiKey)
        },
        body: JSON.stringify(reqBody)
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`Interactions HTTP ${res.status}: ${errText.slice(0, 200) || res.statusText}`);
      }

      let interaction = (await res.json()) as {
        id?: string;
        model?: string;
        status?: string;
        continuation_token?: string;
        error?: { message?: string };
      };
      if (interaction.model?.trim()) resolvedModel = interaction.model.trim();

      let polls = 0;
      while (
        interaction.status === 'in_progress' ||
        interaction.status === 'queued' ||
        interaction.status === 'running'
      ) {
        if (!interaction.id) break;
        polls++;
        await abortableDelay(polls <= 4 ? 1200 : 2500, opts.signal);
        const pollRes = await fetch(`${endpoint}/${encodeURIComponent(interaction.id)}`, {
          method: 'GET',
          signal: opts.signal,
          headers: buildAuthHeaders(provider, apiKey)
        });
        if (!pollRes.ok) {
          throw new Error(`Interaction poll failed (${pollRes.status}).`);
        }
        interaction = (await pollRes.json()) as typeof interaction;
        if (interaction.model?.trim()) resolvedModel = interaction.model.trim();
      }

      if (interaction.status === 'failed' || interaction.status === 'cancelled') {
        throw new Error(interaction.error?.message || `Interaction ${interaction.status}.`);
      }

      const extracted = unpackCanonicalText(interaction);
      if (extracted) parts.push(extracted);

      if (interaction.status === 'requires_continuation' && interaction.continuation_token) {
        continuationToken = interaction.continuation_token;
        continue;
      }
      break;
    }

    const joined = parts.join('\n\n').trim();
    const est = estimateCostUsdForStep(model, {
      textInputTokens: 0,
      outputTokens: estimateTextTokens(joined),
      audioSec: opts.durationSec || 30
    });

    return {
      text: joined,
      resolvedModelId: resolvedModel,
      actualCostUsd: est.costUsd ?? undefined
    };
  } finally {
    await deleteUploadedFile(provider, apiKey, uploaded.name);
  }
}

async function runMultipartSttAdapter(
  target: ResolvedModelTarget,
  opts: {
    audioBlob: Blob;
    languageHint?: string;
    diarize?: boolean;
    signal?: AbortSignal;
    onProgress?: (msg: string) => void;
  }
): Promise<AdapterExecutionOutput> {
  const { provider, model, apiKey } = target;
  const cleanBase = provider.baseUrl.replace(/\/+$/, '');
  const endpointPath = model.endpointPath || '/audio/transcriptions';
  const endpoint = endpointPath.startsWith('http')
    ? endpointPath
    : `${cleanBase}${endpointPath.startsWith('/') ? '' : '/'}${endpointPath}`;

  const chunkSec = model.chunking?.chunkSec ?? 25;
  const overlapSec = model.chunking?.overlapSec ?? 1.5;
  const concurrency = model.chunking?.concurrency ?? 3;
  const defaults = (model.requestDefaults || {}) as Record<string, unknown>;
  const hasDualOutput = model.capabilities.includes('polish_dual_output');

  const plan = await sliceAudioToWavChunks(
    opts.audioBlob,
    chunkSec,
    overlapSec,
    opts.onProgress
  );

  const sendChunk = async (wavBlob: Blob): Promise<AdapterExecutionOutput> => {
    const form = new FormData();
    form.append('file', wavBlob, 'chunk.wav');
    form.append('model', model.id);

    const langFallback =
      typeof defaults.languageFallback === 'string' ? defaults.languageFallback : 'unknown';
    const langVal =
      opts.languageHint && opts.languageHint !== 'auto' ? opts.languageHint : langFallback;
    if (langVal) {
      form.append('language_code', langVal);
    }

    if (typeof defaults.mode === 'string') {
      form.append('mode', defaults.mode);
    }

    if (opts.diarize && model.capabilities.includes('diarize')) {
      const dField =
        typeof defaults.diarizationField === 'string'
          ? defaults.diarizationField
          : 'with_diarization';
      form.append(dField, 'true');
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      signal: opts.signal,
      headers: buildAuthHeaders(provider, apiKey),
      body: form
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`${provider.label} HTTP ${res.status}: ${errText.slice(0, 180) || res.statusText}`);
    }

    const json = (await res.json()) as {
      model?: string;
      transcript?: string;
      text?: string;
      usage?: { cost_inr?: number; cost_usd?: number };
      diarized_transcript?: {
        entries?: Array<{ speaker_id?: string; transcript?: string }>;
      };
    };

    const entries = json.diarized_transcript?.entries;
    const speakerSegments =
      opts.diarize && Array.isArray(entries)
        ? entries
            .filter((e) => e.transcript && e.transcript.trim())
            .map((e, i) => ({
              speakerId: e.speaker_id?.trim() || `Speaker ${i + 1}`,
              text: e.transcript!.trim()
            }))
        : undefined;

    const rawTranscript = (json.transcript || json.text || '').trim();
    const polishedTranscript = hasDualOutput && json.text ? json.text.trim() : undefined;

    let chunkCostUsd: number | undefined;
    if (typeof json.usage?.cost_usd === 'number') {
      chunkCostUsd = json.usage.cost_usd;
    } else if (typeof json.usage?.cost_inr === 'number') {
      chunkCostUsd = Number((json.usage.cost_inr / INR_PER_USD).toFixed(6));
    }

    return {
      text:
        speakerSegments && speakerSegments.length > 0
          ? speakerSegments.map((s) => `[${s.speakerId}] ${s.text}`).join('\n\n')
          : rawTranscript,
      secondaryText: polishedTranscript,
      speakerSegments,
      resolvedModelId: typeof json.model === 'string' && json.model.trim() ? json.model.trim() : model.id,
      actualCostUsd: chunkCostUsd
    };
  };

  if (plan.isShortClip) {
    opts.onProgress?.(`${model.label}: Transcribing (${Math.round(plan.totalDurationSec)}s)...`);
    const single = await sendChunk(plan.chunks[0].wavBlob);
    if (single.actualCostUsd === undefined) {
      const est = estimateCostUsdForStep(model, {
        textInputTokens: 0,
        outputTokens: 0,
        audioSec: plan.totalDurationSec
      });
      single.actualCostUsd = est.costUsd ?? undefined;
    }
    return single;
  }

  const total = plan.chunks.length;
  const outputs = new Array<AdapterExecutionOutput>(total);
  let nextIdx = 0;
  let done = 0;

  opts.onProgress?.(`${model.label}: Dispatching ${total} chunks (${concurrency}x parallel)...`);

  const worker = async () => {
    while (true) {
      if (opts.signal?.aborted) {
        throw new DOMException('Operation aborted by user.', 'AbortError');
      }
      const idx = nextIdx++;
      if (idx >= total) break;
      outputs[idx] = await sendChunk(plan.chunks[idx].wavBlob);
      done++;
      opts.onProgress?.(`${model.label}: ${done}/${total} chunks complete...`);
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, total) }, () => worker()));

  const allSegments = outputs.flatMap((o) => o.speakerSegments || []);
  const stitchedRaw =
    allSegments.length > 0
      ? allSegments.map((s) => `[${s.speakerId}] ${s.text}`).join('\n\n')
      : stitchChunkStrings(outputs.map((o) => o.text));
  const stitchedPolished = hasDualOutput
    ? stitchChunkStrings(outputs.map((o) => o.secondaryText || o.text))
    : undefined;

  const summedCost = outputs.reduce((acc, o) => acc + (o.actualCostUsd || 0), 0);
  const est = estimateCostUsdForStep(model, {
    textInputTokens: 0,
    outputTokens: 0,
    audioSec: plan.totalDurationSec
  });

  return {
    text: stitchedRaw,
    secondaryText: stitchedPolished,
    speakerSegments: allSegments.length > 0 ? allSegments : undefined,
    resolvedModelId: outputs.find((o) => o.resolvedModelId)?.resolvedModelId || model.id,
    actualCostUsd: summedCost > 0 ? Number(summedCost.toFixed(6)) : est.costUsd ?? undefined
  };
}

async function runLocalOnnxAdapter(
  model: KoshModelSpec,
  audioBlob: Blob,
  languageHint?: string,
  onProgress?: (msg: string) => void
): Promise<AdapterExecutionOutput> {
  await preloadLocalOnnxModel(model.id, onProgress);
  onProgress?.(`ONNX (${model.id}): Decoding 16 kHz audio locally...`);
  const { samples } = await decodeBlobTo16kMonoFloat32(audioBlob);

  const prefix = (languageHint || '').toLowerCase().split('-')[0];
  const LANG_NAMES: Record<string, string> = {
    hi: 'hindi',
    mr: 'marathi',
    ta: 'tamil',
    te: 'telugu',
    kn: 'kannada',
    ml: 'malayalam',
    bn: 'bengali',
    as: 'assamese',
    pa: 'punjabi',
    gu: 'gujarati',
    ur: 'urdu',
    fr: 'french',
    de: 'german',
    es: 'spanish',
    zh: 'chinese',
    ja: 'japanese',
    en: 'english'
  };

  const out = await cachedOnnxPipeline!(samples, {
    chunk_length_s: 25,
    stride_length_s: 4,
    language: LANG_NAMES[prefix] || 'english',
    task: 'transcribe'
  });

  return {
    text: (out?.text || '').trim(),
    resolvedModelId: model.id,
    actualCostUsd: 0
  };
}

// ============================================================================
// Contract-Driven YantraTaskRunner Factory (with Block 1 CaaS Planner)
// ============================================================================

export function createYantraTaskRunner(
  options: YantraTaskRunnerOptions
): YantraTaskRunner {
  // Session-level flag tripped only when OpenRouter returns 402 for credits/key limit
  // (NEVER tripped for transient openrouter_in_flight_budget 402s)
  let openRouterFreeOnly = false;
  const appId = options.appId || 'yantra-app';
  const autoRecordLedger = options.autoRecordWalletLedger !== false;

  let ledgerDepth = 0;

  async function withLedgerScope<T>(
    capability: string,
    fn: () => Promise<YantraTaskResult<T>>,
    note?: string
  ): Promise<YantraTaskResult<T>> {
    ledgerDepth++;
    try {
      const res = await fn();
      if (ledgerDepth === 1) {
        recordLedgerIfEnabled(capability, res, note);
      }
      return res;
    } finally {
      ledgerDepth = Math.max(0, ledgerDepth - 1);
    }
  }

  function recordLedgerIfEnabled<T>(
    capability: string,
    result: YantraTaskResult<T>,
    note?: string
  ): YantraTaskResult<T> {
    if (!autoRecordLedger || !options.vaultManager?.isVaultUnlocked()) {
      return result;
    }
    const totalDurationMs = result.trace.reduce((acc, row) => acc + (row.durationMs || 0), 0);
    try {
      options.vaultManager.recordWalletLedgerEntry({
        appId,
        capability,
        providerId: result.resolvedProviderId,
        modelId: result.resolvedModelId,
        goal: result.goalApplied,
        strategy: result.strategyUsed,
        predictedCostUsd: result.estimatedCostUsd ?? null,
        actualCostUsd: typeof result.actualCostUsd === 'number' ? result.actualCostUsd : 0,
        inputTokens: result.usageTokens?.inputTokens,
        outputTokens: result.usageTokens?.outputTokens,
        durationMs: totalDurationMs,
        note
      });
    } catch {
      // never fail a completed AI call on ledger write
    }
    return result;
  }

  function handleProvider402IfNeeded(providerId: string, err: unknown): void {
    if (!options.vaultManager?.isVaultUnlocked()) return;
    if (err instanceof OpenRouterCreditExhaustedError) {
      options.vaultManager.markProviderWalletExhausted(providerId, err.limitSource);
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('HTTP 402')) {
      options.vaultManager.markProviderWalletExhausted(providerId, 'http_402');
    }
  }

  async function resolveActiveCatalog(): Promise<KoshCatalog> {
    if (options.getCatalog) return options.getCatalog();
    if (options.vaultManager) return catalogFromVaultManager(options.vaultManager);
    throw new Error('YantraTaskRunner requires either vaultManager or getCatalog.');
  }

  function resolveKey(providerId: string): string {
    if (options.getProviderKey) return (options.getProviderKey(providerId) || '').trim();
    if (options.vaultManager) {
      return options.vaultManager.isVaultUnlocked()
        ? (options.vaultManager.getProviderKey(providerId) || '').trim()
        : '';
    }
    return '';
  }

  function isSelectedInRoster(modelId: string): boolean {
    if (options.isModelSelected) return options.isModelSelected(modelId);
    if (options.vaultManager) {
      const selected = options.vaultManager.getSelectedModelIds();
      return selected.includes(modelId);
    }
    return true;
  }

  async function listKeyedCandidates(
    capabilities: RuntimeModelCapability[],
    preferredModelId?: string,
    allowLocal = false,
    goal?: RoutingGoal
  ): Promise<ResolvedModelTarget[]> {
    const catalog = await resolveActiveCatalog();
    const all: ResolvedModelTarget[] = [];

    for (const provider of catalog.providers) {
      const key = resolveKey(provider.id);
      const isLocal = provider.defaultWireProtocol === 'local_onnx';
      if (isLocal && !allowLocal) continue;
      if (!isLocal && !key) continue;

      for (const model of provider.models) {
        if (!isSelectedInRoster(model.id)) continue;
        const matches = capabilities.some((cap) => model.capabilities.includes(cap));
        if (!matches) continue;
        if (openRouterFreeOnly && isAggregatorProvider(provider) && !isFreeModel(model)) {
          continue;
        }
        all.push({
          provider,
          model: { ...model, providerId: provider.id },
          apiKey: key
        });
      }
    }

    if (goal) {
      all.sort((a, b) => {
        if (goal === 'cheapest') {
          const ca = estimateCostUsdForStep(a.model, { textInputTokens: 500, outputTokens: 200, audioSec: 60 }).costUsd;
          const cb = estimateCostUsdForStep(b.model, { textInputTokens: 500, outputTokens: 200, audioSec: 60 }).costUsd;
          const va = ca === null ? Number.POSITIVE_INFINITY : ca;
          const vb = cb === null ? Number.POSITIVE_INFINITY : cb;
          if (va !== vb) return va - vb;
          return estimateModelBaseLatencySec(a.model, 30) - estimateModelBaseLatencySec(b.model, 30);
        }
        if (goal === 'fastest') {
          return estimateModelBaseLatencySec(a.model, 30) - estimateModelBaseLatencySec(b.model, 30);
        }
        return estimateModelQualityScore(b.model) - estimateModelQualityScore(a.model);
      });
    }

    if (!preferredModelId) return all;
    const preferred = all.filter((c) => c.model.id === preferredModelId);
    const rest = all.filter((c) => c.model.id !== preferredModelId);
    return [...preferred, ...rest];
  }

  async function findTargetById(modelId: string, providerId?: string): Promise<ResolvedModelTarget | null> {
    const catalog = await resolveActiveCatalog();
    for (const provider of catalog.providers) {
      if (providerId && provider.id !== providerId) continue;
      const key = resolveKey(provider.id);
      const isLocal = provider.defaultWireProtocol === 'local_onnx';
      if (!isLocal && !key) continue;
      const found = provider.models.find((m) => m.id === modelId);
      if (found) {
        return { provider, model: { ...found, providerId: provider.id }, apiKey: key };
      }
    }
    return null;
  }

  function makeLocalOfflineTarget(whisperSize?: 'base' | 'small', preferredId?: string): ResolvedModelTarget {
    const offlineModelId =
      preferredId || (whisperSize === 'small' ? 'Xenova/whisper-small' : 'Xenova/whisper-base');
    return {
      provider: {
        id: 'local',
        label: 'On-Device Offline Runtime',
        baseUrl: 'local://onnx',
        authHeader: '',
        authPrefix: '',
        defaultWireProtocol: 'local_onnx',
        models: []
      },
      model: {
        id: offlineModelId,
        label: offlineModelId,
        providerId: 'local',
        wireProtocol: 'local_onnx',
        capabilities: ['stt', 'offline']
      },
      apiKey: ''
    };
  }

  function pickPlanIdForGoal(
    plans: CapabilityPlanOption[],
    goal: RoutingGoal,
    preferred?: { modelId?: string; llmModelId?: string; strict?: boolean }
  ): string {
    if (plans.length === 0) return '';
    if (preferred?.strict && (preferred.llmModelId || preferred.modelId)) {
      const wantLlm = preferred.llmModelId?.trim();
      const wantMain = preferred.modelId?.trim();
      if (wantLlm) {
        const matchLlm = plans.find((p) => p.steps.some((s) => s.modelId === wantLlm));
        if (matchLlm) return matchLlm.id;
      }
      if (wantMain) {
        const matchMain = plans.find((p) => p.steps.some((s) => s.modelId === wantMain));
        if (matchMain) return matchMain.id;
      }
    }
    if (goal === 'cheapest') {
      const sorted = [...plans].sort(compareByCheapest);
      return sorted[0].id;
    }
    if (goal === 'fastest') {
      const sorted = [...plans].sort((a, b) => a.estimatedLatencySec - b.estimatedLatencySec);
      return sorted[0].id;
    }
    const taggedBest = plans.find((p) => p.recommendedFor.includes('best_quality'));
    return taggedBest ? taggedBest.id : plans[plans.length - 1].id;
  }

  function tagRecommendations(plans: CapabilityPlanOption[]): void {
    if (plans.length === 0) return;
    const cheapest = [...plans].sort(compareByCheapest)[0];
    const fastest = [...plans].sort((a, b) => a.estimatedLatencySec - b.estimatedLatencySec)[0];
    if (cheapest && !cheapest.recommendedFor.includes('cheapest')) {
      cheapest.recommendedFor.push('cheapest');
    }
    if (fastest && !fastest.recommendedFor.includes('fastest')) {
      fastest.recommendedFor.push('fastest');
    }
    if (!plans.some((p) => p.recommendedFor.includes('best_quality'))) {
      plans[0].recommendedFor.push('best_quality');
    }
  }

  const runner: YantraTaskRunner = {
    async planCapability(input: PlanCapabilityInput): Promise<CapabilityPlanResult> {
      const goal: RoutingGoal = input.goal || 'cheapest';
      const isOffline = Boolean(input.offlineMode || options.isOffline?.());
      const plans: CapabilityPlanOption[] = [];

      const audioSec = estimateAudioDurationSec(input.media);
      const estSpokenRawTokens = Math.max(30, Math.round((audioSec / 60) * 200));
      const estPolishedTokens = Math.max(20, Math.round(estSpokenRawTokens * 0.65));
      const estSummaryTokens = Math.max(60, Math.round(Math.min(600, estSpokenRawTokens * 0.35)));
      const cachedText = (input.cachedTranscript || input.media?.cachedTranscript || input.text || '').trim();

      if (input.task === 'ramble') {
        const wantDual = Boolean(input.includeRawTranscript);

        if (isOffline) {
          const local = makeLocalOfflineTarget('base', input.preferredModelId);
          plans.push({
            id: 'ramble_offline_onnx',
            label: 'Offline On-Device Whisper',
            strategy: 'offline_local_onnx',
            recommendedFor: ['cheapest', 'fastest', 'best_quality'],
            hops: 1,
            steps: [
              {
                role: 'Offline STT',
                providerId: local.provider.id,
                modelId: local.model.id,
                modelLabel: local.model.label,
                wireProtocol: 'local_onnx'
              }
            ],
            predictedInputTokens: 0,
            predictedOutputTokens: estSpokenRawTokens,
            predictedAudioSec: audioSec,
            estimatedCostUsd: 0,
            estimatedCostInr: 0,
            pricingConfidence: 'free',
            estimatedLatencySec: estimateModelBaseLatencySec(local.model, audioSec),
            tradeoffNote: 'Air-gapped on-device execution ($0.00); verbatim transcription only.'
          });
        } else {
          // Option 1: Native Dual-Output Endpoint (e.g. Sarvam dictate-v1)
          const nativeDuals = await listKeyedCandidates(['polish_dual_output'], input.preferredModelId, false, 'fastest');
          if (nativeDuals.length > 0) {
            const t = nativeDuals[0];
            const est = estimateCostUsdForStep(t.model, { textInputTokens: 0, outputTokens: 0, audioSec });
            plans.push({
              id: `ramble_native_dual::${t.provider.id}::${t.model.id}`,
              label: `1-Pass Native Dual (${t.model.label})`,
              strategy: 'native_dual_1pass',
              recommendedFor: ['fastest'],
              hops: 1,
              steps: [
                {
                  role: 'Native Dual Audio → Raw + Polished',
                  providerId: t.provider.id,
                  modelId: t.model.id,
                  modelLabel: t.model.label,
                  wireProtocol: t.model.wireProtocol
                }
              ],
              predictedInputTokens: 0,
              predictedOutputTokens: 0,
              predictedAudioSec: audioSec,
              estimatedCostUsd: est.costUsd,
              estimatedCostInr: est.costUsd !== null ? Number((est.costUsd * INR_PER_USD).toFixed(2)) : null,
              pricingConfidence: est.confidence,
              estimatedLatencySec: estimateModelBaseLatencySec(t.model, audioSec),
              tradeoffNote: '1 hop, 0 LLM tokens; returns both verbatim & cleaned text natively.'
            });
          }

          // Option 2: 1-Pass Multimodal Audio → Polished (or Dual JSON)
          const multimodalAudio = (
            await listKeyedCandidates(['multimodal_audio'], input.preferredModelId, false, goal)
          ).filter((c) => c.model.wireProtocol === 'gemini_generate');

          if (multimodalAudio.length > 0) {
            const cheapestMm = [...multimodalAudio].sort((a, b) => {
              const ca = estimateCostUsdForStep(a.model, { textInputTokens: 120, outputTokens: estPolishedTokens, audioSec }).costUsd ?? 999;
              const cb = estimateCostUsdForStep(b.model, { textInputTokens: 120, outputTokens: estPolishedTokens, audioSec }).costUsd ?? 999;
              return ca - cb;
            })[0];
            const bestMm = [...multimodalAudio].sort(
              (a, b) => estimateModelQualityScore(b.model) - estimateModelQualityScore(a.model)
            )[0];

            const mmPicks = cheapestMm.model.id === bestMm.model.id ? [cheapestMm] : [cheapestMm, bestMm];
            for (const t of mmPicks) {
              const promptIn = wantDual ? 160 : 120;
              const outTok = wantDual ? estSpokenRawTokens + estPolishedTokens + 30 : estPolishedTokens;
              const est = estimateCostUsdForStep(t.model, {
                textInputTokens: promptIn,
                outputTokens: outTok,
                audioSec
              });
              const isTopQuality = t.model.id === bestMm.model.id && audioSec <= 180;
              plans.push({
                id: `ramble_mm_1pass::${t.provider.id}::${t.model.id}`,
                label: `1-Pass Multimodal (${t.model.label})`,
                strategy: wantDual ? 'multimodal_1pass_dual' : 'multimodal_1pass_polished',
                recommendedFor: isTopQuality ? ['best_quality'] : [],
                hops: 1,
                steps: [
                  {
                    role: wantDual ? 'Audio → JSON {raw, polished}' : 'Audio → Clean Prose (1-Pass)',
                    providerId: t.provider.id,
                    modelId: t.model.id,
                    modelLabel: t.model.label,
                    wireProtocol: t.model.wireProtocol
                  }
                ],
                predictedInputTokens: promptIn + est.audioTokens,
                predictedOutputTokens: outTok,
                predictedAudioSec: audioSec,
                estimatedCostUsd: est.costUsd,
                estimatedCostInr: est.costUsd !== null ? Number((est.costUsd * INR_PER_USD).toFixed(2)) : null,
                pricingConfidence: est.confidence,
                estimatedLatencySec: estimateModelBaseLatencySec(t.model, audioSec),
                tradeoffNote: wantDual
                  ? '1 hop with acoustic prosody cues; returns verbatim + polished JSON.'
                  : '1 hop directly from waveform; skips raw output tokens & hears spoken edits.'
              });
            }
          }

          // Option 3: 2-Pass Chained (Audio STT → Reasoning LLM, with on-device Whisper fallback if user only has an LLM/OpenRouter key)
          const sttCandidates = (
            await listKeyedCandidates(['stt', 'multimodal_audio'], input.preferredModelId, false, 'best_quality')
          ).filter((c) => c.model.wireProtocol !== 'openai_chat');
          const llmPreferred = input.preferredLlmModelId || input.preferredModelId;
          const llmCandidates = await listKeyedCandidates(['polish', 'text'], llmPreferred, false, goal);
          if (llmCandidates.length > 0) {
            const stt = sttCandidates[0] || makeLocalOfflineTarget('base');
            const llm =
              llmPreferred && llmCandidates[0].model.id === llmPreferred
                ? llmCandidates[0]
                : goal === 'best_quality'
                ? [...llmCandidates].sort(
                    (a, b) => estimateModelQualityScore(b.model) - estimateModelQualityScore(a.model)
                  )[0]
                : llmCandidates[0];

            const est1 = estimateCostUsdForStep(stt.model, { textInputTokens: 0, outputTokens: estSpokenRawTokens, audioSec });
            const llmIn = estSpokenRawTokens + 140;
            const est2 = estimateCostUsdForStep(llm.model, { textInputTokens: llmIn, outputTokens: estPolishedTokens });
            const combinedCost =
              est1.costUsd !== null && est2.costUsd !== null
                ? Number((est1.costUsd + est2.costUsd).toFixed(6))
                : null;

            plans.push({
              id: `ramble_2pass::${stt.provider.id}:${stt.model.id}::${llm.provider.id}:${llm.model.id}`,
              label: `2-Pass Chained (${stt.model.label} → ${llm.model.label})`,
              strategy: 'chained_2pass',
              recommendedFor: audioSec > 180 ? ['best_quality'] : [],
              hops: 2,
              steps: [
                {
                  role: 'Pass 1: Acoustic STT',
                  providerId: stt.provider.id,
                  modelId: stt.model.id,
                  modelLabel: stt.model.label,
                  wireProtocol: stt.model.wireProtocol
                },
                {
                  role: 'Pass 2: Rambler LLM',
                  providerId: llm.provider.id,
                  modelId: llm.model.id,
                  modelLabel: llm.model.label,
                  wireProtocol: llm.model.wireProtocol,
                  routingModifier: isAggregatorProvider(llm.provider)
                    ? goal === 'cheapest'
                      ? ':floor'
                      : goal === 'fastest'
                      ? ':nitro'
                      : undefined
                    : undefined
                }
              ],
              predictedInputTokens: est1.audioTokens + llmIn,
              predictedOutputTokens: estSpokenRawTokens + estPolishedTokens,
              predictedAudioSec: audioSec,
              estimatedCostUsd: combinedCost,
              estimatedCostInr: combinedCost !== null ? Number((combinedCost * INR_PER_USD).toFixed(2)) : null,
              pricingConfidence: combinedCost === null ? 'unlisted' : est1.confidence === 'free' && est2.confidence === 'free' ? 'free' : 'heuristic',
              estimatedLatencySec: Number(
                (estimateModelBaseLatencySec(stt.model, audioSec) + estimateModelBaseLatencySec(llm.model, 0)).toFixed(1)
              ),
              tradeoffNote: '2 hops; best for long (>3 min) or heavy Indic/code-mix recordings.'
            });
          }
        }

        tagRecommendations(plans);
        return {
          task: 'ramble',
          goal,
          selectedPlanId: pickPlanIdForGoal(plans, goal, {
            modelId: input.preferredModelId,
            llmModelId: input.preferredLlmModelId,
            strict: input.strictPreferredModel
          }),
          plans,
          workloadSummary: `${audioSec}s audio · ~${estSpokenRawTokens} spoken tokens → ~${estPolishedTokens} polished tokens`,
          openRouterFreeOnlyActive: openRouterFreeOnly
        };
      }

      if (input.task === 'smaran') {
        const demandShruti = Boolean(input.includeRawTranscript);

        // Shortcut: Cached Shruti transcript already exists!
        if (cachedText) {
          const textIn = estimateTextTokens(cachedText) + 120;
          const llms = await listKeyedCandidates(['text'], input.preferredLlmModelId || input.preferredModelId, false, goal);
          for (const t of llms.slice(0, 3)) {
            const est = estimateCostUsdForStep(t.model, { textInputTokens: textIn, outputTokens: estSummaryTokens });
            plans.push({
              id: `smaran_cached::${t.provider.id}::${t.model.id}`,
              label: `Cached Transcript → Smaran (${t.model.label})`,
              strategy: 'cached_text_shortcut',
              recommendedFor:
                estimateModelQualityScore(t.model) >= 75 ? ['best_quality'] : [],
              hops: 1,
              steps: [
                {
                  role: 'Summarize Cached Shruti (0 audio upload)',
                  providerId: t.provider.id,
                  modelId: t.model.id,
                  modelLabel: t.model.label,
                  wireProtocol: t.model.wireProtocol,
                  routingModifier: isAggregatorProvider(t.provider)
                    ? goal === 'cheapest'
                      ? ':floor'
                      : goal === 'fastest'
                      ? ':nitro'
                      : undefined
                    : undefined
                }
              ],
              predictedInputTokens: textIn,
              predictedOutputTokens: estSummaryTokens,
              estimatedCostUsd: est.costUsd,
              estimatedCostInr: est.costUsd !== null ? Number((est.costUsd * INR_PER_USD).toFixed(2)) : null,
              pricingConfidence: est.confidence,
              estimatedLatencySec: estimateModelBaseLatencySec(t.model, 0),
              tradeoffNote: 'Reuses cached Shruti text; skips audio upload & STT completely.',
              skipsShruti: true
            });
          }
          tagRecommendations(plans);
          return {
            task: 'smaran',
            goal,
            selectedPlanId: pickPlanIdForGoal(plans, goal, {
              modelId: input.preferredModelId,
              llmModelId: input.preferredLlmModelId,
              strict: input.strictPreferredModel
            }),
            plans,
            workloadSummary: `Cached transcript (${textIn} input tokens) → ~${estSummaryTokens} summary tokens`,
            openRouterFreeOnlyActive: openRouterFreeOnly
          };
        }

        // Direct Audio → Smaran (1-Pass, Skips Shruti unless demanded!)
        const multimodalAudio = (
          await listKeyedCandidates(['multimodal_audio'], input.preferredModelId, false, goal)
        ).filter((c) => c.model.wireProtocol === 'gemini_generate');

        for (const t of multimodalAudio.slice(0, 2)) {
          const promptIn = demandShruti ? 180 : 120;
          const outTok = demandShruti ? estSpokenRawTokens + estSummaryTokens + 30 : estSummaryTokens;
          const est = estimateCostUsdForStep(t.model, {
            textInputTokens: promptIn,
            outputTokens: outTok,
            audioSec
          });
          plans.push({
            id: `smaran_mm_1pass::${t.provider.id}::${t.model.id}`,
            label: demandShruti
              ? `1-Pass Dual Shruti+Smaran (${t.model.label})`
              : `1-Pass Direct Smaran — Skips Shruti (${t.model.label})`,
            strategy: demandShruti ? 'multimodal_1pass_dual' : 'multimodal_1pass_polished',
            recommendedFor: !demandShruti && estimateModelQualityScore(t.model) >= 75 ? ['best_quality'] : [],
            hops: 1,
            steps: [
              {
                role: demandShruti ? 'Audio → JSON {shruti, smaran}' : 'Audio → Executive Summary (No Shruti)',
                providerId: t.provider.id,
                modelId: t.model.id,
                modelLabel: t.model.label,
                wireProtocol: t.model.wireProtocol
              }
            ],
            predictedInputTokens: promptIn + est.audioTokens,
            predictedOutputTokens: outTok,
            predictedAudioSec: audioSec,
            estimatedCostUsd: est.costUsd,
            estimatedCostInr: est.costUsd !== null ? Number((est.costUsd * INR_PER_USD).toFixed(2)) : null,
            pricingConfidence: est.confidence,
            estimatedLatencySec: estimateModelBaseLatencySec(t.model, audioSec),
            tradeoffNote: demandShruti
              ? '1 hop returning both verbatim Shruti & Smaran summary.'
              : 'Skips Shruti completely — saves ~75% output tokens and halves latency.',
            skipsShruti: !demandShruti
          });
        }

        // 2-Pass Fallback (Shruti STT → Smaran LLM, with on-device Whisper fallback if no cloud STT key exists)
        const sttCandidates = (
          await listKeyedCandidates(['stt', 'multimodal_audio'], input.preferredModelId, false, 'best_quality')
        ).filter((c) => c.model.wireProtocol !== 'openai_chat');
        const llmCandidates = await listKeyedCandidates(['text'], input.preferredLlmModelId || input.preferredModelId, false, goal);
        if (llmCandidates.length > 0) {
          const stt = sttCandidates[0] || makeLocalOfflineTarget('base');
          const llm = llmCandidates[0];
          const est1 = estimateCostUsdForStep(stt.model, { textInputTokens: 0, outputTokens: estSpokenRawTokens, audioSec });
          const llmIn = estSpokenRawTokens + 140;
          const est2 = estimateCostUsdForStep(llm.model, { textInputTokens: llmIn, outputTokens: estSummaryTokens });
          const combinedCost =
            est1.costUsd !== null && est2.costUsd !== null
              ? Number((est1.costUsd + est2.costUsd).toFixed(6))
              : null;
          plans.push({
            id: `smaran_2pass::${stt.provider.id}:${stt.model.id}::${llm.provider.id}:${llm.model.id}`,
            label: `2-Pass Shruti → Smaran (${stt.model.label} → ${llm.model.label})`,
            strategy: 'chained_2pass',
            recommendedFor: demandShruti ? ['best_quality'] : [],
            hops: 2,
            steps: [
              {
                role: 'Pass 1: Shruti STT',
                providerId: stt.provider.id,
                modelId: stt.model.id,
                modelLabel: stt.model.label,
                wireProtocol: stt.model.wireProtocol
              },
              {
                role: 'Pass 2: Smaran LLM',
                providerId: llm.provider.id,
                modelId: llm.model.id,
                modelLabel: llm.model.label,
                wireProtocol: llm.model.wireProtocol
              }
            ],
            predictedInputTokens: est1.audioTokens + llmIn,
            predictedOutputTokens: estSpokenRawTokens + estSummaryTokens,
            predictedAudioSec: audioSec,
            estimatedCostUsd: combinedCost,
            estimatedCostInr: combinedCost !== null ? Number((combinedCost * INR_PER_USD).toFixed(2)) : null,
            pricingConfidence: combinedCost === null ? 'unlisted' : 'heuristic',
            estimatedLatencySec: Number(
              (estimateModelBaseLatencySec(stt.model, audioSec) + estimateModelBaseLatencySec(llm.model, 0)).toFixed(1)
            ),
            tradeoffNote: 'Materializes full Shruti transcript first, then summarizes.',
            skipsShruti: false
          });
        }

        tagRecommendations(plans);
        return {
          task: 'smaran',
          goal,
          selectedPlanId: pickPlanIdForGoal(plans, goal, {
            modelId: input.preferredModelId,
            llmModelId: input.preferredLlmModelId,
            strict: input.strictPreferredModel
          }),
          plans,
          workloadSummary: `${audioSec}s audio · ${demandShruti ? 'Shruti + Smaran' : 'Direct Smaran (Skips Shruti)'}`,
          openRouterFreeOnlyActive: openRouterFreeOnly
        };
      }

      // Generic Pre-Flight Planner for transcribe, polish, translate, synthesize, analyze_media
      const textTokens = Math.max(80, estimateTextTokens(input.text));
      let caps: RuntimeModelCapability[] = ['text'];
      let outTokens = Math.round(textTokens * 0.6);
      let usesAudio = false;

      if (input.task === 'transcribe') {
        caps = isOffline ? ['offline'] : ['stt', 'multimodal_audio'];
        outTokens = estSpokenRawTokens;
        usesAudio = true;
      } else if (input.task === 'polish') {
        caps = ['polish', 'text'];
        outTokens = Math.round(textTokens * 0.7);
      } else if (input.task === 'translate') {
        caps = ['translate', 'text'];
        outTokens = Math.round(textTokens * 1.15);
      } else if (input.task === 'analyze_media') {
        const mod = input.media?.modality || 'document';
        caps = mod === 'video' ? ['video', 'vision'] : mod === 'image' ? ['vision'] : ['document', 'vision', 'text'];
        outTokens = 450;
      }

      const rawCandidates = await listKeyedCandidates(caps, input.preferredModelId, isOffline, goal);
      const candidates =
        input.task === 'transcribe'
          ? rawCandidates.filter((c) => c.model.wireProtocol !== 'openai_chat')
          : rawCandidates;
      const uniqueTop: ResolvedModelTarget[] = [];
      const seen = new Set<string>();
      for (const c of candidates) {
        const k = `${c.provider.id}:${c.model.id}`;
        if (!seen.has(k)) {
          seen.add(k);
          uniqueTop.push(c);
        }
        if (uniqueTop.length >= 3) break;
      }

      for (const t of uniqueTop) {
        const est = estimateCostUsdForStep(t.model, {
          textInputTokens: usesAudio ? 80 : textTokens + 100,
          outputTokens: outTokens,
          audioSec: usesAudio ? audioSec : 0
        });
        plans.push({
          id: `direct::${t.provider.id}::${t.model.id}`,
          label: `${t.model.label} (${t.provider.label})`,
          strategy: t.model.wireProtocol === 'local_onnx' ? 'offline_local_onnx' : 'direct_single_pass',
          recommendedFor: estimateModelQualityScore(t.model) >= 75 ? ['best_quality'] : [],
          hops: 1,
          steps: [
            {
              role: input.task,
              providerId: t.provider.id,
              modelId: t.model.id,
              modelLabel: t.model.label,
              wireProtocol: t.model.wireProtocol,
              routingModifier: isAggregatorProvider(t.provider)
                ? goal === 'cheapest'
                  ? ':floor'
                  : goal === 'fastest'
                  ? ':nitro'
                  : undefined
                : undefined
            }
          ],
          predictedInputTokens: (usesAudio ? 80 : textTokens + 100) + est.audioTokens,
          predictedOutputTokens: outTokens,
          predictedAudioSec: usesAudio ? audioSec : undefined,
          estimatedCostUsd: est.costUsd,
          estimatedCostInr: est.costUsd !== null ? Number((est.costUsd * INR_PER_USD).toFixed(2)) : null,
          pricingConfidence: est.confidence,
          estimatedLatencySec: estimateModelBaseLatencySec(t.model, usesAudio ? audioSec : 0),
          tradeoffNote: `Single-hop ${t.model.wireProtocol} execution.`
        });
      }

      tagRecommendations(plans);
      return {
        task: input.task,
        goal,
        selectedPlanId: pickPlanIdForGoal(plans, goal, {
          modelId: input.preferredModelId,
          llmModelId: input.preferredLlmModelId,
          strict: input.strictPreferredModel
        }),
        plans,
        workloadSummary: usesAudio
          ? `${audioSec}s audio · ~${outTokens} predicted output tokens`
          : `~${textTokens} input tokens → ~${outTokens} predicted output tokens`,
        openRouterFreeOnlyActive: openRouterFreeOnly
      };
    },

    async captureRamble(input: RambleTaskInput): Promise<YantraTaskResult<RambleTaskOutput>> {
      const goal: RoutingGoal = input.goal || 'cheapest';
      const wantDual = input.mode === 'dual';
      const isOffline = Boolean(input.offlineMode || options.isOffline?.());
      const trace: TaskAttemptTrace[] = [];

      const planResult = await runner.planCapability({
        task: 'ramble',
        goal,
        media: input.media,
        includeRawTranscript: wantDual,
        offlineMode: isOffline,
        preferredModelId: input.preferredModelId,
        preferredLlmModelId: input.preferredLlmModelId,
        strictPreferredModel: input.strictPreferredModel
      });

      if (planResult.plans.length === 0) {
        throw new Error(
          'No runnable model available for Ramble Capture. Toggle on a multimodal or STT model in Tab 1 and unlock its key in Tab 2.'
        );
      }

      const orderedPlans = [...planResult.plans];
      const chosenId = input.planId || planResult.selectedPlanId;
      orderedPlans.sort((a, b) => (a.id === chosenId ? -1 : b.id === chosenId ? 1 : 0));

      const { blob } = await options.mediaStore.resolveBlob(input.media, {
        allowCloudFetch: !isOffline,
        onProgress: input.onProgress
      });

      const styleInstruction =
        input.style === 'concise'
          ? 'Tighten into crisp, concise prose while preserving all facts.'
          : 'Discard filler words ("um", "uh", "like"), false starts, and tangents. Execute any inline spoken edit commands (e.g. "actually make that Tuesday", "turn this into 3 bullet points", "scratch that") rather than transcribing them literally.';

      const langHintPrompt =
        input.languageHint && input.languageHint !== 'auto'
          ? `Primary spoken language hint: ${input.languageHint}.`
          : 'Preserve the speaker\'s natural language or Hinglish code-mixing without translating unless instructed.';

      let lastErr: Error | null = null;

      for (const plan of orderedPlans) {
        const t0 = Date.now();
        try {
          if (plan.strategy === 'offline_local_onnx') {
            const local = makeLocalOfflineTarget(input.whisperSize, plan.steps[0]?.modelId);
            const out = await runLocalOnnxAdapter(local.model, blob, input.languageHint, input.onProgress);
            trace.push({
              providerId: local.provider.id,
              modelId: local.model.id,
              wireProtocol: 'local_onnx',
              reason: 'offline_route',
              durationMs: Date.now() - t0,
              outcome: 'success',
              actualCostUsd: 0
            });
            return {
              data: {
                polishedText: out.text,
                rawText: out.text,
                strategy: 'offline_local_onnx',
                hopsExecuted: 1
              },
              resolvedModelId: local.model.id,
              resolvedProviderId: local.provider.id,
              wireProtocol: 'local_onnx',
              isAggregator: false,
              displayLabel: local.model.id,
              trace,
              actualCostUsd: 0,
              estimatedCostUsd: 0,
              goalApplied: goal,
              strategyUsed: 'offline_local_onnx'
            };
          }

          if (plan.strategy === 'native_dual_1pass') {
            const step = plan.steps[0];
            const target = await findTargetById(step.modelId, step.providerId);
            if (!target) throw new Error(`Target model ${step.modelId} unavailable.`);
            const out = await runMultipartSttAdapter(target, {
              audioBlob: blob,
              languageHint: input.languageHint,
              signal: input.signal,
              onProgress: input.onProgress
            });
            const resolvedId = out.resolvedModelId || target.model.id;
            trace.push({
              providerId: target.provider.id,
              modelId: resolvedId,
              wireProtocol: target.model.wireProtocol,
              reason: 'caas_plan',
              durationMs: Date.now() - t0,
              outcome: 'success',
              detail: '1-pass native dual output (0 LLM tokens)',
              actualCostUsd: out.actualCostUsd
            });
            return {
              data: {
                polishedText: (out.secondaryText || out.text).trim(),
                rawText: out.text.trim(),
                strategy: 'native_dual_1pass',
                hopsExecuted: 1
              },
              resolvedModelId: resolvedId,
              resolvedProviderId: target.provider.id,
              wireProtocol: target.model.wireProtocol,
              isAggregator: isAggregatorProvider(target.provider),
              displayLabel: formatDisplayLabel(resolvedId, target.provider),
              trace,
              actualCostUsd: out.actualCostUsd,
              estimatedCostUsd: plan.estimatedCostUsd,
              goalApplied: goal,
              strategyUsed: 'native_dual_1pass'
            };
          }

          if (
            plan.strategy === 'multimodal_1pass_polished' ||
            plan.strategy === 'multimodal_1pass_dual'
          ) {
            const step = plan.steps[0];
            const target = await findTargetById(step.modelId, step.providerId);
            if (!target) throw new Error(`Target model ${step.modelId} unavailable.`);

            const isDual = plan.strategy === 'multimodal_1pass_dual';
            const systemPrompt = isDual
              ? `You are Yantra Rambler 1-Pass Dual Audio Engine. ${langHintPrompt} ${styleInstruction} Return ONLY a valid JSON object with two string keys: {"raw": "<faithful verbatim transcript>", "polished": "<clean send-ready prose>"}. No markdown preamble.`
              : `You are Yantra Rambler 1-Pass Audio Engine. Listen directly to the audio and produce clean, send-ready prose in a single pass. ${langHintPrompt} ${styleInstruction} Output ONLY the polished prose with zero preamble.`;

            input.onProgress?.(`${target.model.label}: Running 1-pass multimodal Ramble...`);
            const out = await runGeminiGenerateAdapter(target, {
              systemPrompt,
              audioBlob: blob,
              audioTitle: input.media.title,
              durationSec: input.media.durationSec,
              responseMimeType: isDual ? 'application/json' : undefined,
              signal: input.signal,
              onProgress: input.onProgress
            });

            if (!out.text) throw new Error('Empty output from 1-pass multimodal Ramble.');
            const parsed = isDual
              ? parseDualJsonOutput(out.text, 'polished', 'raw')
              : { primary: out.text, secondary: undefined, parsedJson: false };

            const resolvedId = out.resolvedModelId || target.model.id;
            trace.push({
              providerId: target.provider.id,
              modelId: resolvedId,
              wireProtocol: target.model.wireProtocol,
              reason: 'caas_plan',
              durationMs: Date.now() - t0,
              outcome: 'success',
              detail: isDual ? '1-pass multimodal dual JSON' : '1-pass multimodal polished-only',
              usageTokens: out.usageTokens,
              actualCostUsd: out.actualCostUsd
            });

            return {
              data: {
                polishedText: parsed.primary,
                rawText: parsed.secondary,
                strategy: plan.strategy,
                hopsExecuted: 1
              },
              resolvedModelId: resolvedId,
              resolvedProviderId: target.provider.id,
              wireProtocol: target.model.wireProtocol,
              isAggregator: isAggregatorProvider(target.provider),
              displayLabel: formatDisplayLabel(resolvedId, target.provider),
              trace,
              usageTokens: out.usageTokens,
              actualCostUsd: out.actualCostUsd,
              estimatedCostUsd: plan.estimatedCostUsd,
              goalApplied: goal,
              strategyUsed: plan.strategy
            };
          }

          if (plan.strategy === 'chained_2pass') {
            const sttStep = plan.steps[0];
            const llmStep = plan.steps[1];
            const trRes = await runner.transcribe({
              media: input.media,
              preferredModelId: sttStep?.modelId,
              goal,
              languageHint: input.languageHint,
              offlineMode: sttStep?.wireProtocol === 'local_onnx',
              signal: input.signal,
              onProgress: input.onProgress
            });
            trace.push(...trRes.trace);

            const polRes = await runner.polish({
              rawText: trRes.data.rawText,
              precomputedPolishedText: trRes.data.polishedText,
              preferredModelId: llmStep?.modelId,
              goal,
              style: input.style,
              signal: input.signal
            });
            trace.push(...polRes.trace);

            const totalCost = Number(
              ((trRes.actualCostUsd || 0) + (polRes.actualCostUsd || 0)).toFixed(6)
            );
            return {
              data: {
                polishedText: polRes.data.polishedText,
                rawText: trRes.data.rawText,
                strategy: 'chained_2pass',
                hopsExecuted: polRes.data.skippedSecondPass ? 1 : 2
              },
              resolvedModelId: `${trRes.resolvedModelId} → ${polRes.resolvedModelId}`,
              resolvedProviderId: polRes.resolvedProviderId,
              wireProtocol: polRes.wireProtocol,
              isAggregator: polRes.isAggregator,
              displayLabel: `${trRes.displayLabel} → ${polRes.displayLabel}`,
              trace,
              usageTokens: polRes.usageTokens,
              actualCostUsd: totalCost,
              estimatedCostUsd: plan.estimatedCostUsd,
              goalApplied: goal,
              strategyUsed: 'chained_2pass'
            };
          }
        } catch (err) {
          if (isAbortError(err) || input.signal?.aborted) throw err;
          lastErr = err instanceof Error ? err : new Error(String(err));
          trace.push({
            providerId: plan.steps[0]?.providerId || 'caas',
            modelId: plan.steps[0]?.modelId || plan.id,
            wireProtocol: plan.steps[0]?.wireProtocol || 'gemini_generate',
            reason: 'caas_plan',
            durationMs: Date.now() - t0,
            outcome: 'error',
            detail: lastErr.message
          });
        }
      }

      throw lastErr || new Error('Ramble Capture failed across all planned routes.');
    },

    async runSmaran(input: SmaranTaskInput): Promise<YantraTaskResult<SmaranTaskOutput>> {
      const goal: RoutingGoal = input.goal || 'cheapest';
      const demandShruti = Boolean(input.includeShruti);
      const cachedText = (input.cachedTranscript || input.media?.cachedTranscript || input.text || '').trim();
      const trace: TaskAttemptTrace[] = [];

      const smaranPrompt =
        input.systemPrompt?.trim() ||
        'Summarize into crisp executive highlights, key decisions, and numbered action items. Output clean Markdown with zero preamble.';

      const planResult = await runner.planCapability({
        task: 'smaran',
        goal,
        media: input.media,
        cachedTranscript: cachedText || undefined,
        includeRawTranscript: demandShruti,
        offlineMode: input.offlineMode,
        preferredModelId: input.preferredModelId,
        preferredLlmModelId: input.preferredLlmModelId,
        strictPreferredModel: input.strictPreferredModel
      });

      if (planResult.plans.length === 0) {
        throw new Error('No runnable model available for Smaran.');
      }

      const orderedPlans = [...planResult.plans];
      const chosenId = input.planId || planResult.selectedPlanId;
      orderedPlans.sort((a, b) => (a.id === chosenId ? -1 : b.id === chosenId ? 1 : 0));

      let lastErr: Error | null = null;

      for (const plan of orderedPlans) {
        const t0 = Date.now();
        try {
          if (plan.strategy === 'cached_text_shortcut' && cachedText) {
            const step = plan.steps[0];
            const syn = await runner.synthesize({
              systemPrompt: smaranPrompt,
              userContent: cachedText,
              preferredModelId: step?.modelId,
              goal,
              signal: input.signal
            });
            trace.push(...syn.trace);
            return {
              data: {
                summaryMarkdown: syn.data.markdownText,
                shrutiText: cachedText,
                skippedShruti: true,
                usedCachedTranscript: true,
                strategy: 'cached_text_shortcut',
                hopsExecuted: 1
              },
              resolvedModelId: syn.resolvedModelId,
              resolvedProviderId: syn.resolvedProviderId,
              wireProtocol: syn.wireProtocol,
              isAggregator: syn.isAggregator,
              displayLabel: syn.displayLabel,
              trace,
              usageTokens: syn.usageTokens,
              actualCostUsd: syn.actualCostUsd,
              estimatedCostUsd: plan.estimatedCostUsd,
              goalApplied: goal,
              strategyUsed: 'cached_text_shortcut'
            };
          }

          if (
            (plan.strategy === 'multimodal_1pass_polished' ||
              plan.strategy === 'multimodal_1pass_dual') &&
            input.media
          ) {
            const step = plan.steps[0];
            const target = await findTargetById(step.modelId, step.providerId);
            if (!target) throw new Error(`Target model ${step.modelId} unavailable.`);
            const { blob } = await options.mediaStore.resolveBlob(input.media, {
              allowCloudFetch: !input.offlineMode,
              onProgress: input.onProgress
            });

            const isDual = plan.strategy === 'multimodal_1pass_dual';
            const sysPrompt = isDual
              ? `You are Yantra Smaran Dual Audio Engine. Listen to the audio and return ONLY a valid JSON object with two string keys: {"shruti": "<verbatim transcript>", "smaran": "<Markdown summary: ${smaranPrompt}>"}.`
              : `You are Yantra Smaran Direct Audio Engine. Listen directly to the audio and execute this summarization instruction WITHOUT generating a verbatim transcript first: ${smaranPrompt}`;

            input.onProgress?.(`${target.model.label}: Running 1-pass Direct Smaran...`);
            const out = await runGeminiGenerateAdapter(target, {
              systemPrompt: sysPrompt,
              audioBlob: blob,
              audioTitle: input.media.title,
              durationSec: input.media.durationSec,
              responseMimeType: isDual ? 'application/json' : undefined,
              signal: input.signal,
              onProgress: input.onProgress
            });

            if (!out.text) throw new Error('Empty output from 1-pass Smaran.');
            const parsed = isDual
              ? parseDualJsonOutput(out.text, 'smaran', 'shruti')
              : { primary: out.text, secondary: undefined, parsedJson: false };
            const resolvedId = out.resolvedModelId || target.model.id;

            trace.push({
              providerId: target.provider.id,
              modelId: resolvedId,
              wireProtocol: target.model.wireProtocol,
              reason: 'caas_plan',
              durationMs: Date.now() - t0,
              outcome: 'success',
              detail: isDual ? '1-pass Shruti+Smaran JSON' : '1-pass Direct Smaran (Skipped Shruti)',
              usageTokens: out.usageTokens,
              actualCostUsd: out.actualCostUsd
            });

            return {
              data: {
                summaryMarkdown: parsed.primary,
                shrutiText: parsed.secondary,
                skippedShruti: !isDual,
                usedCachedTranscript: false,
                strategy: plan.strategy,
                hopsExecuted: 1
              },
              resolvedModelId: resolvedId,
              resolvedProviderId: target.provider.id,
              wireProtocol: target.model.wireProtocol,
              isAggregator: isAggregatorProvider(target.provider),
              displayLabel: formatDisplayLabel(resolvedId, target.provider),
              trace,
              usageTokens: out.usageTokens,
              actualCostUsd: out.actualCostUsd,
              estimatedCostUsd: plan.estimatedCostUsd,
              goalApplied: goal,
              strategyUsed: plan.strategy
            };
          }

          if (plan.strategy === 'chained_2pass' && input.media) {
            const sttStep = plan.steps[0];
            const llmStep = plan.steps[1];
            const trRes = await runner.transcribe({
              media: input.media,
              preferredModelId: sttStep?.modelId,
              goal,
              languageHint: input.languageHint,
              offlineMode: sttStep?.wireProtocol === 'local_onnx',
              signal: input.signal,
              onProgress: input.onProgress
            });
            trace.push(...trRes.trace);

            const synRes = await runner.synthesize({
              systemPrompt: smaranPrompt,
              userContent: trRes.data.rawText,
              preferredModelId: llmStep?.modelId,
              goal,
              signal: input.signal
            });
            trace.push(...synRes.trace);

            const totalCost = Number(
              ((trRes.actualCostUsd || 0) + (synRes.actualCostUsd || 0)).toFixed(6)
            );
            return {
              data: {
                summaryMarkdown: synRes.data.markdownText,
                shrutiText: trRes.data.rawText,
                skippedShruti: false,
                usedCachedTranscript: false,
                strategy: 'chained_2pass',
                hopsExecuted: 2
              },
              resolvedModelId: `${trRes.resolvedModelId} → ${synRes.resolvedModelId}`,
              resolvedProviderId: synRes.resolvedProviderId,
              wireProtocol: synRes.wireProtocol,
              isAggregator: synRes.isAggregator,
              displayLabel: `${trRes.displayLabel} → ${synRes.displayLabel}`,
              trace,
              usageTokens: synRes.usageTokens,
              actualCostUsd: totalCost,
              estimatedCostUsd: plan.estimatedCostUsd,
              goalApplied: goal,
              strategyUsed: 'chained_2pass'
            };
          }
        } catch (err) {
          if (isAbortError(err) || input.signal?.aborted) throw err;
          lastErr = err instanceof Error ? err : new Error(String(err));
          trace.push({
            providerId: plan.steps[0]?.providerId || 'caas',
            modelId: plan.steps[0]?.modelId || plan.id,
            wireProtocol: plan.steps[0]?.wireProtocol || 'gemini_generate',
            reason: 'caas_plan',
            durationMs: Date.now() - t0,
            outcome: 'error',
            detail: lastErr.message
          });
        }
      }

      throw lastErr || new Error('Smaran failed across all planned routes.');
    },

    async transcribe(input: TranscribeTaskInput): Promise<YantraTaskResult<TranscribeTaskOutput>> {
      const trace: TaskAttemptTrace[] = [];
      const isOffline = Boolean(input.offlineMode || options.isOffline?.());
      const goal = input.goal || 'cheapest';

      const { blob } = await options.mediaStore.resolveBlob(input.media, {
        allowCloudFetch: !isOffline,
        onProgress: input.onProgress
      });

      const desiredCaps: RuntimeModelCapability[] = isOffline
        ? ['offline']
        : ['stt', 'multimodal_audio'];

      const preferredOfflineId =
        isOffline && !input.preferredModelId
          ? input.whisperSize === 'small'
            ? 'Xenova/whisper-small'
            : 'Xenova/whisper-base'
          : input.preferredModelId;

      let candidates = (
        await listKeyedCandidates(desiredCaps, preferredOfflineId, isOffline, goal)
      ).filter((c) => c.model.wireProtocol !== 'openai_chat');
      if (candidates.length === 0 && isOffline) {
        candidates = [makeLocalOfflineTarget(input.whisperSize, preferredOfflineId)];
      }
      if (candidates.length === 0) {
        throw new Error(
          'No keyed STT or multimodal audio model available. Unlock Key Vault or add a provider key.'
        );
      }

      let lastErr: Error | null = null;

      for (let i = 0; i < candidates.length; i++) {
        const target = candidates[i];
        const reason: TaskAttemptTrace['reason'] = isOffline
          ? 'offline_route'
          : i === 0
          ? 'primary'
          : 'capability_escalation';
        const t0 = Date.now();

        try {
          let execOut: AdapterExecutionOutput;
          if (target.model.wireProtocol === 'local_onnx') {
            execOut = await runLocalOnnxAdapter(
              target.model,
              blob,
              input.languageHint,
              input.onProgress
            );
          } else if (target.model.wireProtocol === 'gemini_interactions') {
            execOut = await runGeminiInteractionsAdapter(target, {
              audioBlob: blob,
              audioTitle: input.media.title,
              durationSec: input.media.durationSec,
              languageHint: input.languageHint,
              diarize: input.diarize,
              signal: input.signal,
              onProgress: input.onProgress
            });
          } else if (target.model.wireProtocol === 'gemini_generate') {
            const langPrompt =
              input.languageHint && input.languageHint !== 'auto'
                ? `Primary language hint: ${input.languageHint}.`
                : 'Transcribe faithfully in the spoken language(s), preserving natural Hinglish or code-switching without translating.';
            const speakerPrompt = input.diarize
              ? 'Identify distinct speakers and format each turn as "[Speaker 1] <text>" separated by a blank line.'
              : 'Output clean transcript paragraphs without timestamps or speaker prefixes.';
            execOut = await runGeminiGenerateAdapter(target, {
              systemPrompt: `You are a precision speech transcription engine. ${langPrompt} ${speakerPrompt} Output only the transcript text.`,
              audioBlob: blob,
              audioTitle: input.media.title,
              durationSec: input.media.durationSec,
              signal: input.signal,
              onProgress: input.onProgress
            });
          } else if (target.model.wireProtocol === 'multipart_stt') {
            execOut = await runMultipartSttAdapter(target, {
              audioBlob: blob,
              languageHint: input.languageHint,
              diarize: input.diarize,
              signal: input.signal,
              onProgress: input.onProgress
            });
          } else {
            throw new Error(`Wire protocol "${target.model.wireProtocol}" does not accept raw audio.`);
          }

          const durationMs = Date.now() - t0;
          if (!execOut.text || !execOut.text.trim()) {
            trace.push({
              providerId: target.provider.id,
              modelId: target.model.id,
              wireProtocol: target.model.wireProtocol,
              reason,
              durationMs,
              outcome: 'empty_output',
              detail: 'Model returned empty transcript; escalating to next capable model.'
            });
            continue;
          }

          const resolvedModelId = execOut.resolvedModelId || target.model.id;
          trace.push({
            providerId: target.provider.id,
            modelId: resolvedModelId,
            wireProtocol: target.model.wireProtocol,
            reason,
            durationMs,
            outcome: 'success',
            usageTokens: execOut.usageTokens,
            actualCostUsd: execOut.actualCostUsd
          });

          return {
            data: {
              rawText: execOut.text.trim(),
              polishedText: execOut.secondaryText?.trim() || undefined,
              speakerSegments: execOut.speakerSegments
            },
            resolvedModelId,
            resolvedProviderId: target.provider.id,
            wireProtocol: target.model.wireProtocol,
            isAggregator: isAggregatorProvider(target.provider),
            displayLabel: formatDisplayLabel(resolvedModelId, target.provider),
            trace,
            usageTokens: execOut.usageTokens,
            actualCostUsd: execOut.actualCostUsd,
            goalApplied: goal
          };
        } catch (err) {
          if (isAbortError(err) || input.signal?.aborted) throw err;
          lastErr = err instanceof Error ? err : new Error(String(err));
          handleProvider402IfNeeded(target.provider.id, err);
          trace.push({
            providerId: target.provider.id,
            modelId: target.model.id,
            wireProtocol: target.model.wireProtocol,
            reason,
            durationMs: Date.now() - t0,
            outcome: 'error',
            detail: lastErr.message
          });
        }
      }

      throw lastErr || new Error('All capable transcription models failed or returned empty outputs.');
    },

    async polish(
      input: PolishTaskInput
    ): Promise<YantraTaskResult<{ polishedText: string; skippedSecondPass: boolean }>> {
      const goal = input.goal || 'cheapest';
      if (input.precomputedPolishedText && input.precomputedPolishedText.trim()) {
        return {
          data: {
            polishedText: input.precomputedPolishedText.trim(),
            skippedSecondPass: true
          },
          resolvedModelId: 'precomputed-1pass',
          resolvedProviderId: 'local',
          wireProtocol: 'multipart_stt',
          isAggregator: false,
          displayLabel: '1-Pass Dual Output (0 extra tokens)',
          trace: [],
          actualCostUsd: 0,
          goalApplied: goal,
          strategyUsed: 'native_dual_1pass'
        };
      }

      const candidates = await listKeyedCandidates(['polish', 'text'], input.preferredModelId, false, goal);
      if (candidates.length === 0) {
        throw new Error('No keyed model with "polish" or "text" capability is available.');
      }

      const styleInstruction =
        input.style === 'concise'
          ? 'Tighten into crisp, concise prose while keeping all facts intact.'
          : [
              'Transform the raw spoken transcript into clean, send-ready prose while preserving the speaker\'s natural voice and meaning.',
              '1. Discard filler words ("um", "uh", "like"), false starts, and repetitive tangents.',
              '2. Execute any inline spoken edit commands instead of transcribing them literally (e.g., "actually make that Tuesday", "turn this into 3 bullet points", "scratch that last part").'
            ].join(' ');

      const systemPrompt = `You are Yantra Rambler Polish. ${styleInstruction} Output ONLY the polished text with zero preamble.`;
      const trace: TaskAttemptTrace[] = [];
      let lastErr: Error | null = null;

      for (let i = 0; i < candidates.length; i++) {
        const target = candidates[i];
        const reason: TaskAttemptTrace['reason'] = i === 0 ? 'primary' : 'capability_escalation';
        const t0 = Date.now();
        try {
          const out =
            target.model.wireProtocol === 'gemini_generate'
              ? await runGeminiGenerateAdapter(target, {
                  systemPrompt,
                  userText: input.rawText,
                  signal: input.signal
                })
              : await runOpenAiChatAdapter(target, systemPrompt, input.rawText, input.signal, {
                  goal,
                  onOpenRouterCreditExhausted: (limitSource: string) => {
                    openRouterFreeOnly = true;
                    options.vaultManager?.markProviderWalletExhausted(target.provider.id, limitSource);
                  }
                });

          const durationMs = Date.now() - t0;
          if (!out.text) {
            trace.push({
              providerId: target.provider.id,
              modelId: target.model.id,
              wireProtocol: target.model.wireProtocol,
              reason,
              durationMs,
              outcome: 'empty_output'
            });
            continue;
          }

          const resolvedModelId = out.resolvedModelId || target.model.id;
          trace.push({
            providerId: target.provider.id,
            modelId: resolvedModelId,
            wireProtocol: target.model.wireProtocol,
            reason,
            durationMs,
            outcome: 'success',
            usageTokens: out.usageTokens,
            actualCostUsd: out.actualCostUsd
          });

          return {
            data: { polishedText: out.text, skippedSecondPass: false },
            resolvedModelId,
            resolvedProviderId: target.provider.id,
            wireProtocol: target.model.wireProtocol,
            isAggregator: isAggregatorProvider(target.provider),
            displayLabel: formatDisplayLabel(resolvedModelId, target.provider),
            trace,
            usageTokens: out.usageTokens,
            actualCostUsd: out.actualCostUsd,
            goalApplied: goal
          };
        } catch (err) {
          if (isAbortError(err) || input.signal?.aborted) throw err;
          lastErr = err instanceof Error ? err : new Error(String(err));
          const isOr402 = err instanceof OpenRouterCreditExhaustedError;
          trace.push({
            providerId: target.provider.id,
            modelId: target.model.id,
            wireProtocol: target.model.wireProtocol,
            reason: isOr402 ? 'or_402_free_collapse' : reason,
            durationMs: Date.now() - t0,
            outcome: 'error',
            detail: lastErr.message,
            openRouterLimitSource: isOr402 ? err.limitSource : undefined
          });
        }
      }

      throw lastErr || new Error('Polish failed across all available models.');
    },

    async translate(
      input: TranslateTaskInput
    ): Promise<YantraTaskResult<{ translatedText: string; scriptVerified: boolean }>> {
      const goal = input.goal || 'cheapest';
      const langPrefix = (input.targetLangCode || '').toLowerCase().split('-')[0];
      const allCandidates = await listKeyedCandidates(['translate', 'text'], input.preferredModelId, false, goal);

      const compatible = allCandidates.filter((c) => {
        const allow = c.model.supportedLanguagePrefixes;
        if (!Array.isArray(allow) || allow.length === 0) return true;
        return allow.some((p) => p.toLowerCase().split('-')[0] === langPrefix);
      });

      const candidates = compatible.length > 0 ? compatible : allCandidates;
      if (candidates.length === 0) {
        throw new Error('No keyed translation or text model available.');
      }

      const baseSystemPrompt = [
        'You are an expert multilingual translator.',
        langPrefix === 'en'
          ? 'Translate strictly into clear, natural English using Latin script.'
          : `Translate strictly into natural ${input.targetLangLabel} using ${
              input.targetScriptName || input.targetLangLabel + ' script'
            } ONLY. Do NOT drift into another language or script.`,
        'Preserve Markdown formatting, headings, bullet points, and speaker labels.',
        `Output ONLY the translated text in ${input.targetLangLabel} with zero preamble.`
      ].join(' ');

      const trace: TaskAttemptTrace[] = [];
      let lastErr: Error | null = null;

      for (let i = 0; i < candidates.length; i++) {
        const target = candidates[i];
        const reason: TaskAttemptTrace['reason'] = i === 0 ? 'primary' : 'capability_escalation';
        const t0 = Date.now();

        try {
          const executeTranslate = async (sysPrompt: string) =>
            target.model.wireProtocol === 'gemini_generate'
              ? runGeminiGenerateAdapter(target, {
                  systemPrompt: sysPrompt,
                  userText: input.text,
                  signal: input.signal
                })
              : runOpenAiChatAdapter(target, sysPrompt, input.text, input.signal, {
                  goal,
                  onOpenRouterCreditExhausted: (limitSource: string) => {
                    openRouterFreeOnly = true;
                    options.vaultManager?.markProviderWalletExhausted(target.provider.id, limitSource);
                  }
                });

          let out = await executeTranslate(baseSystemPrompt);
          let check = verifyUnicodeScript(
            out.text,
            input.targetLangCode,
            input.targetLangLabel,
            input.targetScriptName
          );

          if (!check.ok) {
            trace.push({
              providerId: target.provider.id,
              modelId: target.model.id,
              wireProtocol: target.model.wireProtocol,
              reason,
              durationMs: Date.now() - t0,
              outcome: 'script_mismatch',
              detail: check.reason
            });

            const tRetry = Date.now();
            const retryPrompt = `${baseSystemPrompt} CRITICAL: Your previous output failed script verification (${check.reason}). Every word MUST be written strictly in ${
              input.targetScriptName || input.targetLangLabel
            }.`;
            out = await executeTranslate(retryPrompt);
            check = verifyUnicodeScript(
              out.text,
              input.targetLangCode,
              input.targetLangLabel,
              input.targetScriptName
            );

            if (!check.ok) {
              trace.push({
                providerId: target.provider.id,
                modelId: target.model.id,
                wireProtocol: target.model.wireProtocol,
                reason: 'script_retry',
                durationMs: Date.now() - tRetry,
                outcome: 'script_mismatch',
                detail: check.reason
              });
              continue;
            }

            const resolvedRetryId = out.resolvedModelId || target.model.id;
            trace.push({
              providerId: target.provider.id,
              modelId: resolvedRetryId,
              wireProtocol: target.model.wireProtocol,
              reason: 'script_retry',
              durationMs: Date.now() - tRetry,
              outcome: 'success',
              usageTokens: out.usageTokens,
              actualCostUsd: out.actualCostUsd
            });

            return {
              data: { translatedText: out.text, scriptVerified: true },
              resolvedModelId: resolvedRetryId,
              resolvedProviderId: target.provider.id,
              wireProtocol: target.model.wireProtocol,
              isAggregator: isAggregatorProvider(target.provider),
              displayLabel: formatDisplayLabel(resolvedRetryId, target.provider),
              trace,
              usageTokens: out.usageTokens,
              actualCostUsd: out.actualCostUsd,
              goalApplied: goal
            };
          }

          const resolvedModelId = out.resolvedModelId || target.model.id;
          trace.push({
            providerId: target.provider.id,
            modelId: resolvedModelId,
            wireProtocol: target.model.wireProtocol,
            reason,
            durationMs: Date.now() - t0,
            outcome: 'success',
            usageTokens: out.usageTokens,
            actualCostUsd: out.actualCostUsd
          });

          return {
            data: { translatedText: out.text, scriptVerified: true },
            resolvedModelId,
            resolvedProviderId: target.provider.id,
            wireProtocol: target.model.wireProtocol,
            isAggregator: isAggregatorProvider(target.provider),
            displayLabel: formatDisplayLabel(resolvedModelId, target.provider),
            trace,
            usageTokens: out.usageTokens,
            actualCostUsd: out.actualCostUsd,
            goalApplied: goal
          };
        } catch (err) {
          if (isAbortError(err) || input.signal?.aborted) throw err;
          lastErr = err instanceof Error ? err : new Error(String(err));
          const isOr402 = err instanceof OpenRouterCreditExhaustedError;
          trace.push({
            providerId: target.provider.id,
            modelId: target.model.id,
            wireProtocol: target.model.wireProtocol,
            reason: isOr402 ? 'or_402_free_collapse' : reason,
            durationMs: Date.now() - t0,
            outcome: 'error',
            detail: lastErr.message,
            openRouterLimitSource: isOr402 ? err.limitSource : undefined
          });
        }
      }

      throw lastErr || new Error(`Translation to ${input.targetLangLabel} failed script verification.`);
    },

    async synthesize(
      input: SynthesizeTaskInput
    ): Promise<YantraTaskResult<{ markdownText: string }>> {
      const goal = input.goal || 'cheapest';
      const candidates = await listKeyedCandidates(['text'], input.preferredModelId, false, goal);
      if (candidates.length === 0) {
        throw new Error('No keyed text synthesis model available.');
      }

      const trace: TaskAttemptTrace[] = [];
      let lastErr: Error | null = null;

      for (let i = 0; i < candidates.length; i++) {
        const target = candidates[i];
        const reason: TaskAttemptTrace['reason'] = i === 0 ? 'primary' : 'capability_escalation';
        const t0 = Date.now();
        try {
          const out =
            target.model.wireProtocol === 'gemini_generate'
              ? await runGeminiGenerateAdapter(target, {
                  systemPrompt: input.systemPrompt,
                  userText: input.userContent,
                  signal: input.signal
                })
              : await runOpenAiChatAdapter(
                  target,
                  input.systemPrompt,
                  input.userContent,
                  input.signal,
                  {
                    goal,
                    onOpenRouterCreditExhausted: (limitSource: string) => {
                      openRouterFreeOnly = true;
                      options.vaultManager?.markProviderWalletExhausted(target.provider.id, limitSource);
                    }
                  }
                );

          const durationMs = Date.now() - t0;
          if (!out.text) {
            trace.push({
              providerId: target.provider.id,
              modelId: target.model.id,
              wireProtocol: target.model.wireProtocol,
              reason,
              durationMs,
              outcome: 'empty_output'
            });
            continue;
          }

          const resolvedModelId = out.resolvedModelId || target.model.id;
          trace.push({
            providerId: target.provider.id,
            modelId: resolvedModelId,
            wireProtocol: target.model.wireProtocol,
            reason,
            durationMs,
            outcome: 'success',
            usageTokens: out.usageTokens,
            actualCostUsd: out.actualCostUsd
          });

          return {
            data: { markdownText: out.text },
            resolvedModelId,
            resolvedProviderId: target.provider.id,
            wireProtocol: target.model.wireProtocol,
            isAggregator: isAggregatorProvider(target.provider),
            displayLabel: formatDisplayLabel(resolvedModelId, target.provider),
            trace,
            usageTokens: out.usageTokens,
            actualCostUsd: out.actualCostUsd,
            goalApplied: goal
          };
        } catch (err) {
          if (isAbortError(err) || input.signal?.aborted) throw err;
          lastErr = err instanceof Error ? err : new Error(String(err));
          const isOr402 = err instanceof OpenRouterCreditExhaustedError;
          trace.push({
            providerId: target.provider.id,
            modelId: target.model.id,
            wireProtocol: target.model.wireProtocol,
            reason: isOr402 ? 'or_402_free_collapse' : reason,
            durationMs: Date.now() - t0,
            outcome: 'error',
            detail: lastErr.message,
            openRouterLimitSource: isOr402 ? err.limitSource : undefined
          });
        }
      }

      throw lastErr || new Error('Synthesis failed across all available models.');
    },

    async analyzeMedia(
      input: AnalyzeMediaTaskInput
    ): Promise<YantraTaskResult<{ markdownText: string }>> {
      const goal = input.goal || 'cheapest';
      const { blob } = await options.mediaStore.resolveBlob(input.media, {
        allowCloudFetch: true,
        onProgress: input.onProgress
      });

      const desiredCaps: RuntimeModelCapability[] =
        input.modality === 'video'
          ? ['video', 'vision']
          : input.modality === 'image'
          ? ['vision']
          : input.modality === 'document'
          ? ['document', 'vision', 'text']
          : ['multimodal_audio', 'stt'];

      const candidates = await listKeyedCandidates(desiredCaps, input.preferredModelId, false, goal);
      if (candidates.length === 0) {
        throw new Error(
          `No keyed ${input.modality} model is toggled ON in Model Registry. Select a ${input.modality}-capable model in Tab 1 and unlock its key in Tab 2.`
        );
      }

      const trace: TaskAttemptTrace[] = [];
      let lastErr: Error | null = null;
      const isPlainTextDoc =
        input.modality === 'document' &&
        (input.media.mimeType.startsWith('text/') ||
          input.media.mimeType.includes('json') ||
          input.media.mimeType.includes('csv') ||
          /\.(txt|md|csv|json|xml|yaml|yml)$/i.test(input.media.title));

      for (let i = 0; i < candidates.length; i++) {
        const target = candidates[i];
        const reason: TaskAttemptTrace['reason'] = i === 0 ? 'primary' : 'capability_escalation';
        const t0 = Date.now();

        try {
          let out: AdapterExecutionOutput;

          if (target.model.wireProtocol === 'gemini_generate') {
            out = await runGeminiGenerateAdapter(target, {
              systemPrompt: input.systemPrompt,
              userText: input.userPrompt || `Analyze this ${input.modality} asset ("${input.media.title}").`,
              audioBlob: blob,
              audioTitle: input.media.title,
              durationSec: input.media.durationSec,
              signal: input.signal,
              onProgress: input.onProgress
            });
          } else if (isPlainTextDoc) {
            const docText = await blob.text();
            out = await runOpenAiChatAdapter(
              target,
              input.systemPrompt,
              `${input.userPrompt ? `${input.userPrompt}\n\n` : ''}File: ${input.media.title}\n\n${docText}`,
              input.signal,
              {
                goal,
                onOpenRouterCreditExhausted: () => {
                  openRouterFreeOnly = true;
                }
              }
            );
          } else if (
            target.model.wireProtocol === 'openai_chat' &&
            input.modality === 'image'
          ) {
            const cleanBase = target.provider.baseUrl.replace(/\/+$/, '');
            const endpointPath = target.model.endpointPath || '/chat/completions';
            const endpoint = endpointPath.startsWith('http')
              ? endpointPath
              : cleanBase.endsWith('/v1') && endpointPath.startsWith('/v1/')
              ? `${cleanBase}${endpointPath.slice(3)}`
              : `${cleanBase}${endpointPath.startsWith('/') ? '' : '/'}${endpointPath}`;
            const b64 = arrayBufferToBase64(await blob.arrayBuffer());
            const mime = input.media.mimeType || 'image/png';
            const res = await fetch(endpoint, {
              method: 'POST',
              signal: input.signal,
              headers: {
                'Content-Type': 'application/json',
                ...buildAuthHeaders(target.provider, target.apiKey)
              },
              body: JSON.stringify({
                model: target.model.id,
                messages: [
                  { role: 'system', content: input.systemPrompt },
                  {
                    role: 'user',
                    content: [
                      {
                        type: 'text',
                        text: input.userPrompt || `Analyze this image ("${input.media.title}").`
                      },
                      {
                        type: 'image_url',
                        image_url: { url: `data:${mime};base64,${b64}` }
                      }
                    ]
                  }
                ]
              })
            });
            if (!res.ok) {
              const errText = await res.text().catch(() => '');
              throw new Error(`${target.provider.label} HTTP ${res.status}: ${errText.slice(0, 180)}`);
            }
            const json = (await res.json()) as {
              model?: string;
              choices?: Array<{ message?: { content?: string } }>;
              usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number; cost?: number };
            };
            const text = (json.choices?.[0]?.message?.content || unpackCanonicalText(json)).trim();
            out = {
              text,
              resolvedModelId: json.model?.trim() || target.model.id,
              usageTokens: json.usage
                ? {
                    inputTokens: json.usage.prompt_tokens || 0,
                    outputTokens: json.usage.completion_tokens || 0,
                    totalTokens: json.usage.total_tokens || 0
                  }
                : undefined,
              actualCostUsd: typeof json.usage?.cost === 'number' ? json.usage.cost : undefined
            };
          } else {
            throw new Error(
              `Model "${target.model.id}" (${target.model.wireProtocol}) does not support binary ${input.modality} files.`
            );
          }

          const durationMs = Date.now() - t0;
          if (!out.text) {
            trace.push({
              providerId: target.provider.id,
              modelId: target.model.id,
              wireProtocol: target.model.wireProtocol,
              reason,
              durationMs,
              outcome: 'empty_output'
            });
            continue;
          }

          const resolvedModelId = out.resolvedModelId || target.model.id;
          trace.push({
            providerId: target.provider.id,
            modelId: resolvedModelId,
            wireProtocol: target.model.wireProtocol,
            reason,
            durationMs,
            outcome: 'success',
            usageTokens: out.usageTokens,
            actualCostUsd: out.actualCostUsd
          });

          return {
            data: { markdownText: out.text },
            resolvedModelId,
            resolvedProviderId: target.provider.id,
            wireProtocol: target.model.wireProtocol,
            isAggregator: isAggregatorProvider(target.provider),
            displayLabel: formatDisplayLabel(resolvedModelId, target.provider),
            trace,
            usageTokens: out.usageTokens,
            actualCostUsd: out.actualCostUsd,
            goalApplied: goal
          };
        } catch (err) {
          if (isAbortError(err) || input.signal?.aborted) throw err;
          lastErr = err instanceof Error ? err : new Error(String(err));
          handleProvider402IfNeeded(target.provider.id, err);
          trace.push({
            providerId: target.provider.id,
            modelId: target.model.id,
            wireProtocol: target.model.wireProtocol,
            reason,
            durationMs: Date.now() - t0,
            outcome: 'error',
            detail: lastErr.message
          });
        }
      }

      throw lastErr || new Error(`All keyed ${input.modality} models failed.`);
    }
  };

  return {
    planCapability: runner.planCapability,
    captureRamble: (input) => withLedgerScope('ramble', () => runner.captureRamble(input)),
    runSmaran: (input) => withLedgerScope('smaran', () => runner.runSmaran(input)),
    transcribe: (input) => withLedgerScope('transcribe', () => runner.transcribe(input)),
    polish: (input) => withLedgerScope('polish', () => runner.polish(input)),
    translate: (input) => withLedgerScope('translate', () => runner.translate(input)),
    synthesize: (input) => withLedgerScope('synthesize', () => runner.synthesize(input)),
    analyzeMedia: (input) => withLedgerScope(`analyze_${input.modality}`, () => runner.analyzeMedia(input))
  };
}
