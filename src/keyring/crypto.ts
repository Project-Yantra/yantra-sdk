import type { YantraResult } from '../types/envelope';
import type { EncryptedKeyringBlob, KeyringRegistryData } from './types';

const PBKDF2_ITERATIONS = 310_000;

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptKeyring(
  data: KeyringRegistryData,
  passphrase: string
): Promise<YantraResult<EncryptedKeyringBlob>> {
  try {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(passphrase, salt, PBKDF2_ITERATIONS);
    const plaintext = new TextEncoder().encode(JSON.stringify(data));

    const cipherBuffer = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      plaintext
    );

    return {
      ok: true,
      data: {
        schemaVersion: '1.0.0',
        algorithm: 'AES-GCM',
        kdf: 'PBKDF2',
        iterations: PBKDF2_ITERATIONS,
        salt: toBase64(salt),
        iv: toBase64(iv),
        ciphertext: toBase64(new Uint8Array(cipherBuffer)),
        updatedAt: new Date().toISOString(),
      },
    };
  } catch (cause) {
    return {
      ok: false,
      error: { code: 'KEYRING_ENCRYPT_ERROR', message: 'Failed to encrypt keyring data.', cause },
    };
  }
}

export async function decryptKeyring(
  blob: EncryptedKeyringBlob,
  passphrase: string
): Promise<YantraResult<KeyringRegistryData>> {
  try {
    const salt = fromBase64(blob.salt);
    const iv = fromBase64(blob.iv);
    const ciphertext = fromBase64(blob.ciphertext);
    const key = await deriveKey(passphrase, salt, blob.iterations);

    const plainBuffer = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      ciphertext as BufferSource
    );

    const parsed = JSON.parse(new TextDecoder().decode(plainBuffer)) as KeyringRegistryData;
    return { ok: true, data: parsed };
  } catch (cause) {
    return {
      ok: false,
      error: {
        code: 'KEYRING_DECRYPT_ERROR',
        message: 'Failed to decrypt keyring. Verify your passphrase.',
        cause,
      },
    };
  }
}
