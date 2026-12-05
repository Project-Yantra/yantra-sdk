import type { YantraResult } from '../types/envelope';
import type { YantraVault } from '../vault';
import { decryptKeyring, encryptKeyring } from './crypto';
import type {
  EncryptedKeyringBlob,
  KeyringModelProfile,
  KeyringRegistryData,
  KeyValidationResult,
  ModelCategory,
} from './types';
import { validateModelProfile } from './validator';

export * from './types';
export * from './crypto';
export * from './presets';
export * from './validator';

const DEFAULT_KEYRING_FILE = 'yantra-keyring.enc.json';

export class YantraKeyring {
  private data: KeyringRegistryData;

  constructor(initial?: KeyringRegistryData) {
    this.data = initial ?? {
      schemaVersion: '1.0.0',
      updatedAt: new Date().toISOString(),
      profiles: [],
      assignments: {},
    };
  }

  private touch() {
    this.data.updatedAt = new Date().toISOString();
  }

  listProfiles(category?: ModelCategory): KeyringModelProfile[] {
    if (!category) return [...this.data.profiles];
    return this.data.profiles.filter((p) => p.category === category);
  }

  getProfile(id: string): KeyringModelProfile | undefined {
    return this.data.profiles.find((p) => p.id === id);
  }

  upsertProfile(profile: KeyringModelProfile): KeyringModelProfile {
    const now = new Date().toISOString();
    const idx = this.data.profiles.findIndex((p) => p.id === profile.id);
    const updated: KeyringModelProfile = { ...profile, updatedAt: now };

    if (idx >= 0) {
      this.data.profiles[idx] = updated;
    } else {
      this.data.profiles.push({ ...updated, createdAt: profile.createdAt || now });
    }
    this.touch();
    return updated;
  }

  deleteProfile(id: string): boolean {
    const before = this.data.profiles.length;
    this.data.profiles = this.data.profiles.filter((p) => p.id !== id);
    if (this.data.profiles.length === before) return false;

    // Clean up any product/stage assignments pointing to the deleted profile
    for (const product of Object.keys(this.data.assignments)) {
      for (const stage of Object.keys(this.data.assignments[product])) {
        if (this.data.assignments[product][stage] === id) {
          delete this.data.assignments[product][stage];
        }
      }
    }
    this.touch();
    return true;
  }

  /**
   * Assigns a model profile to a specific product and workflow stage
   * (e.g., assignModel('saar', '03_mannan', 'subq-savant-default')).
   */
  assignModel(product: string, stage: string, profileId: string): YantraResult<boolean> {
    if (!this.getProfile(profileId)) {
      return {
        ok: false,
        error: { code: 'PROFILE_NOT_FOUND', message: `Profile "${profileId}" does not exist.` },
      };
    }
    if (!this.data.assignments[product]) {
      this.data.assignments[product] = {};
    }
    this.data.assignments[product][stage] = profileId;
    this.touch();
    return { ok: true, data: true };
  }

  /**
   * Resolves the active model profile for a given product and stage.
   */
  resolveModel(product: string, stage: string): KeyringModelProfile | undefined {
    const profileId = this.data.assignments[product]?.[stage];
    if (!profileId) return undefined;
    const profile = this.getProfile(profileId);
    return profile?.enabled ? profile : undefined;
  }

  validateProfile(id: string): Promise<KeyValidationResult> {
    const profile = this.getProfile(id);
    if (!profile) {
      return Promise.resolve({
        valid: false,
        status: 0,
        latencyMs: 0,
        message: `Profile "${id}" not found.`,
      });
    }
    return validateModelProfile(profile);
  }

  exportEncrypted(passphrase: string): Promise<YantraResult<EncryptedKeyringBlob>> {
    return encryptKeyring(this.data, passphrase);
  }

  async importEncrypted(
    blob: EncryptedKeyringBlob,
    passphrase: string
  ): Promise<YantraResult<KeyringRegistryData>> {
    const res = await decryptKeyring(blob, passphrase);
    if (!res.ok) return res;
    this.data = res.data;
    return res;
  }

  async saveToVault(
    vault: YantraVault,
    passphrase: string,
    fileName = DEFAULT_KEYRING_FILE
  ): Promise<YantraResult<boolean>> {
    const enc = await this.exportEncrypted(passphrase);
    if (!enc.ok) return enc;
    const writeRes = await vault.writeJson(fileName, enc.data);
    if (!writeRes.ok) return writeRes;
    return { ok: true, data: true };
  }

  async loadFromVault(
    vault: YantraVault,
    passphrase: string,
    fileName = DEFAULT_KEYRING_FILE
  ): Promise<YantraResult<KeyringRegistryData | null>> {
    const readRes = await vault.readJson<EncryptedKeyringBlob>(fileName);
    if (!readRes.ok) return readRes;
    if (!readRes.data) return { ok: true, data: null };
    return this.importEncrypted(readRes.data, passphrase);
  }
}
