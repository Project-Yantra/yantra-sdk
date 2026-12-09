import { ApiProtocol, RegistryModel } from '../types.js';

export interface GenerateRequest {
  modelCatalogId: string;
  systemPrompt?: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}

export interface TranslateRequest {
  modelCatalogId: string;
  text: string;
  targetLanguage: string;
  sourceLanguage?: string;
  signal?: AbortSignal;
}

export interface TranscribeRequest {
  modelCatalogId: string;
  audioBlob: Blob;
  fileName?: string;
  languageCode?: string;
  signal?: AbortSignal;
}

export interface KeyValidationResult {
  ok: boolean;
  message: string;
}

interface ProviderEndpointSpec {
  baseUrl: string;
  protocol: ApiProtocol;
  authHeader: string;
  authPrefix: string;
}

interface RegistryLike {
  getModel(modelId: string): RegistryModel | undefined;
  resolveApiKey?(model: RegistryModel): string;
  getProviderKey?(providerId: string): string;
  getProviderEndpointConfig?(providerId: string): ProviderEndpointSpec | undefined;
  getProviderAuthConfig?(providerId: string): { authHeader: string; authPrefix: string } | undefined;
  getCachedCatalog?(): {
    labs?: Array<{ id: string; baseUrl?: string; protocol?: ApiProtocol }>;
  } | null;
}

