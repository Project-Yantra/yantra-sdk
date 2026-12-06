import React, { useState } from 'react';
import { YantraAuth } from '../auth/yantraAuth.js';
import { AuthProvider } from '../types.js';

export interface AuthGatePanelProps {
  auth: YantraAuth;
  appTitle?: string;
  appSubtitle?: string;
  onAuthenticated: () => void;
  onContinueOffline: () => void;
}

const GoogleLogo = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
    <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.55-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65z" />
    <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.44 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.29v3.1A12 12 0 0 0 12 24z" />
    <path fill="#FBBC05" d="M5.29 14.29A7.2 7.2 0 0 1 4.91 12c0-.8.14-1.57.38-2.29V6.61H1.29A12 12 0 0 0 0 12c0 1.94.46 3.77 1.29 5.39l4-3.1z" />
    <path fill="#EA4335" d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.61l4 3.1C6.23 6.86 8.88 4.75 12 4.75z" />
  </svg>
);

const MicrosoftLogo = () => (
  <svg width="18" height="18" viewBox="0 0 23 23" aria-hidden="true">
    <rect x="1" y="1" width="10" height="10" fill="#F25022" />
    <rect x="12" y="1" width="10" height="10" fill="#7FBA00" />
    <rect x="1" y="12" width="10" height="10" fill="#00A4EF" />
    <rect x="12" y="12" width="10" height="10" fill="#FFB900" />
  </svg>
);

const AppleLogo = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M16.36 1.43c0 1.14-.49 2.2-1.29 3-.83.86-2.19 1.52-3.32 1.43-.14-1.1.41-2.27 1.2-3.04.84-.84 2.27-1.45 3.41-1.39zm4.31 15.22c-.43.99-.64 1.43-1.19 2.3-.77 1.21-1.86 2.72-3.2 2.74-1.2.02-1.51-.78-3.14-.77-1.63.01-1.97.79-3.17.77-1.34-.02-2.37-1.38-3.14-2.59-2.16-3.39-2.39-7.37-1.05-9.48.95-1.49 2.45-2.37 3.86-2.37 1.44 0 2.34.79 3.53.79 1.15 0 1.85-.79 3.51-.79 1.26 0 2.59.69 3.54 1.88-3.11 1.7-2.6 6.14.55 7.52z" />
  </svg>
);

