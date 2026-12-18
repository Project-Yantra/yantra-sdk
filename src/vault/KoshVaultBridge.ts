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
  inDesignatedFolder?: boolean;
}

interface EncryptedVaultEnvelope {
  format?: string;
  version?: string;
  salt: string;
  iv: string;
  ciphertext: string;
  createdAt?: string;
  envelope?: {
    salt: string;
    iv: string;
    ciphertext: string;
  };
}

interface RawDecryptedVaultPayload {
  version?: string;
  ownerEmail?: string;
  updatedAt?: string;
  labKeys?: Record<
    string,
    | string
    | {
        labId?: string;
        apiKey?: string;
        key?: string;
        token?: string;
        customBaseUrl?: string;
        customProtocol?: string;
        updatedAt?: string;
      }
  >;
  keys?: Record<string, string | { apiKey?: string; key?: string }>;
  standaloneModelKeys?: Record<
    string,
    { apiKey?: string; baseUrl?: string; protocol?: string }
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
    label: 'Gemini Live 1 (Native Bidirectional Audio & Tools)',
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
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash-Lite (Fast Low-Latency Synthesis)',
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

function canonicalizeProviderId(rawId: string): string {
  const low = (rawId || '').trim().toLowerCase();
  if (low === 'gemini' || low === 'google-gemini' || low === 'google_ai' || low === 'aistudio') {
    return 'google';
  }
  if (low.indexOf('openrouter') >= 0) return 'openrouter';
  if (low.indexOf('anthropic') >= 0 || low.indexOf('claude') >= 0) return 'anthropic';
  if (low.indexOf('sarvam') >= 0) return 'sarvam';
  if (low.indexOf('openai') >= 0) return 'openai';
  if (low.indexOf('groq') >= 0) return 'groq';
  if (low.indexOf('deepseek') >= 0) return 'deepseek';
  return low || 'custom';
}

function bytesToB64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function b64ToBuffer(b64: string): ArrayBuffer {
  const clean = b64.trim().replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(clean);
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
  private vaultSource: 'locked' | 'ephemeral' | 'local_encrypted' | 'google_drive' = 'locked';
  private activeDriveVaultFileId: string | null = null;
  private activeVaultName = 'Vault Locked';
  private keys = new Map<string, string>();
  private walletCapUsd = 10.0;
  private spentUsd = 0;
  private ledger: LedgerRecord[] = [];
  private catalogModels: RegistryModelItem[] = [...FALLBACK_MODELS];
  private catalogVersion = '2.0.0-builtin';
  private catalogSyncedAt: string | null = null;
  private catalogPromise: Promise<RegistryModelItem[]> | null = null;
  private cachedDriveVaults: DiscoveredDriveVault[] = [];
  private selectedModelIds: Set<string>;
  private processMap: Record<ProcessSlotId, string> = {
    live_voice: 'gemini-live-1',
    decision_triage: 'gemini-decision-2',
    deep_synthesis: 'gemini-2.5-pro',
    tts_briefing: 'gemini-live-1',
  };

  constructor(opts: { catalogUrl?: string; walletCapUsd?: number } = {}) {
    this.catalogUrl = opts.catalogUrl || DEFAULT_KOSH_CATALOG_URL;
    if (opts.walletCapUsd && opts.walletCapUsd > 0) {
      this.walletCapUsd = opts.walletCapUsd;
    }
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
      // ignore storage errors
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

  public setWalletCap(capUsd: number): void {
    if (capUsd > 0) this.walletCapUsd = capUsd;
  }

  public async fetchKoshCatalog(forceRefresh = false): Promise<RegistryModelItem[]> {
    if (this.catalogSyncedAt && !forceRefresh) {
      return this.catalogModels;
    }
    if (this.catalogPromise && !forceRefresh) {
      return this.catalogPromise;
    }

    this.catalogPromise = (async () => {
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

        // Always keep primary Live / Decision models at the top of the list
        for (let i = 0; i < FALLBACK_MODELS.length; i++) {
          const fb = FALLBACK_MODELS[i];
          normalized.push(fb);
          seen.add(fb.id);
        }

        if (Array.isArray(raw.providers)) {
          for (let i = 0; i < raw.providers.length; i++) {
            const p = raw.providers[i];
            const normProv = canonicalizeProviderId(p.id);
            const baseUrl = p.baseUrl || this.defaultBaseUrl(normProv);
            const protocol = p.protocol || this.defaultProtocol(normProv);
            if (Array.isArray(p.families)) {
              for (let f = 0; f < p.families.length; f++) {
                const fam = p.families[f];
                const famModels = fam.models || [];
                for (let m = 0; m < famModels.length; m++) {
                  const mod = famModels[m];
                  if (!mod?.id || seen.has(mod.id)) continue;
                  seen.add(mod.id);
                  normalized.push({
                    id: mod.id,
                    label: mod.name || mod.id,
                    providerId: normProv,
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
                if (!mod?.id || seen.has(mod.id)) continue;
                seen.add(mod.id);
                normalized.push({
                  id: mod.id,
                  label: mod.name || mod.id,
                  providerId: normProv,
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
            const normProv = canonicalizeProviderId(lab.id);
            const models = lab.models || [];
            for (let m = 0; m < models.length; m++) {
              const mod = models[m];
              if (!mod?.id || seen.has(mod.id)) continue;
              seen.add(mod.id);
              normalized.push({
                id: mod.id,
                label: mod.label || mod.id,
                providerId: normProv,
                providerName: lab.name,
                protocol: lab.protocol || this.defaultProtocol(normProv),
                baseUrl: lab.baseUrl || this.defaultBaseUrl(normProv),
                tier: mod.tier || 'standard',
                capabilities: mod.capabilities || ['chat'],
                enabled: mod.enabled !== false,
              });
            }
          }
        }

        this.catalogModels = normalized;
        this.catalogVersion = raw.schemaVersion || raw.version || '2.0.0-live';
        this.catalogSyncedAt = new Date().toISOString();
      } catch {
        this.catalogSyncedAt = new Date().toISOString();
      } finally {
        this.catalogPromise = null;
      }
      return this.catalogModels;
    })();

    return this.catalogPromise;
  }

  private defaultBaseUrl(providerId: string): string {
    const low = canonicalizeProviderId(providerId);
    if (low === 'google') return 'https://generativelanguage.googleapis.com/v1beta';
    if (low === 'openrouter') return 'https://openrouter.ai/api/v1';
    if (low === 'anthropic') return 'https://api.anthropic.com/v1';
    if (low === 'sarvam') return 'https://api.sarvam.ai';
    if (low === 'groq') return 'https://api.groq.com/openai/v1';
    return 'https://api.openai.com/v1';
  }

  private defaultProtocol(providerId: string): string {
    const low = canonicalizeProviderId(providerId);
    if (low === 'google') return 'google-gemini';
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
    if (opts.walletCapUsd !== undefined && opts.walletCapUsd > 0) {
      this.walletCapUsd = opts.walletCapUsd;
    }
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
    if (this.keys.size > 0) {
      this.unlocked = true;
      if (this.vaultSource === 'locked') {
        this.vaultSource = 'ephemeral';
        this.activeVaultName = 'Session Key Vault';
      }
    }
  }

  public setProviderKey(providerId: string, apiKey: string): void {
    const norm = canonicalizeProviderId(providerId);
    const cleaned = (apiKey || '').trim();
    if (cleaned) {
      this.keys.set(norm, cleaned);
      this.unlocked = true;
      if (this.vaultSource === 'locked') {
        this.vaultSource = 'ephemeral';
        this.activeVaultName = 'Session Key Vault';
      }
    } else {
      this.keys.delete(norm);
      if (this.keys.size === 0 && this.vaultSource === 'ephemeral') {
        this.unlocked = false;
        this.vaultSource = 'locked';
        this.activeVaultName = 'Vault Locked';
      }
    }
  }

  public isModelRunnable(model: RegistryModelItem): boolean {
    if (!this.unlocked || this.keys.size === 0) return false;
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
  ): Promise<{ format: 'yantra-vault'; version: '2.0'; salt: string; iv: string; ciphertext: string; createdAt: string }> {
    const cleanPass = passphrase.trim();
    if (cleanPass.length < 4) {
      throw new Error('Vault passphrase must be at least 4 characters.');
    }
    const labKeys: Record<string, { labId: string; apiKey: string; updatedAt: string }> = {};
    const now = new Date().toISOString();
    this.keys.forEach((apiKey, labId) => {
      labKeys[labId] = { labId, apiKey, updatedAt: now };
    });

    const payload = {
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
    const envelope = {
      format: 'yantra-vault' as const,
      version: '2.0' as const,
      salt: bytesToB64(salt),
      iv: bytesToB64(iv),
      ciphertext: bytesToB64(new Uint8Array(ciphertext)),
      createdAt: now,
    };

    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(LOCAL_ENCRYPTED_VAULT_KEY, JSON.stringify(envelope));
        this.unlocked = true;
        this.vaultSource = 'local_encrypted';
        this.activeVaultName = 'Local Encrypted Vault';
      } catch {
        // ignore storage quota errors
      }
    }
    return envelope;
  }

  public async unlockFromEncryptedEnvelope(
    envelopeJsonOrObj: string | EncryptedVaultEnvelope,
    passphrase: string,
    sourceLabel = 'Cloud Key Vault'
  ): Promise<string[]> {
    const rawEnv =
      typeof envelopeJsonOrObj === 'string'
        ? (JSON.parse(envelopeJsonOrObj) as EncryptedVaultEnvelope)
        : envelopeJsonOrObj;

    const saltStr = rawEnv.salt || rawEnv.envelope?.salt || '';
    const ivStr = rawEnv.iv || rawEnv.envelope?.iv || '';
    const ctStr = rawEnv.ciphertext || rawEnv.envelope?.ciphertext || '';
    if (!saltStr || !ivStr || !ctStr) {
      throw new Error('Selected file is not a valid .yantra-vault encrypted envelope.');
    }

    const key = await deriveVaultKey(passphrase.trim(), b64ToBuffer(saltStr));
    let decryptedBuf: ArrayBuffer;
    try {
      decryptedBuf = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: b64ToBuffer(ivStr) },
        key,
        b64ToBuffer(ctStr)
      );
    } catch {
      throw new Error('Incorrect Key Vault passphrase.');
    }

    const decoded = JSON.parse(new TextDecoder().decode(decryptedBuf)) as RawDecryptedVaultPayload;
    this.keys.clear();
    const loadedSet = new Set<string>();

    const ingestRecord = (rawProvider: string, entry: unknown) => {
      if (!entry) return;
      let secret = '';
      if (typeof entry === 'string') {
        secret = entry.trim();
      } else if (typeof entry === 'object') {
        const obj = entry as { apiKey?: string; key?: string; token?: string };
        secret = (obj.apiKey || obj.key || obj.token || '').trim();
      }
      if (secret) {
        const norm = canonicalizeProviderId(rawProvider);
        this.keys.set(norm, secret);
        loadedSet.add(norm);
      }
    };

    if (decoded.labKeys && typeof decoded.labKeys === 'object') {
      const entries = Object.entries(decoded.labKeys);
      for (let i = 0; i < entries.length; i++) {
        ingestRecord(entries[i][0], entries[i][1]);
      }
    }
    if (decoded.keys && typeof decoded.keys === 'object') {
      const entries = Object.entries(decoded.keys);
      for (let i = 0; i < entries.length; i++) {
        ingestRecord(entries[i][0], entries[i][1]);
      }
    }
    if (decoded.standaloneModelKeys && typeof decoded.standaloneModelKeys === 'object') {
      const entries = Object.entries(decoded.standaloneModelKeys);
      for (let i = 0; i < entries.length; i++) {
        const [modelId, spec] = entries[i];
        if (spec?.apiKey) {
          const guessed =
            spec.protocol === 'google-gemini' || modelId.indexOf('gemini') >= 0
              ? 'google'
              : modelId.indexOf('/') >= 0
                ? 'openrouter'
                : modelId;
          ingestRecord(guessed, spec.apiKey);
        }
      }
    }

    // Auto- detect provider by key prefix if a custom key slot was used
    this.keys.forEach((val, keyId) => {
      if (keyId === 'custom') {
        if (val.indexOf('AIza') === 0 && !this.keys.has('google')) {
          this.keys.set('google', val);
          loadedSet.add('google');
        } else if (val.indexOf('sk-or-') === 0 && !this.keys.has('openrouter')) {
          this.keys.set('openrouter', val);
          loadedSet.add('openrouter');
        }
      }
    });

    this.unlocked = true;
    this.activeVaultName = sourceLabel;
    return Array.from(loadedSet);
  }

  public async unlockLocalEncryptedVault(passphrase: string): Promise<string[]> {
    if (typeof window === 'undefined') throw new Error('Browser storage unavailable.');
    const raw = window.localStorage.getItem(LOCAL_ENCRYPTED_VAULT_KEY);
    if (!raw) throw new Error('No local encrypted vault saved on this device yet.');
    const labs = await this.unlockFromEncryptedEnvelope(raw, passphrase, 'Local Encrypted Vault');
    this.vaultSource = 'local_encrypted';
    return labs;
  }

  public getCachedDriveVaults(): DiscoveredDriveVault[] {
    return [...this.cachedDriveVaults];
  }

  public async discoverDriveVaults(accessToken: string): Promise<DiscoveredDriveVault[]> {
    if (!accessToken || accessToken === 'sandbox-local-token') return [];

    // 1. Check designated YantraVault folder first (matching Yantra SDK VaultManager)
    let designatedFolderId = '';
    try {
      const fq = encodeURIComponent(
        "mimeType = 'application/vnd.google-apps.folder' and name = 'YantraVault' and trashed = false"
      );
      const fResp = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${fq}&fields=files(id,name)`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );
      if (fResp.ok) {
        const fBody = (await fResp.json()) as { files?: Array<{ id: string }> };
        designatedFolderId = fBody.files?.[0]?.id || '';
      }
    } catch {
      // continue to global scan
    }

    const q = encodeURIComponent("name contains '.yantra-vault' and trashed = false");
    const resp = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,modifiedTime,parents)&orderBy=modifiedTime desc`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (!resp.ok) {
      throw new Error(`Google Drive vault scan failed (${resp.status}).`);
    }
    const body = (await resp.json()) as {
      files?: Array<{ id: string; name: string; modifiedTime?: string; parents?: string[] }>;
    };
    const rawFiles = body.files || [];
    const sorted: DiscoveredDriveVault[] = rawFiles
      .map((f) => ({
        id: f.id,
        name: f.name,
        modifiedTime: f.modifiedTime,
        inDesignatedFolder: Boolean(
          designatedFolderId && Array.isArray(f.parents) && f.parents.indexOf(designatedFolderId) >= 0
        ),
      }))
      .sort((a, b) => Number(Boolean(b.inDesignatedFolder)) - Number(Boolean(a.inDesignatedFolder)));

    this.cachedDriveVaults = sorted;
    return sorted;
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
    const labs = await this.unlockFromEncryptedEnvelope(text, passphrase, fileName);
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
    this.unlocked = true;
    this.vaultSource = 'google_drive';
    this.activeVaultName = fileName;
    return saved.id;
  }

  public lockAndWipe(): void {
    this.unlocked = false;
    this.vaultSource = 'locked';
    this.activeVaultName = 'Vault Locked';
    this.keys.clear();
  }

  public isVaultUnlocked(): boolean {
    return this.unlocked;
  }

  public getProviderKey(providerId: string): string {
    if (!this.unlocked) return '';
    return this.keys.get(canonicalizeProviderId(providerId)) || '';
  }

  public getConfiguredProviders(): string[] {
    return Array.from(this.keys.keys());
  }

  public toggleModelSelected(modelId: string, selected: boolean): void {
    if (selected) {
      this.selectedModelIds.add(modelId);
    } else if (this.selectedModelIds.size > 1) {
      this.selectedModelIds.delete(modelId);
    }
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
    if (this.ledger.length > 50) this.ledger.length = 50;
    return entry;
  }

  public async runDeepSynthesis(params: {
    systemPrompt: string;
    userPrompt: string;
    appId?: string;
  }): Promise<string | null> {
    if (!this.unlocked || this.keys.size === 0) return null;
    const requestedId = this.processMap.deep_synthesis;
    const resolvedId =
      requestedId === 'gemini-2.5-flash' ? 'gemini-3.5-flash-lite' : requestedId;
    const modelSpec =
      this.catalogModels.find((m) => m.id === resolvedId) ||
      FALLBACK_MODELS.find((m) => m.id === 'gemini-2.5-pro')!;
    const directKey = this.getProviderKey(modelSpec.providerId);
    const orKey = this.getProviderKey('openrouter');
    const key = directKey || orKey;
    if (!key) return null;

    const useOpenRouter = !directKey && Boolean(orKey);
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();

    try {
      if (!useOpenRouter && modelSpec.protocol === 'google-gemini') {
        const candidateModels = [modelSpec.id, 'gemini-2.5-pro', 'gemini-3.5-flash-lite'];
        for (let c = 0; c < candidateModels.length; c++) {
          const cid = candidateModels[c];
          const url = `${modelSpec.baseUrl}/models/${encodeURIComponent(cid)}:generateContent?key=${encodeURIComponent(key)}`;
          const resp = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: params.systemPrompt }] },
              contents: [{ role: 'user', parts: [{ text: params.userPrompt }] }],
              generationConfig: { temperature: 0.35, maxOutputTokens: 420 },
            }),
          });
          if (!resp.ok) continue;
          const data = (await resp.json()) as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          };
          const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
          if (!text) continue;
          const dt = Math.round(
            (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0
          );
          const inTok = Math.ceil((params.systemPrompt.length + params.userPrompt.length) / 4);
          const outTok = Math.ceil(text.length / 4);
          this.recordWalletLedgerEntry({
            appId: params.appId || 'anchor',
            capability: 'deep_synthesis',
            providerId: 'google',
            modelId: cid,
            actualCostUsd: Number(((inTok * 1.25 + outTok * 5.0) / 1_000_000).toFixed(6)),
            inputTokens: inTok,
            outputTokens: outTok,
            durationMs: dt,
            note: 'Live Kosh synthesis',
          });
          return text;
        }
        return null;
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
      const dt = Math.round(
        (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0
      );
      const inTok = Math.ceil((params.systemPrompt.length + params.userPrompt.length) / 4);
      const outTok = Math.ceil(text.length / 4);
      this.recordWalletLedgerEntry({
        appId: params.appId || 'anchor',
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

  /**
   * Dual-Track Multilingual Room Sidecar ("Speak Local, Log English"):
   * Detects non-English scripts or room utterances and normalizes them into clean English
   * for the transcript below while tagging the detected room language.
   */
  public async normalizeTranscriptTurnToEnglish(
    rawText: string,
    speaker: 'user' | 'agent'
  ): Promise<{
    englishText: string;
    detectedLanguage: string | null;
    wasTranslated: boolean;
  }> {
    const clean = (rawText || '').trim();
    if (!clean) {
      return { englishText: '', detectedLanguage: null, wasTranslated: false };
    }

    // Detect non-ASCII scripts (Devanagari, Tamil, Telugu, Bengali, Assamese, CJK, Arabic, European accents)
    // or common romanized non-English greetings/phrases
    const hasDevanagari = /[\u0900-\u097F]/.test(clean);
    const hasBengaliAssamese = /[\u0980-\u09FF]/.test(clean);
    const hasGurmukhi = /[\u0A00-\u0A7F]/.test(clean);
    const hasTamil = /[\u0B80-\u0BFF]/.test(clean);
    const hasTeluguKannadaMalayalam = /[\u0C00-\u0D7F]/.test(clean);
    const hasCjkOrJapanese = /[\u3040-\u30FF\u4E00-\u9FFF]/.test(clean);
    const hasEuroAccents = /[àâçéèêëîïôûùüÿñáíóúäöß]/i.test(clean);
    const hasCommonNonEnglishWords =
      /\b(bonjour|merci|nous|avec|pour|guten|danke|bitte|hola|gracias|namaste|dekhiye|kya|aur|hum|bilkul|chaliye)\b/i.test(
        clean
      );

    const needsTranslation =
      hasDevanagari ||
      hasBengaliAssamese ||
      hasGurmukhi ||
      hasTamil ||
      hasTeluguKannadaMalayalam ||
      hasCjkOrJapanese ||
      hasEuroAccents ||
      hasCommonNonEnglishWords;

    if (!needsTranslation) {
      return { englishText: clean, detectedLanguage: null, wasTranslated: false };
    }

    const scriptGuess = hasDevanagari
      ? 'Hindi / Marathi'
      : hasBengaliAssamese
        ? 'Bengali / Assamese'
        : hasGurmukhi
          ? 'Punjabi'
          : hasTamil
            ? 'Tamil'
            : hasTeluguKannadaMalayalam
              ? 'South Indian Language'
              : hasCjkOrJapanese
                ? 'Mandarin / Japanese'
                : hasEuroAccents
                  ? 'European Language'
                  : 'Multilingual / Hinglish';

    if (!this.unlocked || this.keys.size === 0) {
      return {
        englishText: clean,
        detectedLanguage: scriptGuess,
        wasTranslated: false,
      };
    }

    const googleKey = this.getProviderKey('google');
    const orKey = this.getProviderKey('openrouter');
    const sysPrompt =
      'You are a real-time executive meeting transcript normalizer. Identify the spoken language and translate/normalize the utterance into clear, natural English preserving all technical AI/datacenter numbers (GPUs, kW, PUE, cities). If already 100% standard English, reply ONLY with SAME. Otherwise reply strictly in the format: LANG: <Language Name> | EN: <Clean English translation>';

    try {
      let out = '';
      if (googleKey) {
        const modelsToTry = ['gemini-3.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.5-pro'];
        for (let i = 0; i < modelsToTry.length; i++) {
          const mid = modelsToTry[i];
          const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(mid)}:generateContent?key=${encodeURIComponent(googleKey)}`;
          const resp = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: sysPrompt }] },
              contents: [{ role: 'user', parts: [{ text: `Speaker (${speaker}): ${clean}` }] }],
              generationConfig: { temperature: 0.1, maxOutputTokens: 240 },
            }),
          });
          if (!resp.ok) continue;
          const data = (await resp.json()) as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          };
          out = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
          if (out) break;
        }
      } else if (orKey) {
        const resp = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${orKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: 'google/gemini-2.5-flash',
            messages: [
              { role: 'system', content: sysPrompt },
              { role: 'user', content: `Speaker (${speaker}): ${clean}` },
            ],
            temperature: 0.1,
            max_tokens: 240,
          }),
        });
        if (resp.ok) {
          const data = (await resp.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          out = data.choices?.[0]?.message?.content?.trim() || '';
        }
      }

      if (!out || out === 'SAME') {
        return { englishText: clean, detectedLanguage: null, wasTranslated: false };
      }

      const match = out.match(/LANG:\s*([^|\n]+)\|\s*EN:\s*([\s\S]+)/i);
      if (match) {
        return {
          englishText: match[2].trim(),
          detectedLanguage: match[1].trim(),
          wasTranslated: true,
        };
      }
      return {
        englishText: out,
        detectedLanguage: scriptGuess,
        wasTranslated: true,
      };
    } catch {
      return {
        englishText: clean,
        detectedLanguage: scriptGuess,
        wasTranslated: false,
      };
    }
  }

  public getSnapshot(): {
    unlocked: boolean;
    isKeyed: boolean;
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
    const providers = this.getConfiguredProviders();
    return {
      unlocked: this.unlocked,
      isKeyed: this.unlocked && providers.length > 0,
      vaultSource: this.vaultSource,
      activeVaultName: this.activeVaultName,
      configuredProviders: providers,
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
