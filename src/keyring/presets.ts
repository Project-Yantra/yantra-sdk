import type { KeyringModelProfile } from './types';

export const SUBQ_SAVANT_BASE_URL = 'https://api.subq.ai/v1';
export const SUBQ_SAVANT_MODELS = {
  pinned: 'subq-savant-1.4',
  latest: 'subq-savant-latest',
} as const;

/**
 * Creates a pre-wired SubQ Savant profile for long-context synthesis
 * (Saar 03 · MANNAN, Manthan, Medhava).
 */
export function createSubqSavantPreset(params: {
  apiKey: string;
  id?: string;
  label?: string;
  modelId?: 'subq-savant-1.4' | 'subq-savant-latest';
}): KeyringModelProfile {
  const now = new Date().toISOString();
  return {
    id: params.id ?? 'subq-savant-default',
    label: params.label ?? 'SubQ Savant (4M Context)',
    provider: 'subq-savant',
    category: 'long-context-synthesis',
    baseUrl: SUBQ_SAVANT_BASE_URL,
    modelId: params.modelId ?? SUBQ_SAVANT_MODELS.pinned,
    apiKey: params.apiKey,
    contextWindow: 4_000_000,
    guardrails: {
      fixedTemperature: 'omit',
      useMaxTokensParam: true,
      recommendedMinMaxTokens: 16_000,
      defaultStore: false,
      defaultReasoningEffort: 'high',
    },
    enabled: true,
    createdAt: now,
    updatedAt: now,
  };
}

export interface ChatCompletionInput {
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  temperature?: number;
  max_tokens?: number;
  max_completion_tokens?: number;
  store?: boolean;
  reasoning_effort?: 'low' | 'high' | 'max';
  extra?: Record<string, unknown>;
}

/**
 * Sanitizes an OpenAI-compatible chat completion payload against a profile's guardrails.
 * For SubQ Savant:
 *  - Ensures `temperature` is 1 or omitted
 *  - Converts `max_completion_tokens` -> `max_tokens`
 *  - Defaults `store` to `false`
 */
export function buildSafeChatPayload(
  profile: KeyringModelProfile,
  input: ChatCompletionInput
): Record<string, unknown> {
  const guard = profile.guardrails;
  const payload: Record<string, unknown> = {
    ...(input.extra ?? {}),
    model: profile.modelId,
    messages: input.messages,
  };

  // Temperature guardrail
  if (guard?.fixedTemperature === 'omit') {
    delete payload.temperature;
  } else if (typeof guard?.fixedTemperature === 'number') {
    payload.temperature = guard.fixedTemperature;
  } else if (typeof input.temperature === 'number') {
    payload.temperature = input.temperature;
  }

  // Token limit guardrail (`max_tokens`, never `max_completion_tokens` for Savant)
  const requestedMax = input.max_tokens ?? input.max_completion_tokens;
  if (guard?.useMaxTokensParam) {
    delete payload.max_completion_tokens;
    if (typeof requestedMax === 'number') {
      payload.max_tokens = requestedMax;
    }
  } else if (typeof requestedMax === 'number') {
    payload.max_tokens = requestedMax;
  }

  // Privacy / store guardrail
  if (typeof input.store === 'boolean') {
    payload.store = input.store;
  } else if (typeof guard?.defaultStore === 'boolean') {
    payload.store = guard.defaultStore;
  }

  // Reasoning effort (Savant supports low | high | max; never "none")
  const effort = input.reasoning_effort ?? guard?.defaultReasoningEffort;
  if (effort) {
    payload.reasoning_effort = effort;
  }

  return payload;
}