export const AuthGatePanel: React.FC<AuthGatePanelProps> = ({
  auth,
  appTitle = 'Saar',
  appSubtitle = 'SHRUTI · SMARAN · MANNAN',
  onAuthenticated,
  onContinueOffline,
}) => {
  const oauthCfg = auth.getOAuthConfig();
  const [googleClientId, setGoogleClientId] = useState(oauthCfg.googleClientId);
  const [microsoftClientId, setMicrosoftClientId] = useState(oauthCfg.microsoftClientId);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [error, setError] = useState('');

  const handleSignIn = async (provider: AuthProvider) => {
    setError('');
    try {
      auth.setOAuthConfig({ googleClientId, microsoftClientId });
      await auth.signIn(provider);
      onAuthenticated();
    } catch (err) {
      setError((err as Error).message);
      if (provider === 'google' || provider === 'microsoft') {
        setShowAdvanced(true);
      }
    }
  };

  const cardBtnStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: '14px',
    width: '100%',
    padding: '13px 16px',
    background: '#FAF7F0',
    border: '1px solid #C8BFB2',
    borderRadius: '8px',
    cursor: 'pointer',
    textAlign: 'left',
    color: '#2B2622',
    transition: 'border-color 0.15s ease',
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        background: '#F3EFE6',
        color: '#2B2622',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '20px',
        fontFamily: 'system-ui, -apple-system, sans-serif',
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: '460px',
          background: '#FBF8F1',
          border: '1px solid #D6CFC4',
          borderRadius: '12px',
          padding: '26px 24px',
          boxShadow: '0 2px 12px rgba(43, 38, 34, 0.05)',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            borderBottom: '1px solid #E5DED2',
            paddingBottom: '14px',
            marginBottom: '20px',
          }}
        >
          <div>
            <h1
              style={{
                margin: 0,
                fontFamily: 'Garamond, "EB Garamond", Georgia, serif',
                fontSize: '28px',
                fontWeight: 600,
                letterSpacing: '0.01em',
              }}
            >
              {appTitle}
            </h1>
            <div
              style={{
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                fontSize: '10px',
                letterSpacing: '0.12em',
                color: '#7A7065',
                marginTop: '2px',
              }}
            >
              {appSubtitle}
            </div>
          </div>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              fontFamily: 'ui-monospace, monospace',
              fontSize: '11px',
              color: '#7A7065',
            }}
          >
            <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#B85D3B' }} />
            <span style={{ width: 8, height: 8, borderRadius: '50%', border: '1px solid #B5ACA0' }} />
            <span>1 / 2</span>
          </div>
        </div>

        <h2
          style={{
            margin: '0 0 6px',
            fontFamily: 'Garamond, "EB Garamond", Georgia, serif',
            fontSize: '22px',
            fontWeight: 600,
          }}
        >
          Credentials &amp; Sign In
        </h2>
        <p style={{ margin: '0 0 18px', fontSize: '13.5px', color: '#635B52', lineHeight: 1.45 }}>
          Authenticate once with your provider&apos;s 2FA to enable single sign-on across your
          storage drives and encrypted key vaults.
        </p>

        <div style={{ display: 'grid', gap: '10px' }}>
          <button type="button" style={cardBtnStyle} onClick={() => handleSignIn('google')}>
            <GoogleLogo />
            <div>
              <div style={{ fontWeight: 600, fontSize: '14px' }}>Continue with Google</div>
              <div style={{ fontSize: '12px', color: '#756C62' }}>
                Personal or Workspace · SSO + Google Drive
              </div>
            </div>
          </button>

          <button type="button" style={cardBtnStyle} onClick={() => handleSignIn('microsoft')}>
            <MicrosoftLogo />
            <div>
              <div style={{ fontWeight: 600, fontSize: '14px' }}>Continue with Microsoft</div>
              <div style={{ fontSize: '12px', color: '#756C62' }}>
                Personal or Work · SSO + OneDrive
              </div>
            </div>
          </button>

          <button type="button" style={cardBtnStyle} onClick={() => handleSignIn('apple')}>
            <AppleLogo />
            <div>
              <div style={{ fontWeight: 600, fontSize: '14px' }}>Continue with Apple</div>
              <div style={{ fontSize: '12px', color: '#756C62' }}>
                On-Device &amp; Native iCloud File Picker
              </div>
            </div>
          </button>
        </div>

        {error && (
          <div
            style={{
              marginTop: '14px',
              padding: '10px 12px',
              borderRadius: '6px',
              background: 'rgba(184, 93, 59, 0.1)',
              border: '1px solid #B85D3B',
              fontSize: '12.5px',
              color: '#8E3E22',
            }}
          >
            {error}
          </div>
        )}

        <div style={{ marginTop: '16px' }}>
          <button
            type="button"
            onClick={() => setShowAdvanced((s) => !s)}
            style={{
              background: 'none',
              border: 'none',
              padding: 0,
              fontFamily: 'ui-monospace, monospace',
              fontSize: '11px',
              color: '#756C62',
              cursor: 'pointer',
              letterSpacing: '0.04em',
            }}
          >
            {showAdvanced ? '▾' : '▸'} ADVANCED: OAUTH CLIENT IDS
          </button>

          {showAdvanced && (
            <div
              style={{
                marginTop: '10px',
                padding: '12px',
                background: '#F3EFE6',
                border: '1px solid #D6CFC4',
                borderRadius: '8px',
                display: 'grid',
                gap: '10px',
              }}
            >
              <label style={{ display: 'grid', gap: '4px', fontSize: '12px', fontWeight: 600 }}>
                <span>Google OAuth Client ID</span>
                <input
                  type="text"
                  value={googleClientId}
                  onChange={(e) => setGoogleClientId(e.target.value)}
                  placeholder="xxxx.apps.googleusercontent.com"
                  style={{
                    padding: '8px 10px',
                    borderRadius: '6px',
                    border: '1px solid #C8BFB2',
                    background: '#FBF8F1',
                    fontSize: '12.5px',
                  }}
                />
              </label>

              <label style={{ display: 'grid', gap: '4px', fontSize: '12px', fontWeight: 600 }}>
                <span>Microsoft OAuth Client ID</span>
                <input
                  type="text"
                  value={microsoftClientId}
                  onChange={(e) => setMicrosoftClientId(e.target.value)}
                  placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                  style={{
                    padding: '8px 10px',
                    borderRadius: '6px',
                    border: '1px solid #C8BFB2',
                    background: '#FBF8F1',
                    fontSize: '12.5px',
                  }}
                />
              </label>
            </div>
          )}
        </div>

        <div
          style={{
            marginTop: '20px',
            paddingTop: '16px',
            borderTop: '1px solid #E5DED2',
            display: 'flex',
            justifyContent: 'center',
          }}
        >
          <button
            type="button"
            onClick={async () => {
              await auth.signIn('local');
              onContinueOffline();
            }}
            style={{
              width: '100%',
              padding: '10px 14px',
              background: 'transparent',
              border: '1px solid #C8BFB2',
              borderRadius: '8px',
              color: '#5C544C',
              fontSize: '13px',
              fontWeight: 500,
              cursor: 'pointer',
            }}
          >
            Continue Offline · Local Device Only
          </button>
        </div>
      </div>
    </div>
  );
};
