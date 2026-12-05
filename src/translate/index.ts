import type { YantraResult } from '../types/envelope';
import type { KeyringModelProfile } from '../keyring/types';
import { buildSafeChatPayload } from '../keyring/presets';
import { findLanguage } from './languages';
import type { TranslationRequest, TranslationResponse } from './types';

export * from './types';
export * from './languages';

function buildTranslationPrompt(req: TranslationRequest): { system: string; user: string } {
  const target = findLanguage(req.targetLanguage);
  const source = req.sourceLanguage && req.sourceLanguage !== 'auto'
    ? findLanguage(req.sourceLanguage)
    : undefined;

  const targetLabel = target ? `${target.name} (${target.code})` : req.targetLanguage;
  const sourceLabel = source
    ? `${source.name} (${source.code})`
    : req.sourceLanguage && req.sourceLanguage !== 'auto'
      ? req.sourceLanguage
      : 'the detected source language';

  const formattingRule =
    req.preserveFormatting !== false
      ? 'Preserve all paragraph breaks, bullet points, markdown, and speaker labels.'
      : 'Return clean flowing prose.';

  const domainRule = req.domainHint ? `Context: ${req.domainHint}.` : '';

  const system = [
    `You are a precise translator. Translate the user's text from ${sourceLabel} into ${targetLabel}.`,
    formattingRule,
    domainRule,
    'Output ONLY the translated text—no commentary, preamble, or quotes.',
  ]
    .filter(Boolean)
    .join(' ');

  return { system, user: req.text };
}

export class YantraTranslator {
  /**
   * Translates text using the provided KeyringModelProfile.
   * Automatically adapts to Sarvam, Gemini, Anthropic, or OpenAI-compatible / SubQ Savant.
   */
  async translate(
    profile: KeyringModelProfile,
    request: TranslationRequest
  ): Promise<YantraResult<TranslationResponse>> {
    if (!request.text.trim()) {
      return {
        ok: true,
        data: {
          translatedText: '',
          sourceLanguage: request.sourceLanguage ?? 'auto',
          targetLanguage: request.targetLanguage,
          provider: profile.provider,
          modelId: profile.modelId,
        },
      };
    }

    try {
      if (profile.provider === 'sarvam') {
        return await this.translateWithSarvam(profile, request);
      }
      if (profile.provider === 'gemini') {
        return await this.translateWithGemini(profile, request);
      }
      if (profile.provider === 'anthropic') {
        return await this.translateWithAnthropic(profile, request);
      }
      return await this.translateWithOpenAICompat(profile, request);
    } catch (cause) {
      return {
        ok: false,
        error: {
          code: 'TRANSLATION_ERROR',
          message: cause instanceof Error ? cause.message : 'Translation request failed.',
          cause,
        },
      };
    }
  }

  private async translateWithSarvam(
    profile: KeyringModelProfile,
    request: TranslationRequest
  ): Promise<YantraResult<TranslationResponse>> {
    const base = profile.baseUrl.replace(/\/+$/, '');
    const targetCode = findLanguage(request.targetLanguage)?.code ?? request.targetLanguage;
    const sourceCode =
      request.sourceLanguage && request.sourceLanguage !== 'auto'
        ? (findLanguage(request.sourceLanguage)?.code ?? request.sourceLanguage)
        : 'auto';

    const res = await fetch(`${base}/translate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'api-subscription-key': profile.apiKey,
      },
      body: JSON.stringify({
        input: request.text,
        source_language_code: sourceCode,
        target_language_code: targetCode,
        model: profile.modelId || 'mayura:v1',
      }),
    });

    const json = await res.json();
    if (!res.ok) {
      return {
        ok: false,
        error: {
          code: 'SARVAM_TRANSLATE_FAILED',
          message: json.error?.message || `Sarvam HTTP ${res.status}`,
          cause: json,
        },
      };
    }

    return {
      ok: true,
      data: {
        translatedText: String(json.translated_text ?? ''),
        sourceLanguage: String(json.source_language_code ?? sourceCode),
        targetLanguage: targetCode,
        provider: profile.provider,
        modelId: profile.modelId,
      },
    };
  }

  private async translateWithGemini(
    profile: KeyringModelProfile,
    request: TranslationRequest
  ): Promise<YantraResult<TranslationResponse>> {
    const base = profile.baseUrl.replace(/\/+$/, '');
    const { system, user } = buildTranslationPrompt(request);

    const res = await fetch(
      `${base}/models/${encodeURIComponent(profile.modelId)}:generateContent?key=${encodeURIComponent(profile.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
        }),
      }
    );

    const json = await res.json();
    if (!res.ok) {
      return {
        ok: false,
        error: {
          code: 'GEMINI_TRANSLATE_FAILED',
          message: json.error?.message || `Gemini HTTP ${res.status}`,
          cause: json,
        },
      };
    }

    const text = json.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    return {
      ok: true,
      data: {
        translatedText: String(text).trim(),
        sourceLanguage: request.sourceLanguage ?? 'auto',
        targetLanguage: request.targetLanguage,
        provider: profile.provider,
        modelId: profile.modelId,
      },
    };
  }

  private async translateWithAnthropic(
    profile: KeyringModelProfile,
    request: TranslationRequest
  ): Promise<YantraResult<TranslationResponse>> {
    const base = profile.baseUrl.replace(/\/+$/, '');
    const { system, user } = buildTranslationPrompt(request);

    const res = await fetch(`${base}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': profile.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: profile.modelId,
        max_tokens: 4096,
        system,
        messages: [{ role: 'user', content: user }],
      }),
    });

    const json = await res.json();
    if (!res.ok) {
      return {
        ok: false,
        error: {
          code: 'ANTHROPIC_TRANSLATE_FAILED',
          message: json.error?.message || `Anthropic HTTP ${res.status}`,
          cause: json,
        },
      };
    }

    const text = json.content?.[0]?.text ?? '';
    return {
      ok: true,
      data: {
        translatedText: String(text).trim(),
        sourceLanguage: request.sourceLanguage ?? 'auto',
        targetLanguage: request.targetLanguage,
        provider: profile.provider,
        modelId: profile.modelId,
      },
    };
  }

  private async translateWithOpenAICompat(
    profile: KeyringModelProfile,
    request: TranslationRequest
  ): Promise<YantraResult<TranslationResponse>> {
    const base = profile.baseUrl.replace(/\/+$/, '');
    const { system, user } = buildTranslationPrompt(request);

    const payload = buildSafeChatPayload(profile, {
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    });

    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${profile.apiKey}`,
      },
      body: JSON.stringify(payload),
    });

    const json = await res.json();
    if (!res.ok) {
      return {
        ok: false,
        error: {
          code: 'OPENAI_TRANSLATE_FAILED',
          message: json.error?.message || `HTTP ${res.status}`,
          cause: json,
        },
      };
    }

    const text = json.choices?.[0]?.message?.content ?? '';
    return {
      ok: true,
      data: {
        translatedText: String(text).trim(),
        sourceLanguage: request.sourceLanguage ?? 'auto',
        targetLanguage: request.targetLanguage,
        provider: profile.provider,
        modelId: profile.modelId,
      },
    };
  }
}
