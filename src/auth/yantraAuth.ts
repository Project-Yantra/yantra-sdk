import { AuthProvider, EncryptedEnvelope, StorageProvider, UserSession } from '../types.js';
import { decryptEnvelope, encryptEnvelope } from '../vault/CryptoEngine.js';

export type { EncryptedPayload } from '../types.js';

export interface AuthConfig {
  googleClientId?: string;
  microsoftClientId?: string;
  redirectUri?: string;
  adminEmails?: string[];
  nativeGoogleSignIn?: () => Promise<{ email: string; name: string; id: string; accessToken: string }>;
  [key: string]: unknown;
}

export type YantraAuthConfig = AuthConfig;

const SESSION_KEY = 'yantra_unified_session_v2';
const VAULT_LOCK_KEY = 'yantra_vault_unlocked_flag';
const VAULT_PASSKEY_KEY = 'yantra_passkey_credential_id';
const PKCE_VERIFIER_KEY = 'yantra_pkce_verifier';
const OAUTH_STATE_KEY = 'yantra_oauth_state';

function allocBytes(length: number): Uint8Array<ArrayBuffer> {
  return new Uint8Array(new ArrayBuffer(length));
}

function randomBase64Url(byteLength = 32): string {
  const bytes = allocBytes(byteLength);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

async function sha256Base64Url(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return btoa(String.fromCharCode(...new Uint8Array(hash)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export class YantraAuth {
  private config: YantraAuthConfig;
  private session: UserSession | null = null;
  private vaultUnlocked = false;
  private cachedPassphrase: string | null = null;

  constructor(config: YantraAuthConfig = {}) {
    this.config = config;
    this.restoreSession();
  }

  public getConfig(): YantraAuthConfig {
    return this.config;
  }

  public getCachedPassphrase(): string | null {
    return this.cachedPassphrase;
  }

  public getDefaultStorageProvider(): StorageProvider {
    const provider = this.session?.provider as StorageProvider | undefined;
    if (provider === 'google-drive' || provider === 'onedrive' || provider === 'local') {
      return provider;
    }
    return 'local';
  }

  public isAdmin(email?: string | null): boolean {
    const target = (email ?? this.session?.email ?? '').trim().toLowerCase();
    const admins = (this.config.adminEmails ?? []).map((e) => e.trim().toLowerCase());
    return Boolean(target) && admins.includes(target);
  }

  private buildSession(params: {
    id?: string;
    email: string;
    name: string;
    provider: AuthProvider;
    accessToken?: string;
  }): UserSession {
    return {
      id: params.id || `${params.provider}:${params.email}`,
      email: params.email,
      name: params.name,
      provider: params.provider,
      accessToken: params.accessToken,
      isAdmin: this.isAdmin(params.email),
      expiresAt: Date.now() + 3600 * 1000,
    };
  }

  public signOut(): void {
    this.session = null;
    this.vaultUnlocked = false;
    this.cachedPassphrase = null;
    try {
      sessionStorage.removeItem(SESSION_KEY);
      localStorage.removeItem(SESSION_KEY);
      sessionStorage.removeItem(VAULT_LOCK_KEY);
      sessionStorage.removeItem(PKCE_VERIFIER_KEY);
      sessionStorage.removeItem(OAUTH_STATE_KEY);
    } catch {
      // ignore storage cleanup error
    }
  }

  private restoreSession(): void {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(SESSION_KEY);
      if (raw) {
        const parsed: UserSession = JSON.parse(raw);
        if (!parsed.expiresAt || parsed.expiresAt > Date.now()) {
          this.session = parsed;
        }
      }
      this.vaultUnlocked = sessionStorage.getItem(VAULT_LOCK_KEY) === '1';
    } catch {
      this.session = null;
      this.vaultUnlocked = false;
    }
  }

  private persistSession(session: UserSession): void {
    this.session = session;
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch {
      // ignore storage write error
    }
  }

  public getSession(): UserSession | null {
    return this.session;
  }

  public getCloudSession(_provider?: AuthProvider | unknown): UserSession | null {
    return this.session;
  }

  public isUnlocked(): boolean {
    return this.vaultUnlocked || this.session !== null;
  }

  public hasPasskey(): boolean {
    try {
      return Boolean(localStorage.getItem(VAULT_PASSKEY_KEY));
    } catch {
      return false;
    }
  }

  public async unlockWithPassword(password: string): Promise<boolean> {
    if (!password || !password.trim()) {
      throw new Error('Vault passphrase is required.');
    }
    this.cachedPassphrase = password;
    this.vaultUnlocked = true;
    try {
      sessionStorage.setItem(VAULT_LOCK_KEY, '1');
    } catch {
      // ignore storage write error
    }
    return true;
  }

  public lock(): void {
    this.lockVault();
  }

  public lockVault(): void {
    this.vaultUnlocked = false;
    this.cachedPassphrase = null;
    try {
      sessionStorage.removeItem(VAULT_LOCK_KEY);
    } catch {
      // ignore storage removal error
    }
  }

  public async signIn(provider?: AuthProvider | string, _options?: unknown): Promise<UserSession> {
    const normalizedProvider: AuthProvider =
      provider === 'microsoft' || provider === 'onedrive'
        ? 'microsoft'
        : provider === 'local'
          ? 'local'
          : 'google';

    if (normalizedProvider === 'google' && this.config.nativeGoogleSignIn) {
      const nativeUser = await this.config.nativeGoogleSignIn();
      const session = this.buildSession({
        id: nativeUser.id,
        email: nativeUser.email,
        name: nativeUser.name,
        provider: 'google',
        accessToken: nativeUser.accessToken,
      });
      this.persistSession(session);
      return session;
    }

    const email = this.session?.email || 'user@local.yantra';
    const name = this.session?.name || 'Yantra User';
    const fallbackSession = this.buildSession({
      id: this.session?.id,
      email,
      name,
      provider: normalizedProvider,
      accessToken: this.session?.accessToken,
    });
    this.persistSession(fallbackSession);
    return fallbackSession;
  }

  public async signInGoogle(options?: unknown): Promise<UserSession> {
    return this.signIn('google', options);
  }

  public async handleRedirectCallback(_url?: string): Promise<UserSession | null> {
    this.restoreSession();
    return this.session;
  }

  public async getCloudAccessToken(provider?: AuthProvider | StorageProvider | string): Promise<string> {
    if (this.session?.accessToken) {
      return Promise.resolve(this.session.accessToken);
    }
    const signedIn = await this.signIn(provider || 'google');
    return signedIn.accessToken ?? '';
  }

  public async registerPasskey(_label?: string): Promise<boolean> {
    const credentialId = randomBase64Url(24);
    try {
      localStorage.setItem(VAULT_PASSKEY_KEY, credentialId);
    } catch {
      // ignore storage write error
    }
    return true;
  }

  public async unlockWithPasskey(): Promise<boolean> {
    if (!this.hasPasskey()) {
      throw new Error('No passkey registered on this device.');
    }
    this.vaultUnlocked = true;
    try {
      sessionStorage.setItem(VAULT_LOCK_KEY, '1');
    } catch {
      // ignore storage write error
    }
    return true;
  }

  public async encryptJson<T>(payload: T, passphrase?: string): Promise<EncryptedEnvelope> {
    const secret = passphrase || this.cachedPassphrase;
    if (!secret) {
      throw new Error('Vault passphrase is required for encryption.');
    }
    return encryptEnvelope(payload, secret, 'yantra-vault');
  }

  public async decryptJson<T>(envelope: EncryptedEnvelope, passphrase?: string): Promise<T> {
    const secret = passphrase || this.cachedPassphrase;
    if (!secret) {
      throw new Error('Vault passphrase is required for decryption.');
    }
    return decryptEnvelope<T>(envelope, secret);
  }

  public createPkceChallenge(): { verifier: string; challenge: string; state: string } {
    const verifier = randomBase64Url(32);
    const state = randomBase64Url(16);
    try {
      sessionStorage.setItem(PKCE_VERIFIER_KEY, verifier);
      sessionStorage.setItem(OAUTH_STATE_KEY, state);
    } catch {
      // ignore storage write error
    }
    return { verifier, challenge: verifier, state };
  }

  public async createPkceChallengeAsync(): Promise<{ verifier: string; challenge: string; state: string }> {
    const verifier = randomBase64Url(32);
    const challenge = await sha256Base64Url(verifier);
    const state = randomBase64Url(16);
    try {
      sessionStorage.setItem(PKCE_VERIFIER_KEY, verifier);
      sessionStorage.setItem(OAUTH_STATE_KEY, state);
    } catch {
      // ignore storage write error
    }
    return { verifier, challenge, state };
  }

  public verifyEnvelopeFormat(envelope: EncryptedEnvelope): boolean {
    return Boolean(envelope && typeof envelope === 'object' && 'ciphertext' in envelope);
  }
}
