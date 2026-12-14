import {
  MediaStorageTier,
  YantraMediaDescriptor,
  YantraMediaStore
} from './taskTypes';

export interface YantraMediaStoreOptions {
  /** IndexedDB database name (defaults to 'yantra_media_blobs_v1') */
  dbName?: string;
  /** Optional native filesystem writer (e.g. Capacitor Filesystem) */
  writeNativeAudio?: (id: string, fileName: string, blob: Blob) => Promise<string | undefined>;
  /** Optional native filesystem reader */
  readNativeAudio?: (localPath: string, mimeType: string) => Promise<Blob | null>;
  /** Optional native filesystem deleter */
  deleteNativeAudio?: (localPath: string) => Promise<void>;
  /** Optional cloud storage downloader (Google Drive / OneDrive) for cross-device hydration */
  downloadCloudBlob?: (
    cloudFileId: string,
    onProgress?: (msg: string) => void
  ) => Promise<Blob | null>;
}

export interface AudioChunkSlice {
  index: number;
  startSec: number;
  endSec: number;
  wavBlob: Blob;
}

export interface AudioChunkPlan {
  totalDurationSec: number;
  isShortClip: boolean;
  chunks: AudioChunkSlice[];
}

const DEFAULT_DB_NAME = 'yantra_media_blobs_v1';
const IDB_STORE_NAME = 'audio_blobs';
const CANONICAL_SAMPLE_RATE = 16000;

/**
 * Lightweight metadata duration probe that avoids decoding multi-hour files into PCM RAM.
 */
export async function probeAudioDurationSec(blob: Blob): Promise<number | null> {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return null;
  const objUrl = URL.createObjectURL(blob);
  try {
    return await new Promise<number | null>((resolve) => {
      const el = document.createElement('audio');
      el.preload = 'metadata';
      const finish = (val: number | null) => {
        el.onloadedmetadata = null;
        el.onerror = null;
        el.src = '';
        resolve(val);
      };
      const timer = window.setTimeout(() => finish(null), 3500);
      el.onloadedmetadata = () => {
        window.clearTimeout(timer);
        const d = el.duration;
        finish(Number.isFinite(d) && d > 0 ? d : null);
      };
      el.onerror = () => {
        window.clearTimeout(timer);
        finish(null);
      };
      el.src = objUrl;
    });
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

/**
 * Decodes any browser-supported audio Blob into a 16 kHz mono Float32Array.
 */
export async function decodeBlobTo16kMonoFloat32(
  blob: Blob
): Promise<{ samples: Float32Array; durationSec: number }> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Web Audio API is unavailable in this browser environment.');
  }

  const arrayBuffer = await blob.arrayBuffer();
  const ctx = new AudioCtx();
  let decoded: AudioBuffer;
  try {
    decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
  } finally {
    await ctx.close().catch(() => {});
  }

  const durationSec = decoded.duration || decoded.length / decoded.sampleRate;
  const targetLength = Math.max(1, Math.ceil(durationSec * CANONICAL_SAMPLE_RATE));

  if (typeof OfflineAudioContext !== 'undefined') {
    const offline = new OfflineAudioContext(1, targetLength, CANONICAL_SAMPLE_RATE);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0);
    const rendered = await offline.startRendering();
    return {
      samples: rendered.getChannelData(0),
      durationSec
    };
  }

  // Fallback linear resampler + mono downmix
  const ch0 = decoded.getChannelData(0);
  const ratio = decoded.sampleRate / CANONICAL_SAMPLE_RATE;
  const out = new Float32Array(targetLength);
  for (let i = 0; i < targetLength; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = ch0[Math.min(idx, ch0.length - 1)] ?? 0;
    const s1 = ch0[Math.min(idx + 1, ch0.length - 1)] ?? s0;
    out[i] = s0 + (s1 - s0) * frac;
  }
  return { samples: out, durationSec };
}

/**
 * Encodes 16 kHz mono Float32 samples into a standard RIFF 16-bit PCM WAV Blob.
 */
export function encodeFloat32ToWavBlob(
  samples: Float32Array,
  sampleRate = CANONICAL_SAMPLE_RATE
): Blob {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++, offset += 2) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

/**
 * Splits any audio Blob into overlapping 16 kHz mono WAV chunks for parallel STT adapters.
 */
