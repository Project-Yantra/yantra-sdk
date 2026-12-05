import { AuthProvider, StorageProvider, UserSession } from '../types.js';

public isUnlocked(): boolean {
    return this.session !== null;
  }

  public getCloudAccessToken(): string | undefined {
    return this.session?.accessToken;
  }

  public async encryptJson<T>(payload: T, passphrase: string): Promise<EncryptedEnvelope> {
    const { encryptEnvelope } = await import('../vault/CryptoEngine.js');
    return encryptEnvelope(payload, passphrase, 'yantra-vault');
  }

  public async decryptJson<T>(envelope: EncryptedEnvelope, passphrase: string): Promise<T> {
    const { decryptEnvelope } = await import('../vault/CryptoEngine.js');
    return decryptEnvelope<T>(envelope, passphrase);
  }
export interface AuthConfig {
  googleClientId?: string;
  microsoftClientId?: string;
  redirectUri?: string;
  adminEmails: string[];
  /** Optional native Capacitor/mobile sign-in bridge */
  nativeGoogleSignIn?: () => Promise<{ email: string; name: string; id: string; accessToken: string }>;
}

const SESSION_KEY = 'yantra_unified_session_v2';
const PKCE_VERIFIER_KEY = 'yantra_pkce_verifier';
const OAUTH_STATE_KEY = 'yantra_oauth_state';

function randomBase64Url(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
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
  private config: AuthConfig;
  private session: UserSession | null = null;

  constructor(config: AuthConfig) {
    this.config = config;
    this.restoreSession();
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
    } catch {
      this.session = null;
    }
  }

  private persistSession(session: UserSession): void {
    this.session = session;
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
  }

  public getSession(): UserSession | null {
    return this.session;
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

    // Clean OAuth params from URL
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
    sessionStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(SESSION_KEY);
  }
}
