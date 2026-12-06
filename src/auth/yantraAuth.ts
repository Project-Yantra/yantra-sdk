import { AuthProvider, EncryptedEnvelope, StorageProvider, UserSession } from '../types.js';
export type { EncryptedPayload } from '../types.js';

export interface AuthConfig {
  googleClientId?: string;
  microsoftClientId?: string;
  redirectUri?: string;
  adminEmails: string[];
  nativeGoogleSignIn?: () => Promise<{ email: string; name: string; id: string; accessToken: string }>;
}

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

export interface YantraAuthConfig {
  googleClientId?: string;
  microsoftClientId?: string;
  redirectUri?: string;
  [key: string]: unknown;
}

export class YantraAuth {
  private config: AuthConfig;
  private session: UserSession | null = null;
  private vaultUnlocked = false;
  private cachedPassphrase: string | null = null;

  constructor(config: YantraAuthConfig = {}) {
    // keep your existing constructor initialization using `config`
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
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
  }

  public getSession(): UserSession | null {
    return this.session;
  }

  public getCloudSession(_provider?: unknown): UserSession | null {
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
    sessionStorage.setItem(VAULT_LOCK_KEY, '1');
    return true;
  }

  public async unlockWithPasskey(): Promise<boolean> {
    const credId = localStorage.getItem(VAULT_PASSKEY_KEY);
    if (!credId) {
      throw new Error('No passkey registered on this device.');
    }
    if (typeof window !== 'undefined' && 'credentials' in navigator && window.PublicKeyCredential) {
      const challenge = allocBytes(32);
      crypto.getRandomValues(challenge);
      const rawId = Uint8Array.from(atob(credId.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
      await navigator.credentials.get({
        publicKey: {
          challenge,
          allowCredentials: [{ id: rawId, type: 'public-key' }],
          userVerification: 'preferred',
        },
      });
    }
    this.vaultUnlocked = true;
    sessionStorage.setItem(VAULT_LOCK_KEY, '1');
    return true;
  }

  public async registerPasskey(_label?: unknown): Promise<boolean> {
    if (typeof window === 'undefined' || !('credentials' in navigator) || !window.PublicKeyCredential) {
      throw new Error('Passkeys are not supported in this browser context.');
    }
    const challenge = allocBytes(32);
    crypto.getRandomValues(challenge);
    const userId = allocBytes(16);
    crypto.getRandomValues(userId);
    const accountLabel = this.session?.email || 'vault-owner';

    const credential = (await navigator.credentials.create({
      publicKey: {
        challenge,
        rp: { name: 'Vault & Keyring' },
        user: {
          id: userId,
          name: accountLabel,
          displayName: this.session?.name || accountLabel,
        },
        pubKeyCredParams: [
          { alg: -7, type: 'public-key' },
          { alg: -257, type: 'public-key' },
        ],
        authenticatorSelection: { userVerification: 'preferred' },
      },
    })) as PublicKeyCredential | null;

    if (!credential) {
      throw new Error('Passkey registration was cancelled.');
    }

    const idBase64Url = btoa(String.fromCharCode(...new Uint8Array(credential.rawId)))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    localStorage.setItem(VAULT_PASSKEY_KEY, idBase64Url);
    return true;
  }

  public lock(): void {
    this.vaultUnlocked = false;
    this.cachedPassphrase = null;
    sessionStorage.removeItem(VAULT_LOCK_KEY);
  }

  public getCloudAccessToken(): string | undefined {
    return this.session?.accessToken;
  }

  public async encryptJson<T>(payload: T, passphrase?: string): Promise<EncryptedEnvelope> {
    const secret = passphrase || this.cachedPassphrase;
    if (!secret) {
      throw new Error('Unlock the vault with a passphrase before encrypting.');
    }
    const { encryptEnvelope } = await import('../vault/CryptoEngine.js');
    return encryptEnvelope(payload, secret, 'yantra-vault');
  }

  public async decryptJson<T>(envelope: EncryptedEnvelope, passphrase?: string): Promise<T> {
    const secret = passphrase || this.cachedPassphrase;
    if (!secret) {
      throw new Error('Unlock the vault with a passphrase before decrypting.');
    }
    const { decryptEnvelope } = await import('../vault/CryptoEngine.js');
    return decryptEnvelope<T>(envelope, secret);
  }

  public isAdmin(): boolean {
    if (!this.session?.email) return false;
    return this.config.adminEmails
      .map((e) => e.trim().toLowerCase())
      .includes(this.session.email.trim().toLowerCase());
  }

  public getDefaultStorageProvider(): StorageProvider {
    if (!this.session) return 'local';
    if (this.session.provider === 'google') return 'google-drive';
    if (this.session.provider === 'microsoft') return 'onedrive';
    return 'local';
  }

  public async signInGoogle(): Promise<UserSession | null> {
    return this.signIn('google');
  }

  public async signInMicrosoft(): Promise<UserSession | null> {
    return this.signIn('microsoft');
  }

  public async signIn(provider: AuthProvider): Promise<UserSession | null> {
    if (provider === 'local') {
      const localSession: UserSession = {
        id: 'local-device-user',
        email: 'local@device',
        name: 'Local Device User',
        provider: 'local',
        isAdmin: false,
      };
      this.persistSession(localSession);
      return localSession;
    }

    if (provider === 'apple') {
      throw new Error('Apple Sign-In & iCloud adapter is reserved for Phase 2.');
    }

    if (provider === 'google' && this.config.nativeGoogleSignIn) {
      const nativeUser = await this.config.nativeGoogleSignIn();
      const session: UserSession = {
        ...nativeUser,
        provider: 'google',
        expiresAt: Date.now() + 55 * 60 * 1000,
        isAdmin: this.config.adminEmails.includes(nativeUser.email.toLowerCase()),
      };
      this.persistSession(session);
      return session;
    }

    const verifier = randomBase64Url(48);
    const challenge = await sha256Base64Url(verifier);
    const state = `${provider}:${randomBase64Url(16)}`;
    sessionStorage.setItem(PKCE_VERIFIER_KEY, verifier);
    sessionStorage.setItem(OAUTH_STATE_KEY, state);

    const redirectUri = this.config.redirectUri || window.location.origin + window.location.pathname;

    if (provider === 'google') {
      if (!this.config.googleClientId) throw new Error('Missing Google OAuth Client ID.');
      const params = new URLSearchParams({
        client_id: this.config.googleClientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'openid email profile https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.readonly',
        code_challenge: challenge,
        code_challenge_method: 'S256',
        access_type: 'offline',
        prompt: 'consent',
        state,
      });
      window.location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
      return null;
    }

    if (provider === 'microsoft') {
      if (!this.config.microsoftClientId) throw new Error('Missing Microsoft Entra Client ID.');
      const params = new URLSearchParams({
        client_id: this.config.microsoftClientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'openid email profile offline_access Files.ReadWrite',
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state,
      });
      window.location.assign(`https://login.microsoftonline.com/common/oauth2/v2.0/authorize?${params.toString()}`);
      return null;
    }

    return null;
  }

  public async handleRedirectCallback(): Promise<UserSession | null> {
    const url = new URL(window.location.href);
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    const savedState = sessionStorage.getItem(OAUTH_STATE_KEY);
    const verifier = sessionStorage.getItem(PKCE_VERIFIER_KEY);

    if (!code || !state || !savedState || state !== savedState || !verifier) {
      return this.session;
    }

    const provider = state.split(':')[0] as AuthProvider;
    const redirectUri = this.config.redirectUri || window.location.origin + window.location.pathname;

    url.searchParams.delete('code');
    url.searchParams.delete('state');
    url.searchParams.delete('scope');
    url.searchParams.delete('authuser');
    url.searchParams.delete('prompt');
    window.history.replaceState({}, document.title, url.toString());

    sessionStorage.removeItem(PKCE_VERIFIER_KEY);
    sessionStorage.removeItem(OAUTH_STATE_KEY);

    if (provider === 'google' && this.config.googleClientId) {
      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: this.config.googleClientId,
          code,
          code_verifier: verifier,
          grant_type: 'authorization_code',
          redirect_uri: redirectUri,
        }),
      });
      const tokens = await tokenRes.json();
      if (!tokens.access_token) throw new Error('Google token exchange failed.');

