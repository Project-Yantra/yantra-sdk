export * from './types.js';
export * from './auth/yantraAuth.js';
export * from './storage/ByodStorage.js';
export * from './vault/CryptoEngine.js';
export * from './vault/VaultManager.js';
export * from './ui/VaultPanel.js';
export * from './ui/AuthGatePanel.js';
export * from './ui/WorkspaceGatePanel.js';
export * from './ui/ModelRegistryPanel.js';

export { ByodStorage as YantraStorage } from './storage/ByodStorage.js';
export { VaultManager as YantraRegistry } from './vault/VaultManager.js';

import { VaultManager } from './vault/VaultManager.js';

export interface YantraEnvelope<T = unknown> {
  format: string;
  version: string;
  sourceApp?: string;
  targetApp?: string;
  kind?: string;
  title?: string;
  createdAt: string;
  payload: T;
}

export function createYantraEnvelope<T>(
  input:
    | {
        sourceApp?: string;
        targetApp?: string;
        kind?: string;
        title?: string;
        payload: T;
      }
    | T,
  sourceApp = 'yantra-sdk'
): YantraEnvelope<T> {
  const isWrapped =
    typeof input === 'object' &&
    input !== null &&
    'payload' in (input as Record<string, unknown>);

  return {
    format: 'yantra-envelope',
    version: '2.0',
    sourceApp: isWrapped
      ? ((input as { sourceApp?: string }).sourceApp ?? sourceApp)
      : sourceApp,
    targetApp: isWrapped ? (input as { targetApp?: string }).targetApp : undefined,
    kind: isWrapped ? (input as { kind?: string }).kind : undefined,
    title: isWrapped ? (input as { title?: string }).title : undefined,
    createdAt: new Date().toISOString(),
    payload: isWrapped ? (input as { payload: T }).payload : (input as T),
  };
}

export class YantraModelAPI {
  constructor(private registry: VaultManager) {}

  private async resolveLab(modelCatalogId: string) {
    const catalog =
      this.registry.getCachedCatalog() ||
      (await this.registry.fetchGlobalCatalog().catch(() => null));
    const labs = catalog?.labs ?? [];

    const matchedLab =
      labs.find((l) => l.models.some((m) => m.id === modelCatalogId)) ||
      labs.find((l) => l.id === modelCatalogId);

    const apiKey = matchedLab
      ? this.registry.getProviderKey(matchedLab.id)
      : this.registry.getProviderKey(modelCatalogId);

    return {
      labId: matchedLab?.id ?? modelCatalogId,
      baseUrl: matchedLab?.baseUrl ?? '',
      protocol: matchedLab?.protocol ?? 'openai-compatible',
      apiKey,
    };
  }

  public async transcribe(params: {
    modelCatalogId: string;
    audioBlob: Blob;
    fileName?: string;
    languageCode?: string;
  }): Promise<string> {
    if (!params.modelCatalogId) {
      throw new Error('No transcription model selected in catalog or stage configuration.');
    }
    const resolved = await this.resolveLab(params.modelCatalogId);
    if (!resolved.apiKey) {
      throw new Error(`Unlock your vault with an API key for ${resolved.labId} first.`);
    }

    const baseUrl = resolved.baseUrl.replace(/\/$/, '');
    if (resolved.protocol === 'sarvam') {
      const form = new FormData();
      form.append('file', params.audioBlob, params.fileName || 'audio.webm');
      form.append('model', params.modelCatalogId);
      if (params.languageCode) form.append('language_code', params.languageCode);

      const res = await fetch(`${baseUrl}/speech-to-text`, {
        method: 'POST',
        headers: { 'api-subscription-key': resolved.apiKey },
        body: form,
      });
      if (!res.ok) throw new Error(`Transcription request failed (${res.status})`);
      const data = await res.json();
      return data.transcript || data.text || '';
    }

    const base64Audio = await this.blobToBase64(params.audioBlob);
    const res = await fetch(
      `${baseUrl}/models/${encodeURIComponent(params.modelCatalogId)}:generateContent?key=${encodeURIComponent(resolved.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: `Transcribe this audio verbatim${params.languageCode ? ` (${params.languageCode})` : ''}.`,
                },
                {
                  inlineData: {
                    mimeType: params.audioBlob.type || 'audio/webm',
                    data: base64Audio,
                  },
                },
              ],
            },
          ],
        }),
      }
    );
    if (!res.ok) throw new Error(`Transcription request failed (${res.status})`);
    const data = await res.json();
    return data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  }

  public async generate(params: {
    modelCatalogId: string;
    systemPrompt: string;
    userPrompt: string;
  }): Promise<string> {
    if (!params.modelCatalogId) {
      throw new Error('No model selected in catalog or stage configuration.');
    }
    const resolved = await this.resolveLab(params.modelCatalogId);
    if (!resolved.apiKey) {
      throw new Error(`Unlock your vault with an API key for ${resolved.labId} first.`);
    }

    const baseUrl = resolved.baseUrl.replace(/\/$/, '');
    if (resolved.protocol === 'google-gemini') {
      const res = await fetch(
        `${baseUrl}/models/${encodeURIComponent(params.modelCatalogId)}:generateContent?key=${encodeURIComponent(resolved.apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: params.systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: params.userPrompt }] }],
          }),
        }
      );
      if (!res.ok) throw new Error(`Generation request failed (${res.status})`);
      const data = await res.json();
      return data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    }

    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${resolved.apiKey}`,
      },
      body: JSON.stringify({
        model: params.modelCatalogId,
        messages: [
          { role: 'system', content: params.systemPrompt },
          { role: 'user', content: params.userPrompt },
        ],
      }),
    });
    if (!res.ok) throw new Error(`Generation request failed (${res.status})`);
    const data = await res.json();
    return data?.choices?.[0]?.message?.content || '';
  }

  public async translate(params: {
    modelCatalogId: string;
    text: string;
    targetLanguage: string;
  }): Promise<string> {
    if (!params.modelCatalogId) {
      throw new Error('No translation model selected in catalog or stage configuration.');
    }
    const resolved = await this.resolveLab(params.modelCatalogId);
    if (!resolved.apiKey) {
      throw new Error(`Unlock your vault with an API key for ${resolved.labId} first.`);
    }

    if (resolved.protocol === 'sarvam') {
      const baseUrl = resolved.baseUrl.replace(/\/$/, '');
      const res = await fetch(`${baseUrl}/translate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'api-subscription-key': resolved.apiKey,
        },
        body: JSON.stringify({
          input: params.text,
          source_language_code: 'auto',
          target_language_code: params.targetLanguage,
          model: params.modelCatalogId,
        }),
      });
      if (!res.ok) throw new Error(`Translation request failed (${res.status})`);
      const data = await res.json();
      return data.translated_text || data.text || '';
    }

    return this.generate({
      modelCatalogId: params.modelCatalogId,
      systemPrompt: `Translate the user's text accurately into ${params.targetLanguage}. Return only the translation.`,
      userPrompt: params.text,
    });
  }

  private async blobToBase64(blob: Blob): Promise<string> {
    const buffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.byteLength; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  }
}
