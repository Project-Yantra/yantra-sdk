import type { VaultBridgeLike } from '../models/decision2Adapter.js';

export type ProcessSlotId =
  | 'live_voice'
  | 'decision_triage'
  | 'deep_synthesis'
  | 'tts_briefing';

export interface RegistryModelItem {
  id: string;
  label: string;
  providerId: string;
  providerName: string;
  protocol: string;
  baseUrl: string;
  tier: string;
  capabilities: string[];
  enabled: boolean;
}

export interface LedgerRecord {
  id: string;
  timestamp: string;
  capability: string;
  providerId: string;
  modelId: string;
  actualCostUsd: number;
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
  note?: string;
}

export interface DiscoveredDriveVault {
  id: string;
  name: string;
  modifiedTime?: string;
}

interface EncryptedVaultEnvelope {
  format: 'yantra-vault' | 'yantra-invite';
  version: '2.0';
  salt: string;
  iv: string;
  ciphertext: string;
  createdAt: string;
}

interface DecryptedVaultPayload {
  version: '2.0';
  ownerEmail: string;
  updatedAt: string;
  labKeys: Record<
    string,
    {
      labId: string;
      apiKey: string;
      customBaseUrl?: string;
      customProtocol?: string;
      updatedAt: string;
    }
  >;
}

const DEFAULT_KOSH_CATALOG_URL = 'https://project-yantra.github.io/yantra-kosh/catalog.json';
const LOCAL_ENCRYPTED_VAULT_KEY = 'workspace_encrypted_key_vault_v2';
const LOCAL_STAGE_ROUTING_KEY = 'workspace_kosh_stage_routing_v2';
const LOCAL_SELECTED_MODELS_KEY = 'workspace_kosh_selected_models_v2';
const PBKDF2_ITERATIONS = 250000;

const FALLBACK_MODELS: RegistryModelItem[] = [
  {
    id: 'gemini-live-1',
    label: 'Gemini Live 1 (Bidirectional Voice + Silent Seed)',
    providerId: 'google',
    providerName: 'Google Gemini',
    protocol: 'google-gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    tier: 'medium',
    capabilities: ['chat', 'audio'],
    enabled: true,
  },
  {
    id: 'gemini-live-duplex-1',
    label: 'Gemini Live Duplex 1 (Full-Duplex Audio + 1-FPS Vision)',
    providerId: 'google',
    providerName: 'Google Gemini',
    protocol: 'google-gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    tier: 'high',
    capabilities: ['chat', 'audio', 'vision'],
    enabled: true,
  },
  {
    id: 'gemini-decision-2',
    label: 'Gemini Decision 2 (Parallel Triage & Rubrics)',
    providerId: 'google',
    providerName: 'Google Gemini',
    protocol: 'google-gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    tier: 'low',
    capabilities: ['reasoning'],
    enabled: true,
  },
  {
    id: 'gemini-2.5-pro',
    label: 'Gemini 2.5 Pro (Deep Architectural Synthesis)',
    providerId: 'google',
    providerName: 'Google Gemini',
    protocol: 'google-gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    tier: 'high',
    capabilities: ['chat', 'vision', 'reasoning'],
    enabled: true,
  },
  {
    id: 'gemini-2.5-flash',
    label: 'Gemini 2.5 Flash (Low-Latency Synthesis)',
    providerId: 'google',
    providerName: 'Google Gemini',
    protocol: 'google-gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    tier: 'medium',
    capabilities: ['chat', 'audio', 'vision'],
    enabled: true,
  },
  {
    id: 'anthropic/claude-sonnet-4.5',
    label: 'Claude Sonnet 4.5 (OpenRouter)',
    providerId: 'openrouter',
    providerName: 'OpenRouter',
    protocol: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    tier: 'high',
    capabilities: ['chat', 'reasoning'],
    enabled: true,
  },
  {
    id: 'openai/gpt-5.1',
    label: 'GPT-5.1 (OpenRouter)',
    providerId: 'openrouter',
    providerName: 'OpenRouter',
    protocol: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    tier: 'high',
    capabilities: ['chat', 'reasoning'],
    enabled: true,
  },
  {
    id: 'sarvam-m',
    label: 'Sarvam-M (Indic Multilingual Reasoning)',
    providerId: 'sarvam',
    providerName: 'Sarvam AI',
    protocol: 'sarvam',
    baseUrl: 'https://api.sarvam.ai',
    tier: 'medium',
    capabilities: ['chat', 'reasoning'],
    enabled: true,
  },
];

