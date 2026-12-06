import {
  ApiProtocol,
  ContentManifestItem,
  EncryptedEnvelope,
  GlobalModelCatalog,
  InviteDecryptedPayload,
  IssuedInviteRecord,
  KeyVaultDescriptor,
  KeyVaultPayload,
  LabKeyEntry,
  ModelRegistryOverrides,
  ModelSpec,
  RegistryModel,
  StorageLocationConfig,
  StorageProvider,
  VaultRole,
  WorkspaceConfig,
} from '../types.js';
import { YantraAuth } from '../auth/yantraAuth.js';
import { ByodStorage } from '../storage/ByodStorage.js';
import { decryptEnvelope, encryptEnvelope } from './CryptoEngine.js';

export type CatalogModelSummary = RegistryModel;

const STORAGE_LOCS_KEY = 'sutra_storage_locations_v3';
const VAULT_DESCS_KEY = 'sutra_vault_descriptors_v3';
const WORKSPACES_KEY = 'sutra_workspaces_v3';
const ACTIVE_WS_KEY = 'sutra_active_workspace_id_v3';
const MODEL_OVERRIDES_KEY = 'sutra_model_registry_overrides_v3';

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

  private requireStorage(): ByodStorage {
    if (!this.storage) {
      throw new Error('Storage adapter is not initialized.');
    }
    return this.storage;
  }

  // --- 0. WORKSPACE, STORAGE LOCATION & VAULT METADATA CACHE (NON-SENSITIVE) ---

  public listStorageLocations(): StorageLocationConfig[] {
    try {
      const raw = localStorage.getItem(STORAGE_LOCS_KEY);
      return raw ? (JSON.parse(raw) as StorageLocationConfig[]) : [];
    } catch {
      return [];
    }
  }

  public saveStorageLocation(loc: StorageLocationConfig): StorageLocationConfig[] {
    const existing = this.listStorageLocations().filter((l) => l.id !== loc.id);
    const next = [loc, ...existing];
    localStorage.setItem(STORAGE_LOCS_KEY, JSON.stringify(next));
    return next;
  }

  public listVaultDescriptors(): KeyVaultDescriptor[] {
    try {
      const raw = localStorage.getItem(VAULT_DESCS_KEY);
      return raw ? (JSON.parse(raw) as KeyVaultDescriptor[]) : [];
    } catch {
      return [];
    }
  }

  public saveVaultDescriptor(desc: KeyVaultDescriptor): KeyVaultDescriptor[] {
    const existing = this.listVaultDescriptors().filter((v) => v.id !== desc.id);
    const next = [desc, ...existing];
    localStorage.setItem(VAULT_DESCS_KEY, JSON.stringify(next));
    return next;
  }

  public listWorkspaces(): WorkspaceConfig[] {
    try {
      const raw = localStorage.getItem(WORKSPACES_KEY);
      return raw ? (JSON.parse(raw) as WorkspaceConfig[]) : [];
    } catch {
      return [];
    }
  }

  public saveWorkspace(ws: WorkspaceConfig): WorkspaceConfig[] {
    const existing = this.listWorkspaces().filter((w) => w.id !== ws.id);
    const next = [ws, ...existing];
    localStorage.setItem(WORKSPACES_KEY, JSON.stringify(next));
    return next;
  }

  public getActiveWorkspace(): WorkspaceConfig | null {
    const id = localStorage.getItem(ACTIVE_WS_KEY);
    if (!id) return null;
    return this.listWorkspaces().find((w) => w.id === id) || null;
  }

  public setActiveWorkspace(workspaceId: string): WorkspaceConfig | null {
    const ws = this.listWorkspaces().find((w) => w.id === workspaceId) || null;
    if (ws) {
      localStorage.setItem(ACTIVE_WS_KEY, ws.id);
      const loc = this.listStorageLocations().find((l) => l.id === ws.storageLocationId);
      if (loc && this.auth) {
        this.auth.setDefaultStorageProvider(loc.provider);
      }
    }
    return ws;
  }

  // --- 1. GLOBAL MODEL REGISTRY & OVERRIDES ---

  public getModelOverrides(): ModelRegistryOverrides {
    try {
      const raw = localStorage.getItem(MODEL_OVERRIDES_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as ModelRegistryOverrides;
        return {
          disabledModelIds: Array.isArray(parsed.disabledModelIds) ? parsed.disabledModelIds : [],
          customModels: Array.isArray(parsed.customModels) ? parsed.customModels : [],
        };
      }
    } catch {
      // ignore
    }
    return { disabledModelIds: [], customModels: [] };
  }

  private saveModelOverrides(overrides: ModelRegistryOverrides): void {
    localStorage.setItem(MODEL_OVERRIDES_KEY, JSON.stringify(overrides));
  }

  public toggleModelEnabled(modelId: string, enabled: boolean): void {
    const overrides = this.getModelOverrides();
    const set = new Set(overrides.disabledModelIds);
    if (enabled) {
      set.delete(modelId);
    } else {
      set.add(modelId);
    }
    overrides.disabledModelIds = Array.from(set);
    this.saveModelOverrides(overrides);
  }

  public addCustomModel(entry: {
    labId: string;
    labName: string;
    baseUrl: string;
    protocol: ApiProtocol;
    model: ModelSpec;
  }): void {
    const overrides = this.getModelOverrides();
    overrides.customModels = [
      entry,
      ...overrides.customModels.filter((c) => c.model.id !== entry.model.id),
    ];
    this.saveModelOverrides(overrides);
  }

  public async fetchGlobalCatalog(forceRefresh = false): Promise<GlobalModelCatalog> {
    if (this.catalog && !forceRefresh) return this.catalog;
    const res = await fetch(`${this.registryUrl}?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error('Unable to load Global Model Catalog.');
    this.catalog = (await res.json()) as GlobalModelCatalog;
    return this.catalog;
  }

  public getCachedCatalog(): GlobalModelCatalog | null {
    return this.catalog;
  }

  public getEnabledModelsForStage(
    capability?: 'chat' | 'audio' | 'transcription' | 'vision' | 'reasoning'
  ): Array<{ labId: string; labName: string; model: ModelSpec }> {
    const all = this.listAllModels().filter((m) => m.enabled);
    const results: Array<{ labId: string; labName: string; model: ModelSpec }> = [];

    for (const m of all) {
      const hasKey = this.activeVault ? Boolean(this.activeVault.labKeys[m.labId]?.apiKey) : true;
      if (!hasKey && m.protocol !== 'local') continue;
      if (capability && !m.capabilities.includes(capability)) continue;

      results.push({
        labId: m.labId,
        labName: m.labName,
        model: {
          id: m.id,
          label: m.label,
          tier: m.tier,
          capabilities: m.capabilities,
          enabled: m.enabled,
        },
      });
    }
    return results;
  }

  public listAllModels(includeDisabled = false): RegistryModel[] {
    if (!this.catalog) {
      void this.fetchGlobalCatalog().catch(() => {});
    }

    const overrides = this.getModelOverrides();
    const disabledSet = new Set(overrides.disabledModelIds);
    const results: RegistryModel[] = [];

    if (this.catalog) {
      for (const lab of this.catalog.labs) {
        for (const model of lab.models) {
          const isEnabled = model.enabled && !disabledSet.has(model.id);
          if (!includeDisabled && !isEnabled) continue;
          results.push({
            id: model.id,
            label: `${lab.name} — ${model.label}`,
            provider: lab.id,
            labId: lab.id,
            labName: lab.name,
            protocol: lab.protocol,
            tier: model.tier,
            enabled: isEnabled,
            capabilities: model.capabilities,
          });
        }
      }
    }

    for (const custom of overrides.customModels) {
      const isEnabled = custom.model.enabled && !disabledSet.has(custom.model.id);
      if (!includeDisabled && !isEnabled) continue;
      results.push({
        id: custom.model.id,
        label: `${custom.labName} — ${custom.model.label}`,
        provider: custom.labId,
        labId: custom.labId,
        labName: custom.labName,
        protocol: custom.protocol,
        tier: custom.model.tier,
        enabled: isEnabled,
        capabilities: custom.model.capabilities,
      });
    }

    return results;
  }

  public getModel(modelId: string): RegistryModel | undefined {
    if (!modelId) return undefined;
    return this.listAllModels(true).find((m) => m.id === modelId);
  }

  public getFunctionModels(_appId?: string, stageId?: string): RegistryModel[] {
    const all = this.listAllModels();
    if (!stageId) return all;

    const normalized = stageId.toLowerCase();
    const isAudio = normalized.includes('shruti') || normalized.includes('01');
    const filtered = all.filter((m) =>
      isAudio
        ? m.capabilities.includes('transcription') || m.capabilities.includes('audio')
        : m.capabilities.includes('chat') || m.capabilities.includes('reasoning')
    );
    return filtered.length > 0 ? filtered : all;
  }

  public getProviderKey(providerId: string): string {
    if (!this.activeVault || !providerId) return '';
    const direct = this.activeVault.labKeys[providerId]?.apiKey;
    if (direct) return direct;

    const normalized = providerId.toLowerCase();
    for (const [labId, entry] of Object.entries(this.activeVault.labKeys)) {
      if (
        labId.toLowerCase().includes(normalized) ||
        entry.customProtocol?.toLowerCase().includes(normalized)
      ) {
        if (entry.apiKey) return entry.apiKey;
      }
    }
    return '';
  }

  // --- 2. KEY VAULT (OWNER: MY VAULT) ---

  public getRole(): VaultRole {
    return this.activeRole;
  }

  public isVaultUnlocked(): boolean {
    return this.activeVault !== null;
  }

  public createNewOwnerVault(passphrase: string): KeyVaultPayload {
    const email = this.auth?.getSession()?.email || 'local@device';
    this.activePassphrase = passphrase;
    this.activeRole = 'owner';
    this.activeVault = {
      version: '2.0',
      ownerEmail: email,
      updatedAt: new Date().toISOString(),
      labKeys: {},
      issuedInvites: [],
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

  public listIssuedInvites(): IssuedInviteRecord[] {
    return this.activeVault?.issuedInvites || [];
  }

  public async saveOwnerVault(
    provider?: StorageProvider,
    suggestedFileName = 'my-key-vault'
  ): Promise<string | undefined> {
    if (this.activeRole !== 'owner' || !this.activeVault || !this.activePassphrase) {
      throw new Error('Unlock your vault before saving.');
    }
    const storage = this.requireStorage();
    const envelope = await encryptEnvelope(this.activeVault, this.activePassphrase, 'yantra-vault');
    const saved = await storage.saveVaultOrFile(
      JSON.stringify(envelope, null, 2),
      'yantra-vault',
      {
        purpose: 'key-vault',
        preferredProvider: provider,
        suggestedFileName,
      }
    );
    if (saved.shareUrl) this.activeVaultUrl = saved.shareUrl;
    return saved.shareUrl;
  }

  public async unlockOwnerVault(
    passphrase: string,
    provider?: StorageProvider,
    suggestedFileName = 'my-key-vault'
  ): Promise<void> {
    const storage = this.requireStorage();
    const picked = await storage.openVaultOrFile({
      purpose: 'key-vault',
      preferredProvider: provider,
      acceptFormats: ['yantra-vault'],
      suggestedFileName,
    });
    if (!picked.contentText) throw new Error('Selected vault file is empty.');
    const envelope = JSON.parse(picked.contentText) as EncryptedEnvelope;
    this.activeVault = await decryptEnvelope<KeyVaultPayload>(envelope, passphrase);
    this.activePassphrase = passphrase;
    this.activeRole = 'owner';
    if (picked.shareUrl) this.activeVaultUrl = picked.shareUrl;
  }

  public async revokeAndRotatePassphrase(
    newPassphrase: string,
    provider?: StorageProvider,
    suggestedFileName = 'my-key-vault'
  ): Promise<string | undefined> {
    if (this.activeRole !== 'owner' || !this.activeVault) {
      throw new Error('Unlock your owner vault before rotating the passphrase.');
    }
    if (!newPassphrase.trim()) {
      throw new Error('Enter a new passphrase to rotate and revoke previous invites.');
    }
    this.activePassphrase = newPassphrase;
    this.activeVault.issuedInvites = [];
    this.activeVault.updatedAt = new Date().toISOString();
    return this.saveOwnerVault(provider, suggestedFileName);
  }

  // --- 3. PUSH / PULL SHARED ACCESS INVITES ---

  public buildPullAccessRequestMessage(ownerHint?: string): string {
    const session = this.auth?.getSession();
    const requester = session ? `${session.name} (${session.email})` : 'A team/family member';
    return [
      `Hi${ownerHint ? ` ${ownerHint}` : ''},`,
      `${requester} is requesting Shared Access to your AI Key Vault.`,
      `Please generate an encrypted invite bundle and share your vault file as View-Only.`,
    ].join('\n');
  }

  public async generatePushInviteBundle(
    invitePasscode: string,
    overrideVaultShareUrl?: string,
    allowedLabs?: string[],
    inviteLabel = 'Shared Invite'
  ): Promise<void> {
    if (this.activeRole !== 'owner' || !this.activeVault || !this.activePassphrase) {
      throw new Error('Unlock your own vault first to share access.');
    }
    const vaultUrl = overrideVaultShareUrl || this.activeVaultUrl;
    if (!vaultUrl) {
      throw new Error('Save your vault to Google Drive or OneDrive first so it has a cloud link.');
    }
    const storage = this.requireStorage();

    const invitePayload: InviteDecryptedPayload = {
      ownerEmail: this.activeVault.ownerEmail,
      vaultUrl,
      vaultPassphrase: this.activePassphrase,
      sourceCloud: this.auth?.getDefaultStorageProvider() || 'local',
      allowedLabs,
      issuedAt: new Date().toISOString(),
    };

    const envelope = await encryptEnvelope(invitePayload, invitePasscode, 'yantra-invite');
    await storage.saveVaultOrFile(
      JSON.stringify(envelope, null, 2),
      'yantra-invite',
      {
        purpose: 'invite-bundle',
        preferredProvider: 'local',
        suggestedFileName: 'shared-access-invite',
      }
    );

    const record: IssuedInviteRecord = {
      id: `inv_${Date.now()}`,
      label: inviteLabel,
      allowedLabs,
      issuedAt: invitePayload.issuedAt,
    };
    this.activeVault.issuedInvites = [record, ...(this.activeVault.issuedInvites || [])];
  }

  public async acceptSharedAccessInvite(invitePasscode: string, provider?: StorageProvider): Promise<void> {
    const storage = this.requireStorage();
    const picked = await storage.openVaultOrFile({
      purpose: 'invite-bundle',
      preferredProvider: provider,
      acceptFormats: ['yantra-invite'],
      suggestedFileName: 'shared-access-invite',
    });
    if (!picked.contentText) throw new Error('Selected invite file is empty.');

    const inviteEnvelope = JSON.parse(picked.contentText) as EncryptedEnvelope;
    const invite = await decryptEnvelope<InviteDecryptedPayload>(inviteEnvelope, invitePasscode);

    const remoteRes = await this.fetchCrossCloudVault(invite.vaultUrl);
    const vaultEnvelope = (await remoteRes.json()) as EncryptedEnvelope;
    const decryptedVault = await decryptEnvelope<KeyVaultPayload>(vaultEnvelope, invite.vaultPassphrase);

    if (invite.allowedLabs?.length) {
      const filtered: Record<string, LabKeyEntry> = {};
      for (const labId of invite.allowedLabs) {
        if (decryptedVault.labKeys[labId]) filtered[labId] = decryptedVault.labKeys[labId];
      }
      decryptedVault.labKeys = filtered;
    }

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
    const driveMatch = url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
    if (driveMatch?.[1]) {
      return `https://drive.google.com/uc?export=download&id=${driveMatch[1]}`;
    }
    if (url.includes('1drv.ms') || url.includes('onedrive.live.com')) {
      return url.includes('?') ? `${url}&download=1` : `${url}?download=1`;
    }
    return url;
  }

  // --- 4. OPAQUE AI EXECUTION ---

  public async executeModelRequest(params: {
    labId: string;
    modelId: string;
    endpointPath: string;
    body: unknown;
  }): Promise<Response> {
    if (!this.activeVault) throw new Error('Unlock your Key Vault or connect Shared Access first.');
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

  // --- 5. CONTENT VAULT ---

  public async savePrivateDraft(
    item: Omit<ContentManifestItem, 'visibility' | 'updatedAt' | 'authorEmail' | 'authorName'>,
    content: string | Blob | ArrayBuffer
  ): Promise<ContentManifestItem> {
    const storage = this.requireStorage();
    const session = this.auth?.getSession();
    const record: ContentManifestItem = {
      ...item,
      authorEmail: session?.email || 'local@device',
      authorName: session?.name || 'Local User',
      visibility: 'private-draft',
      updatedAt: new Date().toISOString(),
    };

    await storage.saveVaultOrFile(content, item.format, {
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
    const storage = this.requireStorage();
    const publishedName = `${draft.stage}-${draft.authorName.replace(/\s+/g, '_')}-${Date.now()}.${draft.format}`;
    await storage.saveVaultOrFile(content, draft.format, {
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
}
