import React, { useEffect, useState } from 'react';
import { YantraAuth } from '../auth/yantraAuth.js';
import { VaultManager } from '../vault/VaultManager.js';
import { GlobalModelCatalog, StorageProvider } from '../types.js';

export interface VaultPanelProps {
  auth: YantraAuth;
  vaultManager: VaultManager;
  onVaultStateChange?: () => void;
}

const STORAGE_TARGETS: Array<{ value: StorageProvider; label: string }> = [
  { value: 'google-drive', label: 'Google Drive' },
  { value: 'onedrive', label: 'Microsoft OneDrive' },
  { value: 'local', label: 'Local Device File' },
];

export const VaultPanel: React.FC<VaultPanelProps> = ({
  auth,
  vaultManager,
  onVaultStateChange,
}) => {
  const [catalog, setCatalog] = useState<GlobalModelCatalog | null>(() =>
    vaultManager.getCachedCatalog()
  );
  const [draftKeys, setDraftKeys] = useState<Record<string, string>>({});
  const [editingLabs, setEditingLabs] = useState<Record<string, boolean>>({});
  const [inviteLabel, setInviteLabel] = useState('');
  const [invitePasscode, setInvitePasscode] = useState('');
  const [vaultShareUrl, setVaultShareUrl] = useState('');
  const [rotatePassphrase, setRotatePassphrase] = useState('');
  const [feedback, setFeedback] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [tick, setTick] = useState(0);

  // Inline Key Vault passphrase / unlock state when locked
  const initialCfg = vaultManager.getKeyVaultStorageConfig();
  const [unlockMode, setUnlockMode] = useState<'unlock' | 'create' | 'invite'>('unlock');
  const [unlockProvider, setUnlockProvider] = useState<StorageProvider>(initialCfg.provider);
  const [unlockFolder, setUnlockFolder] = useState<string>(initialCfg.folderName || 'YantraVault');
  const [unlockFileName, setUnlockFileName] = useState<string>(initialCfg.fileName || 'my-key-vault');
  const [unlockPassphrase, setUnlockPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [sharedPasscode, setSharedPasscode] = useState('');

  useEffect(() => {
    vaultManager
      .fetchGlobalCatalog(true)
      .then((c) => setCatalog(c))
      .catch(() => {});
  }, [vaultManager]);

  const role = vaultManager.getRole();
  const isOwner = role === 'owner';
  const isUnlocked = vaultManager.isVaultUnlocked();
  const maskedKeys = vaultManager.getMaskedLabKeys();
  const issuedInvites = vaultManager.listIssuedInvites();
  const keyVaultCfg = vaultManager.getKeyVaultStorageConfig();
  const unusedVaultProviders = vaultManager.getUnusedVaultKeyProviders();

  // Dynamically derive providers from currently selected models in Model Registry
  const enabledModels = vaultManager.listAllModels().filter((m) => m.protocol !== 'local');
  const activeProvidersMap = new Map<string, { id: string; name: string; modelNames: string[] }>();
  for (const m of enabledModels) {
    const labId = m.labId || m.provider;
    const labName =
      m.labName ||
      catalog?.labs?.find((l) => l.id === labId)?.name ||
      labId;
    const existing = activeProvidersMap.get(labId);
    if (existing) {
      existing.modelNames.push(m.label.replace(`${labName} — `, ''));
    } else {
      activeProvidersMap.set(labId, {
        id: labId,
        name: labName,
        modelNames: [m.label.replace(`${labName} — `, '')],
      });
    }
  }
  const activeProviders = Array.from(activeProvidersMap.values());

  const getMaskedForLab = (labId: string): string => {
    if (maskedKeys[labId]?.masked) return maskedKeys[labId].masked;
    if (vaultManager.hasProviderKey(labId)) {
      const raw = vaultManager.getProviderKey(labId);
      return raw.length > 6 ? `${'•'.repeat(8)}${raw.slice(-4)}` : '••••••';
    }
    return '';
  };

  const handleInlineUnlock = async () => {
    setFeedback('');
    if (!unlockPassphrase.trim()) {
      setFeedback('Enter your Key Vault passphrase.');
      return;
    }
    setIsSaving(true);
    try {
      const desc = vaultManager.getActiveVaultDescriptor();
      await vaultManager.unlockOwnerVault(
        unlockPassphrase.trim(),
        unlockProvider,
        desc?.id,
        unlockFileName.trim() || 'my-key-vault',
        unlockFolder.trim() || 'YantraVault'
      );
      setUnlockPassphrase('');
      setTick((t) => t + 1);
      onVaultStateChange?.();
      setFeedback(`Key Vault unlocked from ${unlockProvider} / ${unlockFolder}.`);
    } catch (err) {
      setFeedback(`Error: ${(err as Error).message || 'Could not unlock Key Vault.'}`);
    } finally {
      setIsSaving(false);
    }
  };

  const handleInlineCreate = async () => {
    setFeedback('');
    if (!unlockPassphrase.trim() || unlockPassphrase.trim().length < 4) {
      setFeedback('Enter a Key Vault passphrase of at least 4 characters.');
      return;
    }
    if (unlockPassphrase.trim() !== confirmPassphrase.trim()) {
      setFeedback('Passphrases do not match.');
      return;
    }
    setIsSaving(true);
    try {
      const cleanFolder = unlockFolder.trim() || 'YantraVault';
      const cleanFile = unlockFileName.trim() || 'my-key-vault';
      vaultManager.createNewOwnerVault(unlockPassphrase.trim());
      const shareUrl = await vaultManager.saveOwnerVault(unlockProvider, cleanFile, cleanFolder);
      if (shareUrl) setVaultShareUrl(shareUrl);
      setUnlockPassphrase('');
      setConfirmPassphrase('');
      setTick((t) => t + 1);
      onVaultStateChange?.();
      setFeedback(`Created Key Vault → ${unlockProvider} / ${cleanFolder} / ${cleanFile}.yantra-vault`);
    } catch (err) {
      setFeedback(`Error: ${(err as Error).message || 'Failed to create Key Vault.'}`);
    } finally {
      setIsSaving(false);
    }
  };

  const handleInlineInvite = async () => {
    setFeedback('');
    if (!sharedPasscode.trim()) {
      setFeedback('Enter the one-time invite passcode.');
      return;
    }
    setIsSaving(true);
    try {
      await vaultManager.acceptSharedAccessInvite(sharedPasscode.trim(), unlockProvider);
      setSharedPasscode('');
      setTick((t) => t + 1);
      onVaultStateChange?.();
      setFeedback('Connected via Read-Only Shared Access.');
    } catch (err) {
      setFeedback(`Error: ${(err as Error).message || 'Could not open shared invite.'}`);
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveKey = async (labId: string) => {
    if (!isOwner) {
      setFeedback('Read-only Shared Access mode: keys cannot be modified or saved in shared mode.');
      return;
    }
    const val = (draftKeys[labId] || '').trim();
    if (!val) return;
    setIsSaving(true);
    setFeedback('');
    try {
      vaultManager.setLabApiKey({ labId, apiKey: val });
      setDraftKeys((prev) => ({ ...prev, [labId]: '' }));
      setEditingLabs((prev) => ({ ...prev, [labId]: false }));
      const shareUrl = await vaultManager.saveOwnerVault(
        keyVaultCfg.provider,
        keyVaultCfg.fileName,
        keyVaultCfg.folderName,
        keyVaultCfg.folderId
      );
      if (shareUrl) setVaultShareUrl(shareUrl);
      setTick((t) => t + 1);
      onVaultStateChange?.();
      setFeedback(
        `Saved key for ${labId} → ${keyVaultCfg.provider} / ${keyVaultCfg.folderName} / ${keyVaultCfg.fileName}.yantra-vault`
      );
    } catch (err) {
      setFeedback(`Error saving ${labId} key: ${(err as Error).message || 'Save failed.'}`);
    } finally {
      setIsSaving(false);
    }
  };

  const handleSendInvite = async () => {
    if (!isOwner) return;
    setFeedback('');
    try {
      if (!invitePasscode.trim()) throw new Error('Enter a one-time invite passcode.');
      await vaultManager.generatePushInviteBundle(
        invitePasscode.trim(),
        vaultShareUrl.trim() || undefined,
        undefined,
        inviteLabel.trim() || 'Shared Member'
      );
      setInviteLabel('');
      setInvitePasscode('');
      setTick((t) => t + 1);
      setFeedback('Encrypted invite bundle downloaded. Share the file and passcode separately.');
    } catch (err) {
      setFeedback((err as Error).message || 'Invite generation failed.');
    }
  };

  const handleRevokeRotate = async () => {
    if (!isOwner) return;
    setFeedback('');
    try {
      await vaultManager.revokeAndRotatePassphrase(
        rotatePassphrase.trim(),
        keyVaultCfg.provider || auth.getDefaultStorageProvider()
      );
      setRotatePassphrase('');
      setTick((t) => t + 1);
      setFeedback('Vault passphrase rotated and re-encrypted. All previous invites are now revoked.');
      onVaultStateChange?.();
    } catch (err) {
      setFeedback((err as Error).message || 'Rotation failed.');
    }
  };

  const btnStyle: React.CSSProperties = {
    padding: '8px 12px',
    borderRadius: '6px',
    border: '1px solid #C8BFB2',
    background: '#FAF7F0',
    color: '#2B2622',
    fontSize: '12.5px',
    fontWeight: 600,
    cursor: 'pointer',
  };

  const primaryBtnStyle: React.CSSProperties = {
    ...btnStyle,
    borderColor: '#B8411E',
    background: '#D8522B',
    color: '#FAF8F3',
  };

  const inputStyle: React.CSSProperties = {
    padding: '8px 10px',
    borderRadius: '6px',
    border: '1px solid #C8BFB2',
    background: '#FBF8F1',
    color: '#2B2622',
    fontSize: '12.5px',
    width: '100%',
    boxSizing: 'border-box',
  };

  if (!isUnlocked) {
    return (
      <div
        key={tick}
        style={{
          padding: '16px',
          borderRadius: '10px',
          border: '1px solid #D6CFC4',
          background: '#FAF7F0',
          display: 'grid',
          gap: '12px',
        }}
      >
        <div>
          <h3
            style={{
              margin: 0,
              fontFamily: 'Garamond, "EB Garamond", Georgia, serif',
              fontSize: '20px',
            }}
          >
            Unlock Ecosystem Key Vault
          </h3>
          <div style={{ fontSize: '12.5px', color: '#635B52', marginTop: 2 }}>
            Enter your Key Vault passphrase to manage API keys across Yantra apps.
          </div>
        </div>

        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          <button
            type="button"
            style={unlockMode === 'unlock' ? primaryBtnStyle : btnStyle}
            onClick={() => {
              setFeedback('');
              setUnlockMode('unlock');
            }}
          >
            Unlock Vault
          </button>
          <button
            type="button"
            style={unlockMode === 'create' ? primaryBtnStyle : btnStyle}
            onClick={() => {
              setFeedback('');
              setUnlockMode('create');
            }}
          >
            Create New Vault
          </button>
          <button
            type="button"
            style={unlockMode === 'invite' ? primaryBtnStyle : btnStyle}
            onClick={() => {
              setFeedback('');
              setUnlockMode('invite');
            }}
          >
            Shared Invite
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '8px' }}>
          <select
            value={unlockProvider}
            onChange={(e) => setUnlockProvider(e.target.value as StorageProvider)}
            style={inputStyle}
          >
            {STORAGE_TARGETS.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
          {unlockMode !== 'invite' && unlockProvider !== 'local' && (
            <>
              <input
                type="text"
                value={unlockFolder}
                onChange={(e) => setUnlockFolder(e.target.value)}
                placeholder="Folder name (e.g. YantraVault)"
                style={inputStyle}
              />
              <input
                type="text"
                value={unlockFileName}
                onChange={(e) => setUnlockFileName(e.target.value)}
                placeholder="Vault file name"
                style={inputStyle}
              />
            </>
          )}
        </div>

        {unlockMode === 'invite' ? (
          <div style={{ display: 'flex', gap: '8px' }}>
            <input
              type="password"
              value={sharedPasscode}
              onChange={(e) => setSharedPasscode(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleInlineInvite();
              }}
              placeholder="One-time shared invite passcode"
              style={{ ...inputStyle, flex: 1 }}
            />
            <button
              type="button"
              style={primaryBtnStyle}
              disabled={isSaving}
              onClick={() => void handleInlineInvite()}
            >
              {isSaving ? 'Connecting...' : 'Open Invite'}
            </button>
          </div>
        ) : (
          <div style={{ display: 'grid', gap: '8px' }}>
            <input
              type="password"
              value={unlockPassphrase}
              onChange={(e) => setUnlockPassphrase(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && unlockMode === 'unlock') void handleInlineUnlock();
              }}
              placeholder={
                unlockMode === 'create'
                  ? 'Create Key Vault passphrase (min 4 chars)'
                  : 'Enter Key Vault passphrase'
              }
              style={inputStyle}
            />
            {unlockMode === 'create' && (
              <input
                type="password"
                value={confirmPassphrase}
                onChange={(e) => setConfirmPassphrase(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleInlineCreate();
                }}
                placeholder="Confirm Key Vault passphrase"
                style={inputStyle}
              />
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                style={primaryBtnStyle}
                disabled={isSaving}
                onClick={() =>
                  void (unlockMode === 'unlock' ? handleInlineUnlock() : handleInlineCreate())
                }
              >
                {isSaving
                  ? 'Working...'
                  : unlockMode === 'unlock'
                  ? 'Unlock Key Vault'
                  : 'Create & Save Vault'}
              </button>
            </div>
          </div>
        )}

        {feedback && (
          <div
            style={{
              padding: '9px 11px',
              borderRadius: '6px',
              background: '#F3EFE6',
              border: '1px solid #C8BFB2',
              fontSize: '12.5px',
              color: feedback.startsWith('Error') ? '#A33E2B' : '#3B342D',
            }}
          >
            {feedback}
          </div>
        )}
      </div>
    );
  }

  return (
    <div key={tick} style={{ display: 'grid', gap: '16px' }}>
      <section
        style={{
          padding: '16px',
          borderRadius: '10px',
          border: '1px solid #D6CFC4',
          background: '#FAF7F0',
          display: 'grid',
          gap: '12px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
          <div>
            <h3
              style={{
                margin: 0,
                fontFamily: 'Garamond, "EB Garamond", Georgia, serif',
                fontSize: '20px',
              }}
            >
              Selected Models &amp; API Keys
            </h3>
            <div style={{ fontSize: '12px', color: '#635B52', marginTop: 2 }}>
              Providers shown below come from your selected models in Tab 1 (Model Registry). Models
              without a saved key are excluded from process mapping.
            </div>
          </div>
          <button
            type="button"
            style={btnStyle}
            onClick={() => {
              vaultManager.lockVault();
              setTick((t) => t + 1);
              onVaultStateChange?.();
            }}
          >
            Lock Vault
          </button>
        </div>

        {!isOwner ? (
          <p style={{ margin: 0, fontSize: '13px', color: '#635B52' }}>
            Connected via Shared Access. API keys are active in memory only; saving and editing are disabled in shared mode.
          </p>
        ) : activeProviders.length === 0 ? (
          <p style={{ margin: 0, fontSize: '13px', color: '#635B52' }}>
            No cloud models are currently selected. Select models from Yantra Kosh in the{' '}
            <strong>Model Registry</strong> tab first.
          </p>
        ) : (
          <div style={{ display: 'grid', gap: '10px' }}>
            {activeProviders.map((lab) => {
              const maskedVal = getMaskedForLab(lab.id);
              const isEditing = editingLabs[lab.id] || !maskedVal;
              return (
                <div
                  key={lab.id}
                  style={{
                    display: 'grid',
                    gap: '6px',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: maskedVal ? '1px solid #E5DED2' : '1px solid #D8522B',
                    background: '#FBF8F1',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <div>
                      <strong style={{ fontSize: '13.5px' }}>{lab.name}</strong>
                      <div style={{ fontSize: '11.5px', color: '#756C62' }}>
                        Selected models: {lab.modelNames.join(', ')}
                      </div>
                    </div>
                    <span
                      style={{
                        fontFamily: 'ui-monospace, monospace',
                        fontSize: '10.5px',
                        color: maskedVal ? '#2E6B3E' : '#A33E2B',
                      }}
                    >
                      {maskedVal ? `● SAVED (${maskedVal})` : '○ KEY REQUIRED'}
                    </span>
                  </div>

                  {!isEditing && maskedVal ? (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontSize: '12px', color: '#4B6352' }}>
                        Stored in {keyVaultCfg.provider} / {keyVaultCfg.folderName}
                      </span>
                      <button
                        type="button"
                        style={btnStyle}
                        onClick={() => setEditingLabs((prev) => ({ ...prev, [lab.id]: true }))}
                      >
                        Replace Key
                      </button>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <input
                        type="password"
                        value={draftKeys[lab.id] || ''}
                        onChange={(e) =>
                          setDraftKeys((prev) => ({ ...prev, [lab.id]: e.target.value }))
                        }
                        placeholder={maskedVal ? 'Paste new API key to replace' : `Enter ${lab.name} API key`}
                        style={{ ...inputStyle, flex: 1 }}
                      />
                      <button
                        type="button"
                        style={btnStyle}
                        disabled={isSaving || !(draftKeys[lab.id] || '').trim()}
                        onClick={() => void handleSaveKey(lab.id)}
                      >
                        Save Key
                      </button>
                      {maskedVal && (
                        <button
                          type="button"
                          style={btnStyle}
                          onClick={() => {
                            setDraftKeys((prev) => ({ ...prev, [lab.id]: '' }));
                            setEditingLabs((prev) => ({ ...prev, [lab.id]: false }));
                          }}
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {unusedVaultProviders.length > 0 && (
          <div
            style={{
              fontSize: '11.5px',
              color: '#756C62',
              borderTop: '1px solid #E5DED2',
              paddingTop: '8px',
            }}
          >
            Other ecosystem keys stored in this vault (ignored in this app&apos;s process mapping,
            preserved automatically on save): <strong>{unusedVaultProviders.join(', ')}</strong>
          </div>
        )}
      </section>

      {isOwner && (
        <section
          style={{
            padding: '16px',
            borderRadius: '10px',
            border: '1px solid #D6CFC4',
            background: '#FAF7F0',
            display: 'grid',
            gap: '12px',
          }}
        >
          <h3
            style={{
              margin: 0,
              fontFamily: 'Garamond, "EB Garamond", Georgia, serif',
              fontSize: '20px',
            }}
          >
            Shared Access &amp; Revocation
          </h3>

          <div style={{ display: 'grid', gap: '8px' }}>
            <input
              type="text"
              value={inviteLabel}
              onChange={(e) => setInviteLabel(e.target.value)}
              placeholder="Recipient label (e.g. Family, Teammate)"
              style={inputStyle}
            />
            <input
              type="text"
              value={vaultShareUrl}
              onChange={(e) => setVaultShareUrl(e.target.value)}
              placeholder="View-Only cloud link to your .yantra-vault file"
              style={inputStyle}
            />
            <div style={{ display: 'flex', gap: '8px' }}>
              <input
                type="password"
                value={invitePasscode}
                onChange={(e) => setInvitePasscode(e.target.value)}
                placeholder="One-time invite passcode"
                style={{ ...inputStyle, flex: 1 }}
              />
              <button type="button" style={btnStyle} onClick={() => void handleSendInvite()}>
                Generate Invite
              </button>
            </div>
          </div>

          {issuedInvites.length > 0 && (
            <div style={{ fontSize: '12px', color: '#5C544C', display: 'grid', gap: '4px' }}>
              <strong>Issued Invites ({issuedInvites.length}):</strong>
              {issuedInvites.map((inv) => (
                <div key={inv.id}>
                  · {inv.label} — {new Date(inv.issuedAt).toLocaleDateString()}
                </div>
              ))}
            </div>
          )}

          <div
            style={{
              borderTop: '1px solid #E5DED2',
              paddingTop: '12px',
              display: 'flex',
              gap: '8px',
              flexWrap: 'wrap',
            }}
          >
            <input
              type="password"
              value={rotatePassphrase}
              onChange={(e) => setRotatePassphrase(e.target.value)}
              placeholder="New vault passphrase to revoke all invites"
              style={{ ...inputStyle, flex: 1, minWidth: '200px' }}
            />
            <button
              type="button"
              onClick={() => void handleRevokeRotate()}
              style={{
                ...btnStyle,
                borderColor: '#A33E2B',
                color: '#A33E2B',
              }}
            >
              Revoke &amp; Rotate Key
            </button>
          </div>
        </section>
      )}

      {feedback && (
        <div
          style={{
            padding: '10px 12px',
            borderRadius: '6px',
            background: '#F3EFE6',
            border: '1px solid #C8BFB2',
            fontSize: '12.5px',
            color: '#3B342D',
          }}
        >
          {feedback}
        </div>
      )}
    </div>
  );
};
