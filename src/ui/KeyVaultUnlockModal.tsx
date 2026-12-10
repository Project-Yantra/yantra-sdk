import React, { useEffect, useState } from 'react';
import { YantraAuth } from '../auth/yantraAuth.js';
import { VaultManager } from '../vault/VaultManager.js';
import { StorageProvider } from '../types.js';

export interface KeyVaultUnlockModalProps {
  isOpen: boolean;
  auth: YantraAuth;
  vaultManager: VaultManager;
  reason?: string;
  preferredVaultId?: string;
  onUnlocked: () => void;
  onClose: () => void;
}

interface DriveFolderItem {
  id: string;
  name: string;
}

const STORAGE_OPTIONS: Array<{ provider: StorageProvider; label: string }> = [
  { provider: 'google-drive', label: 'Google Drive' },
  { provider: 'onedrive', label: 'Microsoft OneDrive' },
  { provider: 'local', label: 'Local Device File' },
];

export const KeyVaultUnlockModal: React.FC<KeyVaultUnlockModalProps> = ({
  isOpen,
  auth,
  vaultManager,
  reason,
  preferredVaultId,
  onUnlocked,
  onClose,
}) => {
  const [mode, setMode] = useState<'unlock' | 'create' | 'invite'>('unlock');
  const [selectedVaultId, setSelectedVaultId] = useState<string>('');
  const [provider, setProvider] = useState<StorageProvider>('local');
  const [folderName, setFolderName] = useState<string>('YantraVault');
  const [folderId, setFolderId] = useState<string | undefined>(undefined);
  const [fileName, setFileName] = useState<string>('my-key-vault');
  const [passphrase, setPassphrase] = useState<string>('');
  const [confirmPassphrase, setConfirmPassphrase] = useState<string>('');
  const [inviteProvider, setInviteProvider] = useState<StorageProvider>('local');
  const [invitePasscode, setInvitePasscode] = useState<string>('');
  const [linkToWorkspace, setLinkToWorkspace] = useState<boolean>(true);
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string>('');

  // Nested Google Drive folder picker
  const [showFolderPicker, setShowFolderPicker] = useState<boolean>(false);
  const [folderTrail, setFolderTrail] = useState<DriveFolderItem[]>([{ id: 'root', name: 'My Drive' }]);
  const [driveFolders, setDriveFolders] = useState<DriveFolderItem[]>([]);
  const [loadingFolders, setLoadingFolders] = useState<boolean>(false);
  const [newSubfolderName, setNewSubfolderName] = useState<string>('');

  useEffect(() => {
    if (!isOpen) return;
    const cfg = vaultManager.getKeyVaultStorageConfig(preferredVaultId);
    const descriptors = vaultManager.listVaultDescriptors();
    const matchedDesc =
      (preferredVaultId ? descriptors.find((d) => d.id === preferredVaultId) : null) ||
      vaultManager.getActiveVaultDescriptor();

    setSelectedVaultId(matchedDesc?.id || '');
    setProvider(cfg.provider);
    setFolderName(cfg.folderName || 'YantraVault');
    setFolderId(cfg.folderId);
    setFileName(cfg.fileName || 'my-key-vault');
    setPassphrase('');
    setConfirmPassphrase('');
    setInvitePasscode('');
    setError('');
    setShowFolderPicker(false);
  }, [isOpen, preferredVaultId, vaultManager]);

  if (!isOpen) return null;

  const descriptors = vaultManager.listVaultDescriptors();
  const activeWs = vaultManager.getActiveWorkspace();

  const handleSelectDescriptor = (descId: string) => {
    setSelectedVaultId(descId);
    const match = descriptors.find((d) => d.id === descId);
    if (match) {
      setProvider(match.storageProvider);
      setFolderName(match.folderName || 'YantraVault');
      setFolderId(match.folderId);
      setFileName(match.fileName || 'my-key-vault');
    }
  };

  const loadDriveFolders = async (parentId: string) => {
    const token = auth.getCloudAccessToken?.('google-drive') || auth.getSession()?.accessToken;
    if (!token) {
      setError('Sign in with Google to browse Google Drive folders.');
      return;
    }
    setLoadingFolders(true);
    try {
      const q = encodeURIComponent(
        `trashed = false and mimeType = 'application/vnd.google-apps.folder' and '${parentId}' in parents`
      );
      const res = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=name&fields=files(id,name)&pageSize=50`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!res.ok) throw new Error(`Drive folder list failed (HTTP ${res.status}).`);
      const data = (await res.json()) as { files?: DriveFolderItem[] };
      setDriveFolders(data.files || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Drive folders.');
    } finally {
      setLoadingFolders(false);
    }
  };

  const handleCreateSubfolder = async () => {
    const clean = newSubfolderName.trim();
    const token = auth.getCloudAccessToken?.('google-drive') || auth.getSession()?.accessToken;
    if (!clean || !token) return;
    const parent = folderTrail[folderTrail.length - 1];
    setLoadingFolders(true);
    try {
      const res = await fetch('https://www.googleapis.com/drive/v3/files?fields=id,name', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: clean,
          mimeType: 'application/vnd.google-apps.folder',
          parents: [parent.id],
        }),
      });
      if (!res.ok) throw new Error(`Could not create folder (HTTP ${res.status}).`);
      const created = (await res.json()) as DriveFolderItem;
      setNewSubfolderName('');
      setFolderTrail((prev) => [...prev, created]);
      await loadDriveFolders(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create subfolder.');
    } finally {
      setLoadingFolders(false);
    }
  };

  const maybeBindWorkspaceVault = () => {
    if (linkToWorkspace && activeWs) {
      const unlockedId = vaultManager.getActiveVaultId();
      if (unlockedId) {
        vaultManager.setWorkspaceVaultId(activeWs.id, unlockedId);
        void vaultManager.pushWorkspacesToCloud().catch(() => {});
      }
    }
  };

  const handleUnlock = async () => {
    setError('');
    if (!passphrase.trim()) {
      setError('Enter your Key Vault passphrase.');
      return;
    }
    setBusy(true);
    try {
      await vaultManager.unlockOwnerVault(
        passphrase.trim(),
        provider,
        selectedVaultId || undefined,
        fileName.trim() || 'my-key-vault',
        folderName.trim() || 'YantraVault',
        folderId
      );
      maybeBindWorkspaceVault();
      setPassphrase('');
      onUnlocked();
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'Incorrect passphrase or Key Vault not found in that location.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleCreate = async () => {
    setError('');
    if (!passphrase.trim() || passphrase.trim().length < 4) {
      setError('Enter a Key Vault passphrase of at least 4 characters.');
      return;
    }
    if (passphrase.trim() !== confirmPassphrase.trim()) {
      setError('Passphrases do not match.');
      return;
    }
    setBusy(true);
    try {
      const cleanFolder = folderName.trim() || 'YantraVault';
      const cleanFile = fileName.trim() || 'my-key-vault';
      vaultManager.createNewOwnerVault(passphrase.trim());
      await vaultManager.saveOwnerVault(provider, cleanFile, cleanFolder, folderId);
      maybeBindWorkspaceVault();
      setPassphrase('');
      setConfirmPassphrase('');
      onUnlocked();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create Key Vault.');
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptInvite = async () => {
    setError('');
    if (!invitePasscode.trim()) {
      setError('Enter the one-time invite passcode.');
      return;
    }
    setBusy(true);
    try {
      await vaultManager.acceptSharedAccessInvite(invitePasscode.trim(), inviteProvider);
      setInvitePasscode('');
      onUnlocked();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid invite passcode or vault unavailable.');
    } finally {
      setBusy(false);
    }
  };

  const inputStyle: React.CSSProperties = {
    padding: '9px 11px',
    borderRadius: 7,
    border: '1px solid rgba(92, 64, 51, 0.26)',
    background: '#FAF8F3',
    color: '#1C1E21',
    fontFamily: '"EB Garamond", Georgia, serif',
    fontSize: 15,
    width: '100%',
    boxSizing: 'border-box',
  };

  const btnStyle: React.CSSProperties = {
    padding: '8px 12px',
    borderRadius: 7,
    border: '1px solid rgba(92, 64, 51, 0.26)',
    background: '#EFECE4',
    color: '#1C1E21',
    fontFamily: '"EB Garamond", Georgia, serif',
    fontSize: 14,
    fontWeight: 600,
    cursor: 'pointer',
  };

  const primaryBtnStyle: React.CSSProperties = {
    ...btnStyle,
    background: 'linear-gradient(180deg, #E87A36 0%, #D8522B 100%)',
    borderColor: '#B8411E',
    color: '#FAF8F3',
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Unlock Ecosystem Key Vault"
      onClick={() => !busy && onClose()}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(28, 30, 33, 0.58)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
        zIndex: 1100,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 480,
          maxHeight: '90vh',
          overflowY: 'auto',
          background: '#FAF8F3',
          color: '#1C1E21',
          border: '1px solid rgba(92, 64, 51, 0.28)',
          borderRadius: 12,
          padding: 20,
          boxShadow: '0 16px 40px rgba(0, 0, 0, 0.28)',
          fontFamily: '"EB Garamond", Georgia, serif',
          display: 'grid',
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
          <div>
            <div
              style={{
                fontFamily: '"Space Mono", monospace',
                fontSize: 10,
                letterSpacing: '0.09em',
                color: '#5C4033',
                textTransform: 'uppercase',
              }}
            >
              YANTRA ECOSYSTEM KEY VAULT
            </div>
            <h3 style={{ margin: '2px 0 0', fontSize: 22, color: '#1C1E21' }}>
              Unlock Key Vault
            </h3>
          </div>
          <button type="button" style={btnStyle} disabled={busy} onClick={onClose}>
            ✕
          </button>
        </div>

        {reason && (
          <div
            style={{
              padding: '8px 10px',
              borderRadius: 7,
              background: 'rgba(232, 122, 54, 0.1)',
              border: '1px solid #E87A36',
              fontSize: 14,
              color: '#5C4033',
            }}
          >
            {reason}
          </div>
        )}

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            style={mode === 'unlock' ? primaryBtnStyle : btnStyle}
            onClick={() => {
              setError('');
              setMode('unlock');
            }}
          >
            Unlock Existing
          </button>
          <button
            type="button"
            style={mode === 'create' ? primaryBtnStyle : btnStyle}
            onClick={() => {
              setError('');
              setMode('create');
            }}
          >
            New Key Vault
          </button>
          <button
            type="button"
            style={mode === 'invite' ? primaryBtnStyle : btnStyle}
            onClick={() => {
              setError('');
              setMode('invite');
            }}
          >
            Shared Invite
          </button>
        </div>

        {(mode === 'unlock' || mode === 'create') && (
          <div style={{ display: 'grid', gap: 8 }}>
            {mode === 'unlock' && descriptors.length > 0 && (
              <label style={{ display: 'grid', gap: 4, fontSize: 13.5, fontWeight: 600 }}>
                Saved Key Vaults
                <select
                  value={selectedVaultId}
                  onChange={(e) => handleSelectDescriptor(e.target.value)}
                  style={inputStyle}
                >
                  <option value="">Custom folder / file below</option>
                  {descriptors.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 6, alignItems: 'center' }}>
              <select
                value={provider}
                onChange={(e) => {
                  setProvider(e.target.value as StorageProvider);
                  setFolderId(undefined);
                }}
                style={inputStyle}
              >
                {STORAGE_OPTIONS.map((opt) => (
                  <option key={opt.provider} value={opt.provider}>
                    {opt.label}
                  </option>
                ))}
              </select>
              {provider === 'google-drive' && (
                <button
                  type="button"
                  style={btnStyle}
                  disabled={busy}
                  onClick={() => {
                    setShowFolderPicker((v) => !v);
                    if (!showFolderPicker) {
                      setFolderTrail([{ id: 'root', name: 'My Drive' }]);
                      void loadDriveFolders('root');
                    }
                  }}
                >
                  Browse…
                </button>
              )}
            </div>

            {provider !== 'local' && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                <input
                  type="text"
                  value={folderName}
                  onChange={(e) => {
                    setFolderName(e.target.value);
                    setFolderId(undefined);
                  }}
                  placeholder="Vault folder (e.g. YantraVault)"
                  style={inputStyle}
                />
                <input
                  type="text"
                  value={fileName}
                  onChange={(e) => setFileName(e.target.value)}
                  placeholder="Vault file name"
                  style={inputStyle}
                />
              </div>
            )}

            {provider === 'local' && mode === 'create' && (
              <input
                type="text"
                value={fileName}
                onChange={(e) => setFileName(e.target.value)}
                placeholder="Vault file name (e.g. my-key-vault)"
                style={inputStyle}
              />
            )}

            {showFolderPicker && provider === 'google-drive' && (
              <div
                style={{
                  padding: 10,
                  borderRadius: 7,
                  border: '1px solid #E87A36',
                  background: '#EFECE4',
                  display: 'grid',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, fontSize: 12.5 }}>
                  {folderTrail.map((f, idx) => (
                    <React.Fragment key={f.id}>
                      {idx > 0 && <span>/</span>}
                      <button
                        type="button"
                        onClick={() => {
                          const next = folderTrail.slice(0, idx + 1);
                          setFolderTrail(next);
                          void loadDriveFolders(next[next.length - 1].id);
                        }}
                        style={{
                          border: 'none',
                          background: 'transparent',
                          padding: 0,
                          cursor: 'pointer',
                          textDecoration: 'underline',
                          fontWeight: idx === folderTrail.length - 1 ? 700 : 400,
                        }}
                      >
                        {f.name}
                      </button>
                    </React.Fragment>
                  ))}
                </div>
                <div style={{ maxHeight: 120, overflowY: 'auto', display: 'grid', gap: 4 }}>
                  {loadingFolders ? (
                    <span style={{ fontSize: 12.5, color: '#5C4033' }}>Loading folders...</span>
                  ) : driveFolders.length === 0 ? (
                    <span style={{ fontSize: 12.5, color: '#5C4033' }}>No subfolders here.</span>
                  ) : (
                    driveFolders.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        style={{ ...btnStyle, padding: '5px 8px', textAlign: 'left' }}
                        onClick={() => {
                          setFolderTrail((prev) => [...prev, f]);
                          void loadDriveFolders(f.id);
                        }}
                      >
                        📁 {f.name}
                      </button>
                    ))
                  )}
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    type="text"
                    value={newSubfolderName}
                    onChange={(e) => setNewSubfolderName(e.target.value)}
                    placeholder="New subfolder"
                    style={{ ...inputStyle, flex: 1 }}
                  />
                  <button
                    type="button"
                    style={btnStyle}
                    disabled={loadingFolders || !newSubfolderName.trim()}
                    onClick={() => void handleCreateSubfolder()}
                  >
                    + Create
                  </button>
                  <button
                    type="button"
                    style={primaryBtnStyle}
                    onClick={() => {
                      const cur = folderTrail[folderTrail.length - 1];
                      const path = folderTrail.map((x) => x.name).join(' / ');
                      setFolderName(cur.id === 'root' ? 'My Drive' : path);
                      setFolderId(cur.id === 'root' ? undefined : cur.id);
                      setShowFolderPicker(false);
                    }}
                  >
                    Use
                  </button>
                </div>
              </div>
            )}

            <input
              type="password"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && mode === 'unlock') void handleUnlock();
              }}
              placeholder={
                mode === 'create'
                  ? 'Create Key Vault passphrase (min 4 chars)'
                  : 'Enter Key Vault passphrase'
              }
              style={inputStyle}
            />

            {mode === 'create' && (
              <input
                type="password"
                value={confirmPassphrase}
                onChange={(e) => setConfirmPassphrase(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleCreate();
                }}
                placeholder="Confirm Key Vault passphrase"
                style={inputStyle}
              />
            )}

            {activeWs && (
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13.5, color: '#5C4033' }}>
                <input
                  type="checkbox"
                  checked={linkToWorkspace}
                  onChange={(e) => setLinkToWorkspace(e.target.checked)}
                />
                Remember as preferred Key Vault for "{activeWs.name}"
              </label>
            )}

            <button
              type="button"
              style={primaryBtnStyle}
              disabled={busy}
              onClick={() => void (mode === 'unlock' ? handleUnlock() : handleCreate())}
            >
              {busy
                ? mode === 'unlock'
                  ? 'Unlocking...'
                  : 'Creating...'
                : mode === 'unlock'
                ? 'Unlock Key Vault'
                : 'Create & Save Key Vault'}
            </button>
          </div>
        )}

        {mode === 'invite' && (
          <div style={{ display: 'grid', gap: 8 }}>
            <select
              value={inviteProvider}
              onChange={(e) => setInviteProvider(e.target.value as StorageProvider)}
              style={inputStyle}
            >
              {STORAGE_OPTIONS.map((opt) => (
                <option key={opt.provider} value={opt.provider}>
                  Invite file source: {opt.label}
                </option>
              ))}
            </select>
            <input
              type="password"
              value={invitePasscode}
              onChange={(e) => setInvitePasscode(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleAcceptInvite();
              }}
              placeholder="Enter one-time invite passcode"
              style={inputStyle}
            />
            <button
              type="button"
              style={primaryBtnStyle}
              disabled={busy}
              onClick={() => void handleAcceptInvite()}
            >
              {busy ? 'Connecting...' : 'Open Shared Key Vault (Read-Only)'}
            </button>
          </div>
        )}

        {error && (
          <div
            role="alert"
            style={{
              padding: '9px 11px',
              borderRadius: 7,
              background: '#FCECE8',
              border: '1px solid #D8522B',
              fontSize: 13.5,
              color: '#8E2D1E',
            }}
          >
            {error}
          </div>
        )}
      </div>
    </div>
  );
};
