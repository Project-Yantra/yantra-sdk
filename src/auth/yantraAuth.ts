import { AuthProvider, StorageProvider, UserSession } from '../types.js';

export interface YantraAuthConfig {
  googleClientId?: string;
  microsoftClientId?: string;
  redirectUri?: string;
  adminEmails?: string[];
}

const SESSION_KEY = 'sutra_auth_session_v3';
const OAUTH_CFG_KEY = 'sutra_oauth_client_cfg_v3';
const DEFAULT_STORAGE_KEY = 'sutra_default_storage_v3';
const PENDING_PROVIDER_KEY = 'sutra_oauth_pending_provider_v3';

export class YantraAuth {
  private config: YantraAuthConfig;
  private session: UserSession | null = null;
  private defaultStorage: StorageProvider = 'local';

  constructor(config: YantraAuthConfig = {}) {
    const savedCfg = this.readSavedOAuthConfig();
    this.config = {
      googleClientId: config.googleClientId || savedCfg.googleClientId || '',
      microsoftClientId: config.microsoftClientId || savedCfg.microsoftClientId || '',
      redirectUri:
        config.redirectUri ||
        (typeof window !== 'undefined' ? window.location.origin + window.location.pathname : ''),
      adminEmails: config.adminEmails || [],
    };

    this.restoreFromStorage();
    this.handleOAuthCallbackIfPresent();
  }

  private readSavedOAuthConfig(): Partial<YantraAuthConfig> {
    try {
      const raw = localStorage.getItem(OAUTH_CFG_KEY);
      return raw ? (JSON.parse(raw) as Partial<YantraAuthConfig>) : {};
    } catch {
      return {};
    }
  }

  private restoreFromStorage(): void {
    try {
      const rawSession = localStorage.getItem(SESSION_KEY);
      if (rawSession) {
        const parsed = JSON.parse(rawSession) as UserSession;
        if (!parsed.expiresAt || parsed.expiresAt > Date.now()) {
          this.session = parsed;
        }
      }
      const savedStorage = localStorage.getItem(DEFAULT_STORAGE_KEY) as StorageProvider | null;
      if (savedStorage === 'google-drive' || savedStorage === 'onedrive' || savedStorage === 'local') {
        this.defaultStorage = savedStorage;
      }
    } catch {
      // ignore storage read errors
    }
  }

  public setOAuthConfig(partial: Partial<YantraAuthConfig>): void {
    this.config = { ...this.config, ...partial };
    try {
      localStorage.setItem(
        OAUTH_CFG_KEY,
        JSON.stringify({
          googleClientId: this.config.googleClientId || '',
          microsoftClientId: this.config.microsoftClientId || '',
        })
      );
    } catch {
      // ignore
    }
  }

  public getOAuthConfig(): YantraAuthConfig {
    return { ...this.config };
  }

  public getSession(): UserSession | null {
    if (this.session?.expiresAt && this.session.expiresAt <= Date.now()) {
      this.session = null;
      localStorage.removeItem(SESSION_KEY);
    }
    return this.session;
  }

  public isUnlocked(): boolean {
    return this.getSession() !== null;
  }

  public getDefaultStorageProvider(): StorageProvider {
    return this.defaultStorage;
  }

  public setDefaultStorageProvider(provider: StorageProvider): void {
    this.defaultStorage = provider;
    try {
      localStorage.setItem(DEFAULT_STORAGE_KEY, provider);
    } catch {
      // ignore
    }
  }

  public getCloudAccessToken(provider?: StorageProvider): string | undefined {
    const s = this.getSession();
    if (!s?.accessToken) return undefined;
    if (!provider) return s.accessToken;
    if (provider === 'google-drive' && s.provider === 'google') return s.accessToken;
    if (provider === 'onedrive' && s.provider === 'microsoft') return s.accessToken;
    return undefined;
  }

