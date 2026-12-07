import React, { useEffect, useState } from 'react';
import { YantraAuth } from '../auth/yantraAuth.js';
import { VaultManager } from '../vault/VaultManager.js';
import { StorageProvider, WorkspaceConfig } from '../types.js';

export interface WorkspaceGatePanelProps {
  auth: YantraAuth;
  vaultManager: VaultManager;
  appTitle?: string;
  onWorkspaceReady: (ws: WorkspaceConfig | null) => void;
  onSwitchAccount?: () => void;
}

const STORAGE_OPTIONS: Array<{ provider: StorageProvider; label: string; hint: string }> = [
  {
    provider: 'google-drive',
    label: 'Google Drive',
    hint: 'Syncs encrypted vault across devices via Google Drive',
  },
  {
    provider: 'onedrive',
    label: 'Microsoft OneDrive',
    hint: 'Syncs encrypted vault via OneDrive',
  },
  {
    provider: 'local',
    label: 'Local Device File',
    hint: 'Saves/opens an encrypted .vault file on this device',
  },
];

export const WorkspaceGatePanel: React.FC<WorkspaceGatePanelProps> = ({
  auth,
  vaultManager,
  appTitle = 'Saar',
  onWorkspaceReady,
  onSwitchAccount,
}) => {
  const session = auth.getSession();
  const initialProvider: StorageProvider =
    session?.provider === 'google'
      ? 'google-drive'
      : session?.provider === 'microsoft'
      ? 'onedrive'
      : auth.getDefaultStorageProvider() || 'local';

  const [workspaces, setWorkspaces] = useState<WorkspaceConfig[]>(() => vaultManager.listWorkspaces());
  const [wsName, setWsName] = useState('Personal Workspace');
  const [storageProvider, setStorageProvider] = useState<StorageProvider>(initialProvider);
  const [folderName, setFolderName] = useState('YantraVault');
  const [passphrase, setPassphrase] = useState('');
  const [invitePasscode, setInvitePasscode] = useState('');
  const [mode, setMode] = useState<'create' | 'unlock' | 'invite'>('unlock');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void vaultManager.fetchGlobalCatalog().catch(() => {});
  }, [vaultManager]);

  const applySelectedLocation = (wsId?: string) => {
    auth.setDefaultStorageProvider(storageProvider);
    const loc = vaultManager.saveStorageLocationConfig({
      label: `${storageProvider} / ${folderName.trim() || 'YantraVault'}`,
      provider: storageProvider,
      folderName: folderName.trim() || 'YantraVault',
    });
    const currentWs = wsId
      ? vaultManager.listWorkspaces().find((w) => w.id === wsId)
      : vaultManager.getActiveWorkspace();
    if (currentWs) {
      return vaultManager.saveWorkspace({
        id: currentWs.id,
        name: currentWs.name,
        storageId: loc.id,
        vaultId: currentWs.vaultId,
      });
    }
    return vaultManager.saveWorkspace({
      name: wsName.trim() || 'Personal Workspace',
      storageId: loc.id,
      vaultId: `vlt_${Date.now()}`,
    });
  };

  const handleCreateVault = async () => {
    setStatus('');
    if (!passphrase.trim() || passphrase.trim().length < 4) {
      setStatus('Enter a vault passphrase of at least 4 characters.');
      return;
    }
    setBusy(true);
    try {
      const ws = applySelectedLocation();
      vaultManager.createNewOwnerVault(passphrase.trim(), ws.vaultId);
      await vaultManager.saveOwnerVault(storageProvider);
      setWorkspaces(vaultManager.listWorkspaces());
      onWorkspaceReady(ws);
    } catch (err) {
      setStatus((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleUnlockExisting = async (targetWs?: WorkspaceConfig) => {
    setStatus('');
    if (!passphrase.trim()) {
      setStatus('Enter your vault passphrase.');
      return;
    }
    setBusy(true);
    try {
      const ws = targetWs ? applySelectedLocation(targetWs.id) : applySelectedLocation();
      await vaultManager.unlockOwnerVault(passphrase.trim(), storageProvider, ws.vaultId);
      setWorkspaces(vaultManager.listWorkspaces());
      onWorkspaceReady(ws);
    } catch (err) {
      setStatus((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptInvite = async () => {
    setStatus('');
    if (!invitePasscode.trim()) {
      setStatus('Enter the invite passcode.');
      return;
    }
    setBusy(true);
    try {
      const ws = applySelectedLocation();
      await vaultManager.acceptSharedAccessInvite(invitePasscode.trim(), storageProvider, ws.vaultId);
      setWorkspaces(vaultManager.listWorkspaces());
      onWorkspaceReady(ws);
    } catch (err) {
      setStatus((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const boxStyle: React.CSSProperties = {
    maxWidth: 520,
    margin: '32px auto',
    padding: 20,
    borderRadius: 12,
    border: '1px solid #D6CFC4',
    background: '#FAF7F0',
    color: '#2B2622',
    display: 'grid',
    gap: 14,
  };

  const inputStyle: React.CSSProperties = {
    padding: '9px 11px',
    borderRadius: 7,
    border: '1px solid #C8BFB2',
    background: '#FBF8F1',
    color: '#2B2622',
    fontSize: 13,
    width: '100%',
    boxSizing: 'border-box',
  };

  const btnStyle: React.CSSProperties = {
    padding: '9px 14px',
    borderRadius: 7,
    border: '1px solid #C8BFB2',
    background: '#FBF8F1',
    color: '#2B2622',
    fontSize: 13,
    fontWeight: 600,
    cursor: 'pointer',
  };

  const primaryBtnStyle: React.CSSProperties = {
    ...btnStyle,
    background: '#B85D3B',
    borderColor: '#B85D3B',
    color: '#FAF7F0',
  };

  return (
    <div style={boxStyle}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <div>
          <div style={{ fontSize: 11, letterSpacing: '0.08em', color: '#756C62' }}>
            {appTitle.toUpperCase()} WORKSPACE &amp; VAULT
          </div>
          <h2 style={{ margin: '2px 0 0', fontFamily: 'Garamond, "EB Garamond", Georgia, serif' }}>
            {session ? `Signed in as ${session.email}` : 'Local / Device Session'}
          </h2>
        </div>
        {onSwitchAccount && (
          <button type="button" style={btnStyle} onClick={onSwitchAccount} disabled={busy}>
            Switch Account
          </button>
        )}
      </div>

      {/* Workspace Location Selector */}
      <div
        style={{
          padding: 12,
          borderRadius: 8,
          border: '1px solid #E5DED2',
          background: '#FBF8F1',
          display: 'grid',
          gap: 8,
        }}
      >
        <label style={{ fontSize: 12, fontWeight: 600 }}>
          Workspace Location (Vault Storage)
          <select
            value={storageProvider}
            onChange={(e) => setStorageProvider(e.target.value as StorageProvider)}
            style={{ ...inputStyle, marginTop: 4 }}
          >
            {STORAGE_OPTIONS.map((opt) => (
              <option key={opt.provider} value={opt.provider}>
                {opt.label} — {opt.hint}
              </option>
            ))}
          </select>
        </label>

        <label style={{ fontSize: 12, fontWeight: 600 }}>
          Workspace Folder Name
          <input
            type="text"
            value={folderName}
            onChange={(e) => setFolderName(e.target.value)}
            placeholder="YantraVault"
            style={{ ...inputStyle, marginTop: 4 }}
          />
        </label>
      </div>

      {/* Mode Switcher */}
      <div style={{ display: 'flex', gap: 8 }}>
        <button
          type="button"
          style={mode === 'unlock' ? primaryBtnStyle : btnStyle}
          onClick={() => setMode('unlock')}
        >
          Open Vault
        </button>
        <button
          type="button"
          style={mode === 'create' ? primaryBtnStyle : btnStyle}
          onClick={() => setMode('create')}
        >
          New Vault
        </button>
        <button
          type="button"
          style={mode === 'invite' ? primaryBtnStyle : btnStyle}
          onClick={() => setMode('invite')}
        >
          Shared Invite
        </button>
      </div>

      {workspaces.length > 0 && mode === 'unlock' && (
        <div style={{ display: 'grid', gap: 6 }}>
          <span style={{ fontSize: 12, color: '#635B52' }}>Cached Workspaces on this Device:</span>
          {workspaces.map((ws) => (
            <button
              key={ws.id}
              type="button"
              style={{ ...btnStyle, textAlign: 'left' }}
              disabled={busy}
              onClick={() => void handleUnlockExisting(ws)}
            >
              {ws.name}
            </button>
          ))}
        </div>
      )}

      {mode === 'create' && (
        <div style={{ display: 'grid', gap: 8 }}>
          <input
            type="text"
            value={wsName}
            onChange={(e) => setWsName(e.target.value)}
            placeholder="Workspace name"
            style={inputStyle}
          />
          <input
            type="password"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            placeholder="Create vault passphrase (min 4 chars)"
            style={inputStyle}
          />
          <button
            type="button"
            style={primaryBtnStyle}
            disabled={busy}
            onClick={() => void handleCreateVault()}
          >
            {busy ? 'Creating...' : 'Create & Save Vault'}
          </button>
        </div>
      )}

      {mode === 'unlock' && (
        <div style={{ display: 'grid', gap: 8 }}>
          <input
            type="password"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            placeholder="Enter vault passphrase"
            style={inputStyle}
          />
          <button
            type="button"
            style={primaryBtnStyle}
            disabled={busy}
            onClick={() => void handleUnlockExisting()}
          >
            {busy ? 'Unlocking...' : 'Open & Unlock Vault'}
          </button>
        </div>
      )}

      {mode === 'invite' && (
        <div style={{ display: 'grid', gap: 8 }}>
          <input
            type="password"
            value={invitePasscode}
            onChange={(e) => setInvitePasscode(e.target.value)}
            placeholder="Enter invite passcode"
            style={inputStyle}
          />
          <button
            type="button"
            style={primaryBtnStyle}
            disabled={busy}
            onClick={() => void handleAcceptInvite()}
          >
            {busy ? 'Connecting...' : 'Open Shared Vault'}
          </button>
        </div>
      )}

      {status && (
        <div
          style={{
            padding: '10px 12px',
            borderRadius: 7,
            background: '#F3EFE6',
            border: '1px solid #C8BFB2',
            fontSize: 12.5,
            color: '#8E2D1E',
          }}
        >
          {status}
        </div>
      )}
    </div>
  );
};
