import { CatalogModel, YantraRegistry } from '../registry/yantraRegistry';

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
  targetLanguage: string; // e.g., "en-IN", "hi-IN", "mr-IN"
  sourceLanguage?: string;
}

export interface TranscribeRequest {
  modelCatalogId: string;
  audioBlob: Blob;
  fileName?: string;
  languageCode?: string;
}

export class YantraModelAPI {
  private registry: YantraRegistry;

  constructor(registry: YantraRegistry) {
    this.registry = registry;
  }

  private resolve(modelCatalogId: string): { model: CatalogModel; apiKey: string } {
    const model = this.registry.getModel(modelCatalogId);
    if (!model) throw new Error(`Model "${modelCatalogId}" not found in Yantra Registry.`);
    const apiKey = this.registry.resolveApiKey(model);
    if (model.provider !== 'whisper-local' && !apiKey) {
      throw new Error(`Missing API key for provider "${model.provider}". Add it in Yantra Registry.`);
    }
    return { model, apiKey };
  }

  async generate(req: GenerateRequest): Promise<string> {
    const { model, apiKey } = this.resolve(req.modelCatalogId);
    const base = model.baseUrl.replace(/\/+$/, '');

    if (model.provider === 'gemini') {
      const res = await fetch(`${base}/models/${model.modelId}:generateContent?key=${encodeURIComponent(apiKey)}`, {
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
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || `Gemini HTTP ${res.status}`);
      return json.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    }

    // OpenAI-compatible (Sarvam v2/v1, SubQ Savant, OpenAI, Custom)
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
    if (model.guardrails?.store === false) {
      body.store = false;
    }

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (model.provider === 'sarvam') headers['api-subscription-key'] = apiKey;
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

    if (model.provider === 'sarvam' && (model.modelId.includes('translate') || model.modelId.includes('mayura'))) {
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

    if (model.provider === 'sarvam') {
      const form = new FormData();
      form.append('file', req.audioBlob, req.fileName || 'audio.wav');
      form.append('model', model.modelId);
      if (req.languageCode && req.languageCode !== 'auto') {
        form.append('language_code', req.languageCode);
      }
      const res = await fetch(`${base}/speech-to-text`, {
        method: 'POST',
        headers: { 'api-subscription-key': apiKey },
        body: form,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || `Sarvam STT HTTP ${res.status}`);
      return json.transcript ?? '';
    }

    throw new Error(`Direct transcription via YantraModelAPI is not yet wired for "${model.provider}".`);
  }
}