  public handleOAuthCallbackIfPresent(): UserSession | null {
    if (typeof window === 'undefined') return null;
    const hash = window.location.hash;
    if (!hash || !hash.includes('access_token=')) return null;

    const params = new URLSearchParams(hash.replace(/^#/, ''));
    const accessToken = params.get('access_token');
    const expiresIn = Number(params.get('expires_in') || '3600');
    if (!accessToken) return null;

    const provider =
      (sessionStorage.getItem(PENDING_PROVIDER_KEY) as AuthProvider | null) || 'google';
    sessionStorage.removeItem(PENDING_PROVIDER_KEY);

    const session: UserSession = {
      id: `${provider}_${Date.now()}`,
      email: provider === 'google' ? 'Google Account' : 'Microsoft Account',
      name: provider === 'google' ? 'Google User' : 'Microsoft User',
      provider,
      accessToken,
      expiresAt: Date.now() + expiresIn * 1000,
      isAdmin: false,
    };

    this.persistSession(session);
    this.setDefaultStorageProvider(provider === 'google' ? 'google-drive' : 'onedrive');

    // Clean token fragment from URL bar
    window.history.replaceState(null, '', window.location.pathname + window.location.search);

    // Hydrate profile email/name asynchronously
    void this.hydrateProfile(provider, accessToken);
    return session;
  }

  private async hydrateProfile(provider: AuthProvider, accessToken: string): Promise<void> {
    try {
      if (provider === 'google') {
        const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (res.ok) {
          const info = (await res.json()) as { email?: string; name?: string; sub?: string };
          if (this.session) {
            this.persistSession({
              ...this.session,
              id: info.sub || this.session.id,
              email: info.email || this.session.email,
              name: info.name || info.email || this.session.name,
              isAdmin: Boolean(info.email && this.config.adminEmails?.includes(info.email)),
            });
          }
        }
      } else if (provider === 'microsoft') {
        const res = await fetch('https://graph.microsoft.com/v1.0/me', {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (res.ok) {
          const info = (await res.json()) as {
            id?: string;
            displayName?: string;
            mail?: string;
            userPrincipalName?: string;
          };
          const email = info.mail || info.userPrincipalName || this.session?.email || '';
          if (this.session) {
            this.persistSession({
              ...this.session,
              id: info.id || this.session.id,
              email,
              name: info.displayName || email || this.session.name,
              isAdmin: Boolean(email && this.config.adminEmails?.includes(email)),
            });
          }
        }
      }
    } catch {
      // keep base session if profile lookup fails
    }
  }

  public async signIn(provider: AuthProvider): Promise<UserSession> {
    if (provider === 'local' || provider === 'apple') {
      const session: UserSession = {
        id: `${provider}_device`,
        email: provider === 'apple' ? 'Apple / On-Device' : 'Local Device',
        name: provider === 'apple' ? 'Apple Device' : 'Offline Workspace',
        provider,
        isAdmin: false,
      };
      this.persistSession(session);
      this.setDefaultStorageProvider('local');
      return session;
    }

    const redirectUri =
      this.config.redirectUri ||
      (typeof window !== 'undefined' ? window.location.origin + window.location.pathname : '');

    if (provider === 'google') {
      const clientId = this.config.googleClientId?.trim();
      if (!clientId) {
        throw new Error(
          'Google Client ID is not configured. Open "Advanced: OAuth Client IDs" below to enter your Google Client ID.'
        );
      }
      sessionStorage.setItem(PENDING_PROVIDER_KEY, 'google');
      const scope = encodeURIComponent(
        'openid email profile https://www.googleapis.com/auth/drive.file'
      );
      const authUrl =
        `https://accounts.google.com/o/oauth2/v2/auth` +
        `?client_id=${encodeURIComponent(clientId)}` +
        `&redirect_uri=${encodeURIComponent(redirectUri)}` +
        `&response_type=token` +
        `&scope=${scope}` +
        `&include_granted_scopes=true` +
        `&prompt=select_account`;
      window.location.assign(authUrl);
      return new Promise<UserSession>(() => {});
    }

    if (provider === 'microsoft') {
      const clientId = this.config.microsoftClientId?.trim();
      if (!clientId) {
        throw new Error(
          'Microsoft Client ID is not configured. Open "Advanced: OAuth Client IDs" below to enter your Microsoft Client ID.'
        );
      }
      sessionStorage.setItem(PENDING_PROVIDER_KEY, 'microsoft');
      const scope = encodeURIComponent('User.Read Files.ReadWrite');
      const authUrl =
        `https://login.microsoftonline.com/common/oauth2/v2.0/authorize` +
        `?client_id=${encodeURIComponent(clientId)}` +
        `&redirect_uri=${encodeURIComponent(redirectUri)}` +
        `&response_type=token` +
        `&scope=${scope}` +
        `&prompt=select_account`;
      window.location.assign(authUrl);
      return new Promise<UserSession>(() => {});
    }

    throw new Error(`Unsupported auth provider: ${provider}`);
  }

  public signOut(): void {
    this.session = null;
    try {
      localStorage.removeItem(SESSION_KEY);
    } catch {
      // ignore
    }
  }

  private persistSession(session: UserSession): void {
    this.session = session;
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch {
      // ignore
    }
  }
}
