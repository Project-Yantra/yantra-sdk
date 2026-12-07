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

export const WorkspaceGatePanel: React.FC<WorkspaceGatePanelProps> = ({
  auth,
  vaultManager,
  appTitle = 'Saar',
  onWorkspaceReady,
  onSwitchAccount,
}) => {
  const session = auth.getSession();
  const byodProvider: StorageProvider =
    session?.provider === 'google'
      ? 'google-drive'
      : session?.provider === 'microsoft'
      ? 'onedrive'
      : auth.getDefaultStorageProvider() || 'local';

  const [workspaces, setWorkspaces] = useState<WorkspaceConfig[]>(() => vaultManager.listWorkspaces());
  // Auto-select if exactly 1 workspace exists; require selection dialog only if > 1 workspace exists
  const [selectedWsId, setSelectedWsId] = useState<string>(() => {
    const list = vaultManager.listWorkspaces();
    return list.length === 1 ? list[0].id : '';
  });
  const [wsName, setWsName] = useState('Personal Workspace');
  const [passphrase, setPassphrase] = useState('');
  const [invitePasscode, setInvitePasscode] = useState('');
  const [mode, setMode] = useState<'unlock' | 'create' | 'invite'>('unlock');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void vaultManager.fetchGlobalCatalog().catch(() => {});
  }, [vaultManager]);

  const needsWorkspaceSelection = workspaces.length > 1 && !selectedWsId && mode === 'unlock';
  const activeWs = workspaces.find((w) => w.id === selectedWsId) || (workspaces.length === 1 ? workspaces[0] : null);

  const ensureWorkspace = (): WorkspaceConfig => {
    if (activeWs) {
      vaultManager.setActiveWorkspace(activeWs.id);
      return activeWs;
    }
    const loc = vaultManager.saveStorageLocationConfig({
      label: `${byodProvider} / Workspace`,
      provider: byodProvider,
      folderName: 'YantraWorkspace',
    });
    return vaultManager.saveWorkspace({
      name: wsName.trim() || 'Personal Workspace',
      storageId: loc.id,
      vaultId: `vlt_${Date.now()}`,
    });
  };

  const handleUnlockExisting = async () => {
    setStatus('');
    if (!passphrase.trim()) {
      setStatus('Enter your Key Vault passphrase.');
      return;
    }
    setBusy(true);
    try {
      const ws = ensureWorkspace();
      await vaultManager.unlockOwnerVault(passphrase.trim(), byodProvider, ws.vaultId);
      setWorkspaces(vaultManager.listWorkspaces());
      onWorkspaceReady(ws);
    } catch (err) {
      setStatus((err as Error).message);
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
      const loc = vaultManager.saveStorageLocationConfig({
        label: `${byodProvider} / ${wsName.trim() || 'Personal Workspace'}`,
        provider: byodProvider,
        folderName: 'YantraWorkspace',
      });
      const ws = vaultManager.saveWorkspace({
        name: wsName.trim() || 'Personal Workspace',
        storageId: loc.id,
        vaultId: `vlt_${Date.now()}`,
      });
      vaultManager.createNewOwnerVault(passphrase.trim(), ws.vaultId);
      await vaultManager.saveOwnerVault(byodProvider);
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
      setStatus('Enter the shared invite passcode.');
      return;
    }
    setBusy(true);
    try {
      const ws = ensureWorkspace();
      await vaultManager.acceptSharedAccessInvite(invitePasscode.trim(), byodProvider, ws.vaultId);
      setWorkspaces(vaultManager.listWorkspaces());
      onWorkspaceReady(ws);
    } catch (err) {
      setStatus((err as Error).message);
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
            {appTitle.toUpperCase()} · {byodProvider.toUpperCase()} BYOD
          </div>
          <h2 style={{ margin: '2px 0 0', fontFamily: 'Garamond, "EB Garamond", Georgia, serif' }}>
            {session ? session.email : 'Local Device Session'}
          </h2>
        </div>
        {onSwitchAccount && (
          <button type="button" style={btnStyle} onClick={onSwitchAccount} disabled={busy}>
            Switch Account
          </button>
        )}
      </div>

      {/* Mode Switcher */}
      <div style={{ display: 'flex', gap: 8 }}>
        <button
          type="button"
          style={mode === 'unlock' ? primaryBtnStyle : btnStyle}
          onClick={() => setMode('unlock')}
        >
          Unlock Key Vault
        </button>
        <button
          type="button"
          style={mode === 'create' ? primaryBtnStyle : btnStyle}
          onClick={() => setMode('create')}
        >
          New Workspace
        </button>
        <button
          type="button"
          style={mode === 'invite' ? primaryBtnStyle : btnStyle}
          onClick={() => setMode('invite')}
        >
          Shared Invite
        </button>
      </div>

      {/* Multi-Workspace Selector Dialog (ONLY shown when > 1 workspace exists) */}
      {needsWorkspaceSelection ? (
        <div
          style={{
            padding: 14,
            borderRadius: 8,
            border: '1px solid #C8BFB2',
            background: '#FBF8F1',
            display: 'grid',
            gap: 8,
          }}
        >
          <strong style={{ fontSize: 13.5 }}>Select a Workspace ({workspaces.length} found)</strong>
          {workspaces.map((ws) => (
            <button
              key={ws.id}
              type="button"
              style={{ ...btnStyle, textAlign: 'left' }}
              onClick={() => setSelectedWsId(ws.id)}
            >
              {ws.name}
            </button>
          ))}
        </div>
      ) : (
        <>
          {mode === 'unlock' && (
            <div style={{ display: 'grid', gap: 8 }}>
              {activeWs && (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12.5, color: '#5C544C' }}>
                  <span>
                    Workspace: <strong>{activeWs.name}</strong>
                  </span>
                  {workspaces.length > 1 && (
                    <button
                      type="button"
                      style={{ ...btnStyle, padding: '4px 8px', fontSize: 11.5 }}
                      onClick={() => setSelectedWsId('')}
                    >
                      Change WS
                    </button>
                  )}
                </div>
              )}
              <input
                type="password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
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
        </>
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
