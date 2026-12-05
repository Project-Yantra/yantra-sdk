export type CloudAuthProvider = 'google' | 'microsoft';

export interface CloudAuthConfig {
  googleClientId?: string;
  microsoftClientId?: string;
  redirectUri?: string;
}

export interface CloudSession {
  provider: CloudAuthProvider;
  accessToken: string;
  expiresAt: number;
  email?: string;
}

export interface EncryptedPayload {
  v: 1;
  salt: string;
  iv: string;
  ciphertext: string;
}

export interface PasskeyBinding {
  credentialId: string;
  prfSalt: string;
  wrappedKey: EncryptedPayload;
}

const PASSKEY_STORE_KEY = 'yantra_passkey_binding_v1';

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveKeyFromSecret(secretBytes: Uint8Array, salt: Uint8Array): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    secretBytes as BufferSource,
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: 210_000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
}

export class YantraAuth {
  private sessionKey: CryptoKey | null = null;
  private sessionSalt: Uint8Array | null = null;
  private cloudSessions: Partial<Record<CloudAuthProvider, CloudSession>> = {};
  private config: CloudAuthConfig;

  constructor(config: CloudAuthConfig = {}) {
    this.config = config;
  }

  isUnlocked(): boolean {
    return this.sessionKey !== null;
  }

  lock(): void {
    this.sessionKey = null;
    this.sessionSalt = null;
  }

  /**
   * Unlock session using Master Password. Derives the AES-256-GCM key in memory.
   */
  async unlockWithPassword(password: string, existingSaltB64?: string): Promise<void> {
    if (!password.trim()) throw new Error('Master password is required.');
    const salt = existingSaltB64 ? fromBase64(existingSaltB64) : crypto.getRandomValues(new Uint8Array(16));
    const secret = new TextEncoder().encode(password);
    this.sessionKey = await deriveKeyFromSecret(secret, salt);
    this.sessionSalt = salt;
  }

  /**
   * Encrypt any JSON-serializable object using the active session key.
   */
  async encryptJson<T>(data: T): Promise<EncryptedPayload> {
    if (!this.sessionKey || !this.sessionSalt) {
      throw new Error('YantraAuth is locked. Unlock with Master Password or Passkey first.');
    }
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plaintext = new TextEncoder().encode(JSON.stringify(data));
    const cipherBuf = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      this.sessionKey,
      plaintext as BufferSource
    );
    return {
      v: 1,
      salt: toBase64(this.sessionSalt),
      iv: toBase64(iv),
      ciphertext: toBase64(new Uint8Array(cipherBuf)),
    };
  }

  /**
   * Decrypt an EncryptedPayload using the active session key (or password if locked).
   */
  async decryptJson<T>(payload: EncryptedPayload, passwordIfLocked?: string): Promise<T> {
    if (!this.sessionKey) {
      if (!passwordIfLocked) throw new Error('YantraAuth is locked.');
      await this.unlockWithPassword(passwordIfLocked, payload.salt);
    }
    const iv = fromBase64(payload.iv);
    const cipher = fromBase64(payload.ciphertext);
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      this.sessionKey!,
      cipher as BufferSource
    );
    return JSON.parse(new TextDecoder().decode(plainBuf)) as T;
  }

  /**
   * Checks if this device has a Passkey registered for 1-tap biometric unlock.
   */
  hasPasskey(): boolean {
    return typeof localStorage !== 'undefined' && Boolean(localStorage.getItem(PASSKEY_STORE_KEY));
  }

  /**
   * Registers a device Passkey (WebAuthn PRF) to wrap the active session key for 1-tap unlock.
   */
  async registerPasskey(userName = 'Yantra User'): Promise<boolean> {
    if (!this.sessionKey || !this.sessionSalt) {
      throw new Error('Unlock with Master Password before enabling Passkey.');
    }
    if (typeof navigator === 'undefined' || !navigator.credentials) {
      throw new Error('WebAuthn Passkeys are not supported in this browser.');
    }

    const prfSalt = crypto.getRandomValues(new Uint8Array(32));
    const cred = (await navigator.credentials.create({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        rp: { name: 'Yantra Vault' },
        user: {
          id: crypto.getRandomValues(new Uint8Array(16)),
          name: userName,
          displayName: userName,
        },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        authenticatorSelection: { userVerification: 'required', residentKey: 'preferred' },
        extensions: { prf: { eval: { first: prfSalt } } } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential | null;

    if (!cred) return false;
    const ext = cred.getClientExtensionResults() as { prf?: { results?: { first?: ArrayBuffer } } };
    const prfOutput = ext?.prf?.results?.first;
    if (!prfOutput) {
      throw new Error('This browser/device does not support WebAuthn PRF encryption. Use Master Password.');
    }

    const rawSessionKey = new Uint8Array(await crypto.subtle.exportKey('raw', this.sessionKey));
    const wrapKey = await deriveKeyFromSecret(new Uint8Array(prfOutput), prfSalt);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const wrappedBuf = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      wrapKey,
      rawSessionKey as BufferSource
    );

    const binding: PasskeyBinding = {
      credentialId: toBase64(new Uint8Array(cred.rawId)),
      prfSalt: toBase64(prfSalt),
      wrappedKey: {
        v: 1,
        salt: toBase64(this.sessionSalt),
        iv: toBase64(iv),
        ciphertext: toBase64(new Uint8Array(wrappedBuf)),
      },
    };
    localStorage.setItem(PASSKEY_STORE_KEY, JSON.stringify(binding));
    return true;
  }

  /**
   * 1-tap biometric unlock using the registered Passkey.
   */
  async unlockWithPasskey(): Promise<boolean> {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(PASSKEY_STORE_KEY) : null;
    if (!raw) throw new Error('No Passkey registered on this device.');
    const binding = JSON.parse(raw) as PasskeyBinding;
    const prfSalt = fromBase64(binding.prfSalt);

    const assertion = (await navigator.credentials.get({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        allowCredentials: [{ type: 'public-key', id: fromBase64(binding.credentialId) as BufferSource }],
        userVerification: 'required',
        extensions: { prf: { eval: { first: prfSalt } } } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential | null;

    if (!assertion) return false;
    const ext = assertion.getClientExtensionResults() as { prf?: { results?: { first?: ArrayBuffer } } };
    const prfOutput = ext?.prf?.results?.first;
    if (!prfOutput) throw new Error('Passkey PRF output unavailable. Use Master Password.');

    const wrapKey = await deriveKeyFromSecret(new Uint8Array(prfOutput), prfSalt);
    const rawKeyBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(binding.wrappedKey.iv) as BufferSource },
      wrapKey,
      fromBase64(binding.wrappedKey.ciphertext) as BufferSource
    );

    this.sessionKey = await crypto.subtle.importKey(
      'raw',
      rawKeyBuf,
      { name: 'AES-GCM', length: 256 },
      true,
      ['encrypt', 'decrypt']
    );
    this.sessionSalt = fromBase64(binding.wrappedKey.salt);
    return true;
  }

  /**
   * Store a cloud OAuth access token (from Google Identity Services or MSAL / PKCE popup).
   */
  setCloudSession(session: CloudSession): void {
    this.cloudSessions[session.provider] = session;
  }

  getCloudSession(provider: CloudAuthProvider): CloudSession | undefined {
    const s = this.cloudSessions[provider];
    if (!s || Date.now() >= s.expiresAt) return undefined;
    return s;
  }

  getCloudAccessToken(provider: CloudAuthProvider): string | undefined {
    return this.getCloudSession(provider)?.accessToken;
  }

  getCloudConfig(): CloudAuthConfig {
    return this.config;
  }
}