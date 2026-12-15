import React, { useEffect, useState } from 'react';
import { YantraAuth } from '../auth/yantraAuth.js';
import { VaultManager } from '../vault/VaultManager.js';
import { GlobalModelCatalog, ProviderWalletState, WalletCurrency } from '../types.js';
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
  const [isRefreshingWallet, setIsRefreshingWallet] = useState(false);
  const [editingWalletLab, setEditingWalletLab] = useState<string>('');
  const [walletDraftAmount, setWalletDraftAmount] = useState<string>('');
  const [walletDraftCurrency, setWalletDraftCurrency] = useState<WalletCurrency>('USD');
  const [walletDraftUsdPerUnit, setWalletDraftUsdPerUnit] = useState<string>('');
  const [walletDraftResetPolicy, setWalletDraftResetPolicy] = useState<'prepaid' | 'monthly_reset'>('prepaid');
  const [tick, setTick] = useState(0);

  useEffect(() => {
    vaultManager
      .fetchGlobalCatalog(true)
      .then((c) => setCatalog(c))
      .catch(() => {});
  }, [vaultManager]);

  useEffect(() => {
    const onWalletUpdated = () => setTick((t) => t + 1);
    window.addEventListener('yantra:wallet-updated', onWalletUpdated);
    return () => window.removeEventListener('yantra:wallet-updated', onWalletUpdated);
  }, []);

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

  const providerWallets = vaultManager.getProviderWallets();
  const walletLedger = vaultManager.listWalletLedger(30);
  const walletSummary = vaultManager.getWalletSummary();
  const configuredLabIds = vaultManager.getConfiguredLabIds();
  const hasOpenRouterKey = vaultManager.hasProviderKey('openrouter');

  const walletProviderIds = Array.from(
    new Set([...configuredLabIds, ...Object.keys(providerWallets)])
  );

  const resolveProviderLabel = (labId: string): string => {
    const fromCat = catalog?.labs?.find((l) => l.id === labId)?.name;
    if (fromCat) return fromCat;
    const fromActive = activeProviders.find((p) => p.id === labId)?.name;
    return fromActive || labId;
  };

  const formatWalletBalance = (w?: ProviderWalletState): string => {
    if (!w) return 'Not set (tracking spend only)';
    if (w.exhausted) return '⚠ 0.00 · Quota Exhausted (HTTP 402)';
    if (w.mode === 'live_api') {
      const resetSuffix = w.limitReset ? ` (${w.limitReset} cap)` : '';
      if (w.isFreeTier && (w.remainingUsd === undefined || w.remainingUsd === null)) {
        return `Free Tier · $${w.spentTotalUsd.toFixed(4)} used`;
      }
      const rem =
        typeof w.remainingUsd === 'number'
          ? `$${w.remainingUsd.toFixed(4)} left${resetSuffix}`
          : 'Pay-as-you-go';
      const today =
        typeof w.spentTodayUsd === 'number' ? ` · $${w.spentTodayUsd.toFixed(4)} today` : '';
      return `${rem} · $${w.spentTotalUsd.toFixed(4)} used${today}`;
    }
    if (w.mode === 'self_tracked' && typeof w.remainingInCurrency === 'number') {
      const policySuffix = w.resetPolicy === 'monthly_reset' ? ' · Monthly Reset' : '';
      if (w.currency === 'CREDITS') {
        const eq =
          typeof w.remainingUsd === 'number' ? ` (~$${w.remainingUsd.toFixed(2)})` : '';
        return `${w.remainingInCurrency.toLocaleString()} credits left${eq} · $${w.spentTotalUsd.toFixed(4)} spent${policySuffix}`;
      }
      if (w.currency === 'MINUTES') {
        const eq =
          typeof w.remainingUsd === 'number' ? ` (~$${w.remainingUsd.toFixed(2)})` : '';
        return `${w.remainingInCurrency.toFixed(1)} min left${eq} · $${w.spentTotalUsd.toFixed(4)} spent${policySuffix}`;
      }
      const sym = w.currency === 'INR' ? '₹' : '$';
      const spentStr =
        w.currency === 'INR'
          ? `₹${(w.spentTotalUsd * 85).toFixed(2)}`
          : `$${w.spentTotalUsd.toFixed(4)}`;
      return `${sym}${w.remainingInCurrency.toFixed(2)} left · ${spentStr} spent${policySuffix}`;
    }
    return `$${w.spentTotalUsd.toFixed(5)} (~₹${(w.spentTotalUsd * 85).toFixed(2)}) spent`;
  };

  const handleRefreshOpenRouter = async () => {
    setIsRefreshingWallet(true);
    setFeedback('');
    try {
      const res = await vaultManager.refreshOpenRouterWallet('openrouter');
      setTick((t) => t + 1);
      onVaultStateChange?.();
      if (res) {
        setFeedback(`OpenRouter live balance synced: ${formatWalletBalance(res)}`);
      } else {
        setFeedback('No OpenRouter API key found in the unlocked vault.');
      }
    } catch (err) {
      setFeedback(`OpenRouter balance check failed: ${(err as Error).message}`);
    } finally {
      setIsRefreshingWallet(false);
    }
  };

  const handleSaveWalletBudget = async (labId: string) => {
    const parsed = Number(walletDraftAmount);
    if (!Number.isFinite(parsed) || parsed < 0) {
      setFeedback('Enter a valid non-negative balance amount.');
      return;
    }
    try {
      const parsedRate = Number(walletDraftUsdPerUnit);
      const usdPerUnit =
        (walletDraftCurrency === 'CREDITS' || walletDraftCurrency === 'MINUTES') &&
        Number.isFinite(parsedRate) &&
        parsedRate > 0
          ? parsedRate
          : undefined;
      vaultManager.setProviderWalletBudget(labId, {
        currency: walletDraftCurrency,
        startingBalance: parsed,
        label: resolveProviderLabel(labId),
        usdPerUnit,
        resetPolicy: walletDraftResetPolicy,
      });
      setEditingWalletLab('');
      setWalletDraftAmount('');
      setWalletDraftUsdPerUnit('');
      if (keyVaultCfg.provider === 'google-drive' || keyVaultCfg.provider === 'onedrive') {
        await vaultManager.saveOwnerVault(
          keyVaultCfg.provider,
          keyVaultCfg.fileName,
          keyVaultCfg.folderName,
          keyVaultCfg.folderId
        );
      }
      setTick((t) => t + 1);
      onVaultStateChange?.();
      setFeedback(`Saved starting balance for ${resolveProviderLabel(labId)}.`);
    } catch (err) {
      setFeedback(`Could not update wallet: ${(err as Error).message}`);
    }
  };

  const handleSyncVaultNow = async () => {
    if (!isOwner) return;
    setIsSaving(true);
    setFeedback('');
    try {
      await vaultManager.saveOwnerVault(
        keyVaultCfg.provider,
        keyVaultCfg.fileName,
        keyVaultCfg.folderName,
        keyVaultCfg.folderId
      );
      setTick((t) => t + 1);
      onVaultStateChange?.();
      setFeedback(`Encrypted wallet & ledger synced to ${keyVaultCfg.provider} / ${keyVaultCfg.fileName}.yantra-vault`);
    } catch (err) {
      setFeedback(`Sync failed: ${(err as Error).message}`);
    } finally {
      setIsSaving(false);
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

      {/* BLOCK 2: Encrypted Provider Wallets & Running Credit Ledger */}
      <section
        style={{
          padding: '18px',
          borderRadius: '10px',
          border: `1px solid ${YANTRA_THEME.border}`,
          borderTop: `3px solid ${YANTRA_THEME.chandan}`,
          background: YANTRA_THEME.shweta,
          display: 'grid',
          gap: '12px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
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
              ENCRYPTED PASSBOOK · SYNCED IN .YANTRA-VAULT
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
              Provider Wallets &amp; Credit Ledger
            </h3>
            <div style={{ fontSize: '14px', color: YANTRA_THEME.rudraksha, marginTop: 3 }}>
              Live balance for OpenRouter (<code>/api/v1/key</code>) + tracked top-ups &amp; actual per-call spend across all apps.
              {walletSummary.totalSpentUsd > 0 && (
                <>
                  {' '}
                  <strong>
                    Total tracked spend: ${walletSummary.totalSpentUsd.toFixed(5)} (~₹
                    {(walletSummary.totalSpentUsd * 85).toFixed(2)})
                  </strong>
                </>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {hasOpenRouterKey && (
              <button
                type="button"
                style={btnStyle}
                disabled={isRefreshingWallet}
                onClick={() => void handleRefreshOpenRouter()}
              >
                {isRefreshingWallet ? 'Syncing OR…' : '↻ Refresh OpenRouter Live'}
              </button>
            )}
            {isOwner && (
              <button
                type="button"
                style={btnStyle}
                disabled={isSaving}
                onClick={() => void handleSyncVaultNow()}
              >
                Save Wallet to Vault
              </button>
            )}
          </div>
        </div>

        {/* Per-Provider Wallet Cards */}
        {walletProviderIds.length === 0 ? (
          <div style={{ fontSize: '14px', color: YANTRA_THEME.rudraksha }}>
            Save an API key above to track balances and per-run credit consumption here.
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 10 }}>
            {walletProviderIds.map((labId) => {
              const w = vaultManager.getProviderWallet(labId);
              const isOR = labId.toLowerCase().includes('openrouter');
              const isEditingThis = editingWalletLab === labId;
              const badgeLabel = w?.exhausted
                ? 'EXHAUSTED (402)'
                : w?.mode === 'live_api'
                ? 'LIVE API'
                : w?.mode === 'self_tracked'
                ? 'SELF-TRACKED'
                : 'SPEND LOG';

              return (
                <div
                  key={labId}
                  style={{
                    padding: '12px 14px',
                    borderRadius: 8,
                    border: w?.exhausted
                      ? `1px solid ${YANTRA_THEME.agniDark}`
                      : `1px solid ${YANTRA_THEME.border}`,
                    background: YANTRA_THEME.vibhuti,
                    display: 'grid',
                    gap: 6,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <strong style={{ fontSize: 15.5 }}>{resolveProviderLabel(labId)}</strong>
                    <span
                      style={{
                        fontFamily: YANTRA_THEME.monoFont,
                        fontSize: 10,
                        padding: '2px 6px',
                        borderRadius: 4,
                        background: w?.exhausted
                          ? YANTRA_THEME.agniDark
                          : w?.mode === 'live_api'
                          ? YANTRA_THEME.sage
                          : YANTRA_THEME.masi,
                        color: '#FFFFFF',
                      }}
                    >
                      {badgeLabel}
                    </span>
                  </div>

                  <div style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: 12, color: YANTRA_THEME.masi }}>
                    {formatWalletBalance(w)}
                  </div>

                  {w?.lastSyncedAt && (
                    <div style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: 10, color: YANTRA_THEME.rudraksha }}>
                      Synced {new Date(w.lastSyncedAt).toLocaleTimeString()}
                    </div>
                  )}

                  {isOwner && !isOR && !isEditingThis && (
                    <div>
                      <button
                        type="button"
                        style={{ ...btnStyle, padding: '5px 10px', fontSize: 12.5 }}
                        onClick={() => {
                          setEditingWalletLab(labId);
                          setWalletDraftCurrency(
                            w?.currency || (labId.toLowerCase().includes('sarvam') ? 'INR' : 'USD')
                          );
                          setWalletDraftAmount(
                            typeof w?.remainingInCurrency === 'number'
                              ? String(w.remainingInCurrency)
                              : ''
                          );
                          setWalletDraftUsdPerUnit(
                            typeof w?.usdPerUnit === 'number' ? String(w.usdPerUnit) : ''
                          );
                          setWalletDraftResetPolicy(w?.resetPolicy || 'prepaid');
                        }}
                      >
                        {w?.mode === 'self_tracked' ? 'Update Balance / Top-Up' : 'Set Starting Balance'}
                      </button>
                    </div>
                  )}

                  {isOwner && isEditingThis && (
                    <div style={{ display: 'grid', gap: 6, marginTop: 4 }}>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                        <select
                          value={walletDraftCurrency}
                          onChange={(e) => setWalletDraftCurrency(e.target.value as WalletCurrency)}
                          style={{ ...inputStyle, width: 102, background: YANTRA_THEME.shweta }}
                        >
                          <option value="USD">USD $</option>
                          <option value="INR">INR ₹</option>
                          <option value="CREDITS">Credits</option>
                          <option value="MINUTES">Minutes</option>
                        </select>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={walletDraftAmount}
                          onChange={(e) => setWalletDraftAmount(e.target.value)}
                          placeholder={
                            walletDraftCurrency === 'CREDITS'
                              ? 'e.g. 10000'
                              : walletDraftCurrency === 'MINUTES'
                              ? 'e.g. 120'
                              : walletDraftCurrency === 'INR'
                              ? 'e.g. 500'
                              : 'e.g. 10'
                          }
                          style={{ ...inputStyle, flex: 1, minWidth: 90, background: YANTRA_THEME.shweta }}
                        />
                      </div>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                        {(walletDraftCurrency === 'CREDITS' || walletDraftCurrency === 'MINUTES') && (
                          <input
                            type="number"
                            step="0.00001"
                            min="0"
                            value={walletDraftUsdPerUnit}
                            onChange={(e) => setWalletDraftUsdPerUnit(e.target.value)}
                            placeholder={
                              walletDraftCurrency === 'CREDITS'
                                ? 'USD / credit (e.g. 0.0002)'
                                : 'USD / min (e.g. 0.006)'
                            }
                            style={{ ...inputStyle, flex: 1, minWidth: 130, background: YANTRA_THEME.shweta }}
                          />
                        )}
                        <select
                          value={walletDraftResetPolicy}
                          onChange={(e) =>
                            setWalletDraftResetPolicy(e.target.value as 'prepaid' | 'monthly_reset')
                          }
                          style={{ ...inputStyle, width: 122, background: YANTRA_THEME.shweta }}
                        >
                          <option value="prepaid">Prepaid</option>
                          <option value="monthly_reset">Monthly Reset</option>
                        </select>
                        <button
                          type="button"
                          style={{ ...primaryBtnStyle, padding: '6px 10px', fontSize: 12.5 }}
                          onClick={() => void handleSaveWalletBudget(labId)}
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          style={{ ...btnStyle, padding: '6px 9px', fontSize: 12.5 }}
                          onClick={() => setEditingWalletLab('')}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Running Credit Ledger Passbook Table */}
        <div style={{ borderTop: `1px solid ${YANTRA_THEME.borderSubtle}`, paddingTop: 10, display: 'grid', gap: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <strong style={{ fontSize: 15 }}>
              Running Credit Ledger ({walletLedger.length} recent run{walletLedger.length === 1 ? '' : 's'})
            </strong>
            {isOwner && walletLedger.length > 0 && (
              <button
                type="button"
                style={{ ...btnStyle, padding: '5px 10px', fontSize: 12.5 }}
                onClick={() => {
                  vaultManager.clearWalletLedger();
                  setTick((t) => t + 1);
                  onVaultStateChange?.();
                }}
              >
                Clear Ledger
              </button>
            )}
          </div>

          {walletLedger.length === 0 ? (
            <div style={{ fontSize: 13.5, color: YANTRA_THEME.rudraksha }}>
              No runs recorded yet. Execute any stage in Tab 4 (Live Test Lab) or Saar and actual token spend will appear here automatically.
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table
                style={{
                  width: '100%',
                  borderCollapse: 'collapse',
                  fontSize: 11.5,
                  fontFamily: YANTRA_THEME.monoFont,
                }}
              >
                <thead>
                  <tr style={{ background: YANTRA_THEME.vibhuti, textAlign: 'left' }}>
                    <th style={{ padding: '6px 8px' }}>Time</th>
                    <th style={{ padding: '6px 8px' }}>App / Task</th>
                    <th style={{ padding: '6px 8px' }}>Model</th>
                    <th style={{ padding: '6px 8px' }}>Goal</th>
                    <th style={{ padding: '6px 8px' }}>Est → Actual</th>
                    <th style={{ padding: '6px 8px' }}>Tokens</th>
                    <th style={{ padding: '6px 8px' }}>Leftover</th>
                  </tr>
                </thead>
                <tbody>
                  {walletLedger.map((row) => (
                    <tr key={row.id} style={{ borderTop: `1px solid ${YANTRA_THEME.borderSubtle}` }}>
                      <td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>
                        {new Date(row.timestamp).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </td>
                      <td style={{ padding: '6px 8px' }}>
                        {row.appId} · {row.capability}
                      </td>
                      <td style={{ padding: '6px 8px' }}>
                        {row.providerId}/{row.modelId}
                      </td>
                      <td style={{ padding: '6px 8px' }}>{row.goal || '—'}</td>
                      <td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>
                        {typeof row.predictedCostUsd === 'number'
                          ? `$${row.predictedCostUsd.toFixed(5)} → `
                          : ''}
                        <strong>${row.actualCostUsd.toFixed(5)}</strong>
                        {typeof row.nativeUnitsSpent === 'number' &&
                        (row.nativeUnit === 'CREDITS' || row.nativeUnit === 'MINUTES')
                          ? ` (${row.nativeUnitsSpent.toFixed(1)} ${row.nativeUnit === 'CREDITS' ? 'cr' : 'm'})`
                          : ''}
                      </td>
                      <td style={{ padding: '6px 8px' }}>
                        {typeof row.inputTokens === 'number' || typeof row.outputTokens === 'number'
                          ? `${row.inputTokens || 0}/${row.outputTokens || 0}`
                          : '—'}
                      </td>
                      <td style={{ padding: '6px 8px' }}>
                        {typeof row.balanceAfterUsd === 'number'
                          ? `$${row.balanceAfterUsd.toFixed(4)}`
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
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
