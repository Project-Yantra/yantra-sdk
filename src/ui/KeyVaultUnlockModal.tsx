import React, { useEffect, useState } from 'react';
import { YantraAuth } from '../auth/yantraAuth.js';
import { VaultManager } from '../vault/VaultManager.js';
import {
  DiscoveredCloudVaultFile,
  KeyVaultStatus,
  PassphrasePersistenceMode,
  StorageProvider,
} from '../types.js';
import { YANTRA_THEME, YantraSealMark } from './YantraBrand.js';

export interface KeyVaultUnlockModalProps {
  isOpen: boolean;
  auth: YantraAuth;
  vaultManager: VaultManager;
  reason?: string;
  preferredVaultId?: string;
  onUnlocked: () => void;
  onVaultStateChange?: () => void;
  onClose: () => void;
}

interface DriveFolderItem {
  id: string;
  name: string;
}


const PasswordEyeButton: React.FC<{
  visible: boolean;
  onToggle: () => void;
  label?: string;
}> = ({ visible, onToggle, label = 'passphrase' }) => (
  <button
    type="button"
    onClick={onToggle}
    aria-label={visible ? `Hide ${label}` : `Show ${label}`}
    title={visible ? `Hide ${label}` : `Show ${label}`}
    style={{
      position: 'absolute',
      right: 8,
      top: '50%',
      transform: 'translateY(-50%)',
      background: 'transparent',
      border: 'none',
      padding: '4px',
      cursor: 'pointer',
      color: YANTRA_THEME.rudraksha,
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      lineHeight: 1,
    }}
  >
    {visible ? (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
        <line x1="1" y1="1" x2="23" y2="23" />
      </svg>
    ) : (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
        <circle cx="12" cy="12" r="3" />
      </svg>
    )}
  </button>
);

