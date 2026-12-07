import React, { useEffect, useState } from 'react';
import { YantraAuth } from '../auth/yantraAuth.js';
import { VaultManager } from '../vault/VaultManager.js';
import { GlobalModelCatalog } from '../types.js';

export interface VaultPanelProps {
  auth: YantraAuth;
  vaultManager: VaultManager;
  onVaultStateChange?: () => void;
}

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

  // Dynamically derive providers from currently enabled models in Model Registry (nothing hardcoded)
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
        keyVaultCfg.folderName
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
        Key Vault is currently locked. Use the Key Vault bar above to open or create a vault.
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
            Providers shown below are dynamically populated from your enabled models in Tab 1 (Model Registry).
          </div>
        </div>

        {!isOwner ? (
          <p style={{ margin: 0, fontSize: '13px', color: '#635B52' }}>
            Connected via Shared Access. API keys are active in memory only; saving and editing are disabled in shared mode.
          </p>
        ) : activeProviders.length === 0 ? (
          <p style={{ margin: 0, fontSize: '13px', color: '#635B52' }}>
            No cloud models are currently enabled. Enable or add models in the <strong>Model Registry</strong> tab first.
          </p>
        ) : (
          <div style={{ display: 'grid', gap: '10px' }}>
            {activeProviders.map((lab) => {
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
                    <div>
                      <strong style={{ fontSize: '13.5px' }}>{lab.name}</strong>
                      <div style={{ fontSize: '11.5px', color: '#756C62' }}>
                        Active models: {lab.modelNames.join(', ')}
                      </div>
                    </div>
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
