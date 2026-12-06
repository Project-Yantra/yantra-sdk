import React, { useState } from 'react';
import { YantraAuth } from '../auth/yantraAuth.js';
import { VaultManager } from '../vault/VaultManager.js';
import { StorageProvider, WorkspaceConfig } from '../types.js';

export interface WorkspaceGatePanelProps {
  auth: YantraAuth;
  vaultManager: VaultManager;
  appTitle?: string;
  onWorkspaceReady: (workspace: WorkspaceConfig) => void;
  onSwitchAccount: () => void;
}

export const WorkspaceGatePanel: React.FC<WorkspaceGatePanelProps> = ({
  auth,
  vaultManager,
  appTitle = 'Saar',
  onWorkspaceReady,
  onSwitchAccount,
}) => {
  const session = auth.getSession();
  const [workspaces, setWorkspaces] = useState<WorkspaceConfig[]>(() => vaultManager.listWorkspaces());
  const [selectedWsId, setSelectedWsId] = useState<string>(
    () => vaultManager.getActiveWorkspace()?.id || workspaces[0]?.id || ''
  );
  const [mode, setMode] = useState<'select' | 'create'>(workspaces.length > 0 ? 'select' : 'create');

  // Unlock state
  const [passphrase, setPassphrase] = useState('');
  const [status, setStatus] = useState('');
  const [isBusy, setIsBusy] = useState(false);

  // Create Workspace state
  const [wsName, setWsName] = useState('Personal');
  const [storageProvider, setStorageProvider] = useState<StorageProvider>(
    auth.getDefaultStorageProvider()
  );
  const [folderName, setFolderName] = useState('Saar_Personal');
  const [vaultMode, setVaultMode] = useState<'create' | 'existing' | 'invite'>('create');
  const [vaultName, setVaultName] = useState('Personal Keys');
  const [existingVaultId, setExistingVaultId] = useState<string>(
    () => vaultManager.listVaultDescriptors()[0]?.id || ''
  );
  const [newPassphrase, setNewPassphrase] = useState('');

  const storageLocations = vaultManager.listStorageLocations();
  const vaultDescriptors = vaultManager.listVaultDescriptors();

  const handleUnlockSelected = async () => {
    const ws = workspaces.find((w) => w.id === selectedWsId);
    if (!ws) return;
    if (!passphrase.trim()) {
      setStatus('Enter your vault passphrase to unlock.');
      return;
    }

    setIsBusy(true);
    setStatus('');
    try {
      const vaultDesc = vaultDescriptors.find((v) => v.id === ws.vaultId);
      vaultManager.setActiveWorkspace(ws.id);

      if (vaultDesc?.role === 'beneficiary') {
        await vaultManager.acceptSharedAccessInvite(passphrase, vaultDesc.storageProvider, vaultDesc.id);
      } else {
        await vaultManager.unlockOwnerVault(
          passphrase,
          vaultDesc?.storageProvider,
          vaultDesc?.id,
          vaultDesc?.fileName || 'my-key-vault'
        );
      }
      onWorkspaceReady(ws);
    } catch (err) {
      setStatus((err as Error).message);
    } finally {
      setIsBusy(false);
    }
  };

  const handleCreateWorkspace = async () => {
    if (!wsName.trim()) {
      setStatus('Enter a workspace name.');
      return;
    }
    if (!newPassphrase.trim()) {
      setStatus('Enter a passphrase for the workspace vault.');
      return;
    }

    setIsBusy(true);
    setStatus('');
    try {
      const stor = vaultManager.saveStorageLocationConfig({
        label: `${wsName.trim()} Storage`,
        provider: storageProvider,
        folderName: folderName.trim() || 'SaarWorkspace',
      });

      let vaultId = existingVaultId;

      if (vaultMode === 'create') {
        const slug = vaultName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'key-vault';
        const desc = vaultManager.saveVaultDescriptor({
          name: vaultName.trim() || 'Personal Keys',
          role: 'owner',
          storageProvider,
          fileName: slug,
        });
        vaultId = desc.id;
        vaultManager.createNewOwnerVault(newPassphrase, desc.id);
        await vaultManager.saveOwnerVault(storageProvider, slug);
      } else if (vaultMode === 'invite') {
        const desc = vaultManager.saveVaultDescriptor({
          name: vaultName.trim() || 'Shared Access Vault',
          role: 'beneficiary',
          storageProvider,
          fileName: 'shared-access-invite',
        });
        vaultId = desc.id;
        await vaultManager.acceptSharedAccessInvite(newPassphrase, storageProvider, desc.id);
      } else {
        const existingDesc = vaultDescriptors.find((v) => v.id === existingVaultId);
        if (!existingDesc) throw new Error('Select an existing vault to link.');
        await vaultManager.unlockOwnerVault(
          newPassphrase,
          existingDesc.storageProvider,
          existingDesc.id,
          existingDesc.fileName
        );
      }

      const created = vaultManager.saveWorkspace({
        name: wsName.trim(),
        storageId: stor.id,
        vaultId,
      });
      setWorkspaces(vaultManager.listWorkspaces());
      onWorkspaceReady(created);
    } catch (err) {
      setStatus((err as Error).message);
    } finally {
      setIsBusy(false);
    }
  };

  const inputStyle: React.CSSProperties = {
    width: '100%',
    boxSizing: 'border-box',
    padding: '10px 12px',
    borderRadius: '6px',
    border: '1px solid #C8BFB2',
    background: '#FAF7F0',
    color: '#2B2622',
    fontSize: '13.5px',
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
          maxWidth: '500px',
          background: '#FBF8F1',
          border: '1px solid #D6CFC4',
          borderRadius: '12px',
          padding: '24px',
          boxShadow: '0 2px 12px rgba(43, 38, 34, 0.05)',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            borderBottom: '1px solid #E5DED2',
            paddingBottom: '12px',
            marginBottom: '18px',
          }}
        >
          <div>
            <h1
              style={{
                margin: 0,
                fontFamily: 'Garamond, "EB Garamond", Georgia, serif',
                fontSize: '26px',
              }}
            >
              {appTitle}
            </h1>
            <div style={{ fontSize: '11.5px', color: '#756C62' }}>
              {session ? `${session.email} (${session.provider.toUpperCase()})` : 'Local Session'}
            </div>
          </div>
          <button
            type="button"
            onClick={onSwitchAccount}
            style={{
              padding: '6px 10px',
              borderRadius: '6px',
              border: '1px solid #C8BFB2',
              background: '#FAF7F0',
              fontSize: '11.5px',
              cursor: 'pointer',
              color: '#4F4840',
            }}
          >
            Switch ID
          </button>
        </div>

        <div style={{ display: 'flex', gap: '8px', marginBottom: '18px' }}>
          <button
            type="button"
            onClick={() => setMode('select')}
            disabled={workspaces.length === 0}
            style={{
              flex: 1,
              padding: '9px',
              borderRadius: '6px',
              border: mode === 'select' ? '1px solid #B85D3B' : '1px solid #D6CFC4',
              background: mode === 'select' ? 'rgba(184, 93, 59, 0.1)' : '#FAF7F0',
              color: mode === 'select' ? '#8E3E22' : '#5C544C',
              fontWeight: 600,
              fontSize: '12.5px',
              cursor: workspaces.length === 0 ? 'not-allowed' : 'pointer',
            }}
          >
            Open Workspace ({workspaces.length})
          </button>
          <button
            type="button"
            onClick={() => setMode('create')}
            style={{
              flex: 1,
              padding: '9px',
              borderRadius: '6px',
              border: mode === 'create' ? '1px solid #B85D3B' : '1px solid #D6CFC4',
              background: mode === 'create' ? 'rgba(184, 93, 59, 0.1)' : '#FAF7F0',
              color: mode === 'create' ? '#8E3E22' : '#5C544C',
              fontWeight: 600,
              fontSize: '12.5px',
              cursor: 'pointer',
            }}
          >
            + New Workspace
          </button>
        </div>

        {mode === 'select' ? (
          <div style={{ display: 'grid', gap: '14px' }}>
            <div style={{ display: 'grid', gap: '8px' }}>
              {workspaces.map((ws) => {
                const stor = storageLocations.find((s) => s.id === ws.storageId);
                const vlt = vaultDescriptors.find((v) => v.id === ws.vaultId);
                const active = ws.id === selectedWsId;
                return (
                  <button
                    key={ws.id}
                    type="button"
                    onClick={() => setSelectedWsId(ws.id)}
                    style={{
                      textAlign: 'left',
                      padding: '12px 14px',
                      borderRadius: '8px',
                      border: active ? '1.5px solid #B85D3B' : '1px solid #D6CFC4',
                      background: active ? '#FDF9F2' : '#FAF7F0',
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 600 }}>
                      <span
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: '50%',
                          background: active ? '#B85D3B' : '#C8BFB2',
                        }}
                      />
                      <span>{ws.name}</span>
                    </div>
                    <div style={{ fontSize: '12px', color: '#756C62', marginTop: '4px', paddingLeft: '16px' }}>
                      Storage: {stor ? `${stor.provider} / ${stor.folderName}` : 'Local'} · Vault:{' '}
                      {vlt ? vlt.name : 'Default'}
                    </div>
                  </button>
                );
              })}
            </div>

            <label style={{ display: 'grid', gap: '5px', fontSize: '12px', fontWeight: 600 }}>
              <span>VAULT PASSPHRASE</span>
              <input
                type="password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder="Enter passphrase to unlock"
                style={inputStyle}
              />
            </label>

            <button
              type="button"
              disabled={isBusy}
              onClick={handleUnlockSelected}
              style={{
                padding: '12px',
                borderRadius: '8px',
                border: 'none',
                background: '#B85D3B',
                color: '#FAF7F0',
                fontWeight: 600,
                fontSize: '14px',
                cursor: 'pointer',
              }}
            >
              {isBusy ? 'Unlocking...' : 'Unlock & Enter Workspace'}
            </button>
          </div>
        ) : (
          <div style={{ display: 'grid', gap: '12px' }}>
            <label style={{ display: 'grid', gap: '4px', fontSize: '12px', fontWeight: 600 }}>
              <span>WORKSPACE NAME</span>
              <input
                type="text"
                value={wsName}
                onChange={(e) => setWsName(e.target.value)}
                placeholder="e.g. Personal, Client Advisory, Family"
                style={inputStyle}
              />
            </label>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <label style={{ display: 'grid', gap: '4px', fontSize: '12px', fontWeight: 600 }}>
                <span>ACTIVE STORAGE</span>
                <select
                  value={storageProvider}
                  onChange={(e) => setStorageProvider(e.target.value as StorageProvider)}
                  style={inputStyle}
                >
                  <option value="google-drive">Google Drive</option>
                  <option value="onedrive">Microsoft OneDrive</option>
                  <option value="local">Local / Apple Picker</option>
                </select>
              </label>

              <label style={{ display: 'grid', gap: '4px', fontSize: '12px', fontWeight: 600 }}>
                <span>FOLDER NAME</span>
                <input
                  type="text"
                  value={folderName}
                  onChange={(e) => setFolderName(e.target.value)}
                  style={inputStyle}
                />
              </label>
            </div>

            <div style={{ display: 'grid', gap: '6px' }}>
              <span style={{ fontSize: '12px', fontWeight: 600 }}>KEY VAULT LINK</span>
              <div style={{ display: 'flex', gap: '6px' }}>
                {(['create', 'existing', 'invite'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    disabled={m === 'existing' && vaultDescriptors.length === 0}
                    onClick={() => setVaultMode(m)}
                    style={{
                      flex: 1,
                      padding: '7px 6px',
                      fontSize: '11.5px',
                      fontWeight: 600,
                      borderRadius: '6px',
                      border: vaultMode === m ? '1px solid #B85D3B' : '1px solid #D6CFC4',
                      background: vaultMode === m ? 'rgba(184, 93, 59, 0.1)' : '#FAF7F0',
                      color: vaultMode === m ? '#8E3E22' : '#5C544C',
                      cursor: 'pointer',
                    }}
                  >
                    {m === 'create' ? 'New Vault' : m === 'existing' ? 'Reuse Vault' : 'Accept Invite'}
                  </button>
                ))}
              </div>
            </div>

            {vaultMode === 'existing' ? (
              <select
                value={existingVaultId}
                onChange={(e) => setExistingVaultId(e.target.value)}
                style={inputStyle}
              >
                {vaultDescriptors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} ({v.storageProvider})
                  </option>
                ))}
              </select>
            ) : (
              <label style={{ display: 'grid', gap: '4px', fontSize: '12px', fontWeight: 600 }}>
                <span>{vaultMode === 'invite' ? 'SHARED VAULT LABEL' : 'VAULT NAME'}</span>
                <input
                  type="text"
                  value={vaultName}
                  onChange={(e) => setVaultName(e.target.value)}
                  style={inputStyle}
                />
              </label>
            )}

            <label style={{ display: 'grid', gap: '4px', fontSize: '12px', fontWeight: 600 }}>
              <span>{vaultMode === 'invite' ? 'INVITE PASSCODE' : 'VAULT PASSPHRASE'}</span>
              <input
                type="password"
                value={newPassphrase}
                onChange={(e) => setNewPassphrase(e.target.value)}
                placeholder="Set or enter passphrase"
                style={inputStyle}
              />
            </label>

            <button
              type="button"
              disabled={isBusy}
              onClick={handleCreateWorkspace}
              style={{
                padding: '12px',
                borderRadius: '8px',
                border: 'none',
                background: '#B85D3B',
                color: '#FAF7F0',
                fontWeight: 600,
                fontSize: '14px',
                cursor: 'pointer',
              }}
            >
              {isBusy ? 'Setting up Workspace...' : 'Create & Enter Workspace'}
            </button>
          </div>
        )}

        {status && (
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
            {status}
          </div>
        )}
      </div>
    </div>
  );
};
