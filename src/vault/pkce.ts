import type { YantraResult } from '../types/envelope';
import type { VaultAuthConfig, VaultToken } from './types';

function base64UrlEncode(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function generateCodeVerifier(length = 64): string {
  const array = new Uint8Array(length);
  crypto.getRandomValues(array);
  return base64UrlEncode(array.buffer).slice(0, length);
}

export async function generateCodeChallenge(verifier: string): Promise<string> {
  const data = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return base64UrlEncode(digest);
}

function getEndpoints(config: VaultAuthConfig) {
  if (config.provider === 'google-drive') {
    return {
      authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenUrl: 'https://oauth2.googleapis.com/token',
    };
  }
  const tenant = config.tenantId ?? 'common';
  return {
    authorizeUrl: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`,
    tokenUrl: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
  };
}

/**
 * Builds the OAuth PKCE authorization URL.
 * Store the returned `codeVerifier` and `state` in sessionStorage before redirecting.
 */
export async function buildAuthUrl(config: VaultAuthConfig): Promise<{
  url: string;
  codeVerifier: string;
  state: string;
}> {
  const { authorizeUrl } = getEndpoints(config);
  const codeVerifier = generateCodeVerifier();
  const codeChallenge = await generateCodeChallenge(codeVerifier);
  const state = generateCodeVerifier(24);

  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: 'code',
    scope: config.scopes.join(' '),
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    state,
  });

  if (config.provider === 'google-drive') {
    params.set('access_type', 'offline');
    params.set('prompt', 'consent');
  }

  return {
    url: `${authorizeUrl}?${params.toString()}`,
    codeVerifier,
    state,
  };
}

/**
 * Exchanges an authorization code for a VaultToken.
 */
export async function exchangeCodeForToken(
  config: VaultAuthConfig,
  code: string,
  codeVerifier: string
): Promise<YantraResult<VaultToken>> {
  const { tokenUrl } = getEndpoints(config);
  const body = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    grant_type: 'authorization_code',
    code,
    code_verifier: codeVerifier,
  });

  try {
    const res = await fetch(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const json = await res.json();
    if (!res.ok) {
      return {
        ok: false,
        error: {
          code: 'OAUTH_EXCHANGE_FAILED',
          message: json.error_description || json.error || `HTTP ${res.status}`,
          cause: json,
        },
      };
    }

    return {
      ok: true,
      data: {
        accessToken: json.access_token,
        refreshToken: json.refresh_token,
        expiresAt: Date.now() + (Number(json.expires_in) || 3600) * 1000,
        tokenType: json.token_type || 'Bearer',
        scope: json.scope,
      },
    };
  } catch (cause) {
    return {
      ok: false,
      error: { code: 'OAUTH_NETWORK_ERROR', message: 'Failed to reach OAuth token endpoint.', cause },
    };
  }
}

/**
 * Refreshes an expired access token using a refresh token.
 */
export async function refreshAccessToken(
  config: VaultAuthConfig,
  refreshToken: string
): Promise<YantraResult<VaultToken>> {
  const { tokenUrl } = getEndpoints(config);
  const body = new URLSearchParams({
    client_id: config.clientId,
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  });

  try {
    const res = await fetch(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const json = await res.json();
    if (!res.ok) {
      return {
        ok: false,
        error: {
          code: 'OAUTH_REFRESH_FAILED',
          message: json.error_description || json.error || `HTTP ${res.status}`,
          cause: json,
        },
      };
    }

    return {
      ok: true,
      data: {
        accessToken: json.access_token,
        refreshToken: json.refresh_token ?? refreshToken,
        expiresAt: Date.now() + (Number(json.expires_in) || 3600) * 1000,
        tokenType: json.token_type || 'Bearer',
        scope: json.scope,
      },
    };
  } catch (cause) {
    return {
      ok: false,
      error: { code: 'OAUTH_NETWORK_ERROR', message: 'Failed to refresh OAuth token.', cause },
    };
  }
}
