export interface SealedPasskeyRecord {
  credentialIdB64: string;
  prfSaltB64: string;
  ivB64: string;
  ciphertextB64: string;
  label?: string;
  updatedAt: string;
}

interface NativeBiometricBridge {
  isAvailable: () => Promise<{ isAvailable?: boolean }>;
  verifyIdentity: (opts: {
    reason?: string;
    title?: string;
    subtitle?: string;
    useFallback?: boolean;
  }) => Promise<void>;
  setCredentials: (opts: { username: string; password: string; server: string }) => Promise<void>;
  getCredentials: (opts: { server: string }) => Promise<{ password?: string }>;
  deleteCredentials: (opts: { server: string }) => Promise<void>;
}

function bytesToB64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function b64ToBuffer(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const buf = new ArrayBuffer(bin.length);
  const view = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i++) {
    view[i] = bin.charCodeAt(i);
  }
  return buf;
}

async function deriveAesKeyFromPrf(prfBytes: ArrayBuffer): Promise<CryptoKey> {
  const saltBytes = new TextEncoder().encode('passkey-secret-prf-v2');
  const saltBuf = new ArrayBuffer(saltBytes.byteLength);
  new Uint8Array(saltBuf).set(saltBytes);

  const infoBytes = new TextEncoder().encode('aes-gcm-secret-wrap');
  const infoBuf = new ArrayBuffer(infoBytes.byteLength);
  new Uint8Array(infoBuf).set(infoBytes);

  const hkdfKey = await crypto.subtle.importKey('raw', prfBytes, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: saltBuf, info: infoBuf },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Hardware-backed Biometric & WebAuthn Passkey PRF Secret Store.
 * Seals vault passphrases, invite codes, and provider API keys behind device biometrics
 * without storing plaintext secrets in browser localStorage.
 */
export class PasskeySecretStore {
  private readonly storageKey: string;
  private readonly rpDisplayName: string;

  constructor(opts: { storageNamespace?: string; rpDisplayName?: string } = {}) {
    this.storageKey = (opts.storageNamespace || 'workspace_passkey_secrets') + '_v2';
    this.rpDisplayName = opts.rpDisplayName || 'Workspace Key Vault';
  }

  private getNativePlugin(): NativeBiometricBridge | null {
    if (typeof window === 'undefined') return null;
    const cap = (
      window as unknown as {
        Capacitor?: { isNativePlatform?: () => boolean; Plugins?: Record<string, unknown> };
      }
    ).Capacitor;
    if (!cap || typeof cap.isNativePlatform !== 'function' || !cap.isNativePlatform()) {
      return null;
    }
    const plugin = cap.Plugins?.NativeBiometric as Partial<NativeBiometricBridge> | undefined;
    if (
      plugin &&
      typeof plugin.isAvailable === 'function' &&
      typeof plugin.verifyIdentity === 'function' &&
      typeof plugin.setCredentials === 'function' &&
      typeof plugin.getCredentials === 'function'
    ) {
      return plugin as NativeBiometricBridge;
    }
    return null;
  }

  public isSupported(): boolean {
    if (this.getNativePlugin()) return true;
    if (typeof window === 'undefined' || !window.isSecureContext) return false;
    const proto = window.location?.protocol || '';
    const host = window.location?.hostname || '';
    if (proto !== 'https:' && host !== 'localhost' && host !== '127.0.0.1') return false;
    return Boolean(
      typeof PublicKeyCredential !== 'undefined' &&
        navigator.credentials &&
        typeof navigator.credentials.create === 'function' &&
        typeof navigator.credentials.get === 'function' &&
        window.crypto &&
        window.crypto.subtle
    );
  }

  private readMap(): Record<string, SealedPasskeyRecord> {
    if (typeof window === 'undefined') return {};
    try {
      const raw = window.localStorage.getItem(this.storageKey);
      return raw ? (JSON.parse(raw) as Record<string, SealedPasskeyRecord>) : {};
    } catch {
      return {};
    }
  }

  private writeMap(map: Record<string, SealedPasskeyRecord>): void {
    if (typeof window === 'undefined') return;
    try {
      if (Object.keys(map).length === 0) {
        window.localStorage.removeItem(this.storageKey);
      } else {
        window.localStorage.setItem(this.storageKey, JSON.stringify(map));
      }
    } catch {
      // Ignore storage quota or private-mode restrictions
    }
  }

  public hasSealedSecret(secretId: string): boolean {
    const rec = this.readMap()[secretId];
    return Boolean(rec && rec.credentialIdB64 && rec.ciphertextB64);
  }

  public listSealedIds(): string[] {
    return Object.keys(this.readMap());
  }

  public async sealSecret(
    secretId: string,
    secretValue: string,
    accountHint = 'architect@workspace'
  ): Promise<{ ok: boolean; message: string }> {
    const clean = secretValue.trim();
    if (!clean) {
      return { ok: false, message: 'Enter a value first before sealing with Passkey.' };
    }

    const nativeBio = this.getNativePlugin();
    if (nativeBio) {
      try {
        const avail = await nativeBio.isAvailable();
        if (!avail || !avail.isAvailable) {
          return { ok: false, message: 'Enable device fingerprint or face lock in OS Settings first.' };
        }
        const serverKey = 'passkey.' + secretId;
        await nativeBio.setCredentials({
          server: serverKey,
          username: accountHint,
          password: clean,
        });
        const map = this.readMap();
        map[secretId] = {
          credentialIdB64: 'native-biometric',
          prfSaltB64: serverKey,
          ivB64: '',
          ciphertextB64: 'native-keystore',
          label: accountHint,
          updatedAt: new Date().toISOString(),
        };
        this.writeMap(map);
        return { ok: true, message: 'Sealed in hardware biometric Keystore.' };
      } catch (err: unknown) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : 'Native biometric enrollment failed.',
        };
      }
    }

    if (!this.isSupported()) {
      return { ok: false, message: 'Passkey biometrics require HTTPS or localhost.' };
    }

    try {
      const rpId = window.location.hostname;
      const challenge = new Uint8Array(new ArrayBuffer(32));
      crypto.getRandomValues(challenge);
      const userId = new Uint8Array(new ArrayBuffer(16));
      crypto.getRandomValues(userId);
      const prfSalt = new Uint8Array(new ArrayBuffer(32));
      crypto.getRandomValues(prfSalt);

      const createOptions = {
        publicKey: {
          challenge: challenge.buffer,
          rp: { name: this.rpDisplayName, id: rpId },
          user: {
            id: userId.buffer,
            name: accountHint + ' (' + secretId + ')',
            displayName: this.rpDisplayName + ' · ' + secretId,
          },
          pubKeyCredParams: [
            { type: 'public-key', alg: -7 },
            { type: 'public-key', alg: -257 },
          ],
          authenticatorSelection: {
            authenticatorAttachment: 'platform',
            residentKey: 'preferred',
            userVerification: 'required',
          },
          timeout: 60000,
          extensions: { prf: { eval: { first: prfSalt.buffer } } },
        },
      } as unknown as CredentialCreationOptions;

      const cred = (await navigator.credentials.create(createOptions)) as PublicKeyCredential | null;
      if (!cred) {
        return { ok: false, message: 'Passkey biometric prompt cancelled.' };
      }

      const ext = (cred.getClientExtensionResults ? cred.getClientExtensionResults() : {}) as {
        prf?: { enabled?: boolean; results?: { first?: ArrayBuffer } };
      };
      let prfOutput = ext.prf?.results?.first;

      if (!prfOutput && ext.prf?.enabled) {
        const verifyChallenge = new Uint8Array(new ArrayBuffer(32));
        crypto.getRandomValues(verifyChallenge);
        const getOptions = {
          publicKey: {
            challenge: verifyChallenge.buffer,
            rpId,
            allowCredentials: [{ type: 'public-key', id: cred.rawId }],
            userVerification: 'required',
            timeout: 60000,
            extensions: { prf: { eval: { first: prfSalt.buffer } } },
          },
        } as unknown as CredentialRequestOptions;
        const assertion = (await navigator.credentials.get(getOptions)) as PublicKeyCredential | null;
        const getExt = (
          assertion && assertion.getClientExtensionResults
            ? assertion.getClientExtensionResults()
            : {}
        ) as { prf?: { results?: { first?: ArrayBuffer } } };
        prfOutput = getExt.prf?.results?.first;
      }

      if (!prfOutput) {
        return {
          ok: false,
          message:
            'Authenticator verified without WebAuthn PRF output; OS password manager autofill remains active.',
        };
      }

      const aesKey = await deriveAesKeyFromPrf(prfOutput);
      const iv = new Uint8Array(new ArrayBuffer(12));
      crypto.getRandomValues(iv);
      const encodedSecret = new TextEncoder().encode(clean);
      const plainBuf = new ArrayBuffer(encodedSecret.byteLength);
      new Uint8Array(plainBuf).set(encodedSecret);

      const ciphertext = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv: iv.buffer },
        aesKey,
        plainBuf
      );

      const map = this.readMap();
      map[secretId] = {
        credentialIdB64: bytesToB64(new Uint8Array(cred.rawId)),
        prfSaltB64: bytesToB64(prfSalt),
        ivB64: bytesToB64(iv),
        ciphertextB64: bytesToB64(new Uint8Array(ciphertext)),
        label: accountHint,
        updatedAt: new Date().toISOString(),
      };
      this.writeMap(map);
      return { ok: true, message: 'Sealed with device Passkey biometrics.' };
    } catch (err: unknown) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'Passkey biometric save failed.',
      };
    }
  }

  public async unlockSecret(secretId: string): Promise<string> {
    const rec = this.readMap()[secretId];
    if (!rec) {
      throw new Error('No Passkey-sealed secret enrolled for this field on this device.');
    }

    if (rec.credentialIdB64 === 'native-biometric') {
      const nativeBio = this.getNativePlugin();
      if (!nativeBio) {
        throw new Error('Native biometric Keystore unavailable.');
      }
      await nativeBio.verifyIdentity({
        title: this.rpDisplayName,
        subtitle: 'Authenticate with fingerprint or face',
        useFallback: true,
      });
      const creds = await nativeBio.getCredentials({ server: rec.prfSaltB64 });
      if (!creds || !creds.password) {
        throw new Error('Saved secret not found in native Keystore.');
      }
      return creds.password;
    }

    if (!this.isSupported()) {
      throw new Error('Passkey unlock requires HTTPS or localhost.');
    }

    const challenge = new Uint8Array(new ArrayBuffer(32));
    crypto.getRandomValues(challenge);
    const reqOptions = {
      publicKey: {
        challenge: challenge.buffer,
        rpId: window.location.hostname,
        allowCredentials: [{ type: 'public-key', id: b64ToBuffer(rec.credentialIdB64) }],
        userVerification: 'required',
        timeout: 60000,
        extensions: { prf: { eval: { first: b64ToBuffer(rec.prfSaltB64) } } },
      },
    } as unknown as CredentialRequestOptions;

    const assertion = (await navigator.credentials.get(reqOptions)) as PublicKeyCredential | null;
    if (!assertion) {
      throw new Error('Biometric verification cancelled.');
    }

    const ext = (
      assertion.getClientExtensionResults ? assertion.getClientExtensionResults() : {}
    ) as { prf?: { results?: { first?: ArrayBuffer } } };
    const prfOutput = ext.prf?.results?.first;
    if (!prfOutput) {
      throw new Error('Passkey authenticator did not return PRF decryption material.');
    }

    const aesKey = await deriveAesKeyFromPrf(prfOutput);
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: b64ToBuffer(rec.ivB64) },
      aesKey,
      b64ToBuffer(rec.ciphertextB64)
    );
    return new TextDecoder().decode(decrypted);
  }

  public forgetSecret(secretId: string): void {
    const map = this.readMap();
    const rec = map[secretId];
    if (!rec) return;
    if (rec.credentialIdB64 === 'native-biometric' && rec.prfSaltB64) {
      const nativeBio = this.getNativePlugin();
      if (nativeBio) {
        void nativeBio.deleteCredentials({ server: rec.prfSaltB64 }).catch(() => {});
      }
    }
    delete map[secretId];
    this.writeMap(map);
  }
}
