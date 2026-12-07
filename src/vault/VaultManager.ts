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

const STORAGE_LOCS_CACHE_KEY = 'sutra_storage_locations_v2';
const VAULT_DESCS_CACHE_KEY = 'sutra_vault_descriptors_v2';
const WORKSPACES_CACHE_KEY = 'sutra_workspaces_v2';
const ACTIVE_WORKSPACE_KEY = 'sutra_active_workspace_id_v2';
const MODEL_OVERRIDES_KEY = 'sutra_model_overrides_v2';

export class VaultManager {
  private catalog: GlobalModelCatalog | null = null;
  private activeVault: KeyVaultPayload | null = null;
  private activeRole: VaultRole = 'owner';
  private activePassphrase: string | null = null;
  private activeVaultUrl: string | null = null;
  private activeVaultId: string | null = null;
  private providerAuthMap = new Map<string, { authHeader: string; authPrefix: string }>();

  constructor(
    private auth?: YantraAuth,
    private storage?: ByodStorage,
    private registryUrl = 'https://project-yantra.github.io/yantra-kosh/catalog.json'
  ) {}

  private requireStorage(): ByodStorage {
    if (!this.storage) {
      throw new Error('Storage adapter is not initialized.');
    }
    return this.storage;
  }

  // --- 0. LOCAL METADATA CACHE (WORKSPACES, STORAGES, VAULT DESCRIPTORS) ---

  public listStorageLocations(): StorageLocationConfig[] {
    try {
      const raw = localStorage.getItem(STORAGE_LOCS_CACHE_KEY);
      return raw ? (JSON.parse(raw) as StorageLocationConfig[]) : [];
    } catch {
      return [];
    }
  }

  public saveStorageLocationConfig(
    loc: Omit<StorageLocationConfig, 'id' | 'createdAt'> & { id?: string }
  ): StorageLocationConfig {
    const existing = this.listStorageLocations();
    const record: StorageLocationConfig = {
      id: loc.id || `stor_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label: loc.label.trim() || `${loc.provider} / ${loc.folderName}`,
      provider: loc.provider,
      folderName: loc.folderName.trim() || 'SaarWorkspace',
      folderId: loc.folderId,
      createdAt: new Date().toISOString(),
    };
    const next = [record, ...existing.filter((x) => x.id !== record.id)];
    localStorage.setItem(STORAGE_LOCS_CACHE_KEY, JSON.stringify(next));
    return record;
  }

  public listVaultDescriptors(): KeyVaultDescriptor[] {
    try {
      const raw = localStorage.getItem(VAULT_DESCS_CACHE_KEY);
      return raw ? (JSON.parse(raw) as KeyVaultDescriptor[]) : [];
    } catch {
      return [];
    }
  }

  public saveVaultDescriptor(
    desc: Omit<KeyVaultDescriptor, 'id' | 'createdAt'> & { id?: string }
  ): KeyVaultDescriptor {
    const existing = this.listVaultDescriptors();
    const record: KeyVaultDescriptor = {
      id: desc.id || `vlt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: desc.name.trim() || 'Personal Vault',
      role: desc.role,
      storageProvider: desc.storageProvider,
      fileName: desc.fileName.trim() || 'my-key-vault',
      shareUrl: desc.shareUrl,
      createdAt: new Date().toISOString(),
    };
    const next = [record, ...existing.filter((x) => x.id !== record.id)];
    localStorage.setItem(VAULT_DESCS_CACHE_KEY, JSON.stringify(next));
    return record;
  }

  public listWorkspaces(): WorkspaceConfig[] {
    try {
      const raw = localStorage.getItem(WORKSPACES_CACHE_KEY);
      return raw ? (JSON.parse(raw) as WorkspaceConfig[]) : [];
    } catch {
      return [];
    }
  }

