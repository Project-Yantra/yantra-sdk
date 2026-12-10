import React, { useEffect, useState } from 'react';
import { YantraAuth } from '../auth/yantraAuth.js';
import { VaultManager } from '../vault/VaultManager.js';
import { GlobalModelCatalog } from '../types.js';

export interface VaultPanelProps {
  auth: YantraAuth;
  vaultManager: VaultManager;
  onVaultStateChange?: () => void;
  onOpenKeyVaultModal?: (reason?: string) => void;
}

const SERIF_FONT = '"EB Garamond", Georgia, serif';
const MONO_FONT = '"Space Mono", ui-monospace, SFMono-Regular, Menlo, monospace';

export const VaultPanel: React.FC<VaultPanelProps> = ({
  auth,
  vaultManager,
  onVaultStateChange,
  onOpenKeyVaultModal,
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
  const vaultStatus = vaultManager.getKeyVaultStatus();
  const isUnlocked = vaultStatus === 'unlocked';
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
    padding: '8px 13px',
    borderRadius: '7px',
    border: '1px solid rgba(92, 64, 51, 0.28)',
    background: '#FAF8F3',
    color: '#1C1E21',
    fontFamily: SERIF_FONT,
    fontSize: '14px',
    fontWeight: 600,
    cursor: 'pointer',
  };

  const primaryBtnStyle: React.CSSProperties = {
    ...btnStyle,
    borderColor: '#B8411E',
    background: 'linear-gradient(180deg, #E87A36 0%, #D8522B 100%)',
    color: '#FAF8F3',
  };

  const inputStyle: React.CSSProperties = {
    padding: '8px 11px',
    borderRadius: '7px',
    border: '1px solid rgba(92, 64, 51, 0.28)',
    background: '#EFECE4',
    color: '#1C1E21',
    fontFamily: MONO_FONT,
    fontSize: '12px',
    width: '100%',
    boxSizing: 'border-box',
  };

  // All vault open / create / unlock / delete operations live exclusively in KeyVaultUnlockModal
  if (!isUnlocked) {
    return (
      <div
        key={tick}
        style={{
          padding: '18px',
          borderRadius: '10px',
          border: '1px solid rgba(92, 64, 51, 0.24)',
          background: '#FAF8F3',
          color: '#1C1E21',
          fontFamily: SERIF_FONT,
          display: 'grid',
          gap: '12px',
        }}
      >
        <div>
          <div
            style={{
              fontFamily: MONO_FONT,
              fontSize: '10px',
              letterSpacing: '0.1em',
              color: '#5C4033',
              marginBottom: '4px',
            }}
          >
            ECOSYSTEM KEY VAULT · {vaultStatus.toUpperCase()}
          </div>
          <h3
            style={{
              margin: 0,
              fontFamily: SERIF_FONT,
              fontSize: '21px',
              fontWeight: 700,
              color: '#1C1E21',
            }}
          >
            {vaultStatus === 'unconfigured'
              ? 'No Ecosystem Key Vault Configured'
              : 'Ecosystem Key Vault is Locked'}
          </h3>
          <div style={{ fontSize: '14.5px', color: '#5C4033', marginTop: 4, lineHeight: 1.45 }}>
            {vaultStatus === 'unconfigured'
              ? 'Create a new Ecosystem Key Vault or scan your cloud drive for an existing vault to store API keys.'
              : 'Unlock your Ecosystem Key Vault in the Key Vault modal to view or edit API keys.'}
          </div>
        </div>
        {onOpenKeyVaultModal && (
          <div>
            <button
              type="button"
              style={primaryBtnStyle}
              onClick={() =>
                onOpenKeyVaultModal(
                  vaultStatus === 'unconfigured'
                    ? 'Create a new Ecosystem Key Vault or scan your cloud drive for an existing vault.'
                    : 'Unlock your Ecosystem Key Vault to manage API keys.'
                )
              }
            >
              {vaultStatus === 'unconfigured' ? 'Set Up Key Vault' : 'Unlock Key Vault'}
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div key={tick} style={{ display: 'grid', gap: '16px', fontFamily: SERIF_FONT, color: '#1C1E21' }}>
      <section
        style={{
          padding: '18px',
          borderRadius: '10px',
          border: '1px solid rgba(92, 64, 51, 0.24)',
          background: '#FAF8F3',
          display: 'grid',
          gap: '12px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
          <div>
            <div
              style={{
                fontFamily: MONO_FONT,
                fontSize: '10px',
                letterSpacing: '0.1em',
                color: '#5C4033',
                marginBottom: '3px',
              }}
            >
              BYOK CREDENTIALS · {isOwner ? 'OWNER VAULT' : 'SHARED ACCESS'}
            </div>
            <h3
              style={{
                margin: 0,
                fontFamily: SERIF_FONT,
                fontSize: '21px',
                fontWeight: 700,
                color: '#1C1E21',
              }}
            >
              Selected Models &amp; API Keys
            </h3>
            <div style={{ fontSize: '14px', color: '#5C4033', marginTop: 3, lineHeight: 1.45 }}>
              Providers shown below come from your selected models in Tab 1 (Model Registry). Models
              without a saved key are excluded from process mapping.
            </div>
          </div>
          {onOpenKeyVaultModal && (
            <button
              type="button"
              style={btnStyle}
              onClick={() => onOpenKeyVaultModal('Manage, lock, switch, unlink, or delete your Key Vault.')}
            >
              Manage Vault…
            </button>
          )}
        </div>

        {!isOwner ? (
          <p style={{ margin: 0, fontSize: '14.5px', color: '#5C4033' }}>
            Connected via Shared Access. API keys are active in memory only; saving and editing are disabled in shared mode.
          </p>
        ) : activeProviders.length === 0 ? (
          <p style={{ margin: 0, fontSize: '14.5px', color: '#5C4033' }}>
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
                    gap: '8px',
                    padding: '12px 14px',
                    borderRadius: '8px',
                    border: maskedVal
                      ? '1px solid rgba(92, 64, 51, 0.22)'
                      : '1px solid #D8522B',
                    background: '#EFECE4',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <div>
                      <strong style={{ fontSize: '16px', fontWeight: 700, color: '#1C1E21' }}>
                        {lab.name}
                      </strong>
                      <div style={{ fontSize: '13.5px', color: '#5C4033' }}>
                        Selected models: {lab.modelNames.join(', ')}
                      </div>
                    </div>
                    <span
                      style={{
                        fontFamily: MONO_FONT,
                        fontSize: '10.5px',
                        letterSpacing: '0.04em',
                        color: maskedVal ? '#2E6B3E' : '#B8411E',
                      }}
                    >
                      {maskedVal ? `● SAVED (${maskedVal})` : '○ KEY REQUIRED'}
                    </span>
                  </div>

                  {!isEditing && maskedVal ? (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontFamily: MONO_FONT, fontSize: '11px', color: '#5C4033' }}>
                        {keyVaultCfg.provider} / {keyVaultCfg.folderName}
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
                        style={{ ...inputStyle, background: '#FAF8F3', flex: 1 }}
                      />
                      <button
                        type="button"
                        style={primaryBtnStyle}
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
              fontSize: '13.5px',
              color: '#5C4033',
              borderTop: '1px solid rgba(92, 64, 51, 0.18)',
              paddingTop: '10px',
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
            padding: '18px',
            borderRadius: '10px',
            border: '1px solid rgba(92, 64, 51, 0.24)',
            background: '#FAF8F3',
            display: 'grid',
            gap: '12px',
          }}
        >
          <div>
            <div
              style={{
                fontFamily: MONO_FONT,
                fontSize: '10px',
                letterSpacing: '0.1em',
                color: '#5C4033',
                marginBottom: '3px',
              }}
            >
              READ-ONLY DELEGATION
            </div>
            <h3
              style={{
                margin: 0,
                fontFamily: SERIF_FONT,
                fontSize: '21px',
                fontWeight: 700,
                color: '#1C1E21',
              }}
            >
              Shared Access &amp; Revocation
            </h3>
          </div>

          <div style={{ display: 'grid', gap: '8px' }}>
            <input
              type="text"
              value={inviteLabel}
              onChange={(e) => setInviteLabel(e.target.value)}
              placeholder="Recipient label (e.g. Family, Teammate)"
              style={{ ...inputStyle, fontFamily: SERIF_FONT, fontSize: '14.5px' }}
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
            <div style={{ fontSize: '14px', color: '#5C4033', display: 'grid', gap: '4px' }}>
              <strong>Issued Invites ({issuedInvites.length}):</strong>
              {issuedInvites.map((inv) => (
                <div key={inv.id}>
                  · {inv.label} —{' '}
                  <span style={{ fontFamily: MONO_FONT, fontSize: '11px' }}>
                    {new Date(inv.issuedAt).toLocaleDateString()}
                  </span>
                </div>
              ))}
            </div>
          )}

          <div
            style={{
              borderTop: '1px solid rgba(92, 64, 51, 0.18)',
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
                borderColor: '#B8411E',
                color: '#B8411E',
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
            padding: '10px 13px',
            borderRadius: '7px',
            background: '#EFECE4',
            border: '1px solid rgba(92, 64, 51, 0.28)',
            fontSize: '14px',
            color: '#1C1E21',
          }}
        >
          {feedback}
        </div>
      )}
    </div>
  );
};