export async function sliceAudioToWavChunks(
  blob: Blob,
  chunkSec = 25,
  overlapSec = 1.5,
  onProgress?: (msg: string) => void
): Promise<AudioChunkPlan> {
  onProgress?.('Decoding audio to 16 kHz canonical PCM...');
  const { samples, durationSec } = await decodeBlobTo16kMonoFloat32(blob);

  if (durationSec <= chunkSec + 2) {
    return {
      totalDurationSec: durationSec,
      isShortClip: true,
      chunks: [
        {
          index: 0,
          startSec: 0,
          endSec: durationSec,
          wavBlob: encodeFloat32ToWavBlob(samples, CANONICAL_SAMPLE_RATE)
        }
      ]
    };
  }

  const stepSec = Math.max(5, chunkSec - overlapSec);
  const chunks: AudioChunkSlice[] = [];
  let startSec = 0;
  let index = 0;

  while (startSec < durationSec) {
    const endSec = Math.min(durationSec, startSec + chunkSec);
    const startSample = Math.floor(startSec * CANONICAL_SAMPLE_RATE);
    const endSample = Math.min(samples.length, Math.ceil(endSec * CANONICAL_SAMPLE_RATE));
    const slice = samples.subarray(startSample, endSample);
    chunks.push({
      index,
      startSec,
      endSec,
      wavBlob: encodeFloat32ToWavBlob(slice, CANONICAL_SAMPLE_RATE)
    });
    if (endSec >= durationSec) break;
    startSec += stepSec;
    index++;
  }

  return {
    totalDurationSec: durationSec,
    isShortClip: false,
    chunks
  };
}

function isFragmentedBrowserContainer(mimeType: string): boolean {
  const base = (mimeType || '').split(';')[0].trim().toLowerCase();
  return base === 'audio/webm' || base === 'audio/mp4' || base === 'video/mp4';
}

export interface ExtendedYantraMediaStore extends YantraMediaStore {
  /** Resolves an object URL for <audio> playback and caches it until deleted/evicted */
  resolvePlaybackUrl(
    descriptor: YantraMediaDescriptor,
    opts?: { allowCloudFetch?: boolean; onProgress?: (msg: string) => void }
  ): Promise<{ url: string; sourceTier: MediaStorageTier }>;
}

/**
 * Creates a canonical, offline-first YantraMediaStore backed by:
 * 1. In-memory Blob & ObjectURL cache
 * 2. IndexedDB (Web/PWA) or injected Native Filesystem
 * 3. On-demand Cloud Drive hydration via `cloudFileId` (cached locally after fetch)
 */
