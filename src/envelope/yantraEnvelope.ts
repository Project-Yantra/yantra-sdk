export interface YantraEnvelope<TPayload = unknown> {
  schemaVersion: '1.0';
  id: string;
  sourceApp: string;
  targetApp?: string;
  kind: string; // e.g. "mindmap", "transcript", "synthesis", "note"
  title: string;
  createdAt: string;
  payload: TPayload;
  metadata?: Record<string, unknown>;
}

export function createYantraEnvelope<TPayload>(params: {
  sourceApp: string;
  targetApp?: string;
  kind: string;
  title: string;
  payload: TPayload;
  metadata?: Record<string, unknown>;
}): YantraEnvelope<TPayload> {
  return {
    schemaVersion: '1.0',
    id: `env_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    sourceApp: params.sourceApp,
    targetApp: params.targetApp,
    kind: params.kind,
    title: params.title,
    createdAt: new Date().toISOString(),
    payload: params.payload,
    metadata: params.metadata,
  };
}

export function parseYantraEnvelope<TPayload = unknown>(rawJson: string): YantraEnvelope<TPayload> {
  const parsed = JSON.parse(rawJson) as YantraEnvelope<TPayload>;
  if (parsed?.schemaVersion !== '1.0' || !parsed.sourceApp || !parsed.kind) {
    throw new Error('Invalid YantraEnvelope format.');
  }
  return parsed;
}
