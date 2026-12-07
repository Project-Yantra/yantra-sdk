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

const STORAGE_OPTIONS: Array<{ provider: StorageProvider; label: string }> = [
  { provider: 'google-drive', label: 'Google Drive' },
  { provider: 'onedrive', label: 'Microsoft OneDrive' },
  { provider: 'local', label: 'Local Device File' },
];

export const WorkspaceGatePanel: React.FC<WorkspaceGatePanelProps> = ({
  auth,
  vaultManager,
  appTitle = 'Saar',
  onWorkspaceReady,
  onSwitchAccount,
}) => {
  const session = auth.getSession();
  const defaultProvider: StorageProvider =
    session?.provider === 'google'
      ? 'google-drive'
      : session?.provider === 'microsoft'
      ? 'onedrive'
      : auth.getDefaultStorageProvider() || 'local';

  const [workspaces, setWorkspaces] = useState<WorkspaceConfig[]>(() => vaultManager.listWorkspaces());
  const [selectedWsId, setSelectedWsId] = useState<string>(() => {
    const list = vaultManager.listWorkspaces();
    return list.length === 1 ? list[0].id : vaultManager.getActiveWorkspace()?.id || list[0]?.id || '';
  });
  const [wsName, setWsName] = useState('Personal Workspace');
  const [storageProvider, setStorageProvider] = useState<StorageProvider>(defaultProvider);
  const [folderName, setFolderName] = useState('YantraVault');
  const [passphrase, setPassphrase] = useState('');
  const [invitePasscode, setInvitePasscode] = useState('');
  const [mode, setMode] = useState<'unlock' | 'create' | 'invite'>('unlock');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void vaultManager.fetchGlobalCatalog(true).catch(() => {});
  }, [vaultManager]);

  const activeWs =
    workspaces.find((w) => w.id === selectedWsId) ||
    (workspaces.length === 1 ? workspaces[0] : null);

  const resolveErrorMessage = (err: unknown, fallback: string): string => {
    if (err instanceof Error && err.message && err.message.trim()) {
      return err.message;
    }
    return fallback;
  };

  const ensureWorkspace = (): WorkspaceConfig => {
    if (activeWs) {
      vaultManager.setActiveWorkspace(activeWs.id);
      return activeWs;
    }
    const loc = vaultManager.saveStorageLocationConfig({
      label: `${storageProvider} / ${folderName.trim() || 'YantraVault'}`,
      provider: storageProvider,
      folderName: folderName.trim() || 'YantraVault',
    });
    return vaultManager.saveWorkspace({
      name: wsName.trim() || 'Personal Workspace',
      storageId: loc.id,
      vaultId: `vlt_${Date.now()}`,
    });
  };

  const handleUnlockExisting = async () => {
    setStatus('');
    if (workspaces.length > 1 && !selectedWsId) {
      setStatus('Select a Workspace from the dropdown first.');
      return;
    }
    if (!passphrase.trim()) {
      setStatus('Enter your Key Vault passphrase.');
      return;
    }
    setBusy(true);
    try {
      const ws = ensureWorkspace();
      const loc = vaultManager.listStorageLocations().find((s) => s.id === ws.storageId);
      const targetProvider = loc?.provider || storageProvider;
      const targetFolder = loc?.folderName || undefined;
      await vaultManager.unlockOwnerVault(
        passphrase.trim(),
        targetProvider,
        ws.vaultId,
        'my-key-vault',
        targetFolder
      );
      setWorkspaces(vaultManager.listWorkspaces());
      onWorkspaceReady(ws);
    } catch (err) {
      setStatus(
        resolveErrorMessage(
          err,
          'Incorrect passphrase or unable to decrypt Key Vault. Please check your passphrase and try again.'
        )
      );
    } finally {
      setBusy(false);
    }
  };

  const handleCreateVault = async () => {
    setStatus('');
    if (!passphrase.trim() || passphrase.trim().length < 4) {
      setStatus('Enter a Key Vault passphrase of at least 4 characters.');
      return;
    }
    setBusy(true);
    try {
      auth.setDefaultStorageProvider(storageProvider);
      const cleanFolder = folderName.trim() || 'YantraVault';
      const loc = vaultManager.saveStorageLocationConfig({
        label: `${storageProvider} / ${cleanFolder}`,
        provider: storageProvider,
        folderName: cleanFolder,
      });
      const ws = vaultManager.saveWorkspace({
        name: wsName.trim() || 'Personal Workspace',
        storageId: loc.id,
        vaultId: `vlt_${Date.now()}`,
      });
      vaultManager.createNewOwnerVault(passphrase.trim(), ws.vaultId);
      await vaultManager.saveOwnerVault(storageProvider, 'my-key-vault', cleanFolder);
      setWorkspaces(vaultManager.listWorkspaces());
      setSelectedWsId(ws.id);
      onWorkspaceReady(ws);
    } catch (err) {
      setStatus(resolveErrorMessage(err, 'Failed to create workspace and save Key Vault.'));
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptInvite = async () => {
    setStatus('');
    if (!invitePasscode.trim()) {
      setStatus('Enter the shared invite passcode.');
      return;
    }
    setBusy(true);
    try {
      const ws = ensureWorkspace();
      await vaultManager.acceptSharedAccessInvite(invitePasscode.trim(), storageProvider, ws.vaultId);
      setWorkspaces(vaultManager.listWorkspaces());
      onWorkspaceReady(ws);
    } catch (err) {
      setStatus(
        resolveErrorMessage(err, 'Invalid invite passcode or unable to open shared Key Vault.')
      );
    } finally {
      setBusy(false);
    }
  };

  const boxStyle: React.CSSProperties = {
    maxWidth: 500,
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
            {appTitle.toUpperCase()} · {defaultProvider.toUpperCase()} BYOD
          </div>
          <h2 style={{ margin: '2px 0 0', fontFamily: 'Garamond, "EB Garamond", Georgia, serif' }}>
            {session ? session.email : 'Local Device Session'}
          </h2>
        </div>
        {onSwitchAccount && (
          <button type="button" style={btnStyle} onClick={onSwitchAccount} disabled={busy}>
            Sign Out
          </button>
        )}
      </div>

      {/* Mode Switcher */}
      <div style={{ display: 'flex', gap: 8 }}>
        <button
          type="button"
          style={mode === 'unlock' ? primaryBtnStyle : btnStyle}
          onClick={() => {
            setStatus('');
            setMode('unlock');
          }}
        >
          Unlock Key Vault
        </button>
        <button
          type="button"
          style={mode === 'create' ? primaryBtnStyle : btnStyle}
          onClick={() => {
            setStatus('');
            setMode('create');
          }}
        >
          New Workspace
        </button>
        <button
          type="button"
          style={mode === 'invite' ? primaryBtnStyle : btnStyle}
          onClick={() => {
            setStatus('');
            setMode('invite');
          }}
        >
          Shared Invite
        </button>
      </div>

      {mode === 'unlock' && (
        <div style={{ display: 'grid', gap: 10 }}>
          {workspaces.length > 1 && (
            <label style={{ display: 'grid', gap: 4, fontSize: 12.5, fontWeight: 600 }}>
              Select Workspace ({workspaces.length} available)
              <select
                value={selectedWsId}
                onChange={(e) => setSelectedWsId(e.target.value)}
                style={inputStyle}
              >
                {workspaces.map((ws) => {
                  const loc = vaultManager.listStorageLocations().find((s) => s.id === ws.storageId);
                  return (
                    <option key={ws.id} value={ws.id}>
                      {ws.name} {loc ? `(${loc.provider} / ${loc.folderName})` : ''}
                    </option>
                  );
                })}
              </select>
            </label>
          )}

          {workspaces.length === 1 && activeWs && (
            <div style={{ fontSize: 12.5, color: '#5C544C' }}>
              Workspace: <strong>{activeWs.name}</strong>
            </div>
          )}

          <input
            type="password"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleUnlockExisting();
            }}
            placeholder="Enter Key Vault passphrase"
            style={inputStyle}
          />
          <button
            type="button"
            style={primaryBtnStyle}
            disabled={busy}
            onClick={() => void handleUnlockExisting()}
          >
            {busy ? 'Unlocking...' : 'Unlock Key Vault'}
          </button>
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
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <select
              value={storageProvider}
              onChange={(e) => setStorageProvider(e.target.value as StorageProvider)}
              style={inputStyle}
            >
              {STORAGE_OPTIONS.map((opt) => (
                <option key={opt.provider} value={opt.provider}>
                  {opt.label}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={folderName}
              onChange={(e) => setFolderName(e.target.value)}
              placeholder="Folder name (e.g. YantraVault)"
              style={inputStyle}
            />
          </div>
          <input
            type="password"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            placeholder="Create Key Vault passphrase (min 4 chars)"
            style={inputStyle}
          />
          <button
            type="button"
            style={primaryBtnStyle}
            disabled={busy}
            onClick={() => void handleCreateVault()}
          >
            {busy ? 'Creating...' : 'Create Workspace & Key Vault'}
          </button>
        </div>
      )}

      {mode === 'invite' && (
        <div style={{ display: 'grid', gap: 8 }}>
          <input
            type="password"
            value={invitePasscode}
            onChange={(e) => setInvitePasscode(e.target.value)}
            placeholder="Enter shared invite passcode"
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

      {status && (
        <div
          role="alert"
          style={{
            padding: '10px 12px',
            borderRadius: 7,
            background: '#FCECE8',
            border: '1px solid #C85A3F',
            fontSize: 12.5,
            color: '#8E2D1E',
            fontWeight: 500,
          }}
        >
          {status}
        </div>
      )}
    </div>
  );
};
