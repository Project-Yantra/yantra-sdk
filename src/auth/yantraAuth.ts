import { AuthProvider, EncryptedPayload, StorageProvider, UserSession } from '../types.js';
import { decryptEnvelope, encryptEnvelope } from '../vault/CryptoEngine.js';

export type { EncryptedPayload } from '../types.js';

export interface YantraAuthConfig {
  googleClientId?: string;
  microsoftClientId?: string;
  remoteConfigUrl?: string;
  redirectUri?: string;
  /** Live HTTPS PWA URL used as the OAuth redirect bridge when running inside a Capacitor APK */
  apkBridgeRedirectUri?: string;
  /** Custom URL scheme registered in AndroidManifest.xml (default: 'saar') */
  apkCustomScheme?: string;
  adminEmails?: string[];
}

type SessionWithPicture = UserSession & { picture?: string };

interface CapBrowserPlugin {
  open?: (opts: { url: string; presentationStyle?: 'fullscreen' | 'popover' }) => Promise<void>;
  close?: () => Promise<void>;
}

interface CapAppPlugin {
  addListener?: (event: string, cb: (data: { url?: string }) => void) => void;
  getLaunchUrl?: () => Promise<{ url?: string } | null>;
}

interface CapGlobal {
  isNativePlatform?: () => boolean;
  Plugins?: { App?: CapAppPlugin; Browser?: CapBrowserPlugin };
  registerPlugin?: <T = unknown>(name: string) => T;
  addListener?: (
    pluginName: string,
    eventName: string,
    cb: (data: { url?: string }) => void
  ) => void;
  nativePromise?: <T = unknown>(
    pluginName: string,
    methodName: string,
    options?: Record<string, unknown>
  ) => Promise<T>;
}

const SESSION_STORAGE_KEY = 'sutra_auth_session_v2';
const OAUTH_CONFIG_KEY = 'sutra_oauth_client_config_v2';
const DEFAULT_STORAGE_KEY = 'sutra_default_storage_v2';
const DEFAULT_APK_BRIDGE_URI = 'https://project-vayga.github.io/Ekam/';
const DEFAULT_APK_SCHEME = 'saar';
const DEFAULT_REMOTE_OAUTH_URL = 'https://project-yantra.github.io/yantra-sdk/oauth-config.json';
const MS_TOKEN_ENDPOINT = 'https://login.microsoftonline.com/common/oauth2/v2.0/token';
const MS_SCOPES = ['openid', 'profile', 'email', 'offline_access', 'User.Read', 'Files.ReadWrite'];

function readViteEnv(key: string): string {
  try {
    const meta = import.meta as unknown as { env?: Record<string, string | undefined> };
    return meta.env?.[key]?.trim() || '';
  } catch {
    return '';
  }
}

function getCapGlobal(): CapGlobal | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { Capacitor?: CapGlobal }).Capacitor;
}

function isNativeCapacitor(): boolean {
  return Boolean(getCapGlobal()?.isNativePlatform?.());
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function generatePkcePair(): Promise<{ verifier: string; challenge: string }> {
  const randomBytes = new Uint8Array(32);
  crypto.getRandomValues(randomBytes);
  const verifier = base64UrlEncode(randomBytes);
  const encoded = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  const challenge = base64UrlEncode(new Uint8Array(digest));
  return { verifier, challenge };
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
    copy.textContent = 'Returning you to the Saar app. Tap below if it does not switch automatically.';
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


export interface RemoteOAuthConfigResponse {
  googleClientId?: string;
  microsoftClientId?: string;
  redirectUri?: string;
  apkBridgeRedirectUri?: string;
  apkCustomScheme?: string;
}

const REMOTE_OAUTH_CACHE_KEY = 'yantra_remote_oauth_config_v1';

export async function loadRemoteOAuthConfig(
  configUrl: string,
  authInstance?: YantraAuth
): Promise<RemoteOAuthConfigResponse | null> {
  if (!configUrl || typeof fetch === 'undefined') return null;
  try {
    const res = await fetch(configUrl, { cache: 'no-store' });
    if (!res.ok) return null;
    const data = (await res.json()) as RemoteOAuthConfigResponse;
    if (data && typeof data === 'object') {
      try {
        localStorage.setItem(REMOTE_OAUTH_CACHE_KEY, JSON.stringify(data));
      } catch {
        // ignore storage quota
      }
      if (authInstance && (data.googleClientId || data.microsoftClientId)) {
        authInstance.setOAuthConfig({
          googleClientId: data.googleClientId,
          microsoftClientId: data.microsoftClientId,
        });
      }
      return data;
    }
  } catch {
    try {
      const cached = localStorage.getItem(REMOTE_OAUTH_CACHE_KEY);
      if (cached) {
        const parsed = JSON.parse(cached) as RemoteOAuthConfigResponse;
        if (authInstance && (parsed.googleClientId || parsed.microsoftClientId)) {
          authInstance.setOAuthConfig({
            googleClientId: parsed.googleClientId,
            microsoftClientId: parsed.microsoftClientId,
          });
        }
        return parsed;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

export class YantraAuth {
  private session: SessionWithPicture | null = null;
  private config: YantraAuthConfig;
  private defaultStorage: StorageProvider = 'local';
  private refreshInFlight: Promise<string | undefined> | null = null;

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
      remoteConfigUrl: config.remoteConfigUrl || DEFAULT_REMOTE_OAUTH_URL,
      apkCustomScheme: config.apkCustomScheme || DEFAULT_APK_SCHEME,
      adminEmails: config.adminEmails || [],
    };
    try {
      const cachedRemote = localStorage.getItem(REMOTE_OAUTH_CACHE_KEY);
      if (cachedRemote) {
        const parsed = JSON.parse(cachedRemote) as RemoteOAuthConfigResponse;
        if (!this.config.googleClientId && parsed.googleClientId) {
          this.config.googleClientId = parsed.googleClientId.trim();
        }
        if (!this.config.microsoftClientId && parsed.microsoftClientId) {
          this.config.microsoftClientId = parsed.microsoftClientId.trim();
        }
      }
    } catch {
      // ignore
    }
    this.restoreSession();
    void this.handleBrowserOAuthCallback();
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
        // Keep Microsoft session if refreshToken is present even if accessToken expired
        if (!parsed.expiresAt || parsed.expiresAt > Date.now() || parsed.refreshToken) {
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

  private emitAuthError(message: string): void {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('yantra:auth-error', { detail: message }));
    }
  }

  private getBrowserPlugin(): CapBrowserPlugin | undefined {
    const cap = getCapGlobal();
    if (!cap) return undefined;
    return (
      cap.Plugins?.Browser ||
      (typeof cap.registerPlugin === 'function'
        ? cap.registerPlugin<CapBrowserPlugin>('Browser')
        : undefined)
    );
  }

  private closeNativeBrowser(): void {
    if (!isNativeCapacitor()) return;
    const browser = this.getBrowserPlugin();
    if (!browser?.close) return;
    // Brief delay lets Android finish resuming MainActivity after the custom-scheme intent
    window.setTimeout(() => {
      void browser.close?.().catch(() => {});
    }, 150);
  }

  private registerCapacitorDeepLinkListener(): void {
    if (!isNativeCapacitor() || typeof window === 'undefined') return;
    try {
      const cap = getCapGlobal();
      if (!cap) return;

      const onIncomingUrl = (url?: string) => {
        if (url) {
          this.handleOAuthCallbackUrl(url);
        }
      };

      const appPlugin: CapAppPlugin | undefined =
        cap.Plugins?.App ||
        (typeof cap.registerPlugin === 'function' ? cap.registerPlugin<CapAppPlugin>('App') : undefined);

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
          .nativePromise<{ url?: string } | null>('App', 'getLaunchUrl', {})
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
      if (this.processOAuthParams(afterQuery)) {
        this.closeNativeBrowser();
        return true;
      }
    }
    const hashIdx = rawUrl.indexOf('#');
    if (hashIdx !== -1) {
      if (this.processOAuthParams(rawUrl.slice(hashIdx + 1))) {
        this.closeNativeBrowser();
        return true;
      }
    }
    return false;
  }

  private async exchangeMicrosoftPkceCode(
    code: string,
    codeVerifier: string,
    redirectUri: string
  ): Promise<{ accessToken: string; expiresIn: number; refreshToken?: string }> {
    const clientId = this.config.microsoftClientId || readViteEnv('VITE_MICROSOFT_CLIENT_ID');
    if (!clientId) {
      throw new Error('Microsoft Client ID is missing for PKCE token exchange.');
    }
    const body = new URLSearchParams({
      client_id: clientId,
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      code_verifier: codeVerifier,
      scope: MS_SCOPES.join(' '),
    });
    const res = await fetch(MS_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const data = (await res.json()) as {
      access_token?: string;
      expires_in?: number;
      refresh_token?: string;
      error?: string;
      error_description?: string;
    };
    if (!res.ok || !data.access_token) {
      throw new Error(data.error_description || data.error || 'Microsoft token exchange failed.');
    }
    return {
      accessToken: data.access_token,
      expiresIn: Number(data.expires_in || 3600),
      refreshToken: data.refresh_token,
    };
  }

  private async handleBrowserOAuthCallback(): Promise<void> {
    if (typeof window === 'undefined') return;

    const searchStr = window.location.search.replace(/^\?/, '');
    const hashStr = window.location.hash.replace(/^#/, '');
    const searchParams = new URLSearchParams(searchStr);
    const hashParams = new URLSearchParams(hashStr);

    // 1. Handle Microsoft Authorization Code + PKCE callback (?code=...&state=sutra_oauth_microsoft...)
    const authCode = searchParams.get('code');
    const codeState = searchParams.get('state') || '';
    if (authCode && codeState.startsWith('sutra_oauth_microsoft')) {
      const [baseState, verifier = ''] = codeState.split('.');
      const isApkBridge = baseState.endsWith('_apk') && !isNativeCapacitor();
      const redirectUri =
        this.config.redirectUri || window.location.origin + window.location.pathname;
      try {
        const tokens = await this.exchangeMicrosoftPkceCode(authCode, verifier, redirectUri);
        const callbackQuery = new URLSearchParams({
          access_token: tokens.accessToken,
          expires_in: String(tokens.expiresIn),
          state: baseState,
          ...(tokens.refreshToken ? { refresh_token: tokens.refreshToken } : {}),
        }).toString();

        if (isApkBridge) {
          const scheme = this.config.apkCustomScheme || DEFAULT_APK_SCHEME;
          const deepLink = `${scheme}://oauth/callback?${callbackQuery}`;
          mountApkReturnOverlay(deepLink);
          window.location.href = deepLink;
          return;
        }

        if (this.processOAuthParams(callbackQuery)) {
          try {
            window.history.replaceState(null, '', window.location.pathname);
          } catch {
            // ignore
          }
        }
      } catch (err) {
        const msg = (err as Error).message || 'Microsoft sign-in failed.';
        if (isApkBridge) {
          const scheme = this.config.apkCustomScheme || DEFAULT_APK_SCHEME;
          const deepLink = `${scheme}://oauth/callback?error=${encodeURIComponent(msg)}&state=${encodeURIComponent(baseState)}`;
          mountApkReturnOverlay(deepLink);
          window.location.href = deepLink;
          return;
        }
        this.emitAuthError(msg);
      }
      return;
    }

    // 2. Handle OAuth error returned in query or hash
    const oauthErr = searchParams.get('error') || hashParams.get('error');
    const errState = searchParams.get('state') || hashParams.get('state') || '';
    if (oauthErr && errState.startsWith('sutra_oauth_')) {
      const errDesc =
        searchParams.get('error_description') || hashParams.get('error_description') || oauthErr;
      if (errState.endsWith('_apk') && !isNativeCapacitor()) {
        const scheme = this.config.apkCustomScheme || DEFAULT_APK_SCHEME;
        const deepLink = `${scheme}://oauth/callback?error=${encodeURIComponent(errDesc)}&state=${encodeURIComponent(errState)}`;
        mountApkReturnOverlay(deepLink);
        window.location.href = deepLink;
        return;
      }
      this.emitAuthError(errDesc);
      return;
    }

    // 3. Handle Google implicit token callback (#access_token=...&state=sutra_oauth_google...)
    if (!hashStr) return;
    const state = hashParams.get('state') || '';
    if (hashParams.get('access_token') && state.endsWith('_apk') && !isNativeCapacitor()) {
      const scheme = this.config.apkCustomScheme || DEFAULT_APK_SCHEME;
      const deepLink = `${scheme}://oauth/callback?${hashStr}`;
      mountApkReturnOverlay(deepLink);
      window.location.href = deepLink;
      return;
    }

    if (this.processOAuthParams(hashStr)) {
      try {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      } catch {
        // ignore
      }
    }
  }

  private processOAuthParams(rawParams: string): boolean {
    const params = new URLSearchParams(rawParams);
    const state = params.get('state') || '';
    if (!state.startsWith('sutra_oauth_')) return false;

    const err = params.get('error');
    if (err) {
      this.emitAuthError(params.get('error_description') || err);
      return true; // Return true so native browser still closes cleanly
    }

    const accessToken = params.get('access_token');
    const refreshToken = params.get('refresh_token') || undefined;
    const expiresIn = Number(params.get('expires_in') || '3600');

    if (!accessToken) return false;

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
      refreshToken,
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

  public async refreshMicrosoftAccessToken(): Promise<string | undefined> {
    if (!this.session || this.session.provider !== 'microsoft' || !this.session.refreshToken) {
      return undefined;
    }
    if (this.refreshInFlight) return this.refreshInFlight;

    this.refreshInFlight = (async () => {
      try {
        const clientId = this.config.microsoftClientId || readViteEnv('VITE_MICROSOFT_CLIENT_ID');
        if (!clientId || !this.session?.refreshToken) return undefined;

        const body = new URLSearchParams({
          client_id: clientId,
          grant_type: 'refresh_token',
          refresh_token: this.session.refreshToken,
          scope: MS_SCOPES.join(' '),
        });
        const res = await fetch(MS_TOKEN_ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: body.toString(),
        });
        if (!res.ok) return undefined;
        const data = (await res.json()) as {
          access_token?: string;
          expires_in?: number;
          refresh_token?: string;
        };
        if (!data.access_token || !this.session) return undefined;

        this.session = {
          ...this.session,
          accessToken: data.access_token,
          refreshToken: data.refresh_token || this.session.refreshToken,
          expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000,
        };
        this.persistSession();
        return this.session.accessToken;
      } catch {
        return undefined;
      } finally {
        this.refreshInFlight = null;
      }
    })();

    return this.refreshInFlight;
  }

  public getSession(): SessionWithPicture | null {
    if (this.session?.expiresAt && this.session.expiresAt <= Date.now()) {
      if (this.session.provider === 'microsoft' && this.session.refreshToken) {
        void this.refreshMicrosoftAccessToken();
        return this.session;
      }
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
    if (
      s.provider === 'microsoft' &&
      s.refreshToken &&
      s.expiresAt &&
      s.expiresAt - Date.now() < 60_000
    ) {
      void this.refreshMicrosoftAccessToken();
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
      const browser = this.getBrowserPlugin();
      if (browser?.open) {
        void browser.open({ url: authUrl, presentationStyle: 'popover' }).catch(() => {
          window.open(authUrl, '_system');
        });
        return;
      }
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
      if (!this.config.googleClientId && this.config.remoteConfigUrl) {
        await loadRemoteOAuthConfig(this.config.remoteConfigUrl, this);
      }
      if (!this.config.googleClientId) {
        throw new Error(
          'Google Client ID is not configured. Ensure docs/oauth-config.json has your googleClientId and is live on GitHub Pages.'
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
      if (!this.config.microsoftClientId && this.config.remoteConfigUrl) {
        await loadRemoteOAuthConfig(this.config.remoteConfigUrl, this);
      }
      if (!this.config.microsoftClientId) {
        throw new Error(
          'Microsoft Client ID is not configured. Ensure docs/oauth-config.json has your microsoftClientId and is live on GitHub Pages.'
        );
      }
      const { verifier, challenge } = await generatePkcePair();
      const baseState = native ? 'sutra_oauth_microsoft_apk' : 'sutra_oauth_microsoft';
      const state = `${baseState}.${verifier}`;
      const authUrl =
        `https://login.microsoftonline.com/common/oauth2/v2.0/authorize` +
        `?client_id=${encodeURIComponent(this.config.microsoftClientId)}` +
        `&redirect_uri=${encodeURIComponent(redirectUri)}` +
        `&response_type=code` +
        `&response_mode=query` +
        `&code_challenge=${encodeURIComponent(challenge)}` +
        `&code_challenge_method=S256` +
        `&scope=${encodeURIComponent(MS_SCOPES.join(' '))}` +
        `&prompt=select_account` +
        `&state=${encodeURIComponent(state)}`;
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