type ModalMode = 'manage' | 'unlock' | 'create' | 'invite';
type ConfirmAction = 'none' | 'unlink' | 'delete';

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
  onVaultStateChange,
  onClose,
}) => {
  const [mode, setMode] = useState<ModalMode>('unlock');
  const [selectedVaultId, setSelectedVaultId] = useState<string>('');
  const [provider, setProvider] = useState<StorageProvider>('local');
  const [folderName, setFolderName] = useState<string>('YantraVault');
  const [folderId, setFolderId] = useState<string | undefined>(undefined);
  const [fileName, setFileName] = useState<string>('my-key-vault');
  const [passphrase, setPassphrase] = useState<string>('');
  const [confirmPassphrase, setConfirmPassphrase] = useState<string>('');
  const [savePassphraseMode, setSavePassphraseMode] = useState<PassphrasePersistenceMode>('session');
  const [showPassphrase, setShowPassphrase] = useState<boolean>(false);
  const [showConfirmPassphrase, setShowConfirmPassphrase] = useState<boolean>(false);
  const [showInvitePasscode, setShowInvitePasscode] = useState<boolean>(false);
  const [inviteProvider, setInviteProvider] = useState<StorageProvider>('local');
  const [invitePasscode, setInvitePasscode] = useState<string>('');
  const [linkToWorkspace, setLinkToWorkspace] = useState<boolean>(true);
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [notice, setNotice] = useState<string>('');
  const [tick, setTick] = useState<number>(0);

  // Separate confirmation state for Unlink (keep file) vs Delete (trash file)
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>('none');

  // 1-click Cloud Vault Scanner (.yantra-vault auto-discovery)
  const [scanningCloud, setScanningCloud] = useState<boolean>(false);
  const [discoveredVaults, setDiscoveredVaults] = useState<DiscoveredCloudVaultFile[]>([]);
  const [hasScanned, setHasScanned] = useState<boolean>(false);

  // Nested Google Drive folder picker
  const [showFolderPicker, setShowFolderPicker] = useState<boolean>(false);
  const [folderTrail, setFolderTrail] = useState<DriveFolderItem[]>([{ id: 'root', name: 'My Drive' }]);
  const [driveFolders, setDriveFolders] = useState<DriveFolderItem[]>([]);
  const [loadingFolders, setLoadingFolders] = useState<boolean>(false);
  const [newSubfolderName, setNewSubfolderName] = useState<string>('');

  const syncFromManager = (pickDefaultMode: boolean) => {
    const status: KeyVaultStatus = vaultManager.getKeyVaultStatus();
    const descriptors = vaultManager.listVaultDescriptorsForProvider();
    const lastForProv = vaultManager.getLastVaultIdForProvider();
    const matchedDesc =
      (preferredVaultId ? descriptors.find((d) => d.id === preferredVaultId) : null) ||
      (lastForProv ? descriptors.find((d) => d.id === lastForProv) : null) ||
      vaultManager.getActiveVaultDescriptor();
    const cfg = vaultManager.getKeyVaultStorageConfig(matchedDesc?.id || preferredVaultId);

    const authProv = auth.getSession()?.provider || 'local';
    const defaultCloudProvider: StorageProvider =
      authProv === 'google'
        ? 'google-drive'
        : authProv === 'microsoft'
        ? 'onedrive'
        : cfg.provider;
    const effectiveProvider: StorageProvider =
      matchedDesc?.storageProvider || (authProv === 'google' || authProv === 'microsoft' ? defaultCloudProvider : cfg.provider);

    setSelectedVaultId(matchedDesc?.id || '');
    setProvider(effectiveProvider);
    setFolderName(cfg.folderName || 'YantraVault');
    setFolderId(cfg.folderId);
    setFileName(cfg.fileName || 'my-key-vault');
    const savedPhrase = vaultManager.getSavedVaultPassphrase(matchedDesc?.id || preferredVaultId, cfg.fileName);
    const savedMode = vaultManager.getSavedVaultPassphraseMode(matchedDesc?.id || preferredVaultId, cfg.fileName);
    const defaultMode: PassphrasePersistenceMode =
      savedMode !== 'none'
        ? savedMode
        : vaultManager.isPasskeySupported()
        ? 'passkey'
        : 'session';
    setPassphrase(savedPhrase);
    setConfirmPassphrase(savedPhrase);
    setSavePassphraseMode(defaultMode);
    setShowPassphrase(false);
    setShowConfirmPassphrase(false);
    setShowInvitePasscode(false);
    setInvitePasscode('');
    setConfirmAction('none');
    setShowFolderPicker(false);

    if (pickDefaultMode) {
      if (status === 'unlocked') setMode('manage');
      else if (status === 'locked') setMode('unlock');
      else setMode('create');
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setError('');
    setNotice('');
    setDiscoveredVaults([]);
    setHasScanned(false);
    syncFromManager(true);

    // Auto-locate the Key Vault in the designated YantraVault folder (or legacy folder) on open
    const authProv = auth.getSession()?.provider || 'local';
    if (
      !vaultManager.isVaultUnlocked() &&
      (authProv === 'google' || authProv === 'microsoft')
    ) {
      const cloudProv: StorageProvider = authProv === 'google' ? 'google-drive' : 'onedrive';
      setScanningCloud(true);
      void vaultManager
        .autoDiscoverAndRegisterCloudVault(cloudProv)
        .then((found) => {
          if (cancelled) return;
          if (found) {
            syncFromManager(true);
            setMode('unlock');
            setTick((t) => t + 1);
          }
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setScanningCloud(false);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [isOpen, preferredVaultId, vaultManager]);

  if (!isOpen) return null;

  const vaultStatus = vaultManager.getKeyVaultStatus();
  const isUnlocked = vaultStatus === 'unlocked';
  const isSharedReadOnly = isUnlocked && vaultManager.getRole() !== 'owner';
  const sessionProvider = auth.getSession()?.provider || 'local';
  const descriptors = vaultManager.listVaultDescriptorsForProvider();
  const allDescriptors = vaultManager.listVaultDescriptors();
  const lastForCurrentAuth = vaultManager.getLastVaultIdForProvider();
  const activeWs = vaultManager.getActiveWorkspace();
  const activeVaultId = vaultManager.getActiveVaultId() || selectedVaultId;
  const activeDesc =
    allDescriptors.find((d) => d.id === activeVaultId) ||
    vaultManager.getActiveVaultDescriptor();
  const targetManageVaultId = isUnlocked
    ? vaultManager.getActiveVaultId() || activeDesc?.id || ''
    : selectedVaultId;
  const targetManageDesc = allDescriptors.find((d) => d.id === targetManageVaultId) || null;

  const notifyChange = () => {
    setTick((t) => t + 1);
    onVaultStateChange?.();
  };

  const handleSelectDescriptor = (descId: string) => {
    setSelectedVaultId(descId);
    setConfirmAction('none');
    setError('');
    const match = allDescriptors.find((d) => d.id === descId);
    if (match) {
      setProvider(match.storageProvider);
      setFolderName(match.folderName || 'YantraVault');
      setFolderId(match.folderId);
      setFileName(match.fileName || 'my-key-vault');
      const savedPhrase = vaultManager.getSavedVaultPassphrase(match.id, match.fileName);
      const savedMode = vaultManager.getSavedVaultPassphraseMode(match.id, match.fileName);
      setPassphrase(savedPhrase);
      setSavePassphraseMode(
        savedMode !== 'none'
          ? savedMode
          : vaultManager.isPasskeySupported()
          ? 'passkey'
          : 'session'
      );
    }
  };

  const handleScanCloudVaults = async (targetProvider?: StorageProvider) => {
    const scanProv =
      targetProvider ||
      (provider === 'local' ? auth.getDefaultStorageProvider() : provider);
    if (scanProv === 'local') {
      setError('Switch storage target to Google Drive or OneDrive to scan cloud vaults.');
      return;
    }
    setError('');
    setNotice('');
    setScanningCloud(true);
    setHasScanned(true);
    try {
      const found = await vaultManager.discoverCloudVaultFiles(scanProv);
      setDiscoveredVaults(found);
      if (found.length === 0) {
        setNotice(`No .yantra-vault files found in ${scanProv}. Create a new Key Vault instead.`);
      } else {
        setNotice(
          `Found ${found.length} vault file(s) in ${scanProv}. Tap one below, then enter its passphrase.`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to scan cloud storage.');
    } finally {
      setScanningCloud(false);
    }
  };

  const handlePickDiscoveredVault = (item: DiscoveredCloudVaultFile) => {
    setSelectedVaultId('');
    setProvider(item.provider);
    setFolderName(item.folderName || 'My Drive');
    setFolderId(item.folderId);
    setFileName(item.name.replace(/\.yantra-vault$/i, ''));
    setError('');
    setNotice(`Selected "${item.name}" in ${item.folderName || 'Drive'}. Enter its passphrase to unlock.`);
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

  const persistPassphrasePreference = async (
    rawPhrase: string,
    vaultId: string | undefined,
    cleanFile: string,
    forceResealPasskey = false
  ): Promise<void> => {
    if (savePassphraseMode === 'passkey') {
      if (
        vaultManager.isPasskeySupported() &&
        (forceResealPasskey || !vaultManager.hasPasskeyForVault(vaultId, cleanFile))
      ) {
        const res = await vaultManager.saveVaultPassphraseWithPasskey(rawPhrase, vaultId, cleanFile);
        if (!res.ok) {
          setNotice(res.message);
        }
      }
      return;
    }
    vaultManager.setSavedVaultPassphrase(rawPhrase, savePassphraseMode, vaultId, cleanFile);
  };

  const handleUnlock = async (overridePassphrase?: string) => {
    setError('');
    setNotice('');
    const effectivePhrase = (overridePassphrase ?? passphrase).trim();
    if (!effectivePhrase) {
      setError('Enter your Key Vault passphrase.');
      return;
    }
    setBusy(true);
    try {
      const cleanFile = fileName.trim() || 'my-key-vault';
      await vaultManager.unlockOwnerVault(
        effectivePhrase,
        provider,
        selectedVaultId || undefined,
        cleanFile,
        folderName.trim() || 'YantraVault',
        folderId
      );
      const unlockedId = vaultManager.getActiveVaultId() || selectedVaultId || undefined;
      if (!overridePassphrase) {
        await persistPassphrasePreference(effectivePhrase, unlockedId, cleanFile, false);
      }
      maybeBindWorkspaceVault();
      notifyChange();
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

  const handlePasskeyUnlock = async () => {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const cleanFile = fileName.trim() || 'my-key-vault';
      const decryptedPhrase = await vaultManager.unlockVaultPassphraseWithPasskey(
        selectedVaultId || undefined,
        cleanFile
      );
      setPassphrase(decryptedPhrase);
      await vaultManager.unlockOwnerVault(
        decryptedPhrase,
        provider,
        selectedVaultId || undefined,
        cleanFile,
        folderName.trim() || 'YantraVault',
        folderId
      );
      maybeBindWorkspaceVault();
      notifyChange();
      onUnlocked();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Passkey unlock failed or was cancelled.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreate = async () => {
    setError('');
    setNotice('');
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
      await persistPassphrasePreference(
        passphrase.trim(),
        vaultManager.getActiveVaultId() || undefined,
        cleanFile,
        true
      );
      maybeBindWorkspaceVault();
      notifyChange();
      onUnlocked();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create Key Vault.');
    } finally {
      setBusy(false);
    }
  };

  const handleForgetSavedCredentials = () => {
    const targetId = activeVaultId || selectedVaultId || undefined;
    const cleanFile = fileName.trim() || 'my-key-vault';
    vaultManager.forgetAllSavedPassphrases(targetId, cleanFile);
    setPassphrase('');
    setConfirmPassphrase('');
    setSavePassphraseMode('none');
    setNotice('Forgot saved passphrase and Passkey link for this vault on this device.');
    notifyChange();
  };

  const handleAcceptInvite = async () => {
    setError('');
    setNotice('');
    if (!invitePasscode.trim()) {
      setError('Enter the one-time invite passcode.');
      return;
    }
    setBusy(true);
    try {
      await vaultManager.acceptSharedAccessInvite(invitePasscode.trim(), inviteProvider);
      setInvitePasscode('');
      notifyChange();
      onUnlocked();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid invite passcode or vault unavailable.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveLocation = async () => {
    if (!isUnlocked || isSharedReadOnly) return;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const cleanFolder = folderName.trim() || 'YantraVault';
      const cleanFile = fileName.trim() || 'my-key-vault';
      await vaultManager.saveOwnerVault(provider, cleanFile, cleanFolder, folderId);
      notifyChange();
      setNotice(`Saved Key Vault → ${provider} / ${cleanFolder} / ${cleanFile}.yantra-vault`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save Key Vault.');
    } finally {
      setBusy(false);
    }
  };

  const handleLockVault = () => {
    vaultManager.lockVault();
    setConfirmAction('none');
    setError('');
    setNotice('Key Vault locked. Your tapes and workspaces remain open.');
    syncFromManager(true);
    notifyChange();
  };

  const handleConfirmUnlink = async () => {
    if (!targetManageVaultId) return;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await vaultManager.unlinkVaultDescriptor(targetManageVaultId);
      setConfirmAction('none');
      setNotice(
        'Unlinked Key Vault from Yantra. Your .yantra-vault file was left untouched in storage.'
      );
      syncFromManager(true);
      notifyChange();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to unlink Key Vault.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!targetManageVaultId) return;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const res = await vaultManager.deleteVaultAndTrashFile(targetManageVaultId);
      setConfirmAction('none');
      syncFromManager(false);
      setMode('create');
      notifyChange();
      if (res.isLocal) {
        setNotice(
          'Removed local Key Vault from Yantra (delete the .yantra-vault file from your device folder manually). You can now create a new Key Vault below.'
        );
      } else if (res.trashedInCloud) {
        setNotice(
          'Moved Key Vault file to Cloud Trash / Recycle Bin and reset Yantra. Your workspaces and tapes are untouched — create a fresh Key Vault below.'
        );
      } else {
        setNotice(
          'Removed Key Vault from Yantra (cloud file was already missing). Create a fresh Key Vault below.'
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete Key Vault.');
    } finally {
      setBusy(false);
    }
  };

  const inputStyle: React.CSSProperties = {
    padding: '9px 11px',
    borderRadius: 7,
    border: `1px solid ${YANTRA_THEME.border}`,
    background: YANTRA_THEME.shweta,
    color: YANTRA_THEME.masi,
    fontFamily: YANTRA_THEME.serifFont,
    fontSize: 15,
    width: '100%',
    boxSizing: 'border-box',
  };

  const btnStyle: React.CSSProperties = {
    padding: '8px 12px',
    borderRadius: 7,
    border: `1px solid ${YANTRA_THEME.border}`,
    background: YANTRA_THEME.vibhuti,
    color: YANTRA_THEME.masi,
    fontFamily: YANTRA_THEME.serifFont,
    fontSize: 14,
    fontWeight: 600,
    cursor: 'pointer',
  };

  const primaryBtnStyle: React.CSSProperties = {
    ...btnStyle,
    background: `linear-gradient(180deg, ${YANTRA_THEME.kesari} 0%, ${YANTRA_THEME.agni} 100%)`,
    borderColor: YANTRA_THEME.agniDark,
    color: YANTRA_THEME.shweta,
  };

  const dangerBtnStyle: React.CSSProperties = {
    ...btnStyle,
    borderColor: YANTRA_THEME.danger,
    color: YANTRA_THEME.danger,
    background: '#FCECE8',
  };

  const statusBadgeText =
    vaultStatus === 'unlocked'
      ? isSharedReadOnly
        ? 'UNLOCKED · SHARED READ-ONLY'
        : 'UNLOCKED'
      : vaultStatus === 'locked'
      ? 'LOCKED'
      : 'NOT SET UP';

  const statusBadgeColor =
    vaultStatus === 'unlocked'
      ? YANTRA_THEME.sage
      : vaultStatus === 'locked'
      ? YANTRA_THEME.chandanInk
      : YANTRA_THEME.danger;

  const passkeySupported = vaultManager.isPasskeySupported();
  const cleanVaultLabel = (fileName.trim() || 'my-key-vault').replace(/\.yantra-vault$/i, '');
  const vaultUsernameHint = `yantra-vault · ${cleanVaultLabel}`;
  const hasPasskeyForSelected =
    passkeySupported && vaultManager.hasPasskeyForVault(selectedVaultId || activeVaultId || undefined, cleanVaultLabel);
  const currentSavedMode = vaultManager.getSavedVaultPassphraseMode(
    activeVaultId || selectedVaultId || undefined,
    cleanVaultLabel
  );
  const hasAnySavedPassphrase = hasPasskeyForSelected || currentSavedMode !== 'none';

  const hiddenUsernameStyle: React.CSSProperties = {
    position: 'absolute',
    width: 1,
    height: 1,
    opacity: 0,
    pointerEvents: 'none',
  };

  const renderStoragePickerFields = (showFileNameOnLocal: boolean) => (
    <>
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
            style={{ ...inputStyle, fontFamily: YANTRA_THEME.monoFont, fontSize: 12 }}
          />
        </div>
      )}

      {provider === 'local' && showFileNameOnLocal && (
        <input
          type="text"
          value={fileName}
          onChange={(e) => setFileName(e.target.value)}
          placeholder="Vault file name (e.g. my-key-vault)"
          style={{ ...inputStyle, fontFamily: YANTRA_THEME.monoFont, fontSize: 12 }}
        />
      )}

      {showFolderPicker && provider === 'google-drive' && (
        <div
          style={{
            padding: 10,
            borderRadius: 7,
            border: `1px solid ${YANTRA_THEME.kesari}`,
            background: YANTRA_THEME.vibhuti,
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
                    fontFamily: YANTRA_THEME.serifFont,
                    fontWeight: idx === folderTrail.length - 1 ? 700 : 400,
                    color: YANTRA_THEME.masi,
                  }}
                >
                  {f.name}
                </button>
              </React.Fragment>
            ))}
          </div>
          <div style={{ maxHeight: 120, overflowY: 'auto', display: 'grid', gap: 4 }}>
            {loadingFolders ? (
              <span style={{ fontSize: 12.5, color: YANTRA_THEME.rudraksha }}>Loading folders...</span>
            ) : driveFolders.length === 0 ? (
              <span style={{ fontSize: 12.5, color: YANTRA_THEME.rudraksha }}>No subfolders here.</span>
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
    </>
  );

  const renderSeparateUnlinkAndDelete = () => {
    if (!targetManageDesc) return null;
    return (
      <div
        style={{
          marginTop: 4,
          paddingTop: 10,
          borderTop: `1px solid ${YANTRA_THEME.borderSubtle}`,
          display: 'grid',
          gap: 8,
        }}
      >
        <div
          style={{
            fontFamily: YANTRA_THEME.monoFont,
            fontSize: 10,
            letterSpacing: '0.07em',
            color: YANTRA_THEME.rudraksha,
          }}
        >
          VAULT MAINTENANCE ({targetManageDesc.name})
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            style={btnStyle}
            disabled={busy}
            onClick={() => setConfirmAction(confirmAction === 'unlink' ? 'none' : 'unlink')}
          >
            Unlink Vault (Keep File)
          </button>
          <button
            type="button"
            style={dangerBtnStyle}
            disabled={busy}
            onClick={() => setConfirmAction(confirmAction === 'delete' ? 'none' : 'delete')}
          >
            Delete Vault &amp; Recreate…
          </button>
        </div>

        {confirmAction === 'unlink' && (
          <div
            style={{
              padding: 10,
              borderRadius: 7,
              background: YANTRA_THEME.vibhuti,
              border: `1px solid ${YANTRA_THEME.borderStrong}`,
              display: 'grid',
              gap: 8,
              fontSize: 13.5,
            }}
          >
            <div>
              <strong>Unlink &quot;{targetManageDesc.name}&quot;?</strong> Removes this vault from Yantra
              and clears workspace links. Your <code style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: 11 }}>.yantra-vault</code> file stays safely in{' '}
              {targetManageDesc.storageProvider}.
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" style={btnStyle} onClick={() => setConfirmAction('none')}>
                Cancel
              </button>
              <button
                type="button"
                style={primaryBtnStyle}
                disabled={busy}
                onClick={() => void handleConfirmUnlink()}
              >
                {busy ? 'Unlinking...' : 'Confirm Unlink'}
              </button>
            </div>
          </div>
        )}

        {confirmAction === 'delete' && (
          <div
            style={{
              padding: 10,
              borderRadius: 7,
              background: '#FCECE8',
              border: `1px solid ${YANTRA_THEME.agni}`,
              display: 'grid',
              gap: 8,
              fontSize: 13.5,
              color: '#5C1E14',
            }}
          >
            <div>
              <strong>Delete &quot;{targetManageDesc.name}&quot;?</strong>{' '}
              {targetManageDesc.storageProvider === 'local'
                ? 'Removes this local vault reference from Yantra so you can create a new one.'
                : `Moves the .yantra-vault file to ${targetManageDesc.storageProvider} Trash / Recycle Bin and resets Yantra so you can recreate a new Key Vault. Your workspaces and tapes are never touched.`}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" style={btnStyle} onClick={() => setConfirmAction('none')}>
                Cancel
              </button>
              <button
                type="button"
                style={dangerBtnStyle}
                disabled={busy}
                onClick={() => void handleConfirmDelete()}
              >
                {busy ? 'Deleting...' : 'Confirm Delete & Reset'}
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      key={tick}
      role="dialog"
      aria-modal="true"
      aria-label="Ecosystem Key Vault Modal"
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
          maxWidth: 512,
          maxHeight: '90vh',
          overflowY: 'auto',
          background: YANTRA_THEME.shweta,
          color: YANTRA_THEME.masi,
          border: `1px solid ${YANTRA_THEME.borderStrong}`,
          borderTop: `3px solid ${YANTRA_THEME.agni}`,
          borderRadius: 12,
          padding: 20,
          boxShadow: '0 16px 40px rgba(28, 30, 33, 0.28)',
          fontFamily: YANTRA_THEME.serifFont,
          display: 'grid',
          gap: 12,
        }}
      >
        {/* Header with Locked Yantra Celestial Astrolabe Seal */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
            <YantraSealMark size={36} />
            <div>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  flexWrap: 'wrap',
                  fontFamily: YANTRA_THEME.monoFont,
                  fontSize: 10,
                  letterSpacing: '0.09em',
                  color: YANTRA_THEME.rudraksha,
                }}
              >
                <span>YANTRA KEY VAULT · {sessionProvider.toUpperCase()}</span>
                <span style={{ color: statusBadgeColor, fontWeight: 700 }}>● {statusBadgeText}</span>
              </div>
              <h3 style={{ margin: '2px 0 0', fontSize: 22, color: YANTRA_THEME.masi, lineHeight: 1.1 }}>
                Key Vault Control
              </h3>
            </div>
          </div>
          <button type="button" style={btnStyle} disabled={busy} onClick={onClose}>
            ✕
          </button>
        </div>

        {reason && (
          <div
            style={{
              padding: '8px 11px',
              borderRadius: 7,
              background: 'rgba(194, 155, 56, 0.13)',
              border: `1px solid ${YANTRA_THEME.chandan}`,
              fontSize: 14,
              color: YANTRA_THEME.rudraksha,
            }}
          >
            {reason}
          </div>
        )}

        {/* Mode Switcher */}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {isUnlocked && (
            <button
              type="button"
              style={mode === 'manage' ? primaryBtnStyle : btnStyle}
              onClick={() => {
                setError('');
                setConfirmAction('none');
                setMode('manage');
              }}
            >
              Active Vault
            </button>
          )}
          <button
            type="button"
            style={mode === 'unlock' ? primaryBtnStyle : btnStyle}
            onClick={() => {
              setError('');
              setConfirmAction('none');
              setMode('unlock');
            }}
          >
            {isUnlocked ? 'Switch / Open' : 'Open Existing'}
          </button>
          <button
            type="button"
            style={mode === 'create' ? primaryBtnStyle : btnStyle}
            onClick={() => {
              setError('');
              setConfirmAction('none');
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
              setConfirmAction('none');
              setMode('invite');
            }}
          >
            Shared Invite
          </button>
        </div>

        {/* MANAGE ACTIVE VAULT MODE */}
        {mode === 'manage' && isUnlocked && (
          <div style={{ display: 'grid', gap: 10 }}>
            <div
              style={{
                padding: 12,
                borderRadius: 8,
                background: YANTRA_THEME.vibhuti,
                border: `1px solid ${YANTRA_THEME.border}`,
                display: 'grid',
                gap: 6,
              }}
            >
              <div style={{ fontSize: 15.5, fontWeight: 700, color: YANTRA_THEME.masi }}>
                {isSharedReadOnly
                  ? 'Shared Access Key Vault (Read-Only)'
                  : activeDesc?.name || `${fileName} (${provider} / ${folderName})`}
              </div>
              <div style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: 11, color: YANTRA_THEME.rudraksha }}>
                {isSharedReadOnly
                  ? 'API keys are active in memory for this session only.'
                  : `${provider} / ${folderName} / ${fileName}.yantra-vault`}
              </div>
              <div style={{ display: 'flex', gap: 8, marginTop: 4, flexWrap: 'wrap', alignItems: 'center' }}>
                <button type="button" style={primaryBtnStyle} onClick={handleLockVault}>
                  Lock Key Vault
                </button>
                {!isSharedReadOnly && hasAnySavedPassphrase && (
                  <button
                    type="button"
                    style={btnStyle}
                    disabled={busy}
                    onClick={handleForgetSavedCredentials}
                    title="Explicitly forget saved passphrase / Passkey (Lock & Log Out keep it intact)"
                  >
                    Forget Saved Passphrase
                  </button>
                )}
              </div>
              {!isSharedReadOnly && (
                <div style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: 10, color: YANTRA_THEME.rudraksha, marginTop: 2 }}>
                  {hasPasskeyForSelected
                    ? '🔐 SYSTEM PASSKEY ACTIVE — Preserved across Lock & Log Out'
                    : currentSavedMode === 'device'
                    ? '💾 SAVED ON THIS DEVICE — Preserved across Lock & Log Out'
                    : currentSavedMode === 'session'
                    ? '● SAVED FOR THIS SESSION — OS Password Manager autofill enabled'
                    : '○ OS PASSWORD MANAGER AUTOFILL ONLY'}
                </div>
              )}
            </div>

            {!isSharedReadOnly && (
              <div style={{ display: 'grid', gap: 8 }}>
                {provider !== 'local' &&
                  folderName.trim().toLowerCase() !== 'yantravault' && (
                    <div
                      style={{
                        padding: '9px 11px',
                        borderRadius: 8,
                        background: 'rgba(194, 155, 56, 0.14)',
                        border: `1px solid ${YANTRA_THEME.chandan}`,
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                        flexWrap: 'wrap',
                        fontSize: 13.5,
                      }}
                    >
                      <span>
                        Move vault into the standard <strong>YantraVault</strong> folder so Saar &amp; Kosh find it automatically?
                      </span>
                      <button
                        type="button"
                        style={primaryBtnStyle}
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          setError('');
                          try {
                            await vaultManager.saveOwnerVault(
                              provider,
                              fileName.trim() || 'my-key-vault',
                              'YantraVault',
                              undefined
                            );
                            syncFromManager(false);
                            notifyChange();
                            setNotice('Saved Key Vault into designated YantraVault folder.');
                          } catch (err) {
                            setError(err instanceof Error ? err.message : 'Move failed.');
                          } finally {
                            setBusy(false);
                          }
                        }}
                      >
                        Save to YantraVault
                      </button>
                    </div>
                  )}
                <strong style={{ fontSize: 14.5 }}>Save / Move Vault Location</strong>
                {renderStoragePickerFields(true)}
                <button
                  type="button"
                  style={btnStyle}
                  disabled={busy}
                  onClick={() => void handleSaveLocation()}
                >
                  {busy ? 'Saving...' : 'Save Vault to This Location'}
                </button>
              </div>
            )}

            {!isSharedReadOnly && renderSeparateUnlinkAndDelete()}
          </div>
        )}

        {/* OPEN / UNLOCK EXISTING VAULT MODE */}
        {mode === 'unlock' && (
          <div style={{ display: 'grid', gap: 8 }}>
            {descriptors.length > 0 && (
              <label style={{ display: 'grid', gap: 4, fontSize: 13.5, fontWeight: 600 }}>
                <span>
                  Saved Key Vaults ({sessionProvider === 'microsoft' ? 'OneDrive & Local' : sessionProvider === 'google' ? 'Google Drive & Local' : 'Local'})
                </span>
                <select
                  value={selectedVaultId}
                  onChange={(e) => handleSelectDescriptor(e.target.value)}
                  style={inputStyle}
                >
                  <option value="">Custom folder / scan cloud below</option>
                  {descriptors.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.id === lastForCurrentAuth ? `★ ${d.name}` : d.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {/* 1-Click Cloud Scanner for Existing .yantra-vault Files */}
            {provider !== 'local' && (
              <div
                style={{
                  padding: 10,
                  borderRadius: 8,
                  background: YANTRA_THEME.vibhuti,
                  border: `1px solid ${YANTRA_THEME.border}`,
                  display: 'grid',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 13.5, color: YANTRA_THEME.rudraksha }}>
                    Find existing <code style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: 11 }}>.yantra-vault</code> files across your cloud folders:
                  </span>
                  <button
                    type="button"
                    style={btnStyle}
                    disabled={scanningCloud || busy}
                    onClick={() => void handleScanCloudVaults(provider)}
                  >
                    {scanningCloud ? 'Scanning…' : `Scan ${provider === 'google-drive' ? 'Google Drive' : 'OneDrive'}`}
                  </button>
                </div>

                {hasScanned && discoveredVaults.length > 0 && (
                  <div style={{ display: 'grid', gap: 4, maxHeight: 140, overflowY: 'auto' }}>
                    {discoveredVaults.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        style={{
                          ...btnStyle,
                          background: YANTRA_THEME.shweta,
                          textAlign: 'left',
                          padding: '6px 9px',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 8,
                        }}
                        onClick={() => handlePickDiscoveredVault(item)}
                      >
                        <span style={{ fontSize: 13.5 }}>
                          🔑 <strong>{item.name}</strong>{' '}
                          <span style={{ color: YANTRA_THEME.rudraksha }}>({item.folderName || 'Drive'})</span>
                        </span>
                        {item.modifiedTime && (
                          <span style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: 10, color: YANTRA_THEME.rudraksha }}>
                            {new Date(item.modifiedTime).toLocaleDateString()}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {renderStoragePickerFields(false)}

            <form
              autoComplete="on"
              onSubmit={(e) => {
                e.preventDefault();
                void handleUnlock();
              }}
              style={{ display: 'grid', gap: 8 }}
            >
              <input
                type="text"
                name="username"
                autoComplete="username"
                value={vaultUsernameHint}
                readOnly
                tabIndex={-1}
                aria-hidden="true"
                style={hiddenUsernameStyle}
              />

              {hasPasskeyForSelected && (
                <button
                  type="button"
                  style={{
                    ...btnStyle,
                    background: 'rgba(194, 155, 56, 0.16)',
                    borderColor: YANTRA_THEME.chandan,
                    color: YANTRA_THEME.chandanInk,
                  }}
                  disabled={busy}
                  onClick={() => void handlePasskeyUnlock()}
                >
                  {busy ? 'Verifying Passkey...' : '🔐 Unlock with System Passkey'}
                </button>
              )}

              <div style={{ position: 'relative' }}>
                <input
                  type={showPassphrase ? 'text' : 'password'}
                  name="password"
                  autoComplete="current-password"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  placeholder="Enter Key Vault passphrase (OS Keychain / Passkey)"
                  style={{ ...inputStyle, paddingRight: 36 }}
                />
                <PasswordEyeButton
                  visible={showPassphrase}
                  onToggle={() => setShowPassphrase((v) => !v)}
                  label="Key Vault passphrase"
                />
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', fontSize: 13, color: YANTRA_THEME.rudraksha }}>
                <span>Re-entry ease:</span>
                <select
                  value={savePassphraseMode}
                  onChange={(e) => setSavePassphraseMode(e.target.value as PassphrasePersistenceMode)}
                  style={{ ...inputStyle, width: 'auto', padding: '4px 8px', fontSize: 12.5 }}
                >
                  {passkeySupported && (
                    <option value="passkey">System Passkey (Biometric · recommended)</option>
                  )}
                  <option value="session">This session only (OS autofill ready)</option>
                  <option value="device">This device (across reloads &amp; Log Out)</option>
                  <option value="none">OS Password Manager autofill only</option>
                </select>
              </div>

              {activeWs && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13.5, color: YANTRA_THEME.rudraksha }}>
                  <input
                    type="checkbox"
                    checked={linkToWorkspace}
                    onChange={(e) => setLinkToWorkspace(e.target.checked)}
                  />
                  Remember as preferred Key Vault for &quot;{activeWs.name}&quot;
                </label>
              )}

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="submit"
                  style={{ ...primaryBtnStyle, flex: 1 }}
                  disabled={busy}
                >
                  {busy ? 'Unlocking...' : 'Unlock Key Vault'}
                </button>
                {hasAnySavedPassphrase && (
                  <button
                    type="button"
                    style={btnStyle}
                    disabled={busy}
                    onClick={handleForgetSavedCredentials}
                    title="Forget saved passphrase / Passkey on this device"
                  >
                    Forget Saved
                  </button>
                )}
              </div>
            </form>

            {!isUnlocked && targetManageDesc && renderSeparateUnlinkAndDelete()}
          </div>
        )}

        {/* CREATE NEW KEY VAULT MODE */}
        {mode === 'create' && (
          <div style={{ display: 'grid', gap: 8 }}>
            {vaultStatus === 'unconfigured' && (
              <div
                style={{
                  padding: '8px 10px',
                  borderRadius: 7,
                  background: YANTRA_THEME.vibhuti,
                  border: `1px solid ${YANTRA_THEME.border}`,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 8,
                  flexWrap: 'wrap',
                  fontSize: 13.5,
                }}
              >
                <span>Already saved a vault in an older workspace folder?</span>
                <button
                  type="button"
                  style={{ ...btnStyle, padding: '4px 9px', fontSize: 12.5 }}
                  onClick={() => {
                    const cloudProv =
                      auth.getSession()?.provider === 'google'
                        ? 'google-drive'
                        : auth.getSession()?.provider === 'microsoft'
                        ? 'onedrive'
                        : provider;
                    setProvider(cloudProv);
                    setMode('unlock');
                    if (cloudProv !== 'local') {
                      void handleScanCloudVaults(cloudProv);
                    }
                  }}
                >
                  Scan Cloud &amp; Open →
                </button>
              </div>
            )}

            {renderStoragePickerFields(true)}

            <form
              autoComplete="on"
              onSubmit={(e) => {
                e.preventDefault();
                void handleCreate();
              }}
              style={{ display: 'grid', gap: 8 }}
            >
              <input
                type="text"
                name="username"
                autoComplete="username"
                value={vaultUsernameHint}
                readOnly
                tabIndex={-1}
                aria-hidden="true"
                style={hiddenUsernameStyle}
              />
              <div style={{ position: 'relative' }}>
                <input
                  type={showPassphrase ? 'text' : 'password'}
                  name="password"
                  autoComplete="new-password"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  placeholder="Create Key Vault passphrase (min 4 chars)"
                  style={{ ...inputStyle, paddingRight: 36 }}
                />
                <PasswordEyeButton
                  visible={showPassphrase}
                  onToggle={() => setShowPassphrase((v) => !v)}
                  label="new Key Vault passphrase"
                />
              </div>
              <div style={{ position: 'relative' }}>
                <input
                  type={showConfirmPassphrase ? 'text' : 'password'}
                  name="confirm-password"
                  autoComplete="new-password"
                  value={confirmPassphrase}
                  onChange={(e) => setConfirmPassphrase(e.target.value)}
                  placeholder="Confirm Key Vault passphrase"
                  style={{ ...inputStyle, paddingRight: 36 }}
                />
                <PasswordEyeButton
                  visible={showConfirmPassphrase}
                  onToggle={() => setShowConfirmPassphrase((v) => !v)}
                  label="confirm passphrase"
                />
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', fontSize: 13, color: YANTRA_THEME.rudraksha }}>
                <span>Re-entry ease:</span>
                <select
                  value={savePassphraseMode}
                  onChange={(e) => setSavePassphraseMode(e.target.value as PassphrasePersistenceMode)}
                  style={{ ...inputStyle, width: 'auto', padding: '4px 8px', fontSize: 12.5 }}
                >
                  {passkeySupported && (
                    <option value="passkey">System Passkey (Biometric · recommended)</option>
                  )}
                  <option value="session">This session only (OS autofill ready)</option>
                  <option value="device">This device (across reloads &amp; Log Out)</option>
                  <option value="none">OS Password Manager autofill only</option>
                </select>
              </div>

              {activeWs && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13.5, color: YANTRA_THEME.rudraksha }}>
                  <input
                    type="checkbox"
                    checked={linkToWorkspace}
                    onChange={(e) => setLinkToWorkspace(e.target.checked)}
                  />
                  Remember as preferred Key Vault for &quot;{activeWs.name}&quot;
                </label>
              )}

              <button
                type="submit"
                style={primaryBtnStyle}
                disabled={busy}
              >
                {busy ? 'Creating...' : 'Create & Save Key Vault'}
              </button>
            </form>
          </div>
        )}

        {/* SHARED INVITE MODE */}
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
            <div style={{ position: 'relative' }}>
              <input
                type={showInvitePasscode ? 'text' : 'password'}
                value={invitePasscode}
                onChange={(e) => setInvitePasscode(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleAcceptInvite();
                }}
                placeholder="Enter one-time invite passcode"
                style={{ ...inputStyle, paddingRight: 36 }}
              />
              <PasswordEyeButton
                visible={showInvitePasscode}
                onToggle={() => setShowInvitePasscode((v) => !v)}
                label="invite passcode"
              />
            </div>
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

        {notice && (
          <div
            style={{
              padding: '9px 11px',
              borderRadius: 7,
              background: '#EEF5EF',
              border: `1px solid ${YANTRA_THEME.sage}`,
              fontSize: 13.5,
              color: '#1E4A2A',
            }}
          >
            {notice}
          </div>
        )}

        {error && (
          <div
            role="alert"
            style={{
              padding: '9px 11px',
              borderRadius: 7,
              background: '#FCECE8',
              border: `1px solid ${YANTRA_THEME.agni}`,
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
