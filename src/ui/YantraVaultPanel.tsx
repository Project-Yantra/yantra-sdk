import React, { useEffect, useState } from 'react';
import { YantraAuth } from '../auth/yantraAuth';
import { YantraModelAPI } from '../models/yantraModelApi';
import { ApiProtocol, YantraRegistry } from '../registry/yantraRegistry';
import { StorageLocation, StorageTarget, YantraStorage } from '../storage/yantraStorage';

export interface YantraVaultPanelProps {
  title?: string;
  auth: YantraAuth;
  storage: YantraStorage;
  registry: YantraRegistry;
  modelApi: YantraModelAPI;
  storageLocation: StorageLocation;
  onStorageLocationChange: (loc: StorageLocation) => void;
  onUnlocked?: () => void;
}

const PROTOCOL_DEFAULT_URLS: Record<ApiProtocol, string> = {
  'openai-compatible': 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  sarvam: 'https://api.sarvam.ai/v2',
  anthropic: 'https://api.anthropic.com/v1',
  local: 'local://whisper',
};

type SectionId = 'account' | 'keys' | 'private';

export const YantraVaultPanel: React.FC<YantraVaultPanelProps> = ({
  title = 'Account, Cloud & Keys',
  auth,
  storage,
  registry,
  modelApi,
  storageLocation,
  onStorageLocationChange,
  onUnlocked,
}) => {
  const [vaultExists, setVaultExists] = useState<boolean | null>(null);
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [unlocked, setUnlocked] = useState(() => auth.isUnlocked());
  const [hasPasskey, setHasPasskey] = useState(() => auth.hasPasskey());
  const [googleConnected, setGoogleConnected] = useState(() => Boolean(auth.getCloudSession('google')));
  const [openSection, setOpenSection] = useState<SectionId>('keys');
  const [status, setStatus] = useState('');
  const [isError, setIsError] = useState(false);
  const [keyStatus, setKeyStatus] = useState<Record<string, { ok: boolean; msg: string }>>({});
  const [, setTick] = useState(0);

  // Private model form
  const [mLabel, setMLabel] = useState('');
  const [mProvider, setMProvider] = useState('');
  const [mProtocol, setMProtocol] = useState<ApiProtocol>('openai-compatible');
  const [mModelId, setMModelId] = useState('');
  const [mBaseUrl, setMBaseUrl] = useState(PROTOCOL_DEFAULT_URLS['openai-compatible']);

  const refresh = () => setTick((t) => t + 1);
  const note = (msg: string, err = false) => {
    setStatus(msg);
    setIsError(err);
  };

  useEffect(() => {
    registry.syncGlobalRegistry().then(() => refresh()).catch(() => {});
  }, [registry]);

  useEffect(() => {
    registry.hasExistingVault(storage, storageLocation).then((exists) => {
      setVaultExists(exists);
    });
  }, [registry, storage, storageLocation, googleConnected]);

  async function handleGoogleSignIn() {
    try {
      await auth.signInGoogle();
      setGoogleConnected(true);
      note('Signed in to Google Drive.');
    } catch (err) {
      note(err instanceof Error ? err.message : 'Google sign-in failed.', true);
    }
  }

  async function handleCreateAccount() {
    try {
      if (!displayName.trim()) {
        note('Enter your display name.', true);
        return;
      }
      if (password.length < 6) {
        note('Master password must be at least 6 characters.', true);
        return;
      }
      if (password !== confirmPassword) {
        note('Passwords do not match.', true);
        return;
      }
      await auth.unlockWithPassword(password);
      registry.setProfile(displayName.trim());
      await registry.saveEncrypted(auth, storage, storageLocation);
      setVaultExists(true);
      setUnlocked(true);
      setPassword('');
      setConfirmPassword('');
      refresh();
      note(`Vault created for ${displayName.trim()}.`);
      onUnlocked?.();
    } catch (err) {
      note(err instanceof Error ? err.message : 'Registration failed.', true);
    }
  }

  async function handleUnlockPassword() {
    try {
      if (!password.trim()) {
        note('Enter your Master Password.', true);
        return;
      }
      const loaded = await registry.loadEncrypted(auth, storage, storageLocation, password);
      if (!loaded) {
        note('No existing vault found at this storage location.', true);
        setVaultExists(false);
        return;
      }
      setUnlocked(true);
      setPassword('');
      refresh();
      note(`Welcome back, ${registry.getProfile()?.displayName || 'User'}.`);
      onUnlocked?.();
    } catch {
      note('Incorrect Master Password.', true);
    }
  }

  async function handleUnlockPasskey() {
    try {
      const ok = await auth.unlockWithPasskey();
      if (!ok) return;
      await registry.loadEncrypted(auth, storage, storageLocation);
      setUnlocked(true);
      refresh();
      note(`Unlocked via Passkey.`);
      onUnlocked?.();
    } catch (err) {
      note(err instanceof Error ? err.message : 'Passkey unlock failed.', true);
    }
  }

  async function handleEnablePasskey() {
    try {
      const ok = await auth.registerPasskey(registry.getProfile()?.displayName || 'Vault User');
      if (ok) {
        setHasPasskey(true);
        note('Passkey enabled on this device.');
      }
    } catch (err) {
      note(err instanceof Error ? err.message : 'Passkey setup failed.', true);
    }
  }

  async function handleSave() {
    try {
      await registry.saveEncrypted(auth, storage, storageLocation);
      note(`Saved encrypted vault to ${storageLocation.target} / ${storageLocation.folderName}.`);
    } catch (err) {
      note(err instanceof Error ? err.message : 'Save failed.', true);
    }
  }

  async function handleSyncGlobal() {
    try {
      const list = await registry.syncGlobalRegistry();
      refresh();
      note(`Synced ${list.length} global model(s).`);
    } catch (err) {
      note(err instanceof Error ? err.message : 'Global sync failed.', true);
    }
  }

  async function handleTestProviderKey(provider: string) {
    const sample = registry.listAllModels().find((m) => m.provider.toLowerCase() === provider.toLowerCase());
    if (!sample) return;
    const key = registry.getProviderKey(provider);
    setKeyStatus((prev) => ({ ...prev, [provider]: { ok: true, msg: 'Testing...' } }));
    const res = await modelApi.validateProviderKey(sample.protocol, sample.baseUrl, key);
    setKeyStatus((prev) => ({ ...prev, [provider]: { ok: res.ok, msg: res.message } }));
  }

  function handleAddModel() {
    if (!mLabel.trim() || !mProvider.trim() || !mModelId.trim() || !mBaseUrl.trim()) {
      note('Fill in Label, Provider, Model ID, and Base URL.', true);
      return;
    }
    registry.upsertPrivateModel({
      id: `priv-${Date.now()}`,
      label: mLabel.trim(),
      provider: mProvider.trim().toLowerCase(),
      protocol: mProtocol,
      modelId: mModelId.trim(),
      baseUrl: mBaseUrl.trim(),
    });
    setMLabel('');
    setMProvider('');
    setMModelId('');
    refresh();
    note('Added private model. Tap Save Vault to persist.');
  }

  const cardStyle: React.CSSProperties = {
    border: '1px solid #d9d2c7',
    borderRadius: 10,
    padding: 14,
    background: '#faf8f5',
    fontFamily: 'system-ui, -apple-system, sans-serif',
    color: '#222',
  };
  const inputStyle: React.CSSProperties = {
    width: '100%',
    padding: '8px 10px',
    borderRadius: 6,
    border: '1px solid #ccc4b8',
    fontSize: 13,
    boxSizing: 'border-box',
  };
  const btnStyle: React.CSSProperties = {
    padding: '7px 11px',
    borderRadius: 6,
    border: '1px solid #c4bbb0',
    background: '#fff',
    cursor: 'pointer',
    fontSize: 12.5,
    fontWeight: 600,
  };
  const primaryBtnStyle: React.CSSProperties = {
    ...btnStyle,
    background: '#b85d3b',
    color: '#fff',
    borderColor: '#b85d3b',
  };
  const accHeadStyle: React.CSSProperties = {
    width: '100%',
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '10px 12px',
    borderRadius: 8,
    border: '1px solid #d9d2c7',
    background: '#fff',
    cursor: 'pointer',
    fontWeight: 700,
    fontSize: 13,
    marginTop: 8,
  };

  return (
    <div style={cardStyle}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <strong style={{ fontSize: 14 }}>{title}</strong>
        <span style={{ fontSize: 11, fontWeight: 700, color: unlocked ? '#1e7e34' : '#777' }}>
          {unlocked ? `● ${registry.getProfile()?.displayName || 'UNLOCKED'}` : '○ LOCKED'}
        </span>
      </div>

      {status && (
        <div
          style={{
            fontSize: 12,
            padding: '8px 10px',
            borderRadius: 6,
            marginBottom: 10,
            background: isError ? '#fdecea' : '#f1ede6',
            color: isError ? '#b42318' : '#333',
          }}
        >
          {status}
        </div>
      )}

      {!unlocked ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <select
              style={inputStyle}
              value={storageLocation.target}
              onChange={(e) =>
                onStorageLocationChange({ ...storageLocation, target: e.target.value as StorageTarget })
              }
            >
              <option value="local">Local Device</option>
              <option value="google-drive">Google Drive (PWA)</option>
            </select>
            <input
              style={inputStyle}
              value={storageLocation.folderName}
              onChange={(e) =>
                onStorageLocationChange({ ...storageLocation, folderName: e.target.value })
              }
              placeholder="Folder name"
            />
          </div>

          {storageLocation.target === 'google-drive' && (
            <button type="button" style={btnStyle} onClick={handleGoogleSignIn}>
              {googleConnected ? '✓ Google Drive Connected' : 'Sign in with Google Drive'}
            </button>
          )}

          {vaultExists === false ? (
            <>
              <div style={{ fontSize: 12, fontWeight: 700 }}>First-Time Setup · Create Your Vault</div>
              <input
                style={inputStyle}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Your Name"
              />
              <input
                style={inputStyle}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Create Master Password (min 6 chars)"
              />
              <input
                style={inputStyle}
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Confirm Master Password"
              />
              <button type="button" style={primaryBtnStyle} onClick={handleCreateAccount}>
                Create Encrypted Vault
              </button>
            </>
          ) : (
            <>
              <div style={{ fontSize: 12, fontWeight: 700 }}>Unlock Existing Vault</div>
              <input
                style={inputStyle}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter Master Password..."
              />
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" style={{ ...primaryBtnStyle, flex: 1 }} onClick={handleUnlockPassword}>
                  Unlock
                </button>
                {hasPasskey && (
                  <button type="button" style={btnStyle} onClick={handleUnlockPasskey}>
                    Passkey
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      ) : (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 6 }}>
            <button type="button" style={primaryBtnStyle} onClick={handleSave}>
              Save Vault
            </button>
            <button type="button" style={btnStyle} onClick={handleSyncGlobal}>
              ↻ Sync Global Models ({registry.listGlobalModels().length})
            </button>
            <button
              type="button"
              style={btnStyle}
              onClick={() => {
                auth.lock();
                setUnlocked(false);
                note('Vault locked.');
              }}
            >
              Lock
            </button>
          </div>

          {/* Accordion 1: Provider API Keys */}
          <button
            type="button"
            style={accHeadStyle}
            onClick={() => setOpenSection(openSection === 'keys' ? 'account' : 'keys')}
          >
            <span>Provider API Keys ({registry.listProviders().length})</span>
            <span>{openSection === 'keys' ? '▴' : '▾'}</span>
          </button>
          {openSection === 'keys' && (
            <div style={{ padding: '10px 4px', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {registry.listProviders().length === 0 ? (
                <div style={{ fontSize: 12, color: '#666' }}>
                  No models synced yet. Add models in your Global Registry Console, then tap{' '}
                  <strong>Sync Global Models</strong>.
                </div>
              ) : (
                registry.listProviders().map((provider) => {
                  const st = keyStatus[provider];
                  return (
                    <div key={provider} style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                      <div style={{ width: 80, fontSize: 12, fontWeight: 600, textTransform: 'capitalize' }}>
                        {provider}
                      </div>
                      <input
                        style={{ ...inputStyle, flex: 1, minWidth: 140 }}
                        type="password"
                        value={registry.getProviderKey(provider)}
                        onChange={(e) => {
                          registry.setProviderKey(provider, e.target.value);
                          refresh();
                        }}
                        placeholder={`${provider} API key...`}
                      />
                      <button type="button" style={btnStyle} onClick={() => handleTestProviderKey(provider)}>
                        Test
                      </button>
                      {st && (
                        <span style={{ fontSize: 11, width: '100%', color: st.ok ? '#1e7e34' : '#b42318' }}>
                          {st.msg}
                        </span>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* Accordion 2: Account & Cloud Sync */}
          <button
            type="button"
            style={accHeadStyle}
            onClick={() => setOpenSection(openSection === 'account' ? 'keys' : 'account')}
          >
            <span>Account &amp; Cloud Sync</span>
            <span>{openSection === 'account' ? '▴' : '▾'}</span>
          </button>
          {openSection === 'account' && (
            <div style={{ padding: '10px 4px', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <select
                  style={inputStyle}
                  value={storageLocation.target}
                  onChange={(e) =>
                    onStorageLocationChange({ ...storageLocation, target: e.target.value as StorageTarget })
                  }
                >
                  <option value="local">Local Device</option>
                  <option value="google-drive">Google Drive (PWA)</option>
                </select>
                <input
                  style={inputStyle}
                  value={storageLocation.folderName}
                  onChange={(e) =>
                    onStorageLocationChange({ ...storageLocation, folderName: e.target.value })
                  }
                />
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {storageLocation.target === 'google-drive' && (
                  <button type="button" style={btnStyle} onClick={handleGoogleSignIn}>
                    {googleConnected ? '✓ Google Drive Connected' : 'Sign in with Google Drive'}
                  </button>
                )}
                {!hasPasskey && (
                  <button type="button" style={btnStyle} onClick={handleEnablePasskey}>
                    Enable Passkey (1-Tap)
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Accordion 3: Private Custom Models */}
          <button
            type="button"
            style={accHeadStyle}
            onClick={() => setOpenSection(openSection === 'private' ? 'keys' : 'private')}
          >
            <span>Private Models ({registry.listPrivateModels().length})</span>
            <span>{openSection === 'private' ? '▴' : '▾'}</span>
          </button>
          {openSection === 'private' && (
            <div style={{ padding: '10px 4px', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {registry.listPrivateModels().map((m) => (
                <div key={m.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                  <span>{m.label} ({m.provider})</span>
                  <button
                    type="button"
                    style={btnStyle}
                    onClick={() => {
                      registry.deletePrivateModel(m.id);
                      refresh();
                    }}
                  >
                    ✕
                  </button>
                </div>
              ))}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                <input style={inputStyle} placeholder="Label" value={mLabel} onChange={(e) => setMLabel(e.target.value)} />
                <input style={inputStyle} placeholder="Provider" value={mProvider} onChange={(e) => setMProvider(e.target.value)} />
                <select
                  style={inputStyle}
                  value={mProtocol}
                  onChange={(e) => {
                    const p = e.target.value as ApiProtocol;
                    setMProtocol(p);
                    setMBaseUrl(PROTOCOL_DEFAULT_URLS[p]);
                  }}
                >
                  <option value="openai-compatible">OpenAI-Compatible</option>
                  <option value="gemini">Google Gemini</option>
                  <option value="sarvam">Sarvam AI</option>
                  <option value="anthropic">Anthropic Claude</option>
                  <option value="local">Offline / Local</option>
                </select>
                <input style={inputStyle} placeholder="Model ID" value={mModelId} onChange={(e) => setMModelId(e.target.value)} />
                <input
                  style={{ ...inputStyle, gridColumn: '1 / -1' }}
                  placeholder="Base URL"
                  value={mBaseUrl}
                  onChange={(e) => setMBaseUrl(e.target.value)}
                />
                <button type="button" style={{ ...primaryBtnStyle, gridColumn: '1 / -1' }} onClick={handleAddModel}>
                  + Add Private Model
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
