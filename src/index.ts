export * from './types.js';
export * from './auth/yantraAuth.js';
export * from './vault/CryptoEngine.js';
export * from './storage/ByodStorage.js';
export * from './vault/VaultManager.js';
export * from './ui/VaultPanel.js';
export { ByodStorage as YantraStorage } from './storage/ByodStorage.js';
export { VaultManager as YantraRegistry } from './vault/VaultManager.js';
export { VaultManager as YantraModelAPI } from './vault/VaultManager.js';

export function createYantraEnvelope<T>(
  input?:
    | {
        sourceApp?: string;
        targetApp?: string;
        kind?: string;
        title?: string;
        payload: T;
      }
    | T,
  sourceApp = 'yantra-sdk'
) {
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
