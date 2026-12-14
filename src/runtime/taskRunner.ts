import {
  decodeBlobTo16kMonoFloat32,
  sliceAudioToWavChunks
} from './mediaStore';
import type { VaultManager } from '../vault/VaultManager.js';
import {
  AnalyzeMediaTaskInput,
  KoshCatalog,
  KoshModelSpec,
  KoshProviderSpec,
  RuntimeModelCapability,
  PolishTaskInput,
  SynthesizeTaskInput,
  TaskAttemptTrace,
  TranscribeTaskInput,
  TranscribeTaskOutput,
  TranslateTaskInput,
  WireProtocol,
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

        return {
          id: m.id,
          label: m.label,
          providerId: lab.id,
          wireProtocol,
          endpointPath,
          capabilities: Array.from(caps),
          chunking,
          requestDefaults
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

/**
 * Canonical recursive text extractor so wire adapters never break when a provider
 * nests text under `outputs[]`, `content[]`, `parts[]`, `output_text`, or `transcript`.
 */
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

/**
 * Verifies that translated text uses the expected Unicode script rather than drifting
 * into Devanagari or remaining untranslated.
 */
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

/**
 * Registers the host app's bundled `@huggingface/transformers` module so Vite/Rollup
 * can bundle ONNX Whisper cleanly without forcing a hard dependency on the core SDK.
 */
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
// Wire Protocol Adapters (5 Uniform Adapters Driven by Kosh Metadata)
// ============================================================================

async function runOpenAiChatAdapter(
  target: ResolvedModelTarget,
  systemPrompt: string,
  userContent: string,
  signal?: AbortSignal
): Promise<AdapterExecutionOutput> {
  const { provider, model, apiKey } = target;
  const cleanBase = provider.baseUrl.replace(/\/+$/, '');
  const endpointPath = model.endpointPath || '/chat/completions';
  const endpoint = endpointPath.startsWith('http')
    ? endpointPath
    : cleanBase.endsWith('/v1') && endpointPath.startsWith('/v1/')
    ? `${cleanBase}${endpointPath.slice(3)}`
    : `${cleanBase}${endpointPath.startsWith('/') ? '' : '/'}${endpointPath}`;

  const guarded = createTimeoutSignal(signal, provider.timeoutMs);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      signal: guarded.signal,
      headers: {
        'Content-Type': 'application/json',
        ...buildAuthHeaders(provider, apiKey)
      },
      body: JSON.stringify({
        model: model.id,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent }
        ],
        temperature: 0.2,
        ...(model.requestDefaults || {})
      })
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`${provider.label} HTTP ${res.status}: ${errText.slice(0, 180) || res.statusText}`);
    }

    const json = (await res.json()) as {
      model?: string;
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text =
      (json.choices?.[0]?.message?.content || unpackCanonicalText(json)).trim();
    return {
      text,
      resolvedModelId: typeof json.model === 'string' && json.model.trim() ? json.model.trim() : model.id
    };
  } catch (err) {
    if (guarded.didTimeout() && !signal?.aborted) {
      throw new Error(`${provider.label} timed out after ${Math.round((provider.timeoutMs || 25000) / 1000)}s.`);
    }
    throw err;
  } finally {
    guarded.cleanup();
  }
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

    const res = await fetch(endpoint, {
      method: 'POST',
      signal: opts.signal,
      headers: {
        'Content-Type': 'application/json',
        ...buildAuthHeaders(provider, apiKey)
      },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: {
          temperature: 0.15,
          ...(model.requestDefaults || {})
        }
      })
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`${provider.label} HTTP ${res.status}: ${errText.slice(0, 180) || res.statusText}`);
    }

    const json = (await res.json()) as {
      modelVersion?: string;
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text =
      (json.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') ||
        unpackCanonicalText(json)).trim();

    return {
      text,
      resolvedModelId:
        typeof json.modelVersion === 'string' && json.modelVersion.trim()
          ? json.modelVersion.trim()
          : model.id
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

    return {
      text: parts.join('\n\n').trim(),
      resolvedModelId: resolvedModel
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

    return {
      text:
        speakerSegments && speakerSegments.length > 0
          ? speakerSegments.map((s) => `[${s.speakerId}] ${s.text}`).join('\n\n')
          : rawTranscript,
      secondaryText: polishedTranscript,
      speakerSegments,
      resolvedModelId: typeof json.model === 'string' && json.model.trim() ? json.model.trim() : model.id
    };
  };

  if (plan.isShortClip) {
    opts.onProgress?.(`${model.label}: Transcribing (${Math.round(plan.totalDurationSec)}s)...`);
    return sendChunk(plan.chunks[0].wavBlob);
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

  return {
    text: stitchedRaw,
    secondaryText: stitchedPolished,
    speakerSegments: allSegments.length > 0 ? allSegments : undefined,
    resolvedModelId: outputs.find((o) => o.resolvedModelId)?.resolvedModelId || model.id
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
    resolvedModelId: model.id
  };
}

// ============================================================================
// Contract-Driven YantraTaskRunner Factory
// ============================================================================

export function createYantraTaskRunner(
  options: YantraTaskRunnerOptions
): YantraTaskRunner {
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
    allowLocal = false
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
        all.push({
          provider,
          model: { ...model, providerId: provider.id },
          apiKey: key
        });
      }
    }

    if (!preferredModelId) return all;
    const preferred = all.filter((c) => c.model.id === preferredModelId);
    const rest = all.filter((c) => c.model.id !== preferredModelId);
    return [...preferred, ...rest];
  }

  return {
    async transcribe(input: TranscribeTaskInput): Promise<YantraTaskResult<TranscribeTaskOutput>> {
      const trace: TaskAttemptTrace[] = [];
      const isOffline = Boolean(input.offlineMode || options.isOffline?.());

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

      let candidates = await listKeyedCandidates(desiredCaps, preferredOfflineId, isOffline);
      if (candidates.length === 0 && isOffline) {
        const offlineModelId = preferredOfflineId || 'Xenova/whisper-base';
        candidates = [
          {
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
          }
        ];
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
            outcome: 'success'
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
            trace
          };
        } catch (err) {
          if (isAbortError(err) || input.signal?.aborted) throw err;
          lastErr = err instanceof Error ? err : new Error(String(err));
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
      // 1-pass zero-token short-circuit if already produced during transcription (e.g. dictate-v1)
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
          trace: []
        };
      }

      const candidates = await listKeyedCandidates(['polish', 'text'], input.preferredModelId);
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
              : await runOpenAiChatAdapter(target, systemPrompt, input.rawText, input.signal);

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
            outcome: 'success'
          });

          return {
            data: { polishedText: out.text, skippedSecondPass: false },
            resolvedModelId,
            resolvedProviderId: target.provider.id,
            wireProtocol: target.model.wireProtocol,
            isAggregator: isAggregatorProvider(target.provider),
            displayLabel: formatDisplayLabel(resolvedModelId, target.provider),
            trace
          };
        } catch (err) {
          if (isAbortError(err) || input.signal?.aborted) throw err;
          lastErr = err instanceof Error ? err : new Error(String(err));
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

      throw lastErr || new Error('Polish failed across all available models.');
    },

    async translate(
      input: TranslateTaskInput
    ): Promise<YantraTaskResult<{ translatedText: string; scriptVerified: boolean }>> {
      const langPrefix = (input.targetLangCode || '').toLowerCase().split('-')[0];
      const allCandidates = await listKeyedCandidates(['translate', 'text'], input.preferredModelId);

      // Filter out models whose declared supportedLanguagePrefixes explicitly exclude this language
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
              : runOpenAiChatAdapter(target, sysPrompt, input.text, input.signal);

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

            // Retry once on the same model with an explicit script-correction directive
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
              continue; // Escalate to next keyed model
            }

            const resolvedRetryId = out.resolvedModelId || target.model.id;
            trace.push({
              providerId: target.provider.id,
              modelId: resolvedRetryId,
              wireProtocol: target.model.wireProtocol,
              reason: 'script_retry',
              durationMs: Date.now() - tRetry,
              outcome: 'success'
            });

            return {
              data: { translatedText: out.text, scriptVerified: true },
              resolvedModelId: resolvedRetryId,
              resolvedProviderId: target.provider.id,
              wireProtocol: target.model.wireProtocol,
              isAggregator: isAggregatorProvider(target.provider),
              displayLabel: formatDisplayLabel(resolvedRetryId, target.provider),
              trace
            };
          }

          const resolvedModelId = out.resolvedModelId || target.model.id;
          trace.push({
            providerId: target.provider.id,
            modelId: resolvedModelId,
            wireProtocol: target.model.wireProtocol,
            reason,
            durationMs: Date.now() - t0,
            outcome: 'success'
          });

          return {
            data: { translatedText: out.text, scriptVerified: true },
            resolvedModelId,
            resolvedProviderId: target.provider.id,
            wireProtocol: target.model.wireProtocol,
            isAggregator: isAggregatorProvider(target.provider),
            displayLabel: formatDisplayLabel(resolvedModelId, target.provider),
            trace
          };
        } catch (err) {
          if (isAbortError(err) || input.signal?.aborted) throw err;
          lastErr = err instanceof Error ? err : new Error(String(err));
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

      throw lastErr || new Error(`Translation to ${input.targetLangLabel} failed script verification.`);
    },

    async synthesize(
      input: SynthesizeTaskInput
    ): Promise<YantraTaskResult<{ markdownText: string }>> {
      const candidates = await listKeyedCandidates(['text'], input.preferredModelId);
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
                  input.signal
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
            outcome: 'success'
          });

          return {
            data: { markdownText: out.text },
            resolvedModelId,
            resolvedProviderId: target.provider.id,
            wireProtocol: target.model.wireProtocol,
            isAggregator: isAggregatorProvider(target.provider),
            displayLabel: formatDisplayLabel(resolvedModelId, target.provider),
            trace
          };
        } catch (err) {
          if (isAbortError(err) || input.signal?.aborted) throw err;
          lastErr = err instanceof Error ? err : new Error(String(err));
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

      throw lastErr || new Error('Synthesis failed across all available models.');
    },

    async analyzeMedia(
      input: AnalyzeMediaTaskInput
    ): Promise<YantraTaskResult<{ markdownText: string }>> {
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

      const candidates = await listKeyedCandidates(desiredCaps, input.preferredModelId, false);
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
              input.signal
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
            };
            out = {
              text: (json.choices?.[0]?.message?.content || unpackCanonicalText(json)).trim(),
              resolvedModelId: json.model?.trim() || target.model.id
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
            outcome: 'success'
          });

          return {
            data: { markdownText: out.text },
            resolvedModelId,
            resolvedProviderId: target.provider.id,
            wireProtocol: target.model.wireProtocol,
            isAggregator: isAggregatorProvider(target.provider),
            displayLabel: formatDisplayLabel(resolvedModelId, target.provider),
            trace
          };
        } catch (err) {
          if (isAbortError(err) || input.signal?.aborted) throw err;
          lastErr = err instanceof Error ? err : new Error(String(err));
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
}
