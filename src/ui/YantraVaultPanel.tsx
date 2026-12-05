import React, { useState } from 'react';
import { YantraAuth } from '../auth/yantraAuth';
import { YantraModelAPI } from '../models/yantraModelApi';
import { ApiProtocol, YantraRegistry } from '../registry/yantraRegistry';
import { StorageLocation, StorageTarget, YantraStorage } from '../storage/yantraStorage';

export interface YantraVaultPanelProps {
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

export const YantraVaultPanel: React.FC<YantraVaultPanelProps> = ({
  auth,
  storage,
  registry,
  modelApi,
  storageLocation,
  onStorageLocationChange,
  onUnlocked,
}) => {
  const [password, setPassword] = useState('');
  const [unlocked, setUnlocked] = useState(() => auth.isUnlocked());
  const [hasPasskey, setHasPasskey] = useState(() => auth.hasPasskey());
  const [googleConnected, setGoogleConnected] = useState(() => Boolean(auth.getCloudSession('google')));
  const [status, setStatus] = useState('Unlock your Yantra Vault with Master Password or Passkey.');
  const [isError, setIsError] = useState(false);
  const [keyStatus, setKeyStatus] = useState<Record<string, { ok: boolean; msg: string }>>({});
  const [, setTick] = useState(0);

  // Open-ended private model form
  const [showAddModel, setShowAddModel] = useState(false);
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

  async function handleGoogleSignIn() {
    try {
      await auth.signInGoogle();
      setGoogleConnected(true);
      note('Signed in to Google Drive.');
    } catch (err) {
      note(err instanceof Error ? err.message : 'Google sign-in failed.', true);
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
        await auth.unlockWithPassword(password);
        note('New Yantra Vault unlocked. Add your provider keys and tap Save Encrypted.');
      } else {
        note(`Unlocked & loaded vault from ${storageLocation.target} (${storageLocation.folderName}).`);
      }
      setUnlocked(true);
      refresh();
      onUnlocked?.();
    } catch (err) {
      note(err instanceof Error ? err.message : 'Unlock failed — check password.', true);
    }
  }

  async function handleUnlockPasskey() {
    try {
      const ok = await auth.unlockWithPasskey();
      if (!ok) return;
      await registry.loadEncrypted(auth, storage, storageLocation);
      setUnlocked(true);
      refresh();
      note('Unlocked via Passkey.');
      onUnlocked?.();
    } catch (err) {
      note(err instanceof Error ? err.message : 'Passkey unlock failed.', true);
    }
  }

  async function handleEnablePasskey() {
    try {
      const ok = await auth.registerPasskey('Yantra User');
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
      note(`Saved AES-256-GCM encrypted vault to ${storageLocation.target} / ${storageLocation.folderName}.`);
    } catch (err) {
      note(err instanceof Error ? err.message : 'Save failed.', true);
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
    setShowAddModel(false);
    refresh();
    note('Added model to your Private Registry. Tap Save Encrypted Vault to persist.');
  }

  const cardStyle: React.CSSProperties = {
    border: '1px solid #d9d2c7',
    borderRadius: 10,
    padding: 16,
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
    padding: '8px 12px',
    borderRadius: 6,
    border: '1px solid #c4bbb0',
    background: '#fff',
    cursor: 'pointer',
    fontSize: 13,
    fontWeight: 600,
  };
  const primaryBtnStyle: React.CSSProperties = {
    ...btnStyle,
    background: '#b85d3b',
    color: '#fff',
    borderColor: '#b85d3b',
  };

  return (
    <div style={cardStyle}>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 10, fontWeight: 700 }}>
        <span>Yantra Vault · Auth, Cloud &amp; Model Registry</span>
        <span style={{ fontSize: 12, color: unlocked ? '#1e7e34' : '#777' }}>
          {unlocked ? '● UNLOCKED' : '○ LOCKED'}
        </span>
      </div>

      <div
        style={{
          fontSize: 12,
          padding: '8px 10px',
          borderRadius: 6,
          marginBottom: 12,
          background: isError ? '#fdecea' : '#f1ede6',
          color: isError ? '#b42318' : '#333',
        }}
      >
        {status}
      </div>