// Built-in model/provider map so URLs are never hardcoded in catalog.json
const FALLBACK_PROVIDER_ENDPOINTS: Record<string, ProviderEndpointSpec> = {
  sarvam: {
    baseUrl: 'https://api.sarvam.ai',
    protocol: 'sarvam' as ApiProtocol,
    authHeader: 'api-subscription-key',
    authPrefix: '',
  },
  google: {
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    protocol: 'google-gemini' as ApiProtocol,
    authHeader: 'x-goog-api-key',
    authPrefix: '',
  },
  gemini: {
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    protocol: 'google-gemini' as ApiProtocol,
    authHeader: 'x-goog-api-key',
    authPrefix: '',
  },
  subq: {
    baseUrl: 'https://api.subq.ai/v1',
    protocol: 'openai-compatible' as ApiProtocol,
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  openai: {
    baseUrl: 'https://api.openai.com/v1',
    protocol: 'openai-compatible' as ApiProtocol,
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  anthropic: {
    baseUrl: 'https://api.anthropic.com/v1',
    protocol: 'anthropic' as ApiProtocol,
    authHeader: 'x-api-key',
    authPrefix: '',
  },
  groq: {
    baseUrl: 'https://api.groq.com/openai/v1',
    protocol: 'openai-compatible' as ApiProtocol,
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  zai: {
    baseUrl: 'https://api.z.ai/api/paas/v4',
    protocol: 'openai-compatible' as ApiProtocol,
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  deepseek: {
    baseUrl: 'https://api.deepseek.com/v1',
    protocol: 'openai-compatible' as ApiProtocol,
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  alibaba: {
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    protocol: 'openai-compatible' as ApiProtocol,
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  mistral: {
    baseUrl: 'https://api.mistral.ai/v1',
    protocol: 'openai-compatible' as ApiProtocol,
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  moonshot: {
    baseUrl: 'https://api.moonshot.ai/v1',
    protocol: 'openai-compatible' as ApiProtocol,
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  minimax: {
    baseUrl: 'https://api.minimax.io/v1',
    protocol: 'openai-compatible' as ApiProtocol,
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  xai: {
    baseUrl: 'https://api.x.ai/v1',
    protocol: 'openai-compatible' as ApiProtocol,
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  liquid: {
    baseUrl: 'https://api.liquid.ai/openai/v1',
    protocol: 'openai-compatible' as ApiProtocol,
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
  voyage: {
    baseUrl: 'https://api.voyageai.com/v1',
    protocol: 'openai-compatible' as ApiProtocol,
    authHeader: 'Authorization',
    authPrefix: 'Bearer',
  },
};

async function blobToBase64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const chunkSize = 0x8000;
  let bin = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(bin);
}

const MODEL_ID_ALIASES: Record<string, string> = {
  'subq-savant': 'subq-savant-1.4',
  'subq-snap-1.2': 'subq-snap-1.3',
  'gemini-4-argon': 'gemini-4-carbon',
  saaras: 'saaras:v4',
  saarika: 'saaras:v4',
};

const MAYURA_SUPPORTED_LANGS = new Set([
  'bn-IN', 'en-IN', 'gu-IN', 'hi-IN', 'kn-IN', 'ml-IN',
  'mr-IN', 'od-IN', 'pa-IN', 'ta-IN', 'te-IN',
]);

function normalizeModelAlias(modelId: string): string {
  const trimmed = (modelId || '').trim();
  return MODEL_ID_ALIASES[trimmed.toLowerCase()] || trimmed;
}

function isGeminiProtocol(protocol: string): boolean {
  return protocol === 'gemini' || protocol === 'google-gemini';
}

function shouldOmitTemperature(labId: string, modelId: string): boolean {
  const lab = labId.toLowerCase();
  const id = modelId.toLowerCase();
  if (lab === 'subq' || id.startsWith('subq-savant')) return true;
  if (id.startsWith('gemini-4')) return true;
  return false;
}

function detectIndicLanguageCode(text: string): string {
  if (/[ऀ-ॿ]/.test(text)) return 'hi-IN';
  if (/[ঀ-৿]/.test(text)) return 'bn-IN';
  if (/[਀-੿]/.test(text)) return 'pa-IN';
  if (/[઀-૿]/.test(text)) return 'gu-IN';
  if (/[଀-୿]/.test(text)) return 'od-IN';
  if (/[஀-௿]/.test(text)) return 'ta-IN';
  if (/[ఀ-౿]/.test(text)) return 'te-IN';
  if (/[ಀ-೿]/.test(text)) return 'kn-IN';
  if (/[ഀ-ൿ]/.test(text)) return 'ml-IN';
  return 'en-IN';
}

function extractApiError(json: unknown, fallback: string): string {
  if (json && typeof json === 'object') {
    const obj = json as Record<string, unknown>;
    const err = obj.error as Record<string, unknown> | string | undefined;
    if (typeof err === 'string' && err.trim()) return err.trim();
    if (err && typeof err === 'object') {
      if (typeof err.message === 'string' && err.message.trim()) return err.message.trim();
      if (typeof err.status === 'string' && err.status.trim()) return `${err.status}: ${JSON.stringify(err).slice(0, 180)}`;
    }
    if (typeof obj.detail === 'string' && obj.detail.trim()) return obj.detail.trim();
    if (Array.isArray(obj.detail)) return JSON.stringify(obj.detail).slice(0, 200);
    if (typeof obj.message === 'string' && obj.message.trim()) return obj.message.trim();
    const raw = JSON.stringify(obj);
    if (raw && raw !== '{}') return `${fallback} — ${raw.slice(0, 200)}`;
  }
  return fallback;
}

function chunkTextForTranslate(text: string, maxChars: number): string[] {
  const clean = text.trim();
  if (clean.length <= maxChars) return [clean];
  const chunks: string[] = [];
  let remaining = clean;
  while (remaining.length > maxChars) {
    let splitIdx = -1;
    const slice = remaining.slice(0, maxChars);
    const lastPara = slice.lastIndexOf('\n\n');
    const lastLine = slice.lastIndexOf('\n');
    const lastSentence = Math.max(
      slice.lastIndexOf('. '),
      slice.lastIndexOf('? '),
      slice.lastIndexOf('! '),
      slice.lastIndexOf('। ')
    );
    if (lastPara > maxChars * 0.4) splitIdx = lastPara + 2;
    else if (lastSentence > maxChars * 0.4) splitIdx = lastSentence + 2;
    else if (lastLine > maxChars * 0.4) splitIdx = lastLine + 1;
    else {
      const lastSpace = slice.lastIndexOf(' ');
      splitIdx = lastSpace > maxChars * 0.4 ? lastSpace + 1 : maxChars;
    }
    chunks.push(remaining.slice(0, splitIdx).trim());
    remaining = remaining.slice(splitIdx).trim();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

function getOrigin(baseUrl: string, fallback: string): string {
  try {
    return new URL(baseUrl).origin;
  } catch {
    return fallback;
  }
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Operation aborted by user.', 'AbortError');
  }
}

export class YantraModelAPI {
  private registry: RegistryLike;

  constructor(registry: RegistryLike) {
    this.registry = registry;
  }

  private resolve(modelCatalogId: string): {
    model: RegistryModel;
    labId: string;
    modelId: string;
    protocol: string;
    baseUrl: string;
    apiKey: string;
    authSpec?: { authHeader: string; authPrefix: string };
  } {
    const normalizedCatalogId = normalizeModelAlias(modelCatalogId);
    const model =
      this.registry.getModel(modelCatalogId) ||
      this.registry.getModel(normalizedCatalogId);
    if (!model) {
      throw new Error(`Model "${modelCatalogId}" not found in Yantra Registry.`);
    }

    const labId = (model as unknown as { labId?: string }).labId || model.provider;
    const rawKey =
      (typeof this.registry.resolveApiKey === 'function'
        ? this.registry.resolveApiKey(model)
        : '') ||
      (typeof this.registry.getProviderKey === 'function'
        ? this.registry.getProviderKey(labId) || this.registry.getProviderKey(model.provider)
        : '');
    const apiKey = rawKey.trim();

    if (model.protocol !== 'local' && !apiKey) {
      throw new Error(`Missing API key for provider "${labId}". Add it in Key Vault.`);
    }

    const endpointSpec =
      this.registry.getProviderEndpointConfig?.(labId) ||
      this.registry.getProviderEndpointConfig?.(model.provider) ||
      FALLBACK_PROVIDER_ENDPOINTS[labId.toLowerCase()] ||
      FALLBACK_PROVIDER_ENDPOINTS[model.provider.toLowerCase()];

    const catalogLab = this.registry
      .getCachedCatalog?.()
      ?.labs?.find((l) => l.id === labId || l.id === model.provider);

    const baseUrl = (
      (model as unknown as { baseUrl?: string }).baseUrl ||
      catalogLab?.baseUrl ||
      endpointSpec?.baseUrl ||
      ''
    ).replace(/\/+$/, '');

    const protocol = model.protocol || catalogLab?.protocol || endpointSpec?.protocol || 'openai-compatible';

    if (protocol !== 'local' && !baseUrl) {
      throw new Error(`No API endpoint mapped for provider "${labId}".`);
    }

    const modelId = normalizeModelAlias((model as unknown as { modelId?: string }).modelId || model.id);
    const authSpec =
      this.registry.getProviderAuthConfig?.(labId) ||
      this.registry.getProviderAuthConfig?.(model.provider) ||
      (endpointSpec ? { authHeader: endpointSpec.authHeader, authPrefix: endpointSpec.authPrefix } : undefined);

    return { model, labId, modelId, protocol, baseUrl, apiKey, authSpec };
  }

  private buildAuthHeaders(
    protocol: string,
    apiKey: string,
    authSpec?: { authHeader: string; authPrefix: string }
  ): Record<string, string> {
    const headers: Record<string, string> = {};
    if (authSpec?.authHeader) {
      const prefix = (authSpec.authPrefix ?? '').trim();
      headers[authSpec.authHeader] = prefix ? `${prefix} ${apiKey}` : apiKey;
      if (protocol === 'anthropic') {
        headers['anthropic-version'] = '2023-06-01';
      }
      return headers;
    }

    if (protocol === 'sarvam') {
      headers['api-subscription-key'] = apiKey;
    } else if (protocol === 'anthropic') {
      headers['x-api-key'] = apiKey;
      headers['anthropic-version'] = '2023-06-01';
    } else if (isGeminiProtocol(protocol)) {
      headers['x-goog-api-key'] = apiKey;
    } else {
      headers['Authorization'] = `Bearer ${apiKey}`;
    }
    return headers;
  }

  async validateProviderKey(
    protocol: ApiProtocol,
    baseUrl: string,
    apiKey: string
  ): Promise<KeyValidationResult> {
    if (protocol === 'local') {
      return { ok: true, message: 'Offline / Local model — no API key needed.' };
    }
    const cleanKey = apiKey.trim();
    if (!cleanKey) return { ok: false, message: 'API key is empty.' };
    const base = baseUrl.replace(/\/+$/, '');

    try {
      if (isGeminiProtocol(protocol)) {
        const res = await fetch(`${base}/models`, {
          headers: { 'x-goog-api-key': cleanKey },
        });
        return res.ok
          ? { ok: true, message: 'Verified with Google Gemini.' }
          : { ok: false, message: `Gemini rejected key (HTTP ${res.status}).` };
      }

      if (protocol === 'sarvam') {
        const res = await fetch(`${getOrigin(base, 'https://api.sarvam.ai')}/v1/models`, {
          headers: { 'api-subscription-key': cleanKey },
        });
        return res.ok
          ? { ok: true, message: 'Verified with Sarvam AI.' }
          : { ok: false, message: `Sarvam rejected key (HTTP ${res.status}).` };
      }

      if (protocol === 'anthropic') {
        const res = await fetch(`${base}/models`, {
          headers: { 'x-api-key': cleanKey, 'anthropic-version': '2023-06-01' },
        });
        return res.ok
          ? { ok: true, message: 'Verified with Anthropic.' }
          : { ok: false, message: `Anthropic rejected key (HTTP ${res.status}).` };
      }

      const res = await fetch(`${base}/models`, {
        headers: { Authorization: `Bearer ${cleanKey}` },
      });
      return res.ok
        ? { ok: true, message: 'Verified (OpenAI-Compatible).' }
        : { ok: false, message: `Endpoint returned HTTP ${res.status}.` };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? `Network/CORS error: ${err.message}` : 'Validation failed.',
      };
    }
  }

  async verifyModelExists(params: {
    labId: string;
    modelId: string;
    protocol: ApiProtocol;
    baseUrl?: string;
    capabilities?: string[];
  }): Promise<KeyValidationResult> {
    if (params.protocol === 'local') {
      return { ok: true, message: 'Local model verified.' };
    }
    const labId = params.labId.trim();
    const modelId = params.modelId.trim();
    if (!labId || !modelId) {
      return { ok: false, message: 'Provider ID and Model ID are required.' };
    }

    const apiKey = (this.registry.getProviderKey?.(labId) || '').trim();
    if (!apiKey) {
      return {
        ok: false,
        message: `No API key saved for "${labId}". Add your ${labId} API key in Tab 2 (API Keys) first.`,
      };
    }

    const endpointSpec =
      this.registry.getProviderEndpointConfig?.(labId) ||
      FALLBACK_PROVIDER_ENDPOINTS[labId.toLowerCase()];
    const baseUrl = (params.baseUrl || endpointSpec?.baseUrl || '').replace(/\/+$/, '');
    if (!baseUrl) {
      return { ok: false, message: `No API Base URL configured for "${labId}".` };
    }
    const authSpec =
      this.registry.getProviderAuthConfig?.(labId) ||
      (endpointSpec ? { authHeader: endpointSpec.authHeader, authPrefix: endpointSpec.authPrefix } : undefined);

    try {
      if (isGeminiProtocol(params.protocol)) {
        const res = await fetch(`${baseUrl}/models/${encodeURIComponent(modelId)}`, {
          headers: { 'x-goog-api-key': apiKey },
        });
        if (res.ok) return { ok: true, message: `Verified "${modelId}" on Google Gemini.` };
        const json = await res.json().catch(() => ({}));
        return { ok: false, message: extractApiError(json, `Gemini model "${modelId}" not found (HTTP ${res.status}).`) };
      }

      if (params.protocol === 'sarvam') {
        const lower = modelId.toLowerCase();
        const origin = getOrigin(baseUrl, 'https://api.sarvam.ai');
        if (lower.includes('translate') || lower.includes('mayura')) {
          const res = await fetch(`${origin}/translate`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...this.buildAuthHeaders(params.protocol, apiKey, authSpec),
            },
            body: JSON.stringify({
              input: 'Hello',
              source_language_code: 'en-IN',
              target_language_code: 'hi-IN',
              model: modelId,
            }),
          });
          if (res.ok) return { ok: true, message: `Verified Sarvam translation model "${modelId}".` };
          const json = await res.json().catch(() => ({}));
          return { ok: false, message: extractApiError(json, `Sarvam rejected "${modelId}" (HTTP ${res.status}).`) };
        }

        const res = await fetch(`${origin}/v1/models`, {
          headers: this.buildAuthHeaders(params.protocol, apiKey, authSpec),
        });
        if (res.ok) {
          const json = (await res.json().catch(() => ({}))) as { data?: Array<{ id?: string }> };
          if (Array.isArray(json.data) && json.data.length > 0) {
            const found = json.data.some((m) => m.id === modelId);
            if (!found) {
              return { ok: false, message: `Model "${modelId}" was not found in Sarvam's live model list.` };
            }
          }
          return { ok: true, message: `Verified "${modelId}" on Sarvam.` };
        }
        const json = await res.json().catch(() => ({}));
        return { ok: false, message: extractApiError(json, `Sarvam verification failed (HTTP ${res.status}).`) };
      }

      if (params.protocol === 'anthropic') {
        const res = await fetch(`${baseUrl}/models/${encodeURIComponent(modelId)}`, {
          headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        });
        if (res.ok) return { ok: true, message: `Verified "${modelId}" on Anthropic.` };
        const json = await res.json().catch(() => ({}));
        return { ok: false, message: extractApiError(json, `Anthropic model "${modelId}" not found (HTTP ${res.status}).`) };
      }

      const res = await fetch(`${baseUrl}/models`, {
        headers: this.buildAuthHeaders(params.protocol, apiKey, authSpec),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        return { ok: false, message: extractApiError(json, `Provider rejected request (HTTP ${res.status}).`) };
      }
      const json = (await res.json().catch(() => ({}))) as { data?: Array<{ id?: string }> };
      if (Array.isArray(json.data) && json.data.length > 0) {
        const found = json.data.some((m) => m.id === modelId);
        if (!found) {
          return { ok: false, message: `Model "${modelId}" was not found in ${labId}'s live model list.` };
        }
      }
      return { ok: true, message: `Verified "${modelId}" on ${labId}.` };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? `Verification network error: ${err.message}` : 'Model verification failed.',
      };
    }
  }

  async generate(req: GenerateRequest): Promise<string> {
    throwIfAborted(req.signal);
    if (!req.userPrompt || !req.userPrompt.trim()) {
      throw new Error('Cannot run model: input text is empty.');
    }
    const { model, labId, modelId, protocol, baseUrl, apiKey, authSpec } = this.resolve(req.modelCatalogId);
    const guardrails = (model as unknown as {
      guardrails?: { temperature?: number; maxTokens?: number; store?: boolean };
    }).guardrails;

    if (isGeminiProtocol(protocol)) {
      const res = await fetch(
        `${baseUrl}/models/${encodeURIComponent(modelId)}:generateContent`,
        {
          method: 'POST',
          signal: req.signal,
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            systemInstruction: req.systemPrompt ? { parts: [{ text: req.systemPrompt }] } : undefined,
            contents: [{ role: 'user', parts: [{ text: req.userPrompt }] }],
            ...( (() => {
              const cfg: Record<string, unknown> = {};
              if (!shouldOmitTemperature(labId, modelId)) {
                cfg.temperature = req.temperature ?? guardrails?.temperature ?? 0.4;
              }
              const maxOut = req.maxTokens ?? guardrails?.maxTokens;
              if (maxOut) cfg.maxOutputTokens = maxOut;
              return Object.keys(cfg).length > 0 ? { generationConfig: cfg } : {};
            })() ),
          }),
        }
      );
      const json = await res.json();
      if (!res.ok) throw new Error(extractApiError(json, `Gemini HTTP ${res.status}`));
      return json.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    }

    if (protocol === 'anthropic') {
      const res = await fetch(`${baseUrl}/messages`, {
        method: 'POST',
        signal: req.signal,
        headers: {
          'Content-Type': 'application/json',
          'anthropic-dangerous-direct-browser-access': 'true',
          ...this.buildAuthHeaders(protocol, apiKey, authSpec),
        },
        body: JSON.stringify({
          model: modelId,
          max_tokens: req.maxTokens ?? guardrails?.maxTokens ?? 4096,
          system: req.systemPrompt,
          messages: [{ role: 'user', content: req.userPrompt }],
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(extractApiError(json, `Anthropic HTTP ${res.status}`));
      return json.content?.[0]?.text ?? '';
    }

    const messages = [
      ...(req.systemPrompt ? [{ role: 'system', content: req.systemPrompt }] : []),
      { role: 'user', content: req.userPrompt },
    ];
    const body: Record<string, unknown> = {
      model: modelId,
      messages,
    };
    if (!shouldOmitTemperature(labId, modelId)) {
      body.temperature = req.temperature ?? guardrails?.temperature ?? 0.4;
    }
    if (req.maxTokens ?? guardrails?.maxTokens) {
      body.max_tokens = req.maxTokens ?? guardrails?.maxTokens;
    }
    if (guardrails?.store === false) body.store = false;

    const endpoint =
      protocol === 'sarvam'
        ? `${getOrigin(baseUrl, 'https://api.sarvam.ai')}/v1/chat/completions`
        : baseUrl.endsWith('/chat/completions')
        ? baseUrl
        : `${baseUrl}/chat/completions`;

    const res = await fetch(endpoint, {
      method: 'POST',
      signal: req.signal,
      headers: {
        'Content-Type': 'application/json',
        ...this.buildAuthHeaders(protocol, apiKey, authSpec),
      },
      body: JSON.stringify(body),
    });
    const json = await res.json();
    if (!res.ok) {
      throw new Error(extractApiError(json, `${labId} HTTP ${res.status}`));
    }
    return json.choices?.[0]?.message?.content ?? '';
  }

  async translate(req: TranslateRequest): Promise<string> {
    throwIfAborted(req.signal);
    if (!req.text || !req.text.trim()) {
      throw new Error('Cannot translate: input text is empty.');
    }
    const { modelId, protocol, baseUrl, apiKey, authSpec } = this.resolve(req.modelCatalogId);

    if (protocol === 'sarvam' && (modelId.toLowerCase().includes('translate') || modelId.toLowerCase().includes('mayura'))) {
      const isSarvamTranslate = modelId.toLowerCase().includes('sarvam-translate');
      let effectiveModel = modelId;
      let sourceLang =
        req.sourceLanguage && req.sourceLanguage !== 'auto'
          ? req.sourceLanguage
          : isSarvamTranslate
          ? detectIndicLanguageCode(req.text)
          : 'auto';

      // sarvam-translate:v1 rejects source === target and rejects 'auto';
      // if auto-detected source matches target (e.g. Romanized Hinglish -> en-IN),
      // delegate to mayura:v1 with source 'auto' when target is supported by Mayura.
      if (isSarvamTranslate && sourceLang === req.targetLanguage) {
        if (MAYURA_SUPPORTED_LANGS.has(req.targetLanguage)) {
          effectiveModel = 'mayura:v1';
          sourceLang = 'auto';
        } else {
          sourceLang = req.targetLanguage === 'en-IN' ? 'hi-IN' : 'en-IN';
        }
      }

      const maxChars = effectiveModel.toLowerCase().includes('sarvam-translate') ? 1900 : 950;
      const chunks = chunkTextForTranslate(req.text, maxChars);

      const translatedParts: string[] = [];
      for (const chunk of chunks) {
        throwIfAborted(req.signal);
        const res = await fetch(`${getOrigin(baseUrl, 'https://api.sarvam.ai')}/translate`, {
          method: 'POST',
          signal: req.signal,
          headers: {
            'Content-Type': 'application/json',
            ...this.buildAuthHeaders(protocol, apiKey, authSpec),
          },
          body: JSON.stringify({
            input: chunk,
            source_language_code: sourceLang,
            target_language_code: req.targetLanguage,
            model: effectiveModel,
          }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(extractApiError(json, `Sarvam Translate HTTP ${res.status}`));
        translatedParts.push((json.translated_text ?? '').trim());
      }
      return translatedParts.filter(Boolean).join('\n\n');
    }

    return this.generate({
      modelCatalogId: req.modelCatalogId,
      systemPrompt: `Translate the following text into language code ${req.targetLanguage}. Preserve Markdown headings, bullet lists, speaker labels, and tone. Return only the translated text.`,
      userPrompt: req.text,
      temperature: 0.2,
      signal: req.signal,
    });
  }

  async transcribe(req: TranscribeRequest): Promise<string> {
    throwIfAborted(req.signal);
    const { labId, modelId, protocol, baseUrl, apiKey, authSpec } = this.resolve(req.modelCatalogId);

    if (protocol === 'sarvam') {
      const form = new FormData();
      form.append('file', req.audioBlob, req.fileName || 'audio.wav');
      // Normalize legacy display names if still present in an older vault
      const resolvedSarvamModel =
        modelId.toLowerCase() === 'saaras' || modelId.toLowerCase() === 'saarika'
          ? 'saaras:v4'
          : modelId;
      form.append('model', resolvedSarvamModel);
      form.append('mode', !req.languageCode || req.languageCode === 'auto' ? 'codemix' : 'transcribe');
      form.append(
        'language_code',
        !req.languageCode || req.languageCode === 'auto' ? 'unknown' : req.languageCode
      );

      const res = await fetch(`${getOrigin(baseUrl, 'https://api.sarvam.ai')}/speech-to-text`, {
        method: 'POST',
        signal: req.signal,
        headers: this.buildAuthHeaders(protocol, apiKey, authSpec),
        body: form,
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(extractApiError(json, `Sarvam STT HTTP ${res.status}`));
      }
      return json.transcript ?? '';
    }

    if (isGeminiProtocol(protocol)) {
      const audioB64 = await blobToBase64(req.audioBlob);
      const mimeType = req.audioBlob.type || 'audio/wav';
      const res = await fetch(
        `${baseUrl}/models/${encodeURIComponent(modelId)}:generateContent`,
        {
          method: 'POST',
          signal: req.signal,
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  { text: 'Transcribe this audio accurately. Return only the transcript text.' },
                  { inlineData: { mimeType, data: audioB64 } },
                ],
              },
            ],
          }),
        }
      );
      const json = await res.json();
      if (!res.ok) {
        throw new Error(extractApiError(json, `Gemini Audio HTTP ${res.status}`));
      }
      return json.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    }

    const form = new FormData();
    form.append('file', req.audioBlob, req.fileName || 'audio.wav');
    form.append('model', modelId);
    if (req.languageCode && req.languageCode !== 'auto') {
      form.append('language', req.languageCode.split('-')[0]);
    }
    const endpoint = baseUrl.endsWith('/audio/transcriptions')
      ? baseUrl
      : `${baseUrl}/audio/transcriptions`;
    const res = await fetch(endpoint, {
      method: 'POST',
      signal: req.signal,
      headers: this.buildAuthHeaders(protocol, apiKey, authSpec),
      body: form,
    });
    const json = await res.json();
    if (!res.ok) {
      throw new Error(extractApiError(json, `${labId} STT HTTP ${res.status}`));
    }
    return json.text ?? json.transcript ?? '';
  }
}
