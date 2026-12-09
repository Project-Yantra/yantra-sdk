import { AuthProvider, EncryptedPayload, StorageProvider, UserSession } from '../types.js';
import { decryptEnvelope, encryptEnvelope } from '../vault/CryptoEngine.js';

export type { EncryptedPayload } from '../types.js';

export interface YantraAuthConfig {
  googleClientId?: string;
  microsoftClientId?: string;
  redirectUri?: string;
  /** Live HTTPS PWA URL used as the OAuth redirect bridge when running inside a Capacitor APK */
  apkBridgeRedirectUri?: string;
  /** Custom URL scheme registered in AndroidManifest.xml (default: 'saar') */
  apkCustomScheme?: string;
  adminEmails?: string[];
}

type SessionWithPicture = UserSession & { picture?: string };

const SESSION_STORAGE_KEY = 'sutra_auth_session_v2';
const OAUTH_CONFIG_KEY = 'sutra_oauth_client_config_v2';
const DEFAULT_STORAGE_KEY = 'sutra_default_storage_v2';
const DEFAULT_APK_BRIDGE_URI = 'https://project-sutra.github.io/Ekam/';
const DEFAULT_APK_SCHEME = 'saar';

function readViteEnv(key: string): string {
  try {
    const meta = import.meta as unknown as { env?: Record<string, string | undefined> };
    return meta.env?.[key]?.trim() || '';
  } catch {
    return '';
  }
}

function isNativeCapacitor(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return Boolean(cap?.isNativePlatform?.());
}

function mountApkReturnOverlay(deepLink: string): void {
  if (typeof document === 'undefined') return;

  const render = () => {
    if (document.getElementById('yantra-apk-return-overlay')) return;

    const overlay = document.createElement('div');
    overlay.id = 'yantra-apk-return-overlay';
    overlay.setAttribute(
      'style',
      'position:fixed;inset:0;z-index:2147483647;background:#EFECE4;color:#1C1E21;display:flex;align-items:center;justify-content:center;padding:24px;font-family:"EB Garamond",Georgia,serif;'
    );

    const card = document.createElement('div');
    card.setAttribute(
      'style',
      'max-width:420px;width:100%;background:#FAF8F3;border:1px solid rgba(92,64,51,0.24);border-radius:12px;padding:28px 24px;text-align:center;box-shadow:0 4px 18px rgba(28,30,33,0.08);'
    );

    const eyebrow = document.createElement('div');
    eyebrow.textContent = 'SIGN-IN COMPLETE';
    eyebrow.setAttribute(
      'style',
      'font-family:"Space Mono",monospace;font-size:10px;letter-spacing:0.12em;color:#5C4033;margin-bottom:8px;'
    );

    const heading = document.createElement('h2');
    heading.textContent = 'Return to Saar';
    heading.setAttribute('style', 'margin:0 0 10px;font-size:26px;font-weight:700;color:#1C1E21;');

    const copy = document.createElement('p');
    copy.textContent = 'Tap below to hand your authenticated session back to the Saar app.';
    copy.setAttribute('style', 'margin:0 0 22px;font-size:15px;color:#5C4033;line-height:1.5;');

    const link = document.createElement('a');
    link.href = deepLink;
    link.textContent = 'Open Saar App';
    link.setAttribute(
      'style',
      'display:inline-block;width:100%;box-sizing:border-box;padding:13px 18px;border-radius:8px;background:linear-gradient(180deg,#E87A36 0%,#D8522B 100%);color:#FAF8F3;text-decoration:none;font-size:16px;font-weight:700;border:1px solid #B8411E;'
    );

    card.appendChild(eyebrow);
    card.appendChild(heading);
    card.appendChild(copy);
    card.appendChild(link);
    overlay.appendChild(card);
    document.body.appendChild(overlay);
  };

  if (document.body) {
    render();
  } else {
    window.addEventListener('DOMContentLoaded', render, { once: true });
  }
}

export class YantraAuth {
  private session: SessionWithPicture | null = null;
  private config: YantraAuthConfig;
  private defaultStorage: StorageProvider = 'local';