      {/* 1. Storage & Cloud Connect */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 12 }}>
        <div>
          <div style={{ fontSize: 11, fontWeight: 600, marginBottom: 4 }}>Storage Target</div>
          <select
            style={inputStyle}
            value={storageLocation.target}
            onChange={(e) =>
              onStorageLocationChange({ ...storageLocation, target: e.target.value as StorageTarget })
            }
          >
            <option value="local">Local Device</option>
            <option value="google-drive">Google Drive</option>
            <option value="onedrive">OneDrive (Coming Soon)</option>
          </select>
        </div>
        <div>
          <div style={{ fontSize: 11, fontWeight: 600, marginBottom: 4 }}>Folder Name</div>
          <input
            style={inputStyle}
            value={storageLocation.folderName}
            onChange={(e) =>
              onStorageLocationChange({ ...storageLocation, folderName: e.target.value })
            }
            placeholder="YantraVault"
          />
        </div>
      </div>

      {storageLocation.target === 'google-drive' && (
        <div style={{ marginBottom: 12, display: 'flex', alignItems: 'center', gap: 10 }}>
          <button type="button" style={btnStyle} onClick={handleGoogleSignIn}>
            {googleConnected ? '✓ Google Drive Connected' : 'Sign in with Google Drive'}
          </button>
        </div>
      )}

      {/* 2. Unlock / Lock */}
      {!unlocked ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <input
            style={{ ...inputStyle, flex: 1, minWidth: 180 }}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Master Password..."
          />
          <button type="button" style={primaryBtnStyle} onClick={handleUnlockPassword}>
            Unlock Vault
          </button>
          {hasPasskey && (
            <button type="button" style={btnStyle} onClick={handleUnlockPasskey}>
              Unlock with Passkey
            </button>
          )}
        </div>
      ) : (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
            <button type="button" style={primaryBtnStyle} onClick={handleSave}>
              Save Encrypted Vault
            </button>
            {!hasPasskey && (
              <button type="button" style={btnStyle} onClick={handleEnablePasskey}>
                Enable Passkey (1-Tap)
              </button>
            )}
            <button
              type="button"
              style={btnStyle}
              onClick={() => {
                auth.lock();
                setUnlocked(false);
                setPassword('');
                note('Vault locked.');
              }}
            >
              Lock
            </button>
          </div>

          {/* 3. Provider API Keys + Live Validation */}
          <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 8 }}>
            Provider API Keys (User-Level · Encrypted)
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 16 }}>
            {registry.listProviders().map((provider) => {
              const st = keyStatus[provider];
              return (
                <div key={provider} style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                  <div style={{ width: 90, fontSize: 12, fontWeight: 600, textTransform: 'capitalize' }}>
                    {provider}
                  </div>
                  <input
                    style={{ ...inputStyle, flex: 1, minWidth: 150 }}
                    type="password"
                    value={registry.getProviderKey(provider)}
                    onChange={(e) => {
                      registry.setProviderKey(provider, e.target.value);
                      refresh();
                    }}
                    placeholder={`Enter ${provider} API key...`}
                  />
                  <button type="button" style={btnStyle} onClick={() => handleTestProviderKey(provider)}>
                    Test Key
                  </button>
                  {st && (
                    <span style={{ fontSize: 11, color: st.ok ? '#1e7e34' : '#b42318' }}>{st.msg}</span>
                  )}
                </div>
              );
            })}
          </div>

          {/* 4. Open-Ended Model Registration */}
          <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 8 }}>
            Registered Models ({registry.listAllModels().length})
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
            {registry.listAllModels().map((m) => (
              <span
                key={m.id}
                style={{
                  fontSize: 11,
                  padding: '4px 8px',
                  borderRadius: 6,
                  background: m.isPrivate ? '#efe6dc' : '#fff',
                  border: '1px solid #d5cdc2',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                {m.label} ({m.provider})
                {m.isPrivate && (
                  <button
                    type="button"
                    style={{ border: 'none', background: 'transparent', cursor: 'pointer', padding: 0 }}
                    onClick={() => {
                      registry.deletePrivateModel(m.id);
                      refresh();
                    }}
                  >
                    ✕
                  </button>
                )}
              </span>
            ))}
          </div>

          <button type="button" style={btnStyle} onClick={() => setShowAddModel((v) => !v)}>
            {showAddModel ? '− Hide Add Model' : '+ Register Any New Model (LFM, JEV, etc.)'}
          </button>

          {showAddModel && (
            <div style={{ marginTop: 10, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <input
                style={inputStyle}
                placeholder="Display Label (e.g. LFM 2.5)"
                value={mLabel}
                onChange={(e) => setMLabel(e.target.value)}
              />
              <input
                style={inputStyle}
                placeholder="Provider Name (e.g. lfm, jev)"
                value={mProvider}
                onChange={(e) => setMProvider(e.target.value)}
              />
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
              <input
                style={inputStyle}
                placeholder="Model ID (e.g. lfm-2.5-70b)"
                value={mModelId}
                onChange={(e) => setMModelId(e.target.value)}
              />
              <input
                style={{ ...inputStyle, gridColumn: '1 / -1' }}
                placeholder="Base URL"
                value={mBaseUrl}
                onChange={(e) => setMBaseUrl(e.target.value)}
              />
              <button type="button" style={primaryBtnStyle} onClick={handleAddModel}>
                Add to Private Registry
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
};
