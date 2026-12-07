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
  const initialCfg = vaultManager.getKeyVaultStorageConfig();
  const [catalog, setCatalog] = useState<GlobalModelCatalog | null>(() =>
    vaultManager.getCachedCatalog()
  );
  const [draftKeys, setDraftKeys] = useState<Record<string, string>>({});
  const [editingLabs, setEditingLabs] = useState<Record<string, boolean>>({});
  const [storageTarget, setStorageTarget] = useState<StorageProvider>(initialCfg.provider);
  const [folderName, setFolderName] = useState<string>(initialCfg.folderName || 'YantraVault');
  const [vaultFileName, setVaultFileName] = useState<string>(initialCfg.fileName || 'my-key-vault');
  const [showSaveDialog, setShowSaveDialog] = useState<boolean>(false);
  const [inviteLabel, setInviteLabel] = useState('');
  const [invitePasscode, setInvitePasscode] = useState('');
  const [vaultShareUrl, setVaultShareUrl] = useState('');
  const [rotatePassphrase, setRotatePassphrase] = useState('');
  const [feedback, setFeedback] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [tick, setTick] = useState(0);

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

  const persistToChosenLocation = async (successPrefix: string) => {
    const cleanFolder = folderName.trim() || 'YantraVault';
    const cleanFile = vaultFileName.trim() || 'my-key-vault';
    auth.setDefaultStorageProvider(storageTarget);
    const shareUrl = await vaultManager.saveOwnerVault(storageTarget, cleanFile, cleanFolder);
    if (shareUrl) setVaultShareUrl(shareUrl);
    setTick((t) => t + 1);
    onVaultStateChange?.();
    setFeedback(`${successPrefix} → ${storageTarget} / ${cleanFolder} / ${cleanFile}.yantra-vault`);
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
      await persistToChosenLocation(`Saved key for ${labId}`);
    } catch (err) {
      setFeedback(`Error saving ${labId} key: ${(err as Error).message || 'Save failed.'}`);
    } finally {
      setIsSaving(false);
    }
  };

  const handlePersistVault = async () => {
    if (!isOwner) {
      setFeedback('Read-only Shared Access mode: saving is disabled when using a shared vault.');
      return;
    }
    setIsSaving(true);
    setFeedback('');
    try {
      await persistToChosenLocation('Encrypted Key Vault saved');
      setShowSaveDialog(false);
    } catch (err) {
      setFeedback(`Error saving vault: ${(err as Error).message || 'Save failed.'}`);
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
      await vaultManager.revokeAndRotatePassphrase(rotatePassphrase.trim(), storageTarget);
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
    background: '#B85D3B',
    borderColor: '#B85D3B',
    color: '#FAF7F0',
  };

  const inputStyle: React.CSSProperties = {
    padding: '8px 10px',
    borderRadius: '6px',
    border: '1px solid #C8BFB2',
    background: '#FBF8F1',
    color: '#2B2622',
    fontSize: '12.5px',
  };

  if (!isUnlocked) {
    return (
      <div
        style={{
          padding: '16px',
          borderRadius: '10px',
          border: '1px solid #D6CFC4',
          background: '#FAF7F0',
          fontSize: '13px',
          color: '#5C544C',
        }}
      >
        Vault is currently locked. Switch or unlock a Workspace to manage API keys and invites.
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
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <div>
            <h3
              style={{
                margin: 0,
                fontFamily: 'Garamond, "EB Garamond", Georgia, serif',
                fontSize: '20px',
              }}
            >
              AI Provider Keys
            </h3>
            <div style={{ fontSize: '11.5px', color: '#635B52', marginTop: 2 }}>
              Mode:{' '}
              <strong>
                {isOwner ? 'Key Vault Owner (Save Enabled)' : 'Shared Vault (Read-Only)'}
              </strong>
            </div>
          </div>

          {isOwner && (
            <button
              type="button"
              style={primaryBtnStyle}
              disabled={isSaving}
              onClick={() => setShowSaveDialog((v) => !v)}
            >
              {isSaving ? 'Saving...' : 'Save Key Vault As…'}
            </button>
          )}
        </div>

        {/* Dedicated Key Vault Save-Location Dialog (Owner Only) */}
        {isOwner && showSaveDialog && (
          <div
            style={{
              padding: '12px',
              borderRadius: '8px',
              border: '1px solid #B85D3B',
              background: '#F4EFE4',
              display: 'grid',
              gap: '10px',
            }}
          >
            <strong style={{ fontSize: '13px', color: '#2B2622' }}>
              Choose Key Vault Save Location (separate from Workspace)
            </strong>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                gap: '8px',
              }}
            >
              <label style={{ display: 'grid', gap: 4, fontSize: '11.5px', fontWeight: 600 }}>
                Drive / Storage
                <select
                  value={storageTarget}
                  onChange={(e) => setStorageTarget(e.target.value as StorageProvider)}
                  style={inputStyle}
                >
                  {STORAGE_TARGETS.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </label>
              <label style={{ display: 'grid', gap: 4, fontSize: '11.5px', fontWeight: 600 }}>
                Folder Name
                <input
                  type="text"
                  value={folderName}
                  onChange={(e) => setFolderName(e.target.value)}
                  placeholder="YantraVault"
                  style={inputStyle}
                />
              </label>
              <label style={{ display: 'grid', gap: 4, fontSize: '11.5px', fontWeight: 600 }}>
                Vault File Name
                <input
                  type="text"
                  value={vaultFileName}
                  onChange={(e) => setVaultFileName(e.target.value)}
                  placeholder="my-key-vault"
                  style={inputStyle}
                />
              </label>
            </div>
            <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
              <button
                type="button"
                style={btnStyle}
                onClick={() => setShowSaveDialog(false)}
                disabled={isSaving}
              >
                Cancel
              </button>
              <button
                type="button"
                style={primaryBtnStyle}
                disabled={isSaving}
                onClick={() => void handlePersistVault()}
              >
                {isSaving ? 'Saving...' : 'Confirm & Save Vault'}
              </button>
            </div>
          </div>
        )}

        {!isOwner ? (
          <p style={{ margin: 0, fontSize: '13px', color: '#635B52' }}>
            Connected via Shared Access. Keys, model registry, and stage mappings are read-only and controlled by the Key Vault owner.
          </p>
        ) : (
          <div style={{ display: 'grid', gap: '10px' }}>
            {(catalog?.labs || [])
              .filter((lab) => lab.protocol !== 'local')
              .map((lab) => {
                const existing = maskedKeys[lab.id];
                const isEditing = editingLabs[lab.id] || !existing?.masked;
                return (
                  <div
                    key={lab.id}
                    style={{
                      display: 'grid',
                      gap: '6px',
                      padding: '10px 12px',
                      borderRadius: '8px',
                      border: '1px solid #E5DED2',
                      background: '#FBF8F1',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <strong style={{ fontSize: '13.5px' }}>{lab.name}</strong>
                      <span
                        style={{
                          fontFamily: 'ui-monospace, monospace',
                          fontSize: '10.5px',
                          color: existing?.masked ? '#2E6B3E' : '#8A7F73',
                        }}
                      >
                        {existing?.masked ? `● SAVED (${existing.masked})` : '○ NO KEY'}
                      </span>
                    </div>

                    {!isEditing && existing?.masked ? (
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontSize: '12px', color: '#4B6352' }}>
                          Stored in {storageTarget} / {folderName.trim() || 'YantraVault'}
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
                          placeholder={existing?.masked ? 'Paste new API key to replace' : `Enter ${lab.name} API key`}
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
                        {existing?.masked && (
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
              placeholder="View-Only cloud link to your .vault file"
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
