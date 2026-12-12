import type { AnvayaOriginConfig, AuthProviderId } from '../contracts/anvaya-contracts';

export interface ResolvedOAuthEndpoints {
  isCapacitorNative: boolean;
  javascriptOrigin: string;
  redirectUri: string;
  postLogoutRedirectUri: string;
}

function normalizeBasePath(basePath: string): string {
  let clean = basePath.trim();
  if (!clean.startsWith('/')) clean = `/${clean}`;
  if (!clean.endsWith('/')) clean = `${clean}/`;
  return clean;
}

export function detectCapacitorNative(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } };
  return Boolean(win.Capacitor && typeof win.Capacitor.isNativePlatform === 'function' && win.Capacitor.isNativePlatform());
}

/**
 * Resolves exact OAuth origins & redirect URIs without trailing-slash drift or origin_mismatch.
 * Works uniformly across GitHub Pages, localhost dev, and Capacitor iPadOS/Android shells.
 */
export function resolveOAuthEndpoints(
  config: AnvayaOriginConfig,
  provider: AuthProviderId
): ResolvedOAuthEndpoints {
  const isNative = detectCapacitorNative();
  const basePath = normalizeBasePath(config.basePath || '/');

  if (isNative && config.capacitorScheme) {
    const scheme = config.capacitorScheme.replace(/:\/\/$/, '');
    const callback = `${scheme}://auth/${provider}/callback`;
    return {
      isCapacitorNative: true,
      javascriptOrigin: `${scheme}://localhost`,
      redirectUri: callback,
      postLogoutRedirectUri: `${scheme}://auth/logout`,
    };
  }

  const origin =
    config.webOriginOverride ||
    (typeof window !== 'undefined' ? window.location.origin : 'https://project-sutra.github.io');

  // GitHub Pages SPA-safe redirect: land on the app root with basePath preserved
  const appRoot = `${origin.replace(/\/$/, '')}${basePath}`;

  return {
    isCapacitorNative: false,
    javascriptOrigin: origin.replace(/\/$/, ''),
    redirectUri: appRoot,
    postLogoutRedirectUri: appRoot,
  };
}
