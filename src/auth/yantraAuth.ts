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
      [
        'position:fixed',
        'inset:0',
        'z-index:2147483647',
        'background:#EFECE4',
        'color:#1C1E21',
        'display:flex',
        'align-items:center',
        'justify-content:center',
        'padding:24px',
        'font-family:"EB Garamond",Georgia,serif',
      ].join(';')
    );
    overlay.innerHTML = `
      <div style="max-width:420px;width:100%;background:#FAF8F3;border:1px solid rgba(92,64,51,0.24);border-radius:12px;padding:28px 24px;text-align:center;box-shadow:0 4px 18px rgba(28,30,33,0.08);">
        <div style="font-family:'Space Mono',monospace;font-size:10px;letter-spacing:0.12em;color:#5C4033;margin-bottom:8px;">SIGN-IN COMPLETE</div>
        <h2 style="margin:0 0 10px;font-size:26px;font-weight:700;color:#1C1E21;">Return to Saar</h2>
        <p style="margin:0 0 22px;font-size:15px;color:#5C4033;line-height:1.5;">
          Tap below to hand your authenticated session back to the Saar app.
        </p>
        <a href="${deepLink}" style="display:inline-block;width:100%;box-sizing:border-box;padding:13px 18px;border-radius:8px;background:linear-gradient(180deg,#E87A36 0%,#D8522B 100%);color:#FAF8F3;text-decoration:none;font-size:16px;font-weight:700;border:1px solid #B8411E;">
          Open Saar App
        </a>
      </div>
    `;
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
        if (url && this.handleOAuthCallbackUrl(url)) {
          window.dispatchEvent(new CustomEvent('yantra:auth-updated', { detail: this.session }));
        }
      };

      const appPlugin: CapAppPlugin | undefined =
        cap.Plugins?.App || (typeof cap.registerPlugin === 'function' ? cap.registerPlugin('App') : undefined);

      if (appPlugin?.addListener) {
        appPlugin.addListener('appUrlOpen', (data) => onIncomingUrl(data?.url));
      } else if (typeof cap.addListener === 'function') {
        cap.addListener('App', 'appUrlOpen', (data) => onIncomingUrl(data?.url));
      }

      if (appPlugin?.getLaunchUrl) {
        void appPlugin.getLaunchUrl().then((launch) => onIncomingUrl(launch?.url)).catch(() => {});
      } else if (typeof cap.nativePromise === 'function') {
        void cap.nativePromise('App', 'getLaunchUrl', {}).then((launch) => onIncomingUrl(launch?.url)).catch(() => {});
      }
    } catch {
      // ignore if App plugin is unavailable
    }
  }

  /** Parse an OAuth callback URL (deep link or browser hash) and establish the session. */
  public handleOAuthCallbackUrl(rawUrl: string): boolean {
    const hashIdx = rawUrl.indexOf('#');
    if (hashIdx !== -1) {
      if (this.processOAuthHash(rawUrl.slice(hashIdx + 1))) return true;
    }
    const queryIdx = rawUrl.indexOf('?');
    if (queryIdx !== -1) {
      if (this.processOAuthHash(rawUrl.slice(queryIdx + 1))) return true;
    }
    return false;
  }

  private handleOAuthHashCallback(): void {
    if (typeof window === 'undefined' || !window.location.hash) return;
    const hash = window.location.hash.replace(/^#/, '');

    // If the live HTTPS PWA received an OAuth callback initiated by the Android APK,
    // bounce the token hash back into the APK AND render a one-tap fallback button
    // in case Android Chrome blocks automatic custom-scheme redirects.
    const params = new URLSearchParams(hash);
    const state = params.get('state') || '';
    if (params.get('access_token') && state.endsWith('_apk') && !isNativeCapacitor()) {
      const scheme = this.config.apkCustomScheme || DEFAULT_APK_SCHEME;
      const deepLink = `${scheme}://oauth/callback#${hash}`;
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