function bytesToB64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function b64ToBuffer(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const buf = new ArrayBuffer(bin.length);
  const out = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return buf;
}

async function deriveVaultKey(passphrase: string, saltBuf: ArrayBuffer): Promise<CryptoKey> {
  const rawBytes = new TextEncoder().encode(passphrase);
  const keyMaterialBuf = new ArrayBuffer(rawBytes.byteLength);
  new Uint8Array(keyMaterialBuf).set(rawBytes);
  const baseKey = await crypto.subtle.importKey('raw', keyMaterialBuf, 'PBKDF2', false, [
    'deriveKey',
  ]);
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBuf,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export class KoshVaultBridge implements VaultBridgeLike {
  private readonly catalogUrl: string;
  private unlocked = false;
  private vaultSource: 'ephemeral' | 'local_encrypted' | 'google_drive' = 'ephemeral';
  private activeDriveVaultFileId: string | null = null;
  private activeVaultName = 'Runtime Session Vault';
  private keys = new Map<string, string>();
  private walletCapUsd = 10.0;
  private spentUsd = 0;
  private ledger: LedgerRecord[] = [];
  private catalogModels: RegistryModelItem[] = [...FALLBACK_MODELS];
  private catalogVersion = '2.0.0-fallback';
  private catalogSyncedAt: string | null = null;
  private selectedModelIds: Set<string>;
  private processMap: Record<ProcessSlotId, string> = {
    live_voice: 'gemini-live-1',
    decision_triage: 'gemini-decision-2',
    deep_synthesis: 'gemini-2.5-pro',
    tts_briefing: 'gemini-live-1',
  };

  constructor(opts: { catalogUrl?: string } = {}) {
    this.catalogUrl = opts.catalogUrl || DEFAULT_KOSH_CATALOG_URL;
    this.selectedModelIds = new Set(FALLBACK_MODELS.map((m) => m.id));
    this.restoreRoutingPreferences();
  }

  private restoreRoutingPreferences(): void {
    if (typeof window === 'undefined') return;
    try {
      const savedMap = window.localStorage.getItem(LOCAL_STAGE_ROUTING_KEY);
      if (savedMap) {
        const parsed = JSON.parse(savedMap) as Partial<Record<ProcessSlotId, string>>;
        this.processMap = { ...this.processMap, ...parsed };
      }
      const savedSelected = window.localStorage.getItem(LOCAL_SELECTED_MODELS_KEY);
      if (savedSelected) {
        const arr = JSON.parse(savedSelected) as string[];
        if (Array.isArray(arr) && arr.length > 0) {
          this.selectedModelIds = new Set(arr);
        }
      }
    } catch {
      // ignore local storage restrictions
    }
  }

  private persistRoutingPreferences(): void {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(LOCAL_STAGE_ROUTING_KEY, JSON.stringify(this.processMap));
      window.localStorage.setItem(
        LOCAL_SELECTED_MODELS_KEY,
        JSON.stringify(Array.from(this.selectedModelIds))
      );
    } catch {
      // ignore
    }
  }

  public async fetchKoshCatalog(forceRefresh = false): Promise<RegistryModelItem[]> {
    if (this.catalogSyncedAt && !forceRefresh) {
      return [...this.catalogModels];
    }
    try {
      const resp = await fetch(`${this.catalogUrl}?t=${Date.now()}`, { cache: 'no-store' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const raw = (await resp.json()) as {
        schemaVersion?: string;
        version?: string;
        providers?: Array<{
          id: string;
          name: string;
          baseUrl?: string;
          protocol?: string;
          families?: Array<{
            capabilities?: string[];
            models?: Array<{
              id: string;
              name?: string;
              tier?: string;
              active?: boolean;
              capabilities?: string[];
            }>;
          }>;
          models?: Array<{
            id: string;
            name?: string;
            tier?: string;
            active?: boolean;
            capabilities?: string[];
          }>;
        }>;
        labs?: Array<{
          id: string;
          name: string;
          baseUrl?: string;
          protocol?: string;
          models?: Array<{
            id: string;
            label?: string;
            tier?: string;
            enabled?: boolean;
            capabilities?: string[];
          }>;
        }>;
      };

      const normalized: RegistryModelItem[] = [];
      const seen = new Set<string>();

      if (Array.isArray(raw.providers)) {
        for (let i = 0; i < raw.providers.length; i++) {
          const p = raw.providers[i];
          const baseUrl = p.baseUrl || this.defaultBaseUrl(p.id);
          const protocol = p.protocol || this.defaultProtocol(p.id);
          if (Array.isArray(p.families)) {
            for (let f = 0; f < p.families.length; f++) {
              const fam = p.families[f];
              const famModels = fam.models || [];
              for (let m = 0; m < famModels.length; m++) {
                const mod = famModels[m];
                if (seen.has(mod.id)) continue;
                seen.add(mod.id);
                normalized.push({
                  id: mod.id,
                  label: mod.name || mod.id,
                  providerId: p.id,
                  providerName: p.name,
                  protocol,
                  baseUrl,
                  tier: mod.tier || 'standard',
                  capabilities: mod.capabilities || fam.capabilities || ['chat'],
                  enabled: mod.active !== false,
                });
              }
            }
          }
          if (Array.isArray(p.models)) {
            for (let m = 0; m < p.models.length; m++) {
              const mod = p.models[m];
              if (seen.has(mod.id)) continue;
              seen.add(mod.id);
              normalized.push({
                id: mod.id,
                label: mod.name || mod.id,
                providerId: p.id,
                providerName: p.name,
                protocol,
                baseUrl,
                tier: mod.tier || 'standard',
                capabilities: mod.capabilities || ['chat'],
                enabled: mod.active !== false,
              });
            }
          }
        }
      } else if (Array.isArray(raw.labs)) {
        for (let i = 0; i < raw.labs.length; i++) {
          const lab = raw.labs[i];
          const models = lab.models || [];
          for (let m = 0; m < models.length; m++) {
            const mod = models[m];
            if (seen.has(mod.id)) continue;
            seen.add(mod.id);
            normalized.push({
              id: mod.id,
              label: mod.label || mod.id,
              providerId: lab.id,
              providerName: lab.name,
              protocol: lab.protocol || this.defaultProtocol(lab.id),
              baseUrl: lab.baseUrl || this.defaultBaseUrl(lab.id),
              tier: mod.tier || 'standard',
              capabilities: mod.capabilities || ['chat'],
              enabled: mod.enabled !== false,
            });
          }
        }
      }

      for (let i = 0; i < FALLBACK_MODELS.length; i++) {
        const fb = FALLBACK_MODELS[i];
        if (!seen.has(fb.id)) {
          normalized.push(fb);
          seen.add(fb.id);
        }
      }

      this.catalogModels = normalized;
      this.catalogVersion = raw.schemaVersion || raw.version || '2.0.0-live';
      this.catalogSyncedAt = new Date().toISOString();
    } catch {
      // Offline fallback remains active
    }
    return [...this.catalogModels];
  }

  private defaultBaseUrl(providerId: string): string {
    const low = providerId.toLowerCase();
    if (low === 'google' || low === 'gemini') return 'https://generativelanguage.googleapis.com/v1beta';
    if (low === 'openrouter') return 'https://openrouter.ai/api/v1';
    if (low === 'anthropic') return 'https://api.anthropic.com/v1';
    if (low === 'sarvam') return 'https://api.sarvam.ai';
    if (low === 'groq') return 'https://api.groq.com/openai/v1';
    if (low === 'mistral') return 'https://api.mistral.ai/v1';
    return 'https://api.openai.com/v1';
  }

  private defaultProtocol(providerId: string): string {
    const low = providerId.toLowerCase();
    if (low === 'google' || low === 'gemini') return 'google-gemini';
    if (low === 'anthropic') return 'anthropic';
    if (low === 'sarvam') return 'sarvam';
    return 'openai-compatible';
  }

  public unlock(
    opts: {
      googleApiKey?: string;
      openRouterApiKey?: string;
      providerKeys?: Record<string, string>;
      walletCapUsd?: number;
    } = {}
  ): void {
    this.unlocked = true;
    if (opts.googleApiKey !== undefined) {
      this.setProviderKey('google', opts.googleApiKey);
    }
    if (opts.openRouterApiKey !== undefined) {
      this.setProviderKey('openrouter', opts.openRouterApiKey);
    }
    if (opts.providerKeys) {
      const entries = Object.entries(opts.providerKeys);
      for (let i = 0; i < entries.length; i++) {
        this.setProviderKey(entries[i][0], entries[i][1]);
      }
    }
    if (opts.walletCapUsd !== undefined && opts.walletCapUsd > 0) {
      this.walletCapUsd = opts.walletCapUsd;
    }
  }

  public setProviderKey(providerId: string, apiKey: string): void {
    this.unlocked = true;
    const norm = providerId.toLowerCase() === 'gemini' ? 'google' : providerId.toLowerCase();
    const cleaned = apiKey.trim();
    if (cleaned) {
      this.keys.set(norm, cleaned);
    } else {
      this.keys.delete(norm);
    }
  }

  public isModelRunnable(model: RegistryModelItem): boolean {
    if (!this.unlocked) return false;
    const direct = this.getProviderKey(model.providerId);
    if (direct) return true;
    if (this.getProviderKey('openrouter') && model.protocol !== 'sarvam') return true;
    return false;
  }

  public hasLocalEncryptedVault(): boolean {
    if (typeof window === 'undefined') return false;
    try {
      return Boolean(window.localStorage.getItem(LOCAL_ENCRYPTED_VAULT_KEY));
    } catch {
      return false;
    }
  }

  public async saveEncryptedVaultEnvelope(
    passphrase: string,
    ownerEmail = 'architect@workspace'
  ): Promise<EncryptedVaultEnvelope> {
    const cleanPass = passphrase.trim();
    if (cleanPass.length < 4) {
      throw new Error('Vault passphrase must be at least 4 characters.');
    }
    const labKeys: DecryptedVaultPayload['labKeys'] = {};
    const now = new Date().toISOString();
    this.keys.forEach((apiKey, labId) => {
      labKeys[labId] = { labId, apiKey, updatedAt: now };
    });

    const payload: DecryptedVaultPayload = {
      version: '2.0',
      ownerEmail,
      updatedAt: now,
      labKeys,
    };

    const salt = new Uint8Array(new ArrayBuffer(16));
    crypto.getRandomValues(salt);
    const iv = new Uint8Array(new ArrayBuffer(12));
    crypto.getRandomValues(iv);
    const key = await deriveVaultKey(cleanPass, salt.buffer);

    const encoded = new TextEncoder().encode(JSON.stringify(payload));
    const plainBuf = new ArrayBuffer(encoded.byteLength);
    new Uint8Array(plainBuf).set(encoded);

    const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv.buffer }, key, plainBuf);
    const envelope: EncryptedVaultEnvelope = {
      format: 'yantra-vault',
      version: '2.0',
      salt: bytesToB64(salt),
      iv: bytesToB64(iv),
      ciphertext: bytesToB64(new Uint8Array(ciphertext)),
      createdAt: now,
    };

    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(LOCAL_ENCRYPTED_VAULT_KEY, JSON.stringify(envelope));
        this.vaultSource = 'local_encrypted';
        this.activeVaultName = 'Local Encrypted Vault (.yantra-vault)';
      } catch {
        // ignore storage quota errors
      }
    }
    return envelope;
  }

  public async unlockFromEncryptedEnvelope(
    envelopeJsonOrObj: string | EncryptedVaultEnvelope,
    passphrase: string,
    sourceLabel = 'Encrypted Vault'
  ): Promise<string[]> {
    const env =
      typeof envelopeJsonOrObj === 'string'
        ? (JSON.parse(envelopeJsonOrObj) as EncryptedVaultEnvelope)
        : envelopeJsonOrObj;

    const key = await deriveVaultKey(passphrase.trim(), b64ToBuffer(env.salt));
    let decryptedBuf: ArrayBuffer;
    try {
      decryptedBuf = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: b64ToBuffer(env.iv) },
        key,
        b64ToBuffer(env.ciphertext)
      );
    } catch {
      throw new Error('Incorrect Key Vault passphrase or corrupted vault file.');
    }

    const decoded = JSON.parse(new TextDecoder().decode(decryptedBuf)) as DecryptedVaultPayload;
    const loadedLabs: string[] = [];
    const entries = Object.entries(decoded.labKeys || {});
    for (let i = 0; i < entries.length; i++) {
      const [labId, item] = entries[i];
      if (item && item.apiKey) {
        const norm = labId.toLowerCase() === 'gemini' ? 'google' : labId.toLowerCase();
        this.keys.set(norm, item.apiKey.trim());
        loadedLabs.push(norm);
      }
    }
    this.unlocked = true;
    this.activeVaultName = sourceLabel;
    return loadedLabs;
  }

  public async unlockLocalEncryptedVault(passphrase: string): Promise<string[]> {
    if (typeof window === 'undefined') throw new Error('Browser storage unavailable.');
    const raw = window.localStorage.getItem(LOCAL_ENCRYPTED_VAULT_KEY);
    if (!raw) throw new Error('No local encrypted vault saved on this device yet.');
    const labs = await this.unlockFromEncryptedEnvelope(
      raw,
      passphrase,
      'Local Encrypted Vault (.yantra-vault)'
    );
    this.vaultSource = 'local_encrypted';
    return labs;
  }

  public async discoverDriveVaults(accessToken: string): Promise<DiscoveredDriveVault[]> {
    if (!accessToken || accessToken === 'sandbox-local-token') return [];
    const q = encodeURIComponent("name contains '.yantra-vault' and trashed = false");
    const resp = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (!resp.ok) {
      throw new Error(`Google Drive vault scan failed (${resp.status}).`);
    }
    const body = (await resp.json()) as { files?: DiscoveredDriveVault[] };
    return body.files || [];
  }

  public async unlockDriveVaultFile(
    accessToken: string,
    fileId: string,
    fileName: string,
    passphrase: string
  ): Promise<string[]> {
    const resp = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (!resp.ok) {
      throw new Error(`Unable to download vault file from Google Drive (${resp.status}).`);
    }
    const text = await resp.text();
    const labs = await this.unlockFromEncryptedEnvelope(text, passphrase, `Drive: ${fileName}`);
    this.vaultSource = 'google_drive';
    this.activeDriveVaultFileId = fileId;
    return labs;
  }

  public async syncEncryptedVaultToDrive(
    accessToken: string,
    passphrase: string,
    ownerEmail: string,
    fileName = 'primary.yantra-vault'
  ): Promise<string> {
    const envelope = await this.saveEncryptedVaultEnvelope(passphrase, ownerEmail);
    const folderQ = encodeURIComponent(
      "mimeType = 'application/vnd.google-apps.folder' and name = 'YantraVault' and trashed = false"
    );
    const folderSearch = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${folderQ}&fields=files(id)`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    let folderId = '';
    if (folderSearch.ok) {
      const fJson = (await folderSearch.json()) as { files?: Array<{ id: string }> };
      folderId = fJson.files?.[0]?.id || '';
    }
    if (!folderId) {
      const createFolder = await fetch('https://www.googleapis.com/drive/v3/files', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'YantraVault',
          mimeType: 'application/vnd.google-apps.folder',
        }),
      });
      if (createFolder.ok) {
        const created = (await createFolder.json()) as { id: string };
        folderId = created.id;
      }
    }

    const existingId = this.activeDriveVaultFileId;
    const form = new FormData();
    form.append(
      'metadata',
      new Blob(
        [
          JSON.stringify(
            existingId
              ? { name: fileName }
              : folderId
                ? { name: fileName, parents: [folderId] }
                : { name: fileName }
          ),
        ],
        { type: 'application/json' }
      )
    );
    form.append(
      'file',
      new Blob([JSON.stringify(envelope, null, 2)], { type: 'application/json' })
    );

    const url = existingId
      ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingId)}?uploadType=multipart`
      : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart';

    const saveResp = await fetch(url, {
      method: existingId ? 'PATCH' : 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
      body: form,
    });
    if (!saveResp.ok) {
      throw new Error(`Drive vault sync failed (${saveResp.status}).`);
    }
    const saved = (await saveResp.json()) as { id: string };
    this.activeDriveVaultFileId = saved.id;
    this.vaultSource = 'google_drive';
    this.activeVaultName = `Drive: ${fileName}`;
    return saved.id;
  }

  public lockAndWipe(): void {
    this.unlocked = false;
    this.keys.clear();
  }

  public isVaultUnlocked(): boolean {
    return this.unlocked;
  }

  public getProviderKey(providerId: string): string {
    if (!this.unlocked) return '';
    const norm = providerId.toLowerCase() === 'gemini' ? 'google' : providerId.toLowerCase();
    return this.keys.get(norm) || '';
  }

  public getConfiguredProviders(): string[] {
    return Array.from(this.keys.keys());
  }

  public toggleModelSelected(modelId: string, selected: boolean): void {
    if (selected) this.selectedModelIds.add(modelId);
    else this.selectedModelIds.delete(modelId);
    this.persistRoutingPreferences();
  }

  public setProcessModel(slot: ProcessSlotId, modelId: string): void {
    this.processMap[slot] = modelId;
    this.selectedModelIds.add(modelId);
    this.persistRoutingPreferences();
  }

  public getProviderWallet(_labId: string): { exhausted?: boolean; remainingUsd?: number } {
    const remaining = Math.max(0, Number((this.walletCapUsd - this.spentUsd).toFixed(6)));
    return {
      exhausted: this.spentUsd >= this.walletCapUsd,
      remainingUsd: remaining,
    };
  }

  public recordWalletLedgerEntry(input: {
    appId: string;
    capability: string;
    providerId: string;
    modelId: string;
    actualCostUsd: number;
    inputTokens?: number;
    outputTokens?: number;
    durationMs?: number;
    note?: string;
  }): LedgerRecord {
    const cost = Math.max(0, Number(input.actualCostUsd) || 0);
    this.spentUsd = Number((this.spentUsd + cost).toFixed(6));
    const entry: LedgerRecord = {
      id: `led-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      capability: input.capability,
      providerId: input.providerId,
      modelId: input.modelId,
      actualCostUsd: cost,
      inputTokens: input.inputTokens ?? 0,
      outputTokens: input.outputTokens ?? 0,
      durationMs: input.durationMs ?? 0,
      note: input.note,
    };
    this.ledger.unshift(entry);
    return entry;
  }

  public async runDeepSynthesis(params: {
    systemPrompt: string;
    userPrompt: string;
    appId?: string;
  }): Promise<string | null> {
    if (!this.unlocked) return null;
    const modelId = this.processMap.deep_synthesis;
    const modelSpec =
      this.catalogModels.find((m) => m.id === modelId) ||
      FALLBACK_MODELS.find((m) => m.id === 'gemini-2.5-pro')!;
    const key =
      this.getProviderKey(modelSpec.providerId) ||
      (this.getProviderKey('openrouter') ? this.getProviderKey('openrouter') : '');
    if (!key) return null;

    const useOpenRouter =
      !this.getProviderKey(modelSpec.providerId) && Boolean(this.getProviderKey('openrouter'));
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();

    try {
      if (!useOpenRouter && modelSpec.protocol === 'google-gemini') {
        const url = `${modelSpec.baseUrl}/models/${encodeURIComponent(modelSpec.id)}:generateContent?key=${encodeURIComponent(key)}`;
        const resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: params.systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: params.userPrompt }] }],
            generationConfig: { temperature: 0.35, maxOutputTokens: 420 },
          }),
        });
        if (!resp.ok) return null;
        const data = (await resp.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
        if (!text) return null;
        const dt = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);
        const inTok = Math.ceil((params.systemPrompt.length + params.userPrompt.length) / 4);
        const outTok = Math.ceil(text.length / 4);
        this.recordWalletLedgerEntry({
          appId: params.appId || 'app-shell',
          capability: 'deep_synthesis',
          providerId: 'google',
          modelId: modelSpec.id,
          actualCostUsd: Number(((inTok * 1.25 + outTok * 5.0) / 1_000_000).toFixed(6)),
          inputTokens: inTok,
          outputTokens: outTok,
          durationMs: dt,
          note: 'Live Kosh synthesis',
        });
        return text;
      }

      const baseUrl = useOpenRouter ? 'https://openrouter.ai/api/v1' : modelSpec.baseUrl;
      const targetModel =
        useOpenRouter && modelSpec.id.indexOf('/') < 0
          ? `${modelSpec.providerId}/${modelSpec.id}`
          : modelSpec.id;
      const resp = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: targetModel,
          messages: [
            { role: 'system', content: params.systemPrompt },
            { role: 'user', content: params.userPrompt },
          ],
          temperature: 0.35,
          max_tokens: 420,
        }),
      });
      if (!resp.ok) return null;
      const data = (await resp.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const text = data.choices?.[0]?.message?.content?.trim() || '';
      if (!text) return null;
      const dt = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);
      const inTok = Math.ceil((params.systemPrompt.length + params.userPrompt.length) / 4);
      const outTok = Math.ceil(text.length / 4);
      this.recordWalletLedgerEntry({
        appId: params.appId || 'app-shell',
        capability: 'deep_synthesis',
        providerId: useOpenRouter ? 'openrouter' : modelSpec.providerId,
        modelId: targetModel,
        actualCostUsd: Number(((inTok * 1.5 + outTok * 6.0) / 1_000_000).toFixed(6)),
        inputTokens: inTok,
        outputTokens: outTok,
        durationMs: dt,
        note: 'Live Kosh synthesis',
      });
      return text;
    } catch {
      return null;
    }
  }

  public getSnapshot(): {
    unlocked: boolean;
    vaultSource: string;
    activeVaultName: string;
    configuredProviders: string[];
    hasGoogleKey: boolean;
    hasLocalEncryptedVault: boolean;
    walletCapUsd: number;
    spentUsd: number;
    catalogVersion: string;
    catalogSyncedAt: string | null;
    catalogModels: RegistryModelItem[];
    selectedModelIds: string[];
    processMap: Record<ProcessSlotId, string>;
    ledger: LedgerRecord[];
  } {
    return {
      unlocked: this.unlocked,
      vaultSource: this.vaultSource,
      activeVaultName: this.activeVaultName,
      configuredProviders: this.getConfiguredProviders(),
      hasGoogleKey: this.keys.has('google'),
      hasLocalEncryptedVault: this.hasLocalEncryptedVault(),
      walletCapUsd: this.walletCapUsd,
      spentUsd: this.spentUsd,
      catalogVersion: this.catalogVersion,
      catalogSyncedAt: this.catalogSyncedAt,
      catalogModels: [...this.catalogModels],
      selectedModelIds: Array.from(this.selectedModelIds),
      processMap: { ...this.processMap },
      ledger: [...this.ledger],
    };
  }
}

export { KoshVaultBridge as RuntimeModelVault };
