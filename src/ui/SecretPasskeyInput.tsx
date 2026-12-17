import React, { useMemo, useState } from 'react';
import { PasskeySecretStore } from '../vault/PasskeySecretStore.js';

export interface SecretPasskeyInputProps {
  secretId: string;
  value: string;
  onChange: (nextValue: string) => void;
  onUnlockedWithPasskey?: (recoveredValue: string) => void;
  onEnterKey?: () => void;
  placeholder?: string;
  label?: string;
  accountHint?: string;
  autoComplete?: string;
  compact?: boolean;
  store?: PasskeySecretStore;
}

const sharedPasskeyStore = new PasskeySecretStore();

export const SecretPasskeyInput: React.FC<SecretPasskeyInputProps> = ({
  secretId,
  value,
  onChange,
  onUnlockedWithPasskey,
  onEnterKey,
  placeholder = 'Enter passphrase or API key...',
  label,
  accountHint,
  autoComplete = 'current-password',
  compact = false,
  store = sharedPasskeyStore,
}) => {
  const [visible, setVisible] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [statusNote, setStatusNote] = useState<string>('');
  const [rev, setRev] = useState<number>(0);

  const passkeySupported = useMemo(() => store.isSupported(), [store]);
  const hasSealed = useMemo(() => {
    void rev;
    return store.hasSealedSecret(secretId);
  }, [store, secretId, rev]);

  async function handleRememberWithPasskey(): Promise<void> {
    setBusy(true);
    setStatusNote('');
    try {
      const res = await store.sealSecret(secretId, value, accountHint);
      setStatusNote(res.message);
      setRev((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }

  async function handleUnlockWithPasskey(): Promise<void> {
    setBusy(true);
    setStatusNote('');
    try {
      const recovered = await store.unlockSecret(secretId);
      onChange(recovered);
      if (onUnlockedWithPasskey) {
        onUnlockedWithPasskey(recovered);
      }
      setStatusNote('Unlocked with biometric Passkey.');
    } catch (err: unknown) {
      setStatusNote(err instanceof Error ? err.message : 'Passkey unlock cancelled.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: 'grid', gap: compact ? 4 : 6, width: '100%' }}>
      {label && (
        <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--anvaya-ink, inherit)' }}>
          {label}
        </span>
      )}
      <div style={{ position: 'relative', display: 'flex', alignItems: 'center', width: '100%' }}>
        <input
          type={visible ? 'text' : 'password'}
          autoComplete={autoComplete}
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && onEnterKey) {
              onEnterKey();
            }
          }}
          style={{
            width: '100%',
            padding: compact ? '7px 38px 7px 10px' : '9px 40px 9px 11px',
            borderRadius: 8,
            border: '1px solid var(--anvaya-border, var(--border-subtle, #D5CBB8))',
            background: 'var(--anvaya-surface, var(--surface-card, #FFFFFF))',
            color: 'var(--anvaya-ink, var(--ink-primary, #1C1E21))',
            fontSize: compact ? 12.5 : 13.5,
            fontFamily: 'inherit',
          }}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? 'Hide secret value' : 'Show secret value'}
          title={visible ? 'Hide value' : 'Show value'}
          style={{
            position: 'absolute',
            right: 7,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: 28,
            height: 28,
            borderRadius: 6,
            border: 'none',
            background: 'transparent',
            color: 'var(--anvaya-ink-muted, var(--ink-earth, #5C4033))',
            cursor: 'pointer',
          }}
        >
          {visible ? (
            <svg
              width="17"
              height="17"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
              <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
              <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
              <line x1="1" y1="1" x2="23" y2="23" />
            </svg>
          ) : (
            <svg
              width="17"
              height="17"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
              <circle cx="12" cy="12" r="3" />
            </svg>
          )}
        </button>
      </div>

      {passkeySupported && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {hasSealed && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleUnlockWithPasskey()}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: '4px 10px',
                borderRadius: 6,
                border: '1px solid var(--anvaya-accent, var(--accent-focal, #D8522B))',
                background: 'var(--anvaya-accent, var(--accent-focal, #D8522B))',
                color: '#FFFFFF',
                fontSize: 11.5,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M12 11c0 3.517-1.009 6.799-2.753 9.571" />
                <path d="M2 12C2 6.477 6.477 2 12 2s10 4.477 10 10c0 2.136-.67 4.116-1.81 5.74" />
                <path d="M8 12a4 4 0 0 1 8 0c0 2.84-.84 5.48-2.29 7.69" />
              </svg>
              Unlock with Passkey
            </button>
          )}

          {value.trim().length >= 3 && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRememberWithPasskey()}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: '4px 10px',
                borderRadius: 6,
                border: '1px solid var(--anvaya-border, var(--border-subtle, #D5CBB8))',
                background: 'var(--anvaya-surface-muted, var(--surface-ash, #EFECE4))',
                color: 'var(--anvaya-ink, var(--ink-primary, #1C1E21))',
                fontSize: 11.5,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {hasSealed ? 'Update Biometric Passkey' : 'Remember with Passkey'}
            </button>
          )}

          {hasSealed && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                store.forgetSecret(secretId);
                setStatusNote('Removed saved Passkey binding on this device.');
                setRev((n) => n + 1);
              }}
              style={{
                padding: '3px 6px',
                border: 'none',
                background: 'transparent',
                color: 'var(--anvaya-ink-muted, var(--ink-muted, #5C4033))',
                fontSize: 11,
                textDecoration: 'underline',
                cursor: 'pointer',
              }}
            >
              Forget Passkey
            </button>
          )}
        </div>
      )}

      {statusNote && (
        <div
          style={{
            fontFamily: "'Space Mono', monospace",
            fontSize: 10.5,
            color: 'var(--anvaya-ink-muted, var(--ink-earth, #5C4033))',
          }}
        >
          {statusNote}
        </div>
      )}
    </div>
  );
};