  constructor(config: YantraAuthConfig = {}) {
    const savedCfg = this.loadSavedOAuthConfig();
    this.config = {
      googleClientId:
        config.googleClientId || savedCfg.googleClientId || readViteEnv('VITE_GOOGLE_CLIENT_ID'),
      microsoftClientId:
        config.microsoftClientId ||
        savedCfg.microsoftClientId ||
        readViteEnv('VITE_MICROSOFT_CLIENT_ID'),
      redirectUri:
        config.redirectUri ||
        (typeof window !== 'undefined' ? window.location.origin + window.location.pathname : ''),
      apkBridgeRedirectUri:
        config.apkBridgeRedirectUri ||
        readViteEnv('VITE_APK_OAUTH_REDIRECT_URI') ||
        DEFAULT_APK_BRIDGE_URI,
      apkCustomScheme: config.apkCustomScheme || DEFAULT_APK_SCHEME,
      adminEmails: config.adminEmails || [],
    };
    this.restoreSession();
    this.handleOAuthHashCallback();
    this.registerCapacitorDeepLinkListener();
  }

  private loadSavedOAuthConfig(): { googleClientId?: string; microsoftClientId?: string } {
    try {
      const raw = localStorage.getItem(OAUTH_CONFIG_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  public setOAuthConfig(cfg: { googleClientId?: string; microsoftClientId?: string }): void {
    this.config = {
      ...this.config,
      googleClientId: cfg.googleClientId?.trim() ?? this.config.googleClientId,
      microsoftClientId: cfg.microsoftClientId?.trim() ?? this.config.microsoftClientId,
    };
    try {
      localStorage.setItem(
        OAUTH_CONFIG_KEY,
        JSON.stringify({
          googleClientId: this.config.googleClientId || '',
          microsoftClientId: this.config.microsoftClientId || '',
        })
      );
    } catch {
      // ignore storage errors
    }
  }

  public getOAuthConfig(): { googleClientId: string; microsoftClientId: string; redirectUri: string } {
    return {
      googleClientId: this.config.googleClientId || '',
      microsoftClientId: this.config.microsoftClientId || '',
      redirectUri: this.config.redirectUri || '',
    };
  }

  private restoreSession(): void {
    try {
      const raw = localStorage.getItem(SESSION_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as SessionWithPicture;
        if (!parsed.expiresAt || parsed.expiresAt > Date.now()) {
          this.session = parsed;
        }
      }
      const savedStorage = localStorage.getItem(DEFAULT_STORAGE_KEY) as StorageProvider | null;
      if (savedStorage === 'google-drive' || savedStorage === 'onedrive' || savedStorage === 'local') {
        this.defaultStorage = savedStorage;
      }
    } catch {
      // ignore
    }
  }

  private persistSession(): void {
    try {
      if (this.session) {
        localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(this.session));
      } else {
        localStorage.removeItem(SESSION_STORAGE_KEY);
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('yantra:auth-updated', { detail: this.session }));
      }
    } catch {
      // ignore
    }
  }

  private registerCapacitorDeepLinkListener(): void {
    if (!isNativeCapacitor() || typeof window === 'undefined') return;
    try {
      type CapAppPlugin = {
        addListener?: (event: string, cb: (data: { url?: string }) => void) => void;
        getLaunchUrl?: () => Promise<{ url?: string } | null>;
      };
      type CapGlobal = {
        Plugins?: { App?: CapAppPlugin };
        registerPlugin?: (name: string) => CapAppPlugin;
        addListener?: (
          pluginName: string,
          eventName: string,
          cb: (data: { url?: string }) => void
        ) => void;
        nativePromise?: (
          pluginName: string,
          methodName: string,
          options?: Record<string, unknown>
        ) => Promise<{ url?: string } | null>;
      };

      const cap = (window as unknown as { Capacitor?: CapGlobal }).Capacitor;
      if (!cap) return;

      const onIncomingUrl = (url?: string) => {
        if (url) {
          this.handleOAuthCallbackUrl(url);
        }
      };

      const appPlugin: CapAppPlugin | undefined =
        cap.Plugins?.App ||
        (typeof cap.registerPlugin === 'function' ? cap.registerPlugin('App') : undefined);

      if (appPlugin?.addListener) {
        appPlugin.addListener('appUrlOpen', (data) => onIncomingUrl(data?.url));
      } else if (typeof cap.addListener === 'function') {
        cap.addListener('App', 'appUrlOpen', (data) => onIncomingUrl(data?.url));
      }

      if (appPlugin?.getLaunchUrl) {
        void appPlugin
          .getLaunchUrl()
          .then((launch) => onIncomingUrl(launch?.url))
          .catch(() => {});
      } else if (typeof cap.nativePromise === 'function') {
        void cap
          .nativePromise('App', 'getLaunchUrl', {})
          .then((launch) => onIncomingUrl(launch?.url))
          .catch(() => {});
      }
    } catch {
      // ignore if App plugin is unavailable
    }
  }

  /** Parse an OAuth callback URL (deep link or browser hash/query) and establish the session. */
  public handleOAuthCallbackUrl(rawUrl: string): boolean {
    const queryIdx = rawUrl.indexOf('?');
    if (queryIdx !== -1) {
      const afterQuery = rawUrl.slice(queryIdx + 1).split('#')[0];
      if (this.processOAuthHash(afterQuery)) return true;
    }
    const hashIdx = rawUrl.indexOf('#');
    if (hashIdx !== -1) {
      if (this.processOAuthHash(rawUrl.slice(hashIdx + 1))) return true;
    }
    return false;
  }

  private handleOAuthHashCallback(): void {
    if (typeof window === 'undefined' || !window.location.hash) return;
    const hash = window.location.hash.replace(/^#/, '');

    // If the live HTTPS PWA received an OAuth callback initiated by the Android APK,
    // render a one-tap return button and trigger the custom-scheme redirect back into the APK
    // using query parameters (?...) so Android Intent URIs preserve the token reliably.
    const params = new URLSearchParams(hash);
    const state = params.get('state') || '';
    if (params.get('access_token') && state.endsWith('_apk') && !isNativeCapacitor()) {
      const scheme = this.config.apkCustomScheme || DEFAULT_APK_SCHEME;
      const deepLink = `${scheme}://oauth/callback?${hash}`;
      mountApkReturnOverlay(deepLink);
      window.location.href = deepLink;
      return;
    }

    if (this.processOAuthHash(hash)) {
      try {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      } catch {
        // ignore
      }
    }
  }

  private processOAuthHash(hash: string): boolean {
    const params = new URLSearchParams(hash);
    const accessToken = params.get('access_token');
    const state = params.get('state') || '';
    const expiresIn = Number(params.get('expires_in') || '3600');

    if (!accessToken || !state.startsWith('sutra_oauth_')) return false;

    // Deduplicate when appUrlOpen and getLaunchUrl both deliver the same OAuth callback
    if (this.session?.accessToken === accessToken) {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('yantra:auth-updated', { detail: this.session }));
      }
      return true;
    }

    const provider: AuthProvider = state.includes('microsoft') ? 'microsoft' : 'google';
    const expiresAt = Date.now() + expiresIn * 1000;

    this.session = {
      id: `${provider}_${Date.now()}`,
      email: provider === 'google' ? 'Google Account' : 'Microsoft Account',
      name: provider === 'google' ? 'Google User' : 'Microsoft User',
      provider,
      accessToken,
      expiresAt,
      isAdmin: false,
    };
    this.setDefaultStorageProvider(provider === 'google' ? 'google-drive' : 'onedrive');
    this.persistSession();

    void this.hydrateProfile(provider, accessToken);
    return true;
  }