  public saveWorkspace(
    ws: Omit<WorkspaceConfig, 'id' | 'updatedAt'> & { id?: string }
  ): WorkspaceConfig {
    const existing = this.listWorkspaces();
    const record: WorkspaceConfig = {
      id: ws.id || `ws_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: ws.name.trim() || 'Personal Workspace',
      storageId: ws.storageId,
      vaultId: ws.vaultId,
      updatedAt: new Date().toISOString(),
    };
    const next = [record, ...existing.filter((x) => x.id !== record.id)];
    localStorage.setItem(WORKSPACES_CACHE_KEY, JSON.stringify(next));
    this.setActiveWorkspace(record.id);
    return record;
  }

  public deleteWorkspace(workspaceId: string): void {
    const next = this.listWorkspaces().filter((w) => w.id !== workspaceId);
    localStorage.setItem(WORKSPACES_CACHE_KEY, JSON.stringify(next));
    if (localStorage.getItem(ACTIVE_WORKSPACE_KEY) === workspaceId) {
      localStorage.removeItem(ACTIVE_WORKSPACE_KEY);
    }
  }

  public getActiveWorkspace(): WorkspaceConfig | null {
    const activeId = localStorage.getItem(ACTIVE_WORKSPACE_KEY);
    const all = this.listWorkspaces();
    if (activeId) {
      const match = all.find((w) => w.id === activeId);
      if (match) return match;
    }
    return all[0] || null;
  }

  public setActiveWorkspace(workspaceId: string): WorkspaceConfig | null {
    const match = this.listWorkspaces().find((w) => w.id === workspaceId) || null;
    if (match) {
      localStorage.setItem(ACTIVE_WORKSPACE_KEY, match.id);
      const storageLoc = this.listStorageLocations().find((s) => s.id === match.storageId);
      if (storageLoc && this.auth) {
        this.auth.setDefaultStorageProvider(storageLoc.provider);
      }
    }
    return match;
  }

  public getActiveVaultId(): string | null {
    return this.activeVaultId;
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
    this.saveModelOverrides({ ...overrides, disabledModelIds: Array.from(set) });
  }

  public addCustomModel(entry: {
    labId: string;
    labName: string;
    baseUrl: string;
    protocol: ApiProtocol;
    model: ModelSpec;
  }): void {
    const overrides = this.getModelOverrides();
    const filtered = overrides.customModels.filter((c) => c.model.id !== entry.model.id);
    this.saveModelOverrides({
      ...overrides,
      customModels: [...filtered, entry],
    });
  }

  private inferProtocol(baseUrl: string, authHeader?: string): ApiProtocol {
    const url = (baseUrl || '').toLowerCase();
    const header = (authHeader || '').toLowerCase();
    if (url.includes('generativelanguage.googleapis.com')) return 'google-gemini' as ApiProtocol;
    if (url.includes('sarvam.ai') || header === 'api-subscription-key') return 'sarvam' as ApiProtocol;
    if (url.includes('anthropic.com') || header === 'x-api-key') return 'anthropic' as ApiProtocol;
    return 'openai-compatible' as ApiProtocol;
  }

  public async fetchGlobalCatalog(forceRefresh = false): Promise<GlobalModelCatalog> {
    if (this.catalog && !forceRefresh) return this.catalog;
    const res = await fetch(`${this.registryUrl}?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error('Unable to load Global Model Catalog.');
    const raw = await res.json();

    // Native Yantra Kosh format ({ providers: [...] })
    if (Array.isArray(raw?.providers)) {
      this.providerAuthMap.clear();
      const labs = raw.providers.map((p: any) => {
        const authHeader = p.authHeader || 'Authorization';
        const authPrefix = p.authPrefix ?? 'Bearer';
        this.providerAuthMap.set(p.id, { authHeader, authPrefix });

        return {
          id: p.id,
          name: p.name,
          baseUrl: p.baseUrl || '',
          protocol: this.inferProtocol(p.baseUrl, authHeader),
          models: (Array.isArray(p.models) ? p.models : []).map((m: any) => ({
            id: m.id,
            label: m.name || m.id,
            tier: Array.isArray(m.tiers) && m.tiers.length > 0 ? m.tiers.join('/') : 'standard',
            enabled: m.active !== false,
            capabilities:
              Array.isArray(m.capabilities) && m.capabilities.length > 0 ? m.capabilities : ['chat'],
          })),
        };
      });

      this.catalog = {
        version: raw.schemaVersion || '1.0.0',
        updatedAt: raw.updatedAt || new Date().toISOString(),
        labs,
      } as GlobalModelCatalog;
      return this.catalog;
    }

    // Fallback for legacy { labs: [...] } format
    this.catalog = raw as GlobalModelCatalog;
    return this.catalog;
  }

  public getCachedCatalog(): GlobalModelCatalog | null {
    return this.catalog;
  }

  public getEnabledModelsForStage(
    capability?: 'chat' | 'audio' | 'transcription' | 'vision' | 'reasoning'
  ): Array<{ labId: string; labName: string; model: ModelSpec }> {
    const overrides = this.getModelOverrides();
    const disabled = new Set(overrides.disabledModelIds);
    const results: Array<{ labId: string; labName: string; model: ModelSpec }> = [];

    if (!this.catalog) {
      void this.fetchGlobalCatalog().catch(() => {});
    } else {
      for (const lab of this.catalog.labs) {
        const hasKey = this.activeVault ? Boolean(this.activeVault.labKeys[lab.id]?.apiKey) : true;
        if (!hasKey && lab.protocol !== 'local') continue;

        for (const model of lab.models) {
          if (!model.enabled || disabled.has(model.id)) continue;
          if (capability && !model.capabilities.includes(capability)) continue;
          results.push({ labId: lab.id, labName: lab.name, model });
        }
      }
    }

    for (const custom of overrides.customModels) {
      if (!custom.model.enabled || disabled.has(custom.model.id)) continue;
      if (capability && !custom.model.capabilities.includes(capability)) continue;
      results.push({ labId: custom.labId, labName: custom.labName, model: custom.model });
    }

    return results;
  }

  public listAllModels(): RegistryModel[] {
    const overrides = this.getModelOverrides();
    const disabled = new Set(overrides.disabledModelIds);
    const results: RegistryModel[] = [];

    if (!this.catalog) {
      void this.fetchGlobalCatalog().catch(() => {});
    } else {
      for (const lab of this.catalog.labs) {
        for (const model of lab.models) {
          if (!model.enabled || disabled.has(model.id)) continue;
          results.push({
            id: model.id,
            label: `${lab.name} — ${model.label}`,
            provider: lab.id,
            labId: lab.id,
            labName: lab.name,
            protocol: lab.protocol,
            tier: model.tier,
            enabled: model.enabled,
            capabilities: model.capabilities,
          });
        }
      }
    }

    for (const custom of overrides.customModels) {
      if (!custom.model.enabled || disabled.has(custom.model.id)) continue;
      results.push({
        id: custom.model.id,
        label: `${custom.labName} — ${custom.model.label}`,
        provider: custom.labId,
        labId: custom.labId,
        labName: custom.labName,
        protocol: custom.protocol,
        tier: custom.model.tier,
        enabled: custom.model.enabled,
        capabilities: custom.model.capabilities,
      });
    }

    return results;
  }

  public getModel(modelId: string): RegistryModel | undefined {
    if (!modelId) return undefined;
    return this.listAllModels().find((m) => m.id === modelId);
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

  public getMaskedLabKeys(): Record<string, { masked: string; updatedAt: string }> {
    if (!this.activeVault) return {};
    const out: Record<string, { masked: string; updatedAt: string }> = {};
    for (const [labId, entry] of Object.entries(this.activeVault.labKeys)) {
      const k = entry.apiKey || '';
      const masked = k.length > 6 ? `${'•'.repeat(8)}${k.slice(-4)}` : k ? '••••••' : '';
      out[labId] = { masked, updatedAt: entry.updatedAt };
    }
    return out;
  }

  // --- 2. KEY VAULT (OWNER: MY VAULT) ---

  public getRole(): VaultRole {
    return this.activeRole;
  }

  public isVaultUnlocked(): boolean {
    return this.activeVault !== null;
  }

  public createNewOwnerVault(passphrase: string, vaultId?: string): KeyVaultPayload {
    const email = this.auth?.getSession()?.email || 'local@device';
    this.activePassphrase = passphrase;
    this.activeRole = 'owner';
    this.activeVaultId = vaultId || `vlt_${Date.now()}`;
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
    return Object.keys(this.activeVault.labKeys).filter((id) =>
      Boolean(this.activeVault?.labKeys[id]?.apiKey)
    );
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
    vaultId?: string,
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
    this.activeVaultId = vaultId || this.activeVaultId || `vlt_${Date.now()}`;
    if (picked.shareUrl) this.activeVaultUrl = picked.shareUrl;
  }

  // --- 3. SHARED ACCESS INVITES & REVOCATION ---

  public listIssuedInvites(): IssuedInviteRecord[] {
    return this.activeVault?.issuedInvites || [];
  }

  public buildPullAccessRequestMessage(ownerHint?: string): string {
    const session = this.auth?.getSession();
    const requester = session ? `${session.name} (${session.email})` : 'A team/family member';
    return [
      `Hi${ownerHint ? ` ${ownerHint}` : ''},`,
      `${requester} is requesting Shared Access to your Key Vault.`,
      `Please generate an encrypted invite bundle and share your vault file as View-Only.`,
    ].join('\n');
  }

  public async generatePushInviteBundle(
    invitePasscode: string,
    overrideVaultShareUrl?: string,
    allowedLabs?: string[],
    recipientLabel = 'Shared Member'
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
    await storage.saveVaultOrFile(JSON.stringify(envelope, null, 2), 'yantra-invite', {
      purpose: 'invite-bundle',
      preferredProvider: 'local',
      suggestedFileName: 'shared-access-invite',
    });

    const record: IssuedInviteRecord = {
      id: `inv_${Date.now()}`,
      label: recipientLabel.trim() || 'Shared Member',
      allowedLabs,
      issuedAt: invitePayload.issuedAt,
    };
    this.activeVault.issuedInvites = [record, ...(this.activeVault.issuedInvites || [])];
    this.activeVault.updatedAt = new Date().toISOString();
  }

  public async revokeAndRotatePassphrase(
    newPassphrase: string,
    provider?: StorageProvider,
    suggestedFileName = 'my-key-vault'
  ): Promise<void> {
    if (this.activeRole !== 'owner' || !this.activeVault) {
      throw new Error('Only the vault owner can revoke invites and rotate the passphrase.');
    }
    if (!newPassphrase || newPassphrase.trim().length < 4) {
      throw new Error('Enter a new passphrase (at least 4 characters) to rotate your vault.');
    }
    this.activePassphrase = newPassphrase;
    this.activeVault.issuedInvites = [];
    this.activeVault.updatedAt = new Date().toISOString();
    await this.saveOwnerVault(provider, suggestedFileName);
  }

  public async acceptSharedAccessInvite(
    invitePasscode: string,
    provider?: StorageProvider,
    vaultId?: string
  ): Promise<void> {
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
    this.activeVaultId = vaultId || `shared_${Date.now()}`;
  }

  private async fetchCrossCloudVault(vaultUrl: string): Promise<Response> {
    const normalizedUrl = this.normalizeDirectDownloadUrl(vaultUrl);
    const res = await fetch(normalizedUrl, { mode: 'cors' });
    if (!res.ok) {
      throw new Error(
        'Could not reach the shared cloud vault. Confirm View-Only link sharing is enabled.'
      );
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
    const koshAuth = this.providerAuthMap.get(params.labId);
    if (koshAuth) {
      headers[koshAuth.authHeader] = koshAuth.authPrefix
        ? `${koshAuth.authPrefix} ${keyEntry.apiKey}`
        : keyEntry.apiKey;
      if (protocol === 'anthropic') {
        headers['anthropic-version'] = '2023-06-01';
      }
    } else if (protocol === 'anthropic') {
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

  // --- 5. CONTENT VAULT (PRIVATE DRAFT -> 1-TAP PUBLISH) ---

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
```[cite: 16]

---

### 2. `Project-Sutra/Ekam` → `saar/src/services/saarSdkClient.ts`

Replace the entire file:

```ts
import {
  YantraAuth,
  ByodStorage,
  VaultManager,
  ContentManifestItem,
  ExportFormat,
  ModelSpec,
  StorageProvider,
  WorkspaceConfig,
} from '@project-yantra/yantra-sdk';

export type SaarStage = 'shruti' | 'smaran' | 'mannan' | 'manthan';

export interface StageModelAssignment {
  shruti?: { labId: string; modelId: string };
  smaran?: { labId: string; modelId: string };
  mannan?: { labId: string; modelId: string };
  manthan?: { labId: string; modelId: string };
}

const STAGE_ASSIGNMENT_KEY = 'saar_stage_model_assignments_v2';

export const saarAuth = new YantraAuth({
  googleClientId: import.meta.env.VITE_GOOGLE_CLIENT_ID || '',
  microsoftClientId: import.meta.env.VITE_MICROSOFT_CLIENT_ID || '',
  redirectUri: window.location.origin + window.location.pathname,
  adminEmails: (import.meta.env.VITE_ADMIN_EMAILS || '')
    .split(',')
    .map((e: string) => e.trim())
    .filter(Boolean),
});

export const saarStorage = new ByodStorage(saarAuth);

export const saarVault = new VaultManager(
  saarAuth,
  saarStorage,
  'https://project-yantra.github.io/yantra-kosh/catalog.json'
);

export function getActiveWorkspace(): WorkspaceConfig | null {
  return saarVault.getActiveWorkspace();
}

export function switchWorkspace(workspaceId: string): WorkspaceConfig | null {
  return saarVault.setActiveWorkspace(workspaceId);
}

export function loadStageAssignments(): StageModelAssignment {
  try {
    const raw = localStorage.getItem(STAGE_ASSIGNMENT_KEY);
    return raw ? (JSON.parse(raw) as StageModelAssignment) : {};
  } catch {
    return {};
  }
}

export function saveStageAssignments(assignments: StageModelAssignment): void {
  localStorage.setItem(STAGE_ASSIGNMENT_KEY, JSON.stringify(assignments));
}

export function getModelsForSaarStage(
  stage: SaarStage
): Array<{ labId: string; labName: string; model: ModelSpec }> {
  const capability = stage === 'shruti' ? 'transcription' : 'chat';
  const filtered = saarVault.getEnabledModelsForStage(capability);
  return filtered.length > 0 ? filtered : saarVault.getEnabledModelsForStage();
}

export async function runSaarStageInference(params: {
  stage: SaarStage;
  endpointPath: string;
  body: unknown;
}): Promise<Response> {
  const assignments = loadStageAssignments();
  const chosen = assignments[params.stage];
  if (!chosen) {
    throw new Error(`Select an active model for ${params.stage} in Workspace & Saar Settings first.`);
  }
  return saarVault.executeModelRequest({
    labId: chosen.labId,
    modelId: chosen.modelId,
    endpointPath: params.endpointPath,
    body: params.body,
  });
}

export async function exportSaarOutput(params: {
  title: string;
  content: string | Blob | ArrayBuffer;
  format: ExportFormat;
  provider?: StorageProvider;
}): Promise<{ fileName: string; provider: StorageProvider }> {
  const slug =
    params.title
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'saar-note';

  const saved = await saarStorage.saveVaultOrFile(params.content, params.format, {
    purpose: 'export',
    preferredProvider: params.provider,
    suggestedFileName: slug,
  });
  return { fileName: saved.fileName, provider: saved.provider };
}

export async function saveSaarPrivateDraft(params: {
  id: string;
  title: string;
  stage: 'shruti' | 'smaran' | 'manan' | 'manthan';
  content: string;
  format?: ExportFormat;
}): Promise<ContentManifestItem> {
  return saarVault.savePrivateDraft(
    {
      id: params.id,
      title: params.title,
      stage: params.stage,
      fileName: `${params.stage}-${params.id}`,
      format: params.format || 'md',
    },
    params.content
  );
}

export async function publishSaarDraftToShared(
  draft: ContentManifestItem,
  content: string,
  sharedFolderId: string,
  targetProvider?: StorageProvider
): Promise<ContentManifestItem> {
  return saarVault.publishDraftToSharedFolder(draft, content, sharedFolderId, targetProvider);
}
```[cite: 15]

---

Commit **`VaultManager.ts`** to `Project-Yantra/yantra-sdk` first, then commit **`saarSdkClient.ts`** to `Project-Sutra/Ekam` so the Actions build pulls the updated SDK.
