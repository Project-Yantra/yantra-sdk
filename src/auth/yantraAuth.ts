export type CloudAuthProvider = 'google' | 'microsoft';

export const DEFAULT_YANTRA_GOOGLE_CLIENT_ID =
  '1033587747161-qlfa1n06m5pid7br2qf8lqlet0rnb1m6.apps.googleusercontent.com';

export interface CloudAuthConfig {
  googleClientId?: string;
  microsoftClientId?: string;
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

interface PasskeyBinding {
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
  const baseKey = await crypto.subtle.importKey('raw', secretBytes as BufferSource, 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: 210_000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
}

function loadGoogleGsiScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    if ((window as unknown as { google?: { accounts?: unknown } }).google?.accounts) {
      resolve();
      return;
    }
    const existing = document.querySelector('script[src="https://accounts.google.com/gsi/client"]');
    if (existing) {
      existing.addEventListener('load', () => resolve());
      existing.addEventListener('error', () => reject(new Error('Failed to load Google Sign-In script.')));
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Failed to load Google Sign-In script.'));
    document.head.appendChild(script);
  });
}

export class YantraAuth {
  private sessionKey: CryptoKey | null = null;
  private sessionSalt: Uint8Array | null = null;
  private cloudSessions: Partial<Record<CloudAuthProvider, CloudSession>> = {};
  private config: CloudAuthConfig;

  constructor(config: CloudAuthConfig = {}) {
    this.config = {
      googleClientId: config.googleClientId || DEFAULT_YANTRA_GOOGLE_CLIENT_ID,
      microsoftClientId: config.microsoftClientId,
    };
  }

  isUnlocked(): boolean {
    return this.sessionKey !== null;
  }

  lock(): void {
    this.sessionKey = null;
    this.sessionSalt = null;
  }

  async unlockWithPassword(password: string, existingSaltB64?: string): Promise<void> {
    if (!password.trim()) throw new Error('Master password is required.');
    const salt = existingSaltB64 ? fromBase64(existingSaltB64) : crypto.getRandomValues(new Uint8Array(16));
    const secret = new TextEncoder().encode(password);
    this.sessionKey = await deriveKeyFromSecret(secret, salt);
    this.sessionSalt = salt;
  }

  async encryptJson<T>(data: T): Promise<EncryptedPayload> {
    if (!this.sessionKey || !this.sessionSalt) {
      throw new Error('YantraAuth is locked. Unlock first.');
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

  async decryptJson<T>(payload: EncryptedPayload, passwordIfLocked?: string): Promise<T> {
    if (!this.sessionKey) {
      if (!passwordIfLocked) throw new Error('YantraAuth is locked.');
      await this.unlockWithPassword(passwordIfLocked, payload.salt);
    }
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(payload.iv) as BufferSource },
      this.sessionKey!,
      fromBase64(payload.ciphertext) as BufferSource
    );
    return JSON.parse(new TextDecoder().decode(plainBuf)) as T;
  }

  hasPasskey(): boolean {
    return typeof localStorage !== 'undefined' && Boolean(localStorage.getItem(PASSKEY_STORE_KEY));
  }

  async registerPasskey(userName = 'Yantra User'): Promise<boolean> {
    if (!this.sessionKey || !this.sessionSalt) throw new Error('Unlock with Master Password first.');
    if (typeof navigator === 'undefined' || !navigator.credentials) {
      throw new Error('Passkeys are not supported in this browser.');
    }
    const prfSalt = crypto.getRandomValues(new Uint8Array(32));
    const cred = (await navigator.credentials.create({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        rp: { name: 'Yantra Vault' },
        user: { id: crypto.getRandomValues(new Uint8Array(16)), name: userName, displayName: userName },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        authenticatorSelection: { userVerification: 'required', residentKey: 'preferred' },
        extensions: { prf: { eval: { first: prfSalt } } } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential | null;

    if (!cred) return false;
    const ext = cred.getClientExtensionResults() as { prf?: { results?: { first?: ArrayBuffer } } };
    const prfOutput = ext?.prf?.results?.first;
    if (!prfOutput) throw new Error('This device does not support Passkey PRF encryption. Use Master Password.');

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
    if (!prfOutput) throw new Error('Passkey PRF unavailable. Use Master Password.');

    const wrapKey = await deriveKeyFromSecret(new Uint8Array(prfOutput), prfSalt);
    const rawKeyBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(binding.wrappedKey.iv) as BufferSource },
      wrapKey,
      fromBase64(binding.wrappedKey.ciphertext) as BufferSource
    );
    this.sessionKey = await crypto.subtle.importKey('raw', rawKeyBuf, { name: 'AES-GCM', length: 256 }, true, [
      'encrypt',
      'decrypt',
    ]);
    this.sessionSalt = fromBase64(binding.wrappedKey.salt);
    return true;
  }

  /**
   * Browser-native Google Drive OAuth sign-in (Personal Gmail & Google Workspace).
   */
  async signInGoogle(): Promise<CloudSession> {
    const isCapacitorWebView =
      typeof window !== 'undefined' &&
      (window.location.origin === 'https://localhost' ||
        window.location.protocol === 'capacitor:');
    if (isCapacitorWebView) {
      throw new Error(
        'Google blocks OAuth inside Android WebViews. Sign in via the PWA (https://project-sutra.github.io/Ekam/) or use Local Device storage in the APK until native Google Sign-In is linked.'
      );
    }

    const clientId = this.config.googleClientId;
    if (!clientId) throw new Error('Google Client ID is not configured.');
    await loadGoogleGsiScript();

    return new Promise((resolve, reject) => {
      const g = (window as unknown as {
        google: {
          accounts: {
            oauth2: {
              initTokenClient: (cfg: {
                client_id: string;
                scope: string;
                callback: (resp: { access_token?: string; expires_in?: number; error?: string }) => void;
              }) => { requestAccessToken: (opts?: { prompt?: string }) => void };
            };
          };
        };
      }).google;

      const tokenClient = g.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: 'https://www.googleapis.com/auth/drive.file',
        callback: (resp) => {
          if (resp.error || !resp.access_token) {
            reject(new Error(resp.error || 'Google sign-in cancelled.'));
            return;
          }
          const session: CloudSession = {
            provider: 'google',
            accessToken: resp.access_token,
            expiresAt: Date.now() + (resp.expires_in || 3500) * 1000,
          };
          this.cloudSessions.google = session;
          resolve(session);
        },
      });
      tokenClient.requestAccessToken({ prompt: '' });
    });
  }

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

  signOutCloud(provider: CloudAuthProvider): void {
    delete this.cloudSessions[provider];
  }
}
