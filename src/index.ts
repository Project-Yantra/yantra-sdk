export * from './types.js';
export * from './auth/yantraAuth.js';
export * from './storage/ByodStorage.js';
export * from './vault/CryptoEngine.js';
export * from './vault/VaultManager.js';
export * from './models/yantraModelApi.js';
export * from './ui/YantraBrand.js';
export * from './ui/VaultPanel.js';
export * from './ui/AuthGatePanel.js';
export * from './ui/WorkspaceGatePanel.js';
export * from './ui/ModelRegistryPanel.js';
export * from './ui/KeyVaultUnlockModal.js';
export * from './runtime';

export { ByodStorage as YantraStorage } from './storage/ByodStorage.js';
export { VaultManager as YantraRegistry } from './vault/VaultManager.js';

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
export * from './slice-b.exports';
export * from './sketch/index.js';
export * from './sticky/index.js';
export * from './personas/agentPersonas.js';
export * from './persistence/index.js';
export * from './models/decision2Adapter.js';
export * from './models/liveVoiceAdapter.js';
export * from './memory/index.js';
export * from './harness/index.js';
export * from './scaffolder/index.js';
export * from './vault/PasskeySecretStore.js';
export * from './ui/SecretPasskeyInput.js';
export * from './vault/KoshVaultBridge.js';
export * from './canvas/MultiCanvasWorkbookEngine.js';
export * from './personas/geoVoiceLocale.js';