export function createYantraMediaStore(
  options: YantraMediaStoreOptions = {}
): ExtendedYantraMediaStore {
  const dbName = options.dbName || DEFAULT_DB_NAME;
  const memoryBlobs = new Map<string, Blob>();
  const objectUrls = new Map<string, string>();

  function openIdb(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    return new Promise((resolve) => {
      try {
        const req = indexedDB.open(dbName, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
            db.createObjectStore(IDB_STORE_NAME);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async function idbPutBlob(key: string, blob: Blob): Promise<boolean> {
    const db = await openIdb();
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
        tx.objectStore(IDB_STORE_NAME).put(blob, key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  }

  async function idbGetBlob(key: string): Promise<Blob | null> {
    const db = await openIdb();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE_NAME, 'readonly');
        const req = tx.objectStore(IDB_STORE_NAME).get(key);
        req.onsuccess = () => (req.result instanceof Blob ? resolve(req.result) : resolve(null));
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async function idbDeleteBlob(key: string): Promise<void> {
    const db = await openIdb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
        tx.objectStore(IDB_STORE_NAME).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  function revokeCachedUrl(id: string) {
    const existing = objectUrls.get(id);
    if (existing) {
      URL.revokeObjectURL(existing);
      objectUrls.delete(id);
    }
  }

  async function persistLocally(id: string, fileName: string, blob: Blob): Promise<string | undefined> {
    memoryBlobs.set(id, blob);
    if (options.writeNativeAudio) {
      const nativePath = await options.writeNativeAudio(id, fileName, blob).catch(() => undefined);
      if (nativePath) return nativePath;
    }
    const idbKey = `idb:${id}`;
    const stored = await idbPutBlob(idbKey, blob);
    return stored ? idbKey : undefined;
  }

  const store: ExtendedYantraMediaStore = {
    async ingestAudio(input, meta) {
      const id = `med_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const cleanTitle = (meta.title || 'Recording').trim();
      const rawMime = (input.type || 'audio/wav').split(';')[0].trim() || 'audio/wav';

      let canonicalBlob: Blob = input;
      let canonicalMime = rawMime;
      let durationSec = await probeAudioDurationSec(input);

      // Normalize fragmented browser MediaRecorder containers once at ingress
      // (skip auto-WAV conversion for huge >15 MB external files unless explicitly requested)
      const shouldNormalize =
        meta.normalizeToWav === true ||
        (meta.normalizeToWav !== false &&
          isFragmentedBrowserContainer(rawMime) &&
          input.size <= 15 * 1024 * 1024);

      if (shouldNormalize) {
        try {
          const decoded = await decodeBlobTo16kMonoFloat32(input);
          canonicalBlob = encodeFloat32ToWavBlob(decoded.samples, CANONICAL_SAMPLE_RATE);
          canonicalMime = 'audio/wav';
          durationSec = decoded.durationSec;
        } catch {
          // Keep original blob if browser cannot decode container
        }
      }

      const ext = canonicalMime === 'audio/wav' ? 'wav' : rawMime.split('/')[1] || 'bin';
      const localPath = await persistLocally(id, `${id}.${ext}`, canonicalBlob);

      return {
        id,
        title: cleanTitle,
        mimeType: canonicalMime,
        sizeBytes: canonicalBlob.size,
        durationSec: durationSec ?? undefined,
        localPath,
        createdAtIso: new Date().toISOString()
      };
    },

    async resolveBlob(descriptor, opts) {
      // 1. Memory tier
      const mem = memoryBlobs.get(descriptor.id);
      if (mem && mem.size > 0) {
        return { blob: mem, sourceTier: 'memory' };
      }

      // 2. Local IndexedDB or Native FS tier
      if (descriptor.localPath) {
        if (descriptor.localPath.startsWith('idb:')) {
          const idbBlob = await idbGetBlob(descriptor.localPath);
          if (idbBlob && idbBlob.size > 0) {
            memoryBlobs.set(descriptor.id, idbBlob);
            return { blob: idbBlob, sourceTier: 'idb' };
          }
        } else if (options.readNativeAudio) {
          const nativeBlob = await options
            .readNativeAudio(descriptor.localPath, descriptor.mimeType)
            .catch(() => null);
          if (nativeBlob && nativeBlob.size > 0) {
            memoryBlobs.set(descriptor.id, nativeBlob);
            return { blob: nativeBlob, sourceTier: 'native_fs' };
          }
        }
      }

      // 3. Cloud Drive hydration tier (downloads once and caches into IndexedDB/FS)
      if (
        opts?.allowCloudFetch !== false &&
        descriptor.cloudFileId &&
        options.downloadCloudBlob
      ) {
        opts?.onProgress?.(`Hydrating "${descriptor.title}" from cloud workspace...`);
        const cloudBlob = await options.downloadCloudBlob(
          descriptor.cloudFileId,
          opts?.onProgress
        );
        if (cloudBlob && cloudBlob.size > 0) {
          const hydratedPath = await persistLocally(
            descriptor.id,
            descriptor.cloudFileName || `${descriptor.id}.wav`,
            cloudBlob
          );
          if (hydratedPath && !descriptor.localPath) {
            descriptor.localPath = hydratedPath;
          }
          return { blob: cloudBlob, sourceTier: 'cloud_only' };
        }
      }

      throw new Error(
        `Media "${descriptor.title}" is not cached locally and could not be hydrated from cloud.`
      );
    },

    async resolvePlaybackUrl(descriptor, opts) {
      const existingUrl = objectUrls.get(descriptor.id);
      if (existingUrl) {
        return { url: existingUrl, sourceTier: 'memory' };
      }
      const { blob, sourceTier } = await store.resolveBlob(descriptor, opts);
      const url = URL.createObjectURL(blob);
      objectUrls.set(descriptor.id, url);
      return { url, sourceTier };
    },

    async evictLocalCache(descriptor) {
      memoryBlobs.delete(descriptor.id);
      revokeCachedUrl(descriptor.id);
      if (descriptor.localPath?.startsWith('idb:')) {
        await idbDeleteBlob(descriptor.localPath);
      } else if (descriptor.localPath && options.deleteNativeAudio) {
        await options.deleteNativeAudio(descriptor.localPath).catch(() => {});
      }
    },

    async deleteLocal(descriptor) {
      await store.evictLocalCache(descriptor);
    }
  };

  return store;
}