      const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${tokens.access_token}` },
      });
      const profile = await userRes.json();
      const session: UserSession = {
        id: profile.sub,
        email: profile.email,
        name: profile.name || profile.email,
        provider: 'google',
        accessToken: tokens.access_token,
        expiresAt: Date.now() + (tokens.expires_in || 3600) * 1000,
        isAdmin: this.config.adminEmails.map((e) => e.toLowerCase()).includes(profile.email.toLowerCase()),
      };
      this.persistSession(session);
      return session;
    }

    if (provider === 'microsoft' && this.config.microsoftClientId) {
      const tokenRes = await fetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: this.config.microsoftClientId,
          code,
          code_verifier: verifier,
          grant_type: 'authorization_code',
          redirect_uri: redirectUri,
        }),
      });
      const tokens = await tokenRes.json();
      if (!tokens.access_token) throw new Error('Microsoft token exchange failed.');

      const userRes = await fetch('https://graph.microsoft.com/v1.0/me', {
        headers: { Authorization: `Bearer ${tokens.access_token}` },
      });
      const profile = await userRes.json();
      const email = profile.mail || profile.userPrincipalName;
      const session: UserSession = {
        id: profile.id,
        email,
        name: profile.displayName || email,
        provider: 'microsoft',
        accessToken: tokens.access_token,
        expiresAt: Date.now() + (tokens.expires_in || 3600) * 1000,
        isAdmin: this.config.adminEmails.map((e) => e.toLowerCase()).includes(email.toLowerCase()),
      };
      this.persistSession(session);
      return session;
    }

    return this.session;
  }

  public signOut(): void {
    this.session = null;
    this.lock();
    sessionStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(SESSION_KEY);
  }
}
