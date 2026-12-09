import React, { useCallback, useEffect, useState } from 'react';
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

interface DriveFolderItem {
  id: string;
  name: string;
}

const STORAGE_OPTIONS: Array<{ provider: StorageProvider; label: string }> = [
  { provider: 'google-drive', label: 'Google Drive' },
  { provider: 'onedrive', label: 'Microsoft OneDrive' },
  { provider: 'local', label: 'Local Device File' },
];

function getInitials(name?: string, email?: string): string {
  const src = (name || email || 'S').trim();
  const parts = src.split(/\s+/);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return src.slice(0, 2).toUpperCase();
}

const syncedCloudSessions = new Set<string>();

export const WorkspaceGatePanel: React.FC<WorkspaceGatePanelProps> = ({
  auth,
  vaultManager,
  appTitle = 'Saar',
  onWorkspaceReady,
  onSwitchAccount,
}) => {
  const session = auth.getSession() as
    | {
        provider?: string;
        email?: string;
        name?: string;
        picture?: string;
        accessToken?: string;
      }
    | null;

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
  const [selectedFolderId, setSelectedFolderId] = useState<string | undefined>(undefined);
  const [passphrase, setPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [invitePasscode, setInvitePasscode] = useState('');
  const [mode, setMode] = useState<'unlock' | 'create' | 'invite'>('unlock');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  // Refresh profile/avatar when hydrateProfile completes after APK deep-link login
  const [, setAuthTick] = useState(0);
  useEffect(() => {
    const onAuthUpdated = () => setAuthTick((t) => t + 1);
    window.addEventListener('yantra:auth-updated', onAuthUpdated);
    return () => window.removeEventListener('yantra:auth-updated', onAuthUpdated);
  }, []);

  // Cloud workspace cache sync state (saar_cache/workspaces.json)
  const [syncingCache, setSyncingCache] = useState(false);

  // Corner DP state (Google picture or Microsoft Graph photo)
  const [avatarUrl, setAvatarUrl] = useState<string | null>(session?.picture || null);

  // Nested Google Drive Folder Picker state
  const [showFolderPicker, setShowFolderPicker] = useState(false);
  const [folderTrail, setFolderTrail] = useState<DriveFolderItem[]>([{ id: 'root', name: 'My Drive' }]);
  const [driveFolders, setDriveFolders] = useState<DriveFolderItem[]>([]);
  const [loadingFolders, setLoadingFolders] = useState(false);
  const [newSubfolderName, setNewSubfolderName] = useState('');

  useEffect(() => {
    let revokedUrl: string | null = null;
    let cancelled = false;

    async function loadAvatar() {
      if (session?.picture) {
        setAvatarUrl(session.picture);
        return;
      }
      if (session?.provider === 'microsoft' && session.accessToken) {
        try {
          const res = await fetch('https://graph.microsoft.com/v1.0/me/photo/$value', {
            headers: { Authorization: `Bearer ${session.accessToken}` },
          });
          if (res.ok) {
            const blob = await res.blob();
            const objUrl = URL.createObjectURL(blob);
            revokedUrl = objUrl;
            if (!cancelled) setAvatarUrl(objUrl);
            return;
          }
        } catch {
          // fallback to initials
        }
      }
      if (!cancelled) setAvatarUrl(null);
    }

    void loadAvatar();
    return () => {
      cancelled = true;
      if (revokedUrl) URL.revokeObjectURL(revokedUrl);
    };
  }, [session?.picture, session?.provider, session?.accessToken]);

  useEffect(() => {
    void vaultManager.fetchGlobalCatalog(true).catch(() => {});
  }, [vaultManager]);

  // 1) Sync workspaces with cloud root cache (saar_cache/workspaces.json) once per sign-in session
  // 2) Reconcile Google Drive workspaces in parallel and push back only if pruned
  const syncAndReconcile = useCallback(
    async (force = false) => {
      const currentSession = auth.getSession();
      const token = currentSession?.accessToken;
      const isCloud =
        currentSession?.provider === 'google' || currentSession?.provider === 'microsoft';
      if (!token || !isCloud) return;

      const sessionKey = `${currentSession.provider}:${currentSession.email || 'user'}`;
      if (!force && syncedCloudSessions.has(sessionKey)) return;

      setSyncingCache(true);
      try {
        await vaultManager.syncWorkspacesWithCloud();
        const syncedList = vaultManager.listWorkspaces();
        setWorkspaces(syncedList);
        setSelectedWsId((prev) =>
          prev && syncedList.some((w) => w.id === prev)
            ? prev
            : vaultManager.getActiveWorkspace()?.id || syncedList[0]?.id || ''
        );

        if (currentSession.provider === 'google' && syncedList.length > 0) {
          const locs = vaultManager.listStorageLocations();
          const prunedFlags = await Promise.all(
            syncedList.map(async (ws) => {
              const loc = locs.find((s) => s.id === ws.storageId);
              if (!loc || loc.provider !== 'google-drive') return false;

              try {
                if (loc.folderId) {
                  const res = await fetch(
                    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(loc.folderId)}?fields=id,trashed`,
                    { headers: { Authorization: `Bearer ${token}` } }
                  );
                  if (res.status === 404) {
                    vaultManager.deleteWorkspace(ws.id);
                    return true;
                  }
                  if (res.ok) {
                    const data = (await res.json()) as { trashed?: boolean };
                    if (data.trashed) {
                      vaultManager.deleteWorkspace(ws.id);
                      return true;
                    }
                  }
                } else if (loc.folderName) {
                  const q = encodeURIComponent(
                    `trashed = false and mimeType = 'application/vnd.google-apps.folder' and name = '${loc.folderName.replace(/'/g, "\\'")}'`
                  );
                  const res = await fetch(
                    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)&pageSize=1`,
                    { headers: { Authorization: `Bearer ${token}` } }
                  );
                  if (res.ok) {
                    const data = (await res.json()) as { files?: Array<{ id: string }> };
                    if (!data.files || data.files.length === 0) {
                      vaultManager.deleteWorkspace(ws.id);
                      return true;
                    }
                  }
                }
              } catch {
                // ignore transient network errors during reconciliation
              }
              return false;
            })
          );

          if (prunedFlags.some(Boolean)) {
            await vaultManager.pushWorkspacesToCloud();
            const refreshed = vaultManager.listWorkspaces();
            setWorkspaces(refreshed);
            setSelectedWsId(refreshed[0]?.id || '');
          }
        }

        syncedCloudSessions.add(sessionKey);
      } catch {
        // ignore transient network errors
      } finally {
        setSyncingCache(false);
      }
    },
    [auth, vaultManager]
  );

  useEffect(() => {
    void syncAndReconcile(false);
  }, [syncAndReconcile]);

  const loadDriveFolders = async (parentId: string) => {
    const token = auth.getSession()?.accessToken;
    if (!token) {
      setStatus('Sign in with Google to browse Google Drive folders.');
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
      setStatus(err instanceof Error ? err.message : 'Unable to load Drive folders.');
    } finally {
      setLoadingFolders(false);
    }
  };

  const handleOpenFolderPicker = () => {
    setShowFolderPicker(true);
    setFolderTrail([{ id: 'root', name: 'My Drive' }]);
    void loadDriveFolders('root');
  };

  const handleEnterFolder = (folder: DriveFolderItem) => {
    setFolderTrail((prev) => [...prev, folder]);
    void loadDriveFolders(folder.id);
  };

  const handleJumpTrail = (index: number) => {
    const nextTrail = folderTrail.slice(0, index + 1);
    setFolderTrail(nextTrail);
    void loadDriveFolders(nextTrail[nextTrail.length - 1].id);
  };

  const handleCreateSubfolder = async () => {
    const clean = newSubfolderName.trim();
    const token = auth.getSession()?.accessToken;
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
      setStatus(err instanceof Error ? err.message : 'Failed to create subfolder.');
    } finally {
      setLoadingFolders(false);
    }
  };

  const handleSelectCurrentFolder = () => {
    const current = folderTrail[folderTrail.length - 1];
    const pathLabel = folderTrail.map((f) => f.name).join(' / ');
    setFolderName(current.id === 'root' ? 'My Drive' : pathLabel);
    setSelectedFolderId(current.id === 'root' ? undefined : current.id);
    setShowFolderPicker(false);
  };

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
      folderId: selectedFolderId,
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
    if (passphrase.trim() !== confirmPassphrase.trim()) {
      setStatus('Passphrases do not match. Re-enter both fields identically.');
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
        folderId: selectedFolderId,
      });
      const ws = vaultManager.saveWorkspace({
        name: wsName.trim() || 'Personal Workspace',
        storageId: loc.id,
        vaultId: `vlt_${Date.now()}`,
      });
      vaultManager.createNewOwnerVault(passphrase.trim(), ws.vaultId);
      await vaultManager.saveOwnerVault(storageProvider, 'my-key-vault', cleanFolder);
      await vaultManager.pushWorkspacesToCloud();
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
    maxWidth: 520,
    margin: '32px auto',
    padding: 22,
    borderRadius: 12,
    border: '1px solid rgba(92, 64, 51, 0.24)',
    background: '#FAF8F3',
    color: '#1C1E21',
    fontFamily: '"EB Garamond", Georgia, serif',
    display: 'grid',
    gap: 14,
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
    padding: '9px 14px',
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
    <div style={boxStyle}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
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
            {appTitle} · {defaultProvider.replace('-', ' ')}
          </div>
          <h2
            style={{
              margin: '2px 0 0',
              fontFamily: '"EB Garamond", Georgia, serif',
              fontSize: 24,
              color: '#1C1E21',
            }}
          >
            Workspace &amp; Key Vault
          </h2>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div
            title={session?.name || 'Signed-in Profile'}
            style={{
              width: 32,
              height: 32,
              borderRadius: '50%',
              border: '1.5px solid #5C4033',
              background: avatarUrl ? '#FAF8F3' : '#E87A36',
              color: '#FAF8F3',
              fontFamily: '"Space Mono", monospace',
              fontSize: 11,
              fontWeight: 700,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              overflow: 'hidden',
              flexShrink: 0,
            }}
          >
            {avatarUrl ? (
              <img
                src={avatarUrl}
                alt="Profile"
                referrerPolicy="no-referrer"
                onError={() => setAvatarUrl(null)}
                style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
              />
            ) : (
              <span>{getInitials(session?.name, session?.email)}</span>
            )}
          </div>

          {onSwitchAccount && (
            <button type="button" style={btnStyle} onClick={onSwitchAccount} disabled={busy}>
              Sign Out
            </button>
          )}
        </div>
      </div>

      {/* Mode Switcher */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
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
            <label style={{ display: 'grid', gap: 4, fontSize: 13.5, fontWeight: 600 }}>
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

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <div style={{ fontSize: 13.5, color: '#5C4033' }}>
              {syncingCache ? (
                <span>Syncing workspaces from {vaultManager.getCacheFolderName()}...</span>
              ) : workspaces.length === 1 && activeWs ? (
                (() => {
                  const loc = vaultManager.listStorageLocations().find((s) => s.id === activeWs.storageId);
                  return (
                    <span>
                      Workspace: <strong>{activeWs.name}</strong>
                      {loc ? ` (${loc.provider} / ${loc.folderName})` : ''}
                    </span>
                  );
                })()
              ) : workspaces.length === 0 ? (
                <span>No saved workspaces found yet.</span>
              ) : null}
            </div>
            {(session?.provider === 'google' || session?.provider === 'microsoft') && (
              <button
                type="button"
                style={{ ...btnStyle, padding: '4px 9px', fontSize: 12 }}
                disabled={syncingCache || busy}
                onClick={() => void syncAndReconcile(true)}
                title={`Refresh workspaces from ${vaultManager.getCacheFolderName()}`}
              >
                {syncingCache ? 'Syncing…' : '↻ Sync'}
              </button>
            )}
          </div>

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

          <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 8, alignItems: 'center' }}>
            <select
              value={storageProvider}
              onChange={(e) => {
                setStorageProvider(e.target.value as StorageProvider);
                setSelectedFolderId(undefined);
              }}
              style={inputStyle}
            >
              {STORAGE_OPTIONS.map((opt) => (
                <option key={opt.provider} value={opt.provider}>
                  {opt.label}
                </option>
              ))}
            </select>
            {storageProvider === 'google-drive' && (
              <button
                type="button"
                style={btnStyle}
                onClick={handleOpenFolderPicker}
                disabled={busy}
              >
                Browse Folders…
              </button>
            )}
          </div>

          <input
            type="text"
            value={folderName}
            onChange={(e) => {
              setFolderName(e.target.value);
              setSelectedFolderId(undefined);
            }}
            placeholder="Folder path / name (e.g. YantraVault)"
            style={inputStyle}
          />

          {/* Nested Google Drive Folder Picker */}
          {showFolderPicker && storageProvider === 'google-drive' && (
            <div
              style={{
                padding: 12,
                borderRadius: 8,
                border: '1px solid #E87A36',
                background: '#EFECE4',
                display: 'grid',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, fontSize: 12.5 }}>
                {folderTrail.map((item, idx) => (
                  <React.Fragment key={item.id}>
                    {idx > 0 && <span>/</span>}
                    <button
                      type="button"
                      onClick={() => handleJumpTrail(idx)}
                      style={{
                        border: 'none',
                        background: 'transparent',
                        padding: 0,
                        cursor: 'pointer',
                        fontWeight: idx === folderTrail.length - 1 ? 700 : 500,
                        color: '#1C1E21',
                        textDecoration: 'underline',
                      }}
                    >
                      {item.name}
                    </button>
                  </React.Fragment>
                ))}
              </div>

              <div
                style={{
                  maxHeight: 150,
                  overflowY: 'auto',
                  display: 'grid',
                  gap: 4,
                  background: '#FAF8F3',
                  padding: 6,
                  borderRadius: 6,
                  border: '1px solid rgba(92, 64, 51, 0.2)',
                }}
              >
                {loadingFolders ? (
                  <span style={{ fontSize: 12.5, color: '#5C4033' }}>Loading folders...</span>
                ) : driveFolders.length === 0 ? (
                  <span style={{ fontSize: 12.5, color: '#5C4033' }}>No subfolders here.</span>
                ) : (
                  driveFolders.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => handleEnterFolder(f)}
                      style={{
                        ...btnStyle,
                        padding: '6px 8px',
                        textAlign: 'left',
                        fontWeight: 500,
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
                  placeholder="New subfolder name"
                  style={{ ...inputStyle, flex: 1 }}
                />
                <button
                  type="button"
                  style={btnStyle}
                  onClick={() => void handleCreateSubfolder()}
                  disabled={loadingFolders || !newSubfolderName.trim()}
                >
                  + Create
                </button>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button
                  type="button"
                  style={btnStyle}
                  onClick={() => setShowFolderPicker(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  style={primaryBtnStyle}
                  onClick={handleSelectCurrentFolder}
                >
                  Use This Folder
                </button>
              </div>
            </div>
          )}

          <input
            type="password"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            placeholder="Create Key Vault passphrase (min 4 chars)"
            style={inputStyle}
          />
          <input
            type="password"
            value={confirmPassphrase}
            onChange={(e) => setConfirmPassphrase(e.target.value)}
            placeholder="Confirm Key Vault passphrase"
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
            border: '1px solid #D8522B',
            fontSize: 13.5,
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
