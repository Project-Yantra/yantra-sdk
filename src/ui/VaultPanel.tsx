import React, { useEffect, useState } from 'react';
import { YantraAuth } from '../auth/yantraAuth.js';
import { VaultManager } from '../vault/VaultManager.js';
import { GlobalModelCatalog, StorageProvider, UserSession, VaultRole } from '../types.js';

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
  const [session, setSession] = useState<UserSession | null>(auth.getSession());
  const [role, setRole] = useState<VaultRole>('owner');
  const [catalog, setCatalog] = useState<GlobalModelCatalog | null>(null);
  const [storageProvider, setStorageProvider] = useState<StorageProvider>(
    auth.getDefaultStorageProvider()
  );

  // Owner state
  const [passphrase, setPassphrase] = useState('');
  const [selectedLabId, setSelectedLabId] = useState('');
  const [labKeyInput, setLabKeyInput] = useState('');
  const [invitePasscode, setInvitePasscode] = useState('');
  const [cloudShareLink, setCloudShareLink] = useState('');

  // Shared Access state
  const [acceptPasscode, setAcceptPasscode] = useState('');
  const [pullRequestText, setPullRequestText] = useState('');

  // Feedback
  const [statusMsg, setStatusMsg] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');

  useEffect(() => {
    auth.handleRedirectCallback()
      .then((s: UserSession | null) => {
        if (s) {
          setSession(s);
          setStorageProvider(auth.getDefaultStorageProvider());
        }
      })
      .catch((err: unknown) => setErrorMsg((err as Error).message));

    vaultManager.fetchGlobalCatalog()
      .then((cat: GlobalModelCatalog) => {
        setCatalog(cat);
        if (cat.labs.length > 0) setSelectedLabId(cat.labs[0].id);
      })
      .catch((err: unknown) => setErrorMsg((err as Error).message));
  }, [auth, vaultManager]);

  const clearAlerts = () => {
    setStatusMsg('');
    setErrorMsg('');
  };

  const handleCreateOrUnlockOwner = async (mode: 'create' | 'unlock') => {
    clearAlerts();
    try {
      if (!passphrase.trim()) throw new Error('Enter a vault passphrase.');
      if (mode === 'create') {
        vaultManager.createNewOwnerVault(passphrase);
        setStatusMsg('New personal vault created in memory. Add your Lab keys and save to drive.');
      } else {
        await vaultManager.unlockOwnerVault(passphrase, storageProvider);
        setStatusMsg('My Vault unlocked.');
      }
      onVaultStateChange?.();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleSaveLabKey = async () => {
    clearAlerts();
    try {
      if (!selectedLabId || !labKeyInput.trim()) {
        throw new Error('Select a lab and paste its API key.');
      }
      vaultManager.setLabApiKey({ labId: selectedLabId, apiKey: labKeyInput.trim() });
      const savedUrl = await vaultManager.saveOwnerVault(storageProvider);
      if (savedUrl) setCloudShareLink(savedUrl);
      setLabKeyInput('');
      setStatusMsg('Lab API key saved and vault synced.');
      onVaultStateChange?.();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleGeneratePushInvite = async () => {
    clearAlerts();
    try {
      if (!invitePasscode.trim()) throw new Error('Set an invite passcode to share with the recipient.');
      await vaultManager.generatePushInviteBundle(invitePasscode.trim(), cloudShareLink.trim() || undefined);
      setStatusMsg('Encrypted Shared Access invite downloaded. Send the file and passcode to your recipient.');
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleAcceptInvite = async () => {
    clearAlerts();
    try {
      if (!acceptPasscode.trim()) throw new Error('Enter the invite passcode provided by the owner.');
      await vaultManager.acceptSharedAccessInvite(acceptPasscode.trim(), storageProvider);
      setStatusMsg('Connected to Shared Access vault. Keys remain hidden and managed automatically.');
      onVaultStateChange?.();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  return (
    <div className="vault-account-container" style={{ display: 'grid', gap: '1rem' }}>
      {/* 1. Unified Identity & BYOD Cloud Connection */}
      <section style={{ padding: '1rem', border: '1px solid #d6cfc7', borderRadius: '10px' }}>
        <h3 style={{ marginTop: 0 }}>Account & Cloud Drive (BYOD)</h3>
        {!session ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
            <button type="button" onClick={() => auth.signIn('google')}>
              Continue with Google (Personal / Workspace)
            </button>
            <button type="button" onClick={() => auth.signIn('microsoft')}>
              Continue with Microsoft (Personal / Work)
            </button>
            <button type="button" onClick={() => auth.signIn('local').then(setSession)}>
              Use Local Device Only
            </button>
          </div>
        ) : (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
            <div>
              <strong>{session.name}</strong> ({session.email}) — <em>{session.provider}</em>
            </div>
            <button
              type="button"
              onClick={() => {
                auth.signOut();
                setSession(null);
              }}
            >
              Sign Out
            </button>
          </div>
        )}

        <div style={{ marginTop: '0.75rem' }}>
          <label>
            Active Storage Location:{' '}
            <select
              value={storageProvider}
              onChange={(e) => setStorageProvider(e.target.value as StorageProvider)}
            >
              <option value="google-drive">Google Drive</option>
              <option value="onedrive">Microsoft OneDrive</option>
              <option value="local">Local Device</option>
            </select>
          </label>
        </div>
      </section>

      {/* 2. Role Switcher: My Vault vs. Shared Access */}
      <section style={{ padding: '1rem', border: '1px solid #d6cfc7', borderRadius: '10px' }}>
        <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1rem' }}>
          <button
            type="button"
            onClick={() => { clearAlerts(); setRole('owner'); }}
            style={{ fontWeight: role === 'owner' ? 'bold' : 'normal' }}
          >
            My Vault (Own Keys)
          </button>
          <button
            type="button"
            onClick={() => { clearAlerts(); setRole('beneficiary'); }}
            style={{ fontWeight: role === 'beneficiary' ? 'bold' : 'normal' }}
          >
            Shared Access (Use Invited Keys)
          </button>
        </div>

        {role === 'owner' ? (
          <div style={{ display: 'grid', gap: '0.75rem' }}>
            <div>
              <input
                type="password"
                placeholder="Vault Passphrase"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
              />
              <button type="button" onClick={() => handleCreateOrUnlockOwner('unlock')} style={{ marginLeft: '0.5rem' }}>
                Unlock Existing Vault
              </button>
              <button type="button" onClick={() => handleCreateOrUnlockOwner('create')} style={{ marginLeft: '0.5rem' }}>
                Create New Vault
              </button>
            </div>

            {vaultManager.isVaultUnlocked() && (
              <>
                <div style={{ borderTop: '1px solid #e6e0d8', paddingTop: '0.75rem' }}>
                  <strong>Lab API Key (One Key per Lab)</strong>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.5rem' }}>
                    <select value={selectedLabId} onChange={(e) => setSelectedLabId(e.target.value)}>
                      {catalog?.labs.map((lab) => (
                        <option key={lab.id} value={lab.id}>
                          {lab.name} ({lab.models.filter((m) => m.enabled).length} models)
                        </option>
                      ))}
                    </select>
                    <input
                      type="password"
                      placeholder="Paste Lab API Key"
                      value={labKeyInput}
                      onChange={(e) => setLabKeyInput(e.target.value)}
                    />
                    <button type="button" onClick={handleSaveLabKey}>
                      Save Key & Sync Vault
                    </button>
                  </div>
                  <small>
                    Configured Labs: {vaultManager.getConfiguredLabIds().join(', ') || 'None yet'}
                  </small>
                </div>

                <div style={{ borderTop: '1px solid #e6e0d8', paddingTop: '0.75rem' }}>
                  <strong>Share Access (Generate Encrypted Invite)</strong>
                  <div style={{ display: 'grid', gap: '0.5rem', marginTop: '0.5rem' }}>
                    <input
                      type="text"
                      placeholder="View-Only Cloud Share Link to your Vault file"
                      value={cloudShareLink}
                      onChange={(e) => setCloudShareLink(e.target.value)}
                    />
                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                      <input
                        type="password"
                        placeholder="Set One-Time Invite Passcode"
                        value={invitePasscode}
                        onChange={(e) => setInvitePasscode(e.target.value)}
                      />
                      <button type="button" onClick={handleGeneratePushInvite}>
                        Download Encrypted Invite
                      </button>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        ) : (
          <div style={{ display: 'grid', gap: '0.75rem' }}>
            <div>
              <strong>Accept Shared Access Invite</strong>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.5rem' }}>
                <input
                  type="password"
                  placeholder="Enter Invite Passcode"
                  value={acceptPasscode}
                  onChange={(e) => setAcceptPasscode(e.target.value)}
                />
                <button type="button" onClick={handleAcceptInvite}>
                  Select Invite File & Connect
                </button>
              </div>
            </div>

            <div style={{ borderTop: '1px solid #e6e0d8', paddingTop: '0.75rem' }}>
              <strong>Request Shared Access (Pull)</strong>
              <div style={{ marginTop: '0.5rem' }}>
                <button
                  type="button"
                  onClick={() => setPullRequestText(vaultManager.buildPullAccessRequestMessage())}
                >
                  Generate Request Message
                </button>
                {pullRequestText && (
                  <textarea
                    readOnly
                    rows={3}
                    value={pullRequestText}
                    style={{ width: '100%', marginTop: '0.5rem' }}
                  />
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {statusMsg && <div style={{ color: '#1b5e20', fontWeight: 500 }}>{statusMsg}</div>}
      {errorMsg && <div style={{ color: '#b71c1c', fontWeight: 500 }}>{errorMsg}</div>}
    </div>
  );
};
