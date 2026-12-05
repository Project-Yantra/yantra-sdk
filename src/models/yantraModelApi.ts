import { ApiProtocol, RegistryModel, YantraRegistry } from '../registry/yantraRegistry';

export interface GenerateRequest {
  modelCatalogId: string;
  systemPrompt?: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
}

export interface TranslateRequest {
  modelCatalogId: string;
  text: string;
  targetLanguage: string;
  sourceLanguage?: string;
}

export interface TranscribeRequest {
  modelCatalogId: string;
  audioBlob: Blob;
  fileName?: string;
  languageCode?: string;
}

export interface KeyValidationResult {
  ok: boolean;
  message: string;
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

export class YantraModelAPI {
  private registry: YantraRegistry;

  constructor(registry: YantraRegistry) {
    this.registry = registry;
  }

  private resolve(modelCatalogId: string): { model: RegistryModel; apiKey: string } {
    const model = this.registry.getModel(modelCatalogId);
    if (!model) throw new Error(`Model "${modelCatalogId}" not found in Yantra Registry.`);
    const apiKey = this.registry.resolveApiKey(model);
    if (model.protocol !== 'local' && !apiKey) {
      throw new Error(`Missing API key for provider "${model.provider}". Add it in Yantra Vault.`);
    }
    return { model, apiKey };
  }

  /**
   * Live lightweight check to verify an API key works for a given protocol & base URL.
   */
  async validateProviderKey(
    protocol: ApiProtocol,
    baseUrl: string,
    apiKey: string
  ): Promise<KeyValidationResult> {
    if (protocol === 'local') return { ok: true, message: 'Offline / Local model — no API key needed.' };
    if (!apiKey.trim()) return { ok: false, message: 'API key is empty.' };
    const base = baseUrl.replace(/\/+$/, '');

    try {
      if (protocol === 'gemini') {
        const res = await fetch(`${base}/models?key=${encodeURIComponent(apiKey.trim())}`);
        return res.ok
          ? { ok: true, message: 'Verified with Google Gemini.' }
          : { ok: false, message: `Gemini rejected key (HTTP ${res.status}).` };
      }

      if (protocol === 'sarvam') {
        const res = await fetch('https://api.sarvam.ai/v2/models', {
          headers: { 'api-subscription-key': apiKey.trim() },
        });
        return res.ok
          ? { ok: true, message: 'Verified with Sarvam AI.' }
          : { ok: false, message: `Sarvam rejected key (HTTP ${res.status}).` };
      }

      if (protocol === 'anthropic') {
        const res = await fetch(`${base}/models`, {
          headers: { 'x-api-key': apiKey.trim(), 'anthropic-version': '2023-06-01' },
        });
        return res.ok
          ? { ok: true, message: 'Verified with Anthropic.' }
          : { ok: false, message: `Anthropic rejected key (HTTP ${res.status}).` };
      }

      // OpenAI-Compatible (SubQ, OpenAI, LFM, JEV, etc.)
      const res = await fetch(`${base}/models`, {
        headers: { Authorization: `Bearer ${apiKey.trim()}` },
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

  async generate(req: GenerateRequest): Promise<string> {
    const { model, apiKey } = this.resolve(req.modelCatalogId);
    const base = model.baseUrl.replace(/\/+$/, '');

    if (model.protocol === 'gemini') {
      const res = await fetch(
        `${base}/models/${model.modelId}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: req.systemPrompt ? { parts: [{ text: req.systemPrompt }] } : undefined,
            contents: [{ role: 'user', parts: [{ text: req.userPrompt }] }],
            generationConfig: {
              temperature: req.temperature ?? model.guardrails?.temperature ?? 0.4,
              maxOutputTokens: req.maxTokens ?? model.guardrails?.maxTokens,
            },
          }),
        }
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || `Gemini HTTP ${res.status}`);
      return json.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    }

    if (model.protocol === 'anthropic') {
      const res = await fetch(`${base}/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true',
        },
        body: JSON.stringify({
          model: model.modelId,
          max_tokens: req.maxTokens ?? model.guardrails?.maxTokens ?? 4096,
          system: req.systemPrompt,
          messages: [{ role: 'user', content: req.userPrompt }],
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || `Anthropic HTTP ${res.status}`);
      return json.content?.[0]?.text ?? '';
    }

    // OpenAI-Compatible & Sarvam Chat
    const messages = [
      ...(req.systemPrompt ? [{ role: 'system', content: req.systemPrompt }] : []),
      { role: 'user', content: req.userPrompt },
    ];
    const body: Record<string, unknown> = {
      model: model.modelId,
      messages,
      temperature: req.temperature ?? model.guardrails?.temperature ?? 0.4,
    };
    if (req.maxTokens ?? model.guardrails?.maxTokens) {
      body.max_tokens = req.maxTokens ?? model.guardrails?.maxTokens;
    }
    if (model.guardrails?.store === false) body.store = false;

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (model.protocol === 'sarvam') headers['api-subscription-key'] = apiKey;
    else headers['Authorization'] = `Bearer ${apiKey}`;

    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error?.message || `${model.provider} HTTP ${res.status}`);
    return json.choices?.[0]?.message?.content ?? '';
  }

  async translate(req: TranslateRequest): Promise<string> {
    const { model, apiKey } = this.resolve(req.modelCatalogId);
    const base = model.baseUrl.replace(/\/+$/, '');

    if (model.protocol === 'sarvam' && (model.modelId.includes('translate') || model.modelId.includes('mayura'))) {
      const res = await fetch(`${base}/translate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'api-subscription-key': apiKey },
        body: JSON.stringify({
          input: req.text,
          source_language_code: req.sourceLanguage || 'auto',
          target_language_code: req.targetLanguage,
          model: model.modelId,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || `Sarvam Translate HTTP ${res.status}`);
      return json.translated_text ?? '';
    }

    return this.generate({
      modelCatalogId: req.modelCatalogId,
      systemPrompt: `Translate the following text into ${req.targetLanguage}. Preserve formatting and tone. Return only the translated text.`,
      userPrompt: req.text,
      temperature: 0.2,
    });
  }

  async transcribe(req: TranscribeRequest): Promise<string> {
    const { model, apiKey } = this.resolve(req.modelCatalogId);
    const base = model.baseUrl.replace(/\/+$/, '');

    if (model.protocol === 'sarvam') {
      const form = new FormData();
      form.append('file', req.audioBlob, req.fileName || 'audio.wav');
      form.append('model', model.modelId);
      if (req.languageCode && req.languageCode !== 'auto') form.append('language_code', req.languageCode);
      const res = await fetch(`${base}/speech-to-text`, {
        method: 'POST',
        headers: { 'api-subscription-key': apiKey },
        body: form,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || `Sarvam STT HTTP ${res.status}`);
      return json.transcript ?? '';
    }

    if (model.protocol === 'gemini') {
      const audioB64 = await blobToBase64(req.audioBlob);
      const mimeType = req.audioBlob.type || 'audio/wav';
      const res = await fetch(
        `${base}/models/${model.modelId}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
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
      if (!res.ok) throw new Error(json.error?.message || `Gemini Audio HTTP ${res.status}`);
      return json.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    }

    throw new Error(`Audio transcription is not wired for protocol "${model.protocol}".`);
  }
}
