import {
  ContentManifestItem,
  EncryptedEnvelope,
  GlobalModelCatalog,
  InviteDecryptedPayload,
  KeyVaultPayload,
  LabKeyEntry,
  ModelSpec,
  StorageProvider,
  VaultRole,
} from '../types.js';
import { YantraAuth } from '../auth/yantraAuth.js';
import { ByodStorage } from '../storage/ByodStorage.js';
import { decryptEnvelope, encryptEnvelope } from './CryptoEngine.js';

export class VaultManager {
  private catalog: GlobalModelCatalog | null = null;
  private activeVault: KeyVaultPayload | null = null;
  private activeRole: VaultRole = 'owner';
  private activePassphrase: string | null = null;
  private activeVaultUrl: string | null = null;

  constructor(
    private auth?: YantraAuth,
    private storage?: ByodStorage,
    private registryUrl = 'https://project-yantra.github.io/yantra-sdk/global-models.json'
  ) {}
  
  // --- 1. GLOBAL MODEL REGISTRY (READ-ONLY) ---

  public async fetchGlobalCatalog(forceRefresh = false): Promise<GlobalModelCatalog> {
    if (this.catalog && !forceRefresh) return this.catalog;
    const res = await fetch(`${this.registryUrl}?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error('Unable to load Global Model Catalog.');
    this.catalog = (await res.json()) as GlobalModelCatalog;
    return this.catalog;
  }

  public getEnabledModelsForStage(
    capability?: 'chat' | 'audio' | 'transcription' | 'vision' | 'reasoning'
  ): Array<{ labId: string; labName: string; model: ModelSpec }> {
    if (!this.catalog) return [];
    const results: Array<{ labId: string; labName: string; model: ModelSpec }> = [];

    for (const lab of this.catalog.labs) {
      // Only surface labs that have a key in the unlocked vault (or all enabled if vault locked)
      const hasKey = this.activeVault ? Boolean(this.activeVault.labKeys[lab.id]?.apiKey) : true;
      if (!hasKey) continue;

      for (const model of lab.models) {
        if (!model.enabled) continue;
        if (capability && !model.capabilities.includes(capability)) continue;
        results.push({ labId: lab.id, labName: lab.name, model });
      }
    }
    return results;
  }

  // --- 2. KEY VAULT (OWNER: MY VAULT) ---

  public getRole(): VaultRole {
    return this.activeRole;
  }

  public isVaultUnlocked(): boolean {
    return this.activeVault !== null;
  }

  public createNewOwnerVault(passphrase: string): KeyVaultPayload {
    const email = this.auth.getSession()?.email || 'local@device';
    this.activePassphrase = passphrase;
    this.activeRole = 'owner';
    this.activeVault = {
      version: '2.0',
      ownerEmail: email,
      updatedAt: new Date().toISOString(),
      labKeys: {},
    };
    return this.activeVault;
  }

  public setLabApiKey(entry: Omit<LabKeyEntry, 'updatedAt'>): void {
    if (this.activeRole !== 'owner' || !this.activeVault) {
      throw new Error('Only the vault owner can modify API keys.');
    }
    this.activeVault.labKeys[entry.labId] = {
      ...entry,
      updatedAt: new Date().toISOString(),
    };
    this.activeVault.updatedAt = new Date().toISOString();
  }

  public getConfiguredLabIds(): string[] {
    if (!this.activeVault) return [];
    return Object.keys(this.activeVault.labKeys);
  }

  public async saveOwnerVault(provider?: StorageProvider): Promise<string | undefined> {
    if (this.activeRole !== 'owner' || !this.activeVault || !this.activePassphrase) {
      throw new Error('Unlock your vault before saving.');
    }
    const envelope = await encryptEnvelope(this.activeVault, this.activePassphrase, 'yantra-vault');
    const saved = await this.storage.saveVaultOrFile(
      JSON.stringify(envelope, null, 2),
      'yantra-vault',
      {
        purpose: 'key-vault',
        preferredProvider: provider,
        suggestedFileName: 'my-key-vault',
      }
    );
    if (saved.shareUrl) this.activeVaultUrl = saved.shareUrl;
    return saved.shareUrl;
  }

  public async unlockOwnerVault(passphrase: string, provider?: StorageProvider): Promise<void> {
    const picked = await this.storage.openVaultOrFile({
      purpose: 'key-vault',
      preferredProvider: provider,
      acceptFormats: ['yantra-vault'],
      suggestedFileName: 'my-key-vault',
    });
    if (!picked.contentText) throw new Error('Selected vault file is empty.');
    const envelope = JSON.parse(picked.contentText) as EncryptedEnvelope;
    this.activeVault = await decryptEnvelope<KeyVaultPayload>(envelope, passphrase);
    this.activePassphrase = passphrase;
    this.activeRole = 'owner';
    if (picked.shareUrl) this.activeVaultUrl = picked.shareUrl;
  }

  // --- 3. PUSH / PULL SHARED ACCESS INVITES (CROSS-CLOUD OPAQUE) ---

  public buildPullAccessRequestMessage(ownerHint?: string): string {
    const session = this.auth.getSession();
    const requester = session ? `${session.name} (${session.email})` : 'A team/family member';
    return [
      `Hi${ownerHint ? ` ${ownerHint}` : ''},`,
      `${requester} is requesting Shared Access to your AI Key Vault.`,
      `Please generate an encrypted .yantra-invite bundle and share your vault file as View-Only.`,
    ].join('\n');
  }

  public async generatePushInviteBundle(
    invitePasscode: string,
    overrideVaultShareUrl?: string,
    allowedLabs?: string[]
  ): Promise<void> {
    if (this.activeRole !== 'owner' || !this.activeVault || !this.activePassphrase) {
      throw new Error('Unlock your own vault first to share access.');
    }
    const vaultUrl = overrideVaultShareUrl || this.activeVaultUrl;
    if (!vaultUrl) {
      throw new Error('Save your vault to Google Drive or OneDrive first so it has a cloud link.');
    }

    const invitePayload: InviteDecryptedPayload = {
      ownerEmail: this.activeVault.ownerEmail,
      vaultUrl,
      vaultPassphrase: this.activePassphrase,
      sourceCloud: this.auth.getDefaultStorageProvider(),
      allowedLabs,
      issuedAt: new Date().toISOString(),
    };

    const envelope = await encryptEnvelope(invitePayload, invitePasscode, 'yantra-invite');
    await this.storage.saveVaultOrFile(
      JSON.stringify(envelope, null, 2),
      'yantra-invite',
      {
        purpose: 'invite-bundle',
        preferredProvider: 'local',
        suggestedFileName: 'shared-access-invite',
      }
    );
  }

  public async acceptSharedAccessInvite(invitePasscode: string, provider?: StorageProvider): Promise<void> {
    const picked = await this.storage.openVaultOrFile({
      purpose: 'invite-bundle',
      preferredProvider: provider,
      acceptFormats: ['yantra-invite'],
      suggestedFileName: 'shared-access-invite',
    });
    if (!picked.contentText) throw new Error('Selected invite file is empty.');

    const inviteEnvelope = JSON.parse(picked.contentText) as EncryptedEnvelope;
    const invite = await decryptEnvelope<InviteDecryptedPayload>(inviteEnvelope, invitePasscode);

    // Cross-cloud HTTPS fetch with CORS-safe fallback
    const remoteRes = await this.fetchCrossCloudVault(invite.vaultUrl);
    const vaultEnvelope = (await remoteRes.json()) as EncryptedEnvelope;
    const decryptedVault = await decryptEnvelope<KeyVaultPayload>(vaultEnvelope, invite.vaultPassphrase);

    // Restrict labs if Owner scoped the invite
    if (invite.allowedLabs?.length) {
      const filtered: Record<string, LabKeyEntry> = {};
      for (const labId of invite.allowedLabs) {
        if (decryptedVault.labKeys[labId]) filtered[labId] = decryptedVault.labKeys[labId];
      }
      decryptedVault.labKeys = filtered;
    }

    // Stored in memory only—UI never exposes raw keys or invite.vaultUrl
    this.activeVault = decryptedVault;
    this.activeRole = 'beneficiary';
    this.activePassphrase = null;
    this.activeVaultUrl = null;
  }

  private async fetchCrossCloudVault(vaultUrl: string): Promise<Response> {
    const normalizedUrl = this.normalizeDirectDownloadUrl(vaultUrl);
    const res = await fetch(normalizedUrl, { mode: 'cors' });
    if (!res.ok) {
      throw new Error('Could not reach the shared cloud vault. Confirm View-Only link sharing is enabled.');
    }
    return res;
  }

  private normalizeDirectDownloadUrl(url: string): string {
    // Convert standard Google Drive share links to direct media links
    const driveMatch = url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
    if (driveMatch?.[1]) {
      return `https://drive.google.com/uc?export=download&id=${driveMatch[1]}`;
    }
    // Convert standard OneDrive share links to direct download
    if (url.includes('1drv.ms') || url.includes('onedrive.live.com')) {
      return url.includes('?') ? `${url}&download=1` : `${url}?download=1`;
    }
    return url;
  }

