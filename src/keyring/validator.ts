import type { KeyringModelProfile, KeyValidationResult } from './types';

export async function validateModelProfile(
  profile: Pick<KeyringModelProfile, 'provider' | 'baseUrl' | 'apiKey' | 'modelId'>
): Promise<KeyValidationResult> {
  const start = performance.now();
  const base = profile.baseUrl.replace(/\/+$/, '');

  try {
    let res: Response;

    if (profile.provider === 'gemini') {
      res = await fetch(`${base}/models?key=${encodeURIComponent(profile.apiKey)}`);
    } else if (profile.provider === 'anthropic') {
      res = await fetch(`${base}/models`, {
        headers: {
          'x-api-key': profile.apiKey,
          'anthropic-version': '2023-06-01',
        },
      });
    } else if (profile.provider === 'sarvam') {
      res = await fetch(`${base}/models`, {
        headers: { 'api-subscription-key': profile.apiKey },
      });
    } else {
      // SubQ Savant, OpenAI, and OpenAI-compatible endpoints
      res = await fetch(`${base}/models`, {
        headers: { Authorization: `Bearer ${profile.apiKey}` },
      });
    }

    const latencyMs = Math.round(performance.now() - start);
    if (!res.ok) {
      return {
        valid: false,
        status: res.status,
        latencyMs,
        message: `Validation failed with HTTP ${res.status}.`,
      };
    }

    const json = await res.json().catch(() => ({}));
    const rawList: Array<{ id?: string; name?: string }> = json.data ?? json.models ?? [];
    const availableModels = rawList
      .map((m) => m.id ?? m.name)
      .filter((id): id is string => Boolean(id));

    return {
      valid: true,
      status: res.status,
      latencyMs,
      availableModels,
      message: `Connected (${latencyMs} ms).`,
    };
  } catch (err) {
    return {
      valid: false,
      status: 0,
      latencyMs: Math.round(performance.now() - start),
      message: err instanceof Error ? err.message : 'Network error during key validation.',
    };
  }
}
