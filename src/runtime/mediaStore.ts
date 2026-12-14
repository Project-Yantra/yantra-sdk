import {
  MediaModality,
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
  isShortClip: boolean;
  totalDurationSec: number;
  chunks: AudioChunkSlice[];
}

const DEFAULT_DB_NAME = 'yantra_media_blobs_v1';
const STORE_NAME = 'media_blobs';

function openMediaDb(dbName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB media store.'));
  });
}

async function idbPutBlob(dbName: string, key: string, blob: Blob): Promise<void> {
  const db = await openMediaDb(dbName);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(blob, key);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('IndexedDB write failed.'));
    };
  });
}

async function idbGetBlob(dbName: string, key: string): Promise<Blob | null> {
  const db = await openMediaDb(dbName);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(key);
    req.onsuccess = () => {
      db.close();
      resolve((req.result as Blob | undefined) || null);
    };
    req.onerror = () => {
      db.close();
      reject(req.error || new Error('IndexedDB read failed.'));
    };
  });
}

async function idbDeleteBlob(dbName: string, key: string): Promise<void> {
  const db = await openMediaDb(dbName);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(key);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('IndexedDB delete failed.'));
    };
  });
}

function createMediaId(): string {
  return `med_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

// ============================================================================
// Pure-JS 16 kHz Mono PCM WAV Encoding & Chunk Slicing
// ============================================================================

export function encodeFloat32ToWav(samples: Float32Array, sampleRate = 16000): Blob {
  const numChannels = 1;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++, offset += 2) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

export async function decodeBlobTo16kMonoFloat32(
  blob: Blob
): Promise<{ samples: Float32Array; durationSec: number }> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Web AudioContext is unavailable in this runtime.');
  }
  const arrayBuf = await blob.arrayBuffer();
  const ctx = new AudioCtx();
  let decoded: AudioBuffer;
  try {
    decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
  } finally {
    await ctx.close().catch(() => {});
  }

  const targetRate = 16000;
  const targetLength = Math.max(1, Math.ceil(decoded.duration * targetRate));
  const offline = new OfflineAudioContext(1, targetLength, targetRate);
  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.connect(offline.destination);
  src.start(0);
  const rendered = await offline.startRendering();
  return {
    samples: rendered.getChannelData(0),
    durationSec: decoded.duration
  };
}

export async function sliceAudioToWavChunks(
  blob: Blob,
  chunkSec = 25,
  overlapSec = 1.5,
  onProgress?: (msg: string) => void
): Promise<AudioChunkPlan> {
  onProgress?.('Decoding audio to 16 kHz mono PCM...');
  const { samples, durationSec } = await decodeBlobTo16kMonoFloat32(blob);
  const rate = 16000;

  if (durationSec <= chunkSec + 1) {
    const singleWav =
      blob.type === 'audio/wav' ? blob : encodeFloat32ToWav(samples, rate);
    return {
      isShortClip: true,
      totalDurationSec: durationSec,
      chunks: [{ index: 0, startSec: 0, endSec: durationSec, wavBlob: singleWav }]
    };
  }

  const stepSec = Math.max(1, chunkSec - overlapSec);
  const chunks: AudioChunkSlice[] = [];
  let startSec = 0;
  let index = 0;

  while (startSec < durationSec) {
    const endSec = Math.min(durationSec, startSec + chunkSec);
    const startIdx = Math.floor(startSec * rate);
    const endIdx = Math.min(samples.length, Math.ceil(endSec * rate));
    if (endIdx - startIdx > rate * 0.25) {
      chunks.push({
        index,
        startSec,
        endSec,
        wavBlob: encodeFloat32ToWav(samples.subarray(startIdx, endIdx), rate)
      });
      index++;
    }
    if (endSec >= durationSec) break;
    startSec += stepSec;
  }

  return {
    isShortClip: false,
    totalDurationSec: durationSec,
    chunks
  };
}

// ============================================================================
// Factory: createYantraMediaStore
// ============================================================================

export function createYantraMediaStore(
  options: YantraMediaStoreOptions = {}
): YantraMediaStore & {
  resolvePlaybackUrl: (
    descriptor: YantraMediaDescriptor,
    opts?: { allowCloudFetch?: boolean; onProgress?: (msg: string) => void }
  ) => Promise<{ url: string; sourceTier: MediaStorageTier }>;
} {
  const dbName = options.dbName || DEFAULT_DB_NAME;
  const memoryCache = new Map<string, Blob>();

  async function persistBlob(
    id: string,
    title: string,
    blob: Blob
  ): Promise<string | undefined> {
    if (options.writeNativeAudio) {
      return options.writeNativeAudio(id, title, blob);
    }
    await idbPutBlob(dbName, id, blob);
    return `idb:${id}`;
  }

  const store: YantraMediaStore & {
    resolvePlaybackUrl: (
      descriptor: YantraMediaDescriptor,
      opts?: { allowCloudFetch?: boolean; onProgress?: (msg: string) => void }
    ) => Promise<{ url: string; sourceTier: MediaStorageTier }>;
  } = {
    async ingestAsset(
      input: Blob | File,
      meta: { title: string; modality: MediaModality }
    ): Promise<YantraMediaDescriptor> {
      const id = createMediaId();
      const mimeType =
        (input.type || '').trim() ||
        (meta.modality === 'document'
          ? 'application/pdf'
          : meta.modality === 'image'
          ? 'image/png'
          : meta.modality === 'video'
          ? 'video/mp4'
          : 'application/octet-stream');

      const localPath = await persistBlob(id, meta.title, input);
      memoryCache.set(id, input);

      return {
        id,
        title: meta.title,
        modality: meta.modality,
        mimeType,
        sizeBytes: input.size,
        localPath,
        createdAtIso: new Date().toISOString()
      };
    },

    async ingestAudio(
      input: Blob | File,
      meta: { title: string; normalizeToWav?: boolean }
    ): Promise<YantraMediaDescriptor> {
      const id = createMediaId();
      let finalBlob: Blob = input;
      let durationSec: number | undefined;

      if (meta.normalizeToWav !== false) {
        try {
          const decoded = await decodeBlobTo16kMonoFloat32(input);
          finalBlob = encodeFloat32ToWav(decoded.samples, 16000);
          durationSec = decoded.durationSec;
        } catch {
          finalBlob = input;
        }
      }

      const mimeType = (finalBlob.type || 'audio/wav').split(';')[0].trim() || 'audio/wav';
      const localPath = await persistBlob(id, meta.title, finalBlob);
      memoryCache.set(id, finalBlob);

      return {
        id,
        title: meta.title,
        modality: 'audio',
        mimeType,
        sizeBytes: finalBlob.size,
        durationSec,
        localPath,
        createdAtIso: new Date().toISOString()
      };
    },

    async resolveBlob(
      descriptor: YantraMediaDescriptor,
      opts?: { allowCloudFetch?: boolean; onProgress?: (msg: string) => void }
    ): Promise<{ blob: Blob; sourceTier: MediaStorageTier }> {
      // 1. In-memory cache
      const inMem = memoryCache.get(descriptor.id);
      if (inMem && inMem.size > 0) {
        return { blob: inMem, sourceTier: 'memory' };
      }

      // 2. Native FS or IndexedDB
      if (descriptor.localPath && !descriptor.localPath.startsWith('idb:') && options.readNativeAudio) {
        const nativeBlob = await options.readNativeAudio(
          descriptor.localPath,
          descriptor.mimeType
        );
        if (nativeBlob && nativeBlob.size > 0) {
          memoryCache.set(descriptor.id, nativeBlob);
          return { blob: nativeBlob, sourceTier: 'native_fs' };
        }
      }

      const idbKey = descriptor.localPath?.startsWith('idb:')
        ? descriptor.localPath.slice(4)
        : descriptor.id;
      const fromIdb = await idbGetBlob(dbName, idbKey).catch(() => null);
      if (fromIdb && fromIdb.size > 0) {
        memoryCache.set(descriptor.id, fromIdb);
        return { blob: fromIdb, sourceTier: 'idb' };
      }

      // 3. Cloud Drive hydration fallback
      if (
        opts?.allowCloudFetch !== false &&
        descriptor.cloudFileId &&
        options.downloadCloudBlob
      ) {
        opts?.onProgress?.(`Hydrating "${descriptor.title}" from cloud storage...`);
        const cloudBlob = await options.downloadCloudBlob(
          descriptor.cloudFileId,
          opts?.onProgress
        );
        if (cloudBlob && cloudBlob.size > 0) {
          memoryCache.set(descriptor.id, cloudBlob);
          await persistBlob(descriptor.id, descriptor.title, cloudBlob).catch(() => {});
          return { blob: cloudBlob, sourceTier: 'cloud_only' };
        }
      }

      throw new Error(
        `Media "${descriptor.title}" is not cached locally and could not be hydrated.`
      );
    },

    async resolvePlaybackUrl(
      descriptor: YantraMediaDescriptor,
      opts?: { allowCloudFetch?: boolean; onProgress?: (msg: string) => void }
    ): Promise<{ url: string; sourceTier: MediaStorageTier }> {
      const { blob, sourceTier } = await store.resolveBlob(descriptor, opts);
      return { url: URL.createObjectURL(blob), sourceTier };
    },

    async evictLocalCache(descriptor: YantraMediaDescriptor): Promise<void> {
      memoryCache.delete(descriptor.id);
      if (descriptor.localPath && !descriptor.localPath.startsWith('idb:') && options.deleteNativeAudio) {
        await options.deleteNativeAudio(descriptor.localPath);
      } else {
        const idbKey = descriptor.localPath?.startsWith('idb:')
          ? descriptor.localPath.slice(4)
          : descriptor.id;
        await idbDeleteBlob(dbName, idbKey).catch(() => {});
      }
    },

    async deleteLocal(descriptor: YantraMediaDescriptor): Promise<void> {
      await store.evictLocalCache(descriptor);
    }
  };

  return store;
}