  // --- 4. OPAQUE AI EXECUTION (KEYS NEVER RETURNED TO BENEFICIARY UI) ---

  public async executeModelRequest(params: {
    labId: string;
    modelId: string;
    endpointPath: string;
    body: unknown;
  }): Promise<Response> {
    if (!this.activeVault) throw new Error('Unlock My Vault or connect Shared Access first.');
    const catalog = await this.fetchGlobalCatalog();
    const lab = catalog.labs.find((l) => l.id === params.labId);
    const keyEntry = this.activeVault.labKeys[params.labId];

    if (!lab || !keyEntry?.apiKey) {
      throw new Error(`No active API key configured for ${lab?.name || params.labId}.`);
    }

    const baseUrl = (keyEntry.customBaseUrl || lab.baseUrl).replace(/\/$/, '');
    const protocol = keyEntry.customProtocol || lab.protocol;
    const url = `${baseUrl}${params.endpointPath.startsWith('/') ? '' : '/'}${params.endpointPath}`;

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (protocol === 'anthropic') {
      headers['x-api-key'] = keyEntry.apiKey;
      headers['anthropic-version'] = '2023-06-01';
    } else if (protocol === 'sarvam') {
      headers['api-subscription-key'] = keyEntry.apiKey;
    } else if (protocol === 'google-gemini') {
      headers['x-goog-api-key'] = keyEntry.apiKey;
    } else {
      headers['Authorization'] = `Bearer ${keyEntry.apiKey}`;
    }

    return fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(params.body),
    });
  }

  // --- 5. CONTENT VAULT (MANAN & MANTHAN: PRIVATE DRAFT -> 1-TAP PUBLISH) ---

  public async savePrivateDraft(
    item: Omit<ContentManifestItem, 'visibility' | 'updatedAt' | 'authorEmail' | 'authorName'>,
    content: string | Blob | ArrayBuffer
  ): Promise<ContentManifestItem> {
    const session = this.auth.getSession();
    const record: ContentManifestItem = {
      ...item,
      authorEmail: session?.email || 'local@device',
      authorName: session?.name || 'Local User',
      visibility: 'private-draft',
      updatedAt: new Date().toISOString(),
    };

    await this.storage.saveVaultOrFile(content, item.format, {
      purpose: 'content',
      suggestedFileName: `draft-${item.fileName}`,
    });

    return record;
  }

  public async publishDraftToSharedFolder(
    draft: ContentManifestItem,
    content: string | Blob | ArrayBuffer,
    sharedFolderId: string,
    targetProvider?: StorageProvider
  ): Promise<ContentManifestItem> {
    const publishedName = `${draft.stage}-${draft.authorName.replace(/\s+/g, '_')}-${Date.now()}.${draft.format}`;
    await this.storage.saveVaultOrFile(content, draft.format, {
      purpose: 'content',
      preferredProvider: targetProvider,
      folderId: sharedFolderId,
      suggestedFileName: publishedName,
    });

    return {
      ...draft,
      fileName: publishedName,
      visibility: 'shared',
      updatedAt: new Date().toISOString(),
    };
  }

  // --- 6. BACKWARD-COMPATIBILITY SHIMS FOR SAAR V1 CALL SITES ---

  public getFunctionModels(stage?: string): Array<{
    id: string;
    label: string;
    labId: string;
    labName: string;
    tier: string;
    enabled: boolean;
  }> {
    const normalized = (stage || '').toLowerCase();
    const capability = normalized === 'shruti' ? 'transcription' : 'chat';
    const matches = this.getEnabledModelsForStage(capability);
    const list = matches.length > 0 ? matches : this.getEnabledModelsForStage();
    return list.map(({ labId, labName, model }) => ({
      id: model.id,
      label: `${labName} — ${model.label}`,
      labId,
      labName,
      tier: model.tier,
      enabled: model.enabled,
    }));
  }

  public getModelsForFunction(stage?: string) {
    return this.getFunctionModels(stage);
  }

  public getActiveModels(stage?: string) {
    return this.getFunctionModels(stage);
  }

  public listModels(stage?: string) {
    return this.getFunctionModels(stage);
  }

  public getSelectedModel(stage?: string) {
    return this.getFunctionModels(stage)[0] || null;
  }

  public async getCatalog() {
    return this.fetchGlobalCatalog();
  }

  public listAllModels(stage?: string) {
    if (!this.catalog) return [];
    const results: Array<{
      id: string;
      label: string;
      labId: string;
      labName: string;
      tier: string;
      enabled: boolean;
      capabilities: string[];
    }> = [];

    for (const lab of this.catalog.labs) {
      for (const model of lab.models) {
        results.push({
          id: model.id,
          label: `${lab.name} — ${model.label}`,
          labId: lab.id,
          labName: lab.name,
          tier: model.tier,
          enabled: model.enabled,
          capabilities: model.capabilities,
        });
      }
    }

    if (!stage) return results;
    const normalized = stage.toLowerCase();
    const capability = normalized === 'shruti' ? 'transcription' : 'chat';
    const filtered = results.filter((m) => m.capabilities.includes(capability));
    return filtered.length > 0 ? filtered : results;
  }

  public getAllModels(stage?: string) {
    return this.listAllModels(stage);
  }

  public getLabs() {
    return this.catalog?.labs || [];
  }

  public getLab(labId: string) {
    return this.catalog?.labs.find((l) => l.id === labId) || null;
  }
}