  private async hydrateProfile(provider: AuthProvider, accessToken: string): Promise<void> {
    try {
      if (provider === 'google') {
        const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (res.ok && this.session) {
          const info = (await res.json()) as {
            sub?: string;
            email?: string;
            name?: string;
            picture?: string;
          };
          this.session = {
            ...this.session,
            id: info.sub || this.session.id,
            email: info.email || this.session.email,
            name: info.name || info.email || this.session.name,
            picture: info.picture || this.session.picture,
            isAdmin: Boolean(info.email && this.config.adminEmails?.includes(info.email)),
          };
          this.persistSession();
        }
      } else if (provider === 'microsoft') {
        const res = await fetch('https://graph.microsoft.com/v1.0/me', {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (res.ok && this.session) {
          const info = (await res.json()) as {
            id?: string;
            mail?: string;
            userPrincipalName?: string;
            displayName?: string;
          };
          const email = info.mail || info.userPrincipalName || this.session.email;
          this.session = {
            ...this.session,
            id: info.id || this.session.id,
            email,
            name: info.displayName || email,
            isAdmin: Boolean(email && this.config.adminEmails?.includes(email)),
          };
          this.persistSession();
        }
      }
    } catch {
      // keep token session even if profile lookup fails
    }
  }

  public getSession(): SessionWithPicture | null {
    if (this.session?.expiresAt && this.session.expiresAt <= Date.now()) {
      this.session = null;
      this.persistSession();
    }
    return this.session;
  }

  public isUnlocked(): boolean {
    return this.getSession() !== null;
  }

  public getCloudAccessToken(
    provider?: StorageProvider | 'google' | 'microsoft'
  ): string | undefined {
    const s = this.getSession();
    if (!s || !s.accessToken) return undefined;
    if ((provider === 'google-drive' || provider === 'google') && s.provider !== 'google') {
      return undefined;
    }
    if ((provider === 'onedrive' || provider === 'microsoft') && s.provider !== 'microsoft') {
      return undefined;
    }
    return s.accessToken;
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

  public async encryptJson(data: unknown, passphrase = 'local-session'): Promise<EncryptedPayload> {
    return encryptEnvelope(data, passphrase, 'yantra-vault');
  }

  public async decryptJson<T = unknown>(
    payload: EncryptedPayload,
    passphrase = 'local-session'
  ): Promise<T> {
    return decryptEnvelope<T>(payload, passphrase);
  }

  private launchOAuthUrl(authUrl: string): void {
    if (isNativeCapacitor()) {
      window.open(authUrl, '_system');
      return;
    }
    window.location.assign(authUrl);
  }

  public async signIn(provider: AuthProvider): Promise<UserSession> {
    if (provider === 'local' || provider === 'apple') {
      const label = provider === 'apple' ? 'Apple / On-Device' : 'Local Device';
      this.session = {
        id: `${provider}_device`,
        email: provider === 'apple' ? 'apple@icloud.local' : 'local@device',
        name: label,
        provider,
        isAdmin: false,
      };
      this.setDefaultStorageProvider('local');
      this.persistSession();
      return this.session;
    }

    const native = isNativeCapacitor();
    const redirectUri = native
      ? this.config.apkBridgeRedirectUri || DEFAULT_APK_BRIDGE_URI
      : this.config.redirectUri ||
        (typeof window !== 'undefined' ? window.location.origin + window.location.pathname : '');

    if (provider === 'google') {
      if (!this.config.googleClientId) {
        throw new Error(
          'Google Client ID is not configured. Open Advanced OAuth Settings below to enter your Google Client ID.'
        );
      }
      const scopes = [
        'openid',
        'email',
        'profile',
        'https://www.googleapis.com/auth/drive.file',
      ].join(' ');
      const state = native ? 'sutra_oauth_google_apk' : 'sutra_oauth_google';
      const authUrl =
        `https://accounts.google.com/o/oauth2/v2/auth` +
        `?client_id=${encodeURIComponent(this.config.googleClientId)}` +
        `&redirect_uri=${encodeURIComponent(redirectUri)}` +
        `&response_type=token` +
        `&scope=${encodeURIComponent(scopes)}` +
        `&include_granted_scopes=true` +
        `&prompt=select_account` +
        `&state=${state}`;
      this.launchOAuthUrl(authUrl);
      return new Promise(() => {});
    }

    if (provider === 'microsoft') {
      if (!this.config.microsoftClientId) {
        throw new Error(
          'Microsoft Client ID is not configured. Open Advanced OAuth Settings below to enter your Microsoft Client ID.'
        );
      }
      const scopes = ['openid', 'profile', 'email', 'User.Read', 'Files.ReadWrite'].join(' ');
      const state = native ? 'sutra_oauth_microsoft_apk' : 'sutra_oauth_microsoft';
      const authUrl =
        `https://login.microsoftonline.com/common/oauth2/v2.0/authorize` +
        `?client_id=${encodeURIComponent(this.config.microsoftClientId)}` +
        `&redirect_uri=${encodeURIComponent(redirectUri)}` +
        `&response_type=token` +
        `&scope=${encodeURIComponent(scopes)}` +
        `&prompt=select_account` +
        `&state=${state}`;
      this.launchOAuthUrl(authUrl);
      return new Promise(() => {});
    }

    throw new Error(`Unsupported auth provider: ${provider}`);
  }

  public signOut(): void {
    this.session = null;
    this.persistSession();
  }
}
