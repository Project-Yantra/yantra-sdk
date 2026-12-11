import React, { useEffect, useState } from 'react';
import { YantraAuth } from '../auth/yantraAuth.js';
import { VaultManager } from '../vault/VaultManager.js';
import { GlobalModelCatalog } from '../types.js';
import { YANTRA_THEME, YantraSealMark } from './YantraBrand.js';

export interface VaultPanelProps {
  auth: YantraAuth;
  vaultManager: VaultManager;
  onVaultStateChange?: () => void;
  onOpenKeyVaultModal?: (reason?: string) => void;
}

const EyeToggleIcon: React.FC<{ visible: boolean }> = ({ visible }) =>
  visible ? (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
      <line x1="1" y1="1" x2="23" y2="23" />
    </svg>
  ) : (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );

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
  const [visibleDraftKeys, setVisibleDraftKeys] = useState<Record<string, boolean>>({});
  const [showInvitePass, setShowInvitePass] = useState(false);
  const [showRotatePass, setShowRotatePass] = useState(false);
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
      const nextPhrase = rotatePassphrase.trim();
      const activeId = vaultManager.getActiveVaultId() || undefined;
      const existingMode = vaultManager.getSavedVaultPassphraseMode(activeId, keyVaultCfg.fileName);
      await vaultManager.revokeAndRotatePassphrase(
        nextPhrase,
        keyVaultCfg.provider || auth.getDefaultStorageProvider()
      );
      let passkeyNote = '';
      if (existingMode === 'passkey' && vaultManager.isPasskeySupported()) {
        const res = await vaultManager.saveVaultPassphraseWithPasskey(
          nextPhrase,
          activeId,
          keyVaultCfg.fileName
        );
        passkeyNote = res.ok
          ? ' System Passkey updated.'
          : ' Re-enroll your System Passkey on next unlock.';
      } else if (existingMode === 'device' || existingMode === 'session') {
        vaultManager.setSavedVaultPassphrase(nextPhrase, existingMode, activeId, keyVaultCfg.fileName);
      }
      setRotatePassphrase('');
      setTick((t) => t + 1);
      setFeedback(
        `Vault passphrase rotated and re-encrypted. All previous invites are now revoked.${passkeyNote}`
      );
      onVaultStateChange?.();
    } catch (err) {
      setFeedback((err as Error).message || 'Rotation failed.');
    }
  };

  const btnStyle: React.CSSProperties = {
    padding: '8px 13px',
    borderRadius: '7px',
    border: `1px solid ${YANTRA_THEME.borderStrong}`,
    background: YANTRA_THEME.shweta,
    color: YANTRA_THEME.masi,
    fontFamily: YANTRA_THEME.serifFont,
    fontSize: '14px',
    fontWeight: 600,
    cursor: 'pointer',
  };

  const primaryBtnStyle: React.CSSProperties = {
    ...btnStyle,
    borderColor: YANTRA_THEME.agniDark,
    background: `linear-gradient(180deg, ${YANTRA_THEME.kesari} 0%, ${YANTRA_THEME.agni} 100%)`,
    color: YANTRA_THEME.shweta,
  };

  const inputStyle: React.CSSProperties = {
    padding: '8px 11px',
    borderRadius: '7px',
    border: `1px solid ${YANTRA_THEME.borderStrong}`,
    background: YANTRA_THEME.vibhuti,
    color: YANTRA_THEME.masi,
    fontFamily: YANTRA_THEME.monoFont,
    fontSize: '12px',
    width: '100%',
    boxSizing: 'border-box',
  };

  if (!isUnlocked) {
    return (
      <div
        key={tick}
        style={{
          padding: '18px',
          borderRadius: '10px',
          border: `1px solid ${YANTRA_THEME.border}`,
          borderTop: `3px solid ${YANTRA_THEME.chandan}`,
          background: YANTRA_THEME.shweta,
          color: YANTRA_THEME.masi,
          fontFamily: YANTRA_THEME.serifFont,
          display: 'grid',
          gap: '12px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '11px' }}>
          <YantraSealMark size={30} style={{ marginTop: '2px' }} />
          <div>
            <div
              style={{
                fontFamily: YANTRA_THEME.monoFont,
                fontSize: '10px',
                letterSpacing: '0.1em',
                color: YANTRA_THEME.rudraksha,
                marginBottom: '4px',
              }}
            >
              YANTRA KEY VAULT · {vaultStatus.toUpperCase()}
            </div>
            <h3
              style={{
                margin: 0,
                fontFamily: YANTRA_THEME.serifFont,
                fontSize: '21px',
                fontWeight: 700,
                color: YANTRA_THEME.masi,
              }}
            >
              {vaultStatus === 'unconfigured'
                ? 'No Ecosystem Key Vault Configured'
                : 'Ecosystem Key Vault is Locked'}
            </h3>
            <div style={{ fontSize: '14.5px', color: YANTRA_THEME.rudraksha, marginTop: 4, lineHeight: 1.45 }}>
              {vaultStatus === 'unconfigured'
                ? 'Create a new Ecosystem Key Vault or scan your cloud drive for an existing vault to store API keys.'
                : `Unlock ${keyVaultCfg.fileName}.yantra-vault (${keyVaultCfg.provider} / ${keyVaultCfg.folderName}) in the Key Vault modal to view or edit API keys.`}
            </div>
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
    <div key={tick} style={{ display: 'grid', gap: '16px', fontFamily: YANTRA_THEME.serifFont, color: YANTRA_THEME.masi }}>
      <section
        style={{
          padding: '18px',
          borderRadius: '10px',
          border: `1px solid ${YANTRA_THEME.border}`,
          borderTop: `3px solid ${YANTRA_THEME.agni}`,
          background: YANTRA_THEME.shweta,
          display: 'grid',
          gap: '12px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '11px' }}>
            <YantraSealMark size={30} style={{ marginTop: '2px' }} />
            <div>
              <div
                style={{
                  fontFamily: YANTRA_THEME.monoFont,
                  fontSize: '10px',
                  letterSpacing: '0.1em',
                  color: YANTRA_THEME.rudraksha,
                  marginBottom: '3px',
                }}
              >
                BYOK CREDENTIALS · {isOwner ? 'OWNER VAULT' : 'SHARED ACCESS'}
              </div>
              <h3
                style={{
                  margin: 0,
                  fontFamily: YANTRA_THEME.serifFont,
                  fontSize: '21px',
                  fontWeight: 700,
                  color: YANTRA_THEME.masi,
                }}
              >
                Selected Models &amp; API Keys
              </h3>
              <div style={{ fontSize: '14px', color: YANTRA_THEME.rudraksha, marginTop: 3, lineHeight: 1.45 }}>
                Providers shown below come from your selected models in Tab 1 (Model Registry). Models
                without a saved key are excluded from process mapping.
              </div>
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
          <p style={{ margin: 0, fontSize: '14.5px', color: YANTRA_THEME.rudraksha }}>
            Connected via Shared Access. API keys are active in memory only; saving and editing are disabled in shared mode.
          </p>
        ) : activeProviders.length === 0 ? (
          <p style={{ margin: 0, fontSize: '14.5px', color: YANTRA_THEME.rudraksha }}>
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
                      ? `1px solid ${YANTRA_THEME.border}`
                      : `1px solid ${YANTRA_THEME.agni}`,
                    background: YANTRA_THEME.vibhuti,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <div>
                      <strong style={{ fontSize: '16px', fontWeight: 700, color: YANTRA_THEME.masi }}>
                        {lab.name}
                      </strong>
                      <div style={{ fontSize: '13.5px', color: YANTRA_THEME.rudraksha }}>
                        Selected models: {lab.modelNames.join(', ')}
                      </div>
                    </div>
                    <span
                      style={{
                        fontFamily: YANTRA_THEME.monoFont,
                        fontSize: '10.5px',
                        letterSpacing: '0.04em',
                        color: maskedVal ? YANTRA_THEME.sage : YANTRA_THEME.agniDark,
                      }}
                    >
                      {maskedVal ? `● SAVED (${maskedVal})` : '○ KEY REQUIRED'}
                    </span>
                  </div>

                  {!isEditing && maskedVal ? (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: '11px', color: YANTRA_THEME.rudraksha }}>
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
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                      <div style={{ position: 'relative', flex: 1 }}>
                        <input
                          type={visibleDraftKeys[lab.id] ? 'text' : 'password'}
                          value={draftKeys[lab.id] || ''}
                          onChange={(e) =>
                            setDraftKeys((prev) => ({ ...prev, [lab.id]: e.target.value }))
                          }
                          placeholder={maskedVal ? 'Paste new API key to replace' : `Enter ${lab.name} API key`}
                          style={{ ...inputStyle, background: YANTRA_THEME.shweta, paddingRight: 34 }}
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setVisibleDraftKeys((prev) => ({ ...prev, [lab.id]: !prev[lab.id] }))
                          }
                          aria-label={visibleDraftKeys[lab.id] ? 'Hide API key' : 'Show API key'}
                          title={visibleDraftKeys[lab.id] ? 'Hide API key' : 'Show API key'}
                          style={{
                            position: 'absolute',
                            right: 6,
                            top: '50%',
                            transform: 'translateY(-50%)',
                            background: 'transparent',
                            border: 'none',
                            padding: 4,
                            cursor: 'pointer',
                            color: YANTRA_THEME.rudraksha,
                            display: 'inline-flex',
                            alignItems: 'center',
                          }}
                        >
                          <EyeToggleIcon visible={Boolean(visibleDraftKeys[lab.id])} />
                        </button>
                      </div>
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
              color: YANTRA_THEME.rudraksha,
              borderTop: `1px solid ${YANTRA_THEME.borderSubtle}`,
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
            border: `1px solid ${YANTRA_THEME.border}`,
            background: YANTRA_THEME.shweta,
            display: 'grid',
            gap: '12px',
          }}
        >
          <div>
            <div
              style={{
                fontFamily: YANTRA_THEME.monoFont,
                fontSize: '10px',
                letterSpacing: '0.1em',
                color: YANTRA_THEME.rudraksha,
                marginBottom: '3px',
              }}
            >
              READ-ONLY DELEGATION
            </div>
            <h3
              style={{
                margin: 0,
                fontFamily: YANTRA_THEME.serifFont,
                fontSize: '21px',
                fontWeight: 700,
                color: YANTRA_THEME.masi,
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
              style={{ ...inputStyle, fontFamily: YANTRA_THEME.serifFont, fontSize: '14.5px' }}
            />
            <input
              type="text"
              value={vaultShareUrl}
              onChange={(e) => setVaultShareUrl(e.target.value)}
              placeholder="View-Only cloud link to your .yantra-vault file"
              style={inputStyle}
            />
            <div style={{ display: 'flex', gap: '8px' }}>
              <div style={{ position: 'relative', flex: 1 }}>
                <input
                  type={showInvitePass ? 'text' : 'password'}
                  value={invitePasscode}
                  onChange={(e) => setInvitePasscode(e.target.value)}
                  placeholder="One-time invite passcode"
                  style={{ ...inputStyle, paddingRight: 34 }}
                />
                <button
                  type="button"
                  onClick={() => setShowInvitePass((v) => !v)}
                  aria-label={showInvitePass ? 'Hide invite passcode' : 'Show invite passcode'}
                  title={showInvitePass ? 'Hide invite passcode' : 'Show invite passcode'}
                  style={{
                    position: 'absolute',
                    right: 6,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    background: 'transparent',
                    border: 'none',
                    padding: 4,
                    cursor: 'pointer',
                    color: YANTRA_THEME.rudraksha,
                    display: 'inline-flex',
                    alignItems: 'center',
                  }}
                >
                  <EyeToggleIcon visible={showInvitePass} />
                </button>
              </div>
              <button type="button" style={btnStyle} onClick={() => void handleSendInvite()}>
                Generate Invite
              </button>
            </div>
          </div>

          {issuedInvites.length > 0 && (
            <div style={{ fontSize: '14px', color: YANTRA_THEME.rudraksha, display: 'grid', gap: '4px' }}>
              <strong>Issued Invites ({issuedInvites.length}):</strong>
              {issuedInvites.map((inv) => (
                <div key={inv.id}>
                  · {inv.label} —{' '}
                  <span style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: '11px' }}>
                    {new Date(inv.issuedAt).toLocaleDateString()}
                  </span>
                </div>
              ))}
            </div>
          )}

          <div
            style={{
              borderTop: `1px solid ${YANTRA_THEME.borderSubtle}`,
              paddingTop: '12px',
              display: 'flex',
              gap: '8px',
              flexWrap: 'wrap',
            }}
          >
            <div style={{ position: 'relative', flex: 1, minWidth: '200px' }}>
              <input
                type={showRotatePass ? 'text' : 'password'}
                autoComplete="new-password"
                value={rotatePassphrase}
                onChange={(e) => setRotatePassphrase(e.target.value)}
                placeholder="New vault passphrase to revoke all invites"
                style={{ ...inputStyle, paddingRight: 34 }}
              />
              <button
                type="button"
                onClick={() => setShowRotatePass((v) => !v)}
                aria-label={showRotatePass ? 'Hide new passphrase' : 'Show new passphrase'}
                title={showRotatePass ? 'Hide new passphrase' : 'Show new passphrase'}
                style={{
                  position: 'absolute',
                  right: 6,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'transparent',
                  border: 'none',
                  padding: 4,
                  cursor: 'pointer',
                  color: YANTRA_THEME.rudraksha,
                  display: 'inline-flex',
                  alignItems: 'center',
                }}
              >
                <EyeToggleIcon visible={showRotatePass} />
              </button>
            </div>
            <button
              type="button"
              onClick={() => void handleRevokeRotate()}
              style={{
                ...btnStyle,
                borderColor: YANTRA_THEME.agniDark,
                color: YANTRA_THEME.agniDark,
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
            background: YANTRA_THEME.vibhuti,
            border: `1px solid ${YANTRA_THEME.chandan}`,
            fontSize: '14px',
            color: YANTRA_THEME.masi,
          }}
        >
          {feedback}
        </div>
      )}
    </div>
  );
};
