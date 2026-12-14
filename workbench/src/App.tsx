import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  createYantraMediaStore,
  createYantraTaskRunner,
  KoshCatalog,
  KoshModelSpec,
  preloadLocalOnnxModel,
  registerLocalOnnxLoader,
  TaskAttemptTrace,
  YantraMediaDescriptor
} from '@yantra-runtime';
import { ByodStorage, VaultManager, YantraAuth } from '@yantra-sdk';

registerLocalOnnxLoader(async () => {
  const mod = await import('@huggingface/transformers');
  return {
    pipeline: mod.pipeline as unknown as NonNullable<
      Awaited<ReturnType<Parameters<typeof registerLocalOnnxLoader>[0]>>['pipeline']
    >
  };
});

// Shared Yantra SDK Auth + Cloud Storage + Key Vault singletons
const workbenchAuth = new YantraAuth();
const workbenchStorage = new ByodStorage(workbenchAuth);
const workbenchVault = new VaultManager(workbenchAuth, workbenchStorage);

const STAGING_CATALOG_URL =
  'https://raw.githubusercontent.com/Project-Yantra/kosh/main/catalog-staging.json';
const LIVE_CATALOG_URL =
  'https://raw.githubusercontent.com/Project-Yantra/kosh/main/catalog.json';

const DESCRIPTORS_STORAGE_KEY = 'yantra_workbench_media_descriptors_v1';
const KEYS_STORAGE_KEY = 'yantra_workbench_keys_session_v1';

const FALLBACK_STAGING_CATALOG: KoshCatalog = {
  version: '2.0.0-staging-fallback',
  providers: [
    {
      id: 'google',
      label: 'Google Gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      authHeader: 'x-goog-api-key',
      authPrefix: '',
      defaultWireProtocol: 'gemini_generate',
      filesApi: { enabled: true, inlineMaxBytes: 12582912, chunkBytes: 8388608 },
      models: [
        {
          id: 'gemini-transcribe-1',
          label: 'Gemini Transcribe 1',
          providerId: 'google',
          wireProtocol: 'gemini_interactions',
          capabilities: ['stt', 'diarize'],
          constraints: {
            asyncThresholdSec: 600,
            diarizationMaxSec: 900,
            normalizeContainers: ['audio/mp4', 'audio/webm', 'video/mp4']
          },
          requestDefaults: {
            mode: { type: 'verbatim', timestamp_granularities: ['word'] },
            diarizationField: 'diarization_mode',
            diarizationValue: 'speaker'
          }
        },
        {
          id: 'gemini-2.5-flash',
          label: 'Gemini 2.5 Flash',
          providerId: 'google',
          wireProtocol: 'gemini_generate',
          capabilities: ['multimodal_audio', 'diarize', 'text', 'translate', 'polish'],
          constraints: { asyncThresholdSec: 600 }
        },
        {
          id: 'gemini-2.5-flash-lite',
          label: 'Gemini 2.5 Flash-Lite',
          providerId: 'google',
          wireProtocol: 'gemini_generate',
          capabilities: ['text', 'translate', 'polish']
        }
      ]
    },
    {
      id: 'sarvam',
      label: 'Sarvam AI',
      baseUrl: 'https://api.sarvam.ai',
      authHeader: 'api-subscription-key',
      authPrefix: '',
      defaultWireProtocol: 'multipart_stt',
      models: [
        {
          id: 'saaras:v4',
          label: 'Saaras v4 (STT)',
          providerId: 'sarvam',
          wireProtocol: 'multipart_stt',
          endpointPath: '/speech-to-text',
          capabilities: ['stt', 'diarize'],
          chunking: { chunkSec: 25, overlapSec: 1.5, concurrency: 3 },
          requestDefaults: { mode: 'codemix', languageFallback: 'unknown', diarizationField: 'with_diarization' }
        },
        {
          id: 'dictate-v1',
          label: 'Sarvam Dictate v1 (Dual Raw + Polished)',
          providerId: 'sarvam',
          wireProtocol: 'multipart_stt',
          endpointPath: '/v2/dictate',
          capabilities: ['stt', 'polish_dual_output'],
          chunking: { chunkSec: 25, overlapSec: 1.5, concurrency: 3 },
          requestDefaults: { mode: 'codemix', languageFallback: 'auto' }
        },
        {
          id: 'sarvam-m',
          label: 'Sarvam-M',
          providerId: 'sarvam',
          wireProtocol: 'openai_chat',
          endpointPath: '/v1/chat/completions',
          capabilities: ['text', 'polish']
        }
      ]
    },
    {
      id: 'openrouter',
      label: 'OpenRouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      authHeader: 'Authorization',
      authPrefix: 'Bearer',
      defaultWireProtocol: 'openai_chat',
      timeoutMs: 25000,
      models: [
        {
          id: 'openrouter/auto',
          label: 'OpenRouter Auto',
          providerId: 'openrouter',
          wireProtocol: 'openai_chat',
          capabilities: ['text', 'translate', 'polish']
        }
      ]
    },
    {
      id: 'local',
      label: 'On-Device Offline Runtime',
      baseUrl: 'local://onnx',
      authHeader: '',
      authPrefix: '',
      defaultWireProtocol: 'local_onnx',
      models: [
        {
          id: 'Xenova/whisper-base',
          label: 'Whisper Base (Offline ~75 MB)',
          providerId: 'local',
          wireProtocol: 'local_onnx',
          capabilities: ['stt', 'offline']
        },
        {
          id: 'Xenova/whisper-small',
          label: 'Whisper Small (Offline ~240 MB)',
          providerId: 'local',
          wireProtocol: 'local_onnx',
          capabilities: ['stt', 'offline']
        }
      ]
    }
  ]
};

const TARGET_LANGUAGES = [
  { code: 'en-IN', label: 'English', script: 'Latin script' },
  { code: 'hi-IN', label: 'Hindi', script: 'Devanagari script' },
  { code: 'mr-IN', label: 'Marathi', script: 'Devanagari script' },
  { code: 'ta-IN', label: 'Tamil', script: 'Tamil script' },
  { code: 'te-IN', label: 'Telugu', script: 'Telugu script' },
  { code: 'kn-IN', label: 'Kannada', script: 'Kannada script' },
  { code: 'ml-IN', label: 'Malayalam', script: 'Malayalam script' },
  { code: 'bn-IN', label: 'Bengali', script: 'Bengali script' },
  { code: 'as-IN', label: 'Assamese', script: 'Assamese / Bengali script' },
  { code: 'pa-IN', label: 'Punjabi', script: 'Gurmukhi script' },
  { code: 'gu-IN', label: 'Gujarati', script: 'Gujarati script' },
  { code: 'fr-FR', label: 'French', script: 'Latin script' },
  { code: 'de-DE', label: 'German', script: 'Latin script' },
  { code: 'es-ES', label: 'Spanish', script: 'Latin script' },
  { code: 'zh-CN', label: 'Mandarin', script: 'Simplified Chinese characters' },
  { code: 'ja-JP', label: 'Japanese', script: 'Japanese script (Kanji/Kana)' }
];

function loadSavedDescriptors(): YantraMediaDescriptor[] {
  try {
    const raw = localStorage.getItem(DESCRIPTORS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadSessionKeys(): Record<string, string> {
  try {
    const raw = sessionStorage.getItem(KEYS_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

const cardStyle: React.CSSProperties = {
  background: '#FAF8F3',
  border: '1px solid #DDD6C7',
  borderRadius: 12,
  padding: 16,
  display: 'grid',
  gap: 12,
  boxShadow: '0 2px 8px rgba(28,30,33,0.05)'
};

const btnStyle: React.CSSProperties = {
  padding: '8px 12px',
  borderRadius: 8,
  border: '1px solid #C8BFA9',
  background: '#FFFFFF',
  color: '#1C1E21',
  fontSize: 13,
  fontWeight: 600,
  cursor: 'pointer'
};

const primaryBtnStyle: React.CSSProperties = {
  ...btnStyle,
  background: '#D8522B',
  borderColor: '#C24622',
  color: '#FFFFFF'
};

const inputStyle: React.CSSProperties = {
  padding: '8px 10px',
  borderRadius: 8,
  border: '1px solid #C8BFA9',
  background: '#FFFFFF',
  color: '#1C1E21',
  fontSize: 13,
  width: '100%',
  boxSizing: 'border-box'
};

const monoBadge: React.CSSProperties = {
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  fontSize: 11,
  padding: '2px 7px',
  borderRadius: 6,
  background: '#EAE4D7',
  color: '#3A3630'
};

function TraceTable({ trace }: { trace: TaskAttemptTrace[] }) {
  if (!trace || trace.length === 0) return null;
  return (
    <div style={{ overflowX: 'auto', marginTop: 4 }}>
      <table
        style={{
          width: '100%',
          borderCollapse: 'collapse',
          fontSize: 12,
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace'
        }}
      >
        <thead>
          <tr style={{ background: '#ECE7DC', textAlign: 'left' }}>
            <th style={{ padding: '5px 8px' }}>Provider / Model</th>
            <th style={{ padding: '5px 8px' }}>Wire</th>
            <th style={{ padding: '5px 8px' }}>Reason</th>
            <th style={{ padding: '5px 8px' }}>Outcome</th>
            <th style={{ padding: '5px 8px' }}>ms</th>
            <th style={{ padding: '5px 8px' }}>Detail</th>
          </tr>
        </thead>
        <tbody>
          {trace.map((row, idx) => (
            <tr key={idx} style={{ borderTop: '1px solid #E2DCCE' }}>
              <td style={{ padding: '5px 8px' }}>
                {row.providerId}/{row.modelId}
              </td>
              <td style={{ padding: '5px 8px' }}>{row.wireProtocol}</td>
              <td style={{ padding: '5px 8px' }}>{row.reason}</td>
              <td
                style={{
                  padding: '5px 8px',
                  fontWeight: 700,
                  color:
                    row.outcome === 'success'
                      ? '#1D6B42'
                      : row.outcome === 'error'
                      ? '#B42318'
                      : '#9A5B13'
                }}
              >
                {row.outcome}
              </td>
              <td style={{ padding: '5px 8px' }}>{row.durationMs}</td>
              <td style={{ padding: '5px 8px', color: '#5A554C' }}>{row.detail || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export const App: React.FC = () => {
  // 0. Yantra Auth & Key Vault state
  const [authSession, setAuthSession] = useState(() => workbenchAuth.getSession());
  const [vaultUnlocked, setVaultUnlocked] = useState<boolean>(() =>
    workbenchVault.isVaultUnlocked()
  );
  const [vaultLabs, setVaultLabs] = useState<string[]>(() =>
    workbenchVault.getConfiguredLabIds()
  );
  const [vaultPassphrase, setVaultPassphrase] = useState<string>(() =>
    workbenchVault.getSavedVaultPassphrase()
  );
  const [vaultBusy, setVaultBusy] = useState<boolean>(false);
  const [vaultMsg, setVaultMsg] = useState<string>('');
  const [showManualKeys, setShowManualKeys] = useState<boolean>(false);

  // 1. Catalog & Manual Override Keys
  const [catalogMode, setCatalogMode] = useState<'staging' | 'live'>('staging');
  const [catalog, setCatalog] = useState<KoshCatalog>(FALLBACK_STAGING_CATALOG);
  const [catalogStatus, setCatalogStatus] = useState<string>('Loading staging catalog...');
  const [manualKeys, setManualKeys] = useState<Record<string, string>>(() => loadSessionKeys());

  // 2. Offline / Airplane Mode
  const [offlineMode, setOfflineMode] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine === false : false
  );
  const [onnxStatus, setOnnxStatus] = useState<string>('');

  // 3. Media Store state
  const mediaStore = useMemo(() => createYantraMediaStore(), []);
  const [descriptors, setDescriptors] = useState<YantraMediaDescriptor[]>(() =>
    loadSavedDescriptors()
  );
  const [selectedMediaId, setSelectedMediaId] = useState<string>(
    () => loadSavedDescriptors()[0]?.id || ''
  );
  const [normalizeOnIngress, setNormalizeOnIngress] = useState<boolean>(true);
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [mediaLog, setMediaLog] = useState<string>('Ready to record or import audio.');
  const [playbackUrl, setPlaybackUrl] = useState<string>('');
  const [playbackTier, setPlaybackTier] = useState<string>('');
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);

  // 4. Transcribe card state
  const [sttModelId, setSttModelId] = useState<string>('gemini-transcribe-1');
  const [sttLang, setSttLang] = useState<string>('auto');
  const [sttDiarize, setSttDiarize] = useState<boolean>(false);
  const [sttBusy, setSttBusy] = useState<boolean>(false);
  const [sttProgress, setSttProgress] = useState<string>('');
  const [sttRaw, setSttRaw] = useState<string>('');
  const [sttDualPolished, setSttDualPolished] = useState<string>('');
  const [sttResolved, setSttResolved] = useState<string>('');
  const [sttTrace, setSttTrace] = useState<TaskAttemptTrace[]>([]);

  // 5. Polish card state
  const [polishInput, setPolishInput] = useState<string>('');
  const [polishModelId, setPolishModelId] = useState<string>('gemini-2.5-flash-lite');
  const [polishStyle, setPolishStyle] = useState<'rambler' | 'concise'>('rambler');
  const [usePrecomputed1Pass, setUsePrecomputed1Pass] = useState<boolean>(true);
  const [polishBusy, setPolishBusy] = useState<boolean>(false);
  const [polishOutput, setPolishOutput] = useState<string>('');
  const [polishMeta, setPolishMeta] = useState<string>('');
  const [polishTrace, setPolishTrace] = useState<TaskAttemptTrace[]>([]);

  // 6. Translate card state
  const [translateInput, setTranslateInput] = useState<string>('');
  const [translateTargetCode, setTranslateTargetCode] = useState<string>('hi-IN');
  const [translateModelId, setTranslateModelId] = useState<string>('gemini-2.5-flash');
  const [translateBusy, setTranslateBusy] = useState<boolean>(false);
  const [translateOutput, setTranslateOutput] = useState<string>('');
  const [translateMeta, setTranslateMeta] = useState<string>('');
  const [translateTrace, setTranslateTrace] = useState<TaskAttemptTrace[]>([]);

  // Listen for OAuth completion / error events from YantraAuth
  useEffect(() => {
    const onAuthUpdated = () => {
      const s = workbenchAuth.getSession();
      setAuthSession(s);
      if (s && (s.provider === 'google' || s.provider === 'microsoft')) {
        setVaultMsg(`Signed in as ${s.email}. Discovering cloud Key Vault...`);
        void workbenchVault
          .autoDiscoverAndRegisterCloudVault()
          .then((desc) => {
            const saved = workbenchVault.getSavedVaultPassphrase();
            if (saved) setVaultPassphrase(saved);
            setVaultMsg(
              desc
                ? `Found Key Vault: ${desc.fileName} (${desc.folderName || 'YantraVault'}). Enter passphrase to unlock.`
                : 'Signed in. Enter your Key Vault passphrase to unlock.'
            );
          })
          .catch(() => {
            setVaultMsg('Signed in. Enter your Key Vault passphrase to unlock.');
          });
      }
    };
    const onAuthError = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      setVaultMsg(`Auth error: ${detail || 'Sign-in failed.'}`);
    };
    window.addEventListener('yantra:auth-updated', onAuthUpdated);
    window.addEventListener('yantra:auth-error', onAuthError);
    if (workbenchAuth.getSession()) {
      onAuthUpdated();
    }
    return () => {
      window.removeEventListener('yantra:auth-updated', onAuthUpdated);
      window.removeEventListener('yantra:auth-error', onAuthError);
    };
  }, []);

  // Persist descriptors & manual override keys
  useEffect(() => {
    try {
      localStorage.setItem(DESCRIPTORS_STORAGE_KEY, JSON.stringify(descriptors));
    } catch {
      // ignore
    }
  }, [descriptors]);

  useEffect(() => {
    try {
      sessionStorage.setItem(KEYS_STORAGE_KEY, JSON.stringify(manualKeys));
    } catch {
      // ignore
    }
  }, [manualKeys]);

  // Fetch Kosh catalog (staging vs live)
  async function loadCatalog(mode: 'staging' | 'live') {
    const url = mode === 'staging' ? STAGING_CATALOG_URL : LIVE_CATALOG_URL;
    setCatalogStatus(`Fetching ${mode} catalog...`);
    try {
      const res = await fetch(`${url}?t=${Date.now()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as KoshCatalog;
      if (!Array.isArray(json.providers)) {
        throw new Error('Catalog missing v2 providers[] array — using embedded staging fallback.');
      }
      setCatalog(json);
      setCatalogStatus(`Loaded ${mode.toUpperCase()} Kosh v${json.version} (${json.providers.length} providers)`);
    } catch (err) {
      setCatalog(FALLBACK_STAGING_CATALOG);
      setCatalogStatus(
        `Fallback to embedded staging catalog (${err instanceof Error ? err.message : 'offline'})`
      );
    }
  }

  useEffect(() => {
    void loadCatalog(catalogMode);
  }, [catalogMode]);

  // Unlock Key Vault via passphrase or Passkey
  async function handleUnlockVault(passOverride?: string) {
    const pass = (passOverride ?? vaultPassphrase).trim();
    if (!pass) {
      setVaultMsg('Enter your Key Vault passphrase first.');
      return;
    }
    setVaultBusy(true);
    setVaultMsg('Unlocking encrypted Key Vault...');
    try {
      await workbenchVault.unlockOwnerVault(pass);
      workbenchVault.setSavedVaultPassphrase(pass, 'session');
      const labs = workbenchVault.getConfiguredLabIds();
      setVaultUnlocked(true);
      setVaultLabs(labs);
      setVaultMsg(`Vault unlocked (${labs.length} provider keys loaded: ${labs.join(', ') || 'none'}).`);
    } catch (err) {
      setVaultMsg(`Unlock failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setVaultBusy(false);
    }
  }

  async function handlePasskeyUnlock() {
    setVaultBusy(true);
    setVaultMsg('Verifying Passkey...');
    try {
      const pass = await workbenchVault.unlockVaultPassphraseWithPasskey();
      setVaultPassphrase(pass);
      await handleUnlockVault(pass);
    } catch (err) {
      setVaultMsg(`Passkey error: ${err instanceof Error ? err.message : String(err)}`);
      setVaultBusy(false);
    }
  }

  function handleLockVault() {
    workbenchVault.lockVault();
    setVaultUnlocked(false);
    setVaultLabs([]);
    setVaultMsg('Key Vault locked.');
  }

  function handleSignOut() {
    workbenchVault.lockVault();
    workbenchAuth.signOut();
    setAuthSession(null);
    setVaultUnlocked(false);
    setVaultLabs([]);
    setVaultMsg('Signed out.');
  }

  // Pull keys from unlocked Yantra Key Vault first, with optional manual override
  const taskRunner = useMemo(
    () =>
      createYantraTaskRunner({
        getCatalog: () => catalog,
        getProviderKey: (providerId) => {
          const fromVault = workbenchVault.isVaultUnlocked()
            ? workbenchVault.getProviderKey(providerId)
            : '';
          return fromVault || manualKeys[providerId] || '';
        },
        mediaStore,
        isOffline: () => offlineMode
      }),
    [catalog, manualKeys, mediaStore, offlineMode, vaultUnlocked, vaultLabs]
  );

  const allModels: Array<KoshModelSpec & { providerLabel: string }> = useMemo(() => {
    const list: Array<KoshModelSpec & { providerLabel: string }> = [];
    for (const p of catalog.providers) {
      for (const m of p.models) {
        list.push({ ...m, providerId: p.id, providerLabel: p.label });
      }
    }
    return list;
  }, [catalog]);

  const sttModels = allModels.filter((m) =>
    m.capabilities.some((c) => c === 'stt' || c === 'multimodal_audio' || c === 'offline')
  );
  const polishModels = allModels.filter((m) =>
    m.capabilities.some((c) => c === 'polish' || c === 'text')
  );
  const translateModels = allModels.filter((m) =>
    m.capabilities.some((c) => c === 'translate' || c === 'text')
  );

  const selectedMedia = descriptors.find((d) => d.id === selectedMediaId) || descriptors[0];

  // --- Card 1 Actions: Record / Import / Listen ---
  async function startRecording() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/mp4')
        ? 'audio/mp4'
        : '';
      const rec = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);

      recordedChunksRef.current = [];
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) recordedChunksRef.current.push(e.data);
      };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const rawBlob = new Blob(recordedChunksRef.current, {
          type: rec.mimeType || preferredMime || 'audio/webm'
        });
        setMediaLog(`Ingesting ${rawBlob.type || 'audio'} (${(rawBlob.size / 1024).toFixed(1)} KB)...`);
        const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        const desc = await mediaStore.ingestAudio(rawBlob, {
          title: `LabClip_${stamp}`,
          normalizeToWav: normalizeOnIngress
        });
        setDescriptors((prev) => [desc, ...prev]);
        setSelectedMediaId(desc.id);
        setPlaybackUrl('');
        setMediaLog(
          `Ingested "${desc.title}" → ${desc.mimeType}, ${(desc.sizeBytes / 1024).toFixed(1)} KB, localPath=${desc.localPath}`
        );
      };

      mediaRecorderRef.current = rec;
      rec.start();
      setIsRecording(true);
      setMediaLog(`Recording live (${preferredMime || 'browser default'})...`);
    } catch (err) {
      setMediaLog(`Mic error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  function stopRecording() {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  }

  async function handleFileImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setMediaLog(`Importing "${file.name}" (${file.type || 'unknown'})...`);
    try {
      const desc = await mediaStore.ingestAudio(file, {
        title: file.name,
        normalizeToWav: normalizeOnIngress
      });
      setDescriptors((prev) => [desc, ...prev]);
      setSelectedMediaId(desc.id);
      setPlaybackUrl('');
      setMediaLog(
        `Imported "${desc.title}" → ${desc.mimeType}, ${(desc.sizeBytes / 1024).toFixed(1)} KB, localPath=${desc.localPath}`
      );
    } catch (err) {
      setMediaLog(`Import error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function handleListen() {
    if (!selectedMedia) return;
    try {
      const { url, sourceTier } = await mediaStore.resolvePlaybackUrl(selectedMedia, {
        allowCloudFetch: !offlineMode
      });
      setPlaybackUrl(url);
      setPlaybackTier(sourceTier);
      setMediaLog(`Playback resolved from tier: ${sourceTier.toUpperCase()}`);
    } catch (err) {
      setMediaLog(`Playback error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function handleDeleteMedia(desc: YantraMediaDescriptor) {
    await mediaStore.deleteLocal(desc);
    const next = descriptors.filter((d) => d.id !== desc.id);
    setDescriptors(next);
    if (selectedMediaId === desc.id) {
      setSelectedMediaId(next[0]?.id || '');
      setPlaybackUrl('');
    }
    setMediaLog(`Deleted "${desc.title}" from IndexedDB & memory.`);
  }

  // --- Card 2 Action: Transcribe ---
  async function handleRunTranscribe() {
    if (!selectedMedia || sttBusy) return;
    setSttBusy(true);
    setSttProgress('Starting transcription...');
    setSttTrace([]);
    try {
      const result = await taskRunner.transcribe({
        media: selectedMedia,
        preferredModelId: sttModelId || undefined,
        languageHint: sttLang,
        diarize: sttDiarize,
        offlineMode,
        onProgress: setSttProgress
      });
      setSttRaw(result.data.rawText);
      setSttDualPolished(result.data.polishedText || '');
      setSttResolved(`${result.displayLabel} [${result.wireProtocol}]`);
      setSttTrace(result.trace);
      setSttProgress('Completed.');
      setPolishInput(result.data.rawText);
      setTranslateInput(result.data.polishedText || result.data.rawText);
    } catch (err) {
      setSttProgress(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSttBusy(false);
    }
  }

  // --- Card 3 Action: Rambler Polish ---
  async function handleRunPolish() {
    if (!polishInput.trim() || polishBusy) return;
    setPolishBusy(true);
    setPolishMeta('Running Rambler Polish...');
    setPolishTrace([]);
    try {
      const result = await taskRunner.polish({
        rawText: polishInput,
        precomputedPolishedText: usePrecomputed1Pass ? sttDualPolished : undefined,
        preferredModelId: polishModelId || undefined,
        style: polishStyle
      });
      setPolishOutput(result.data.polishedText);
      setPolishMeta(
        `${result.displayLabel} · ${
          result.data.skippedSecondPass ? '0 extra tokens (1-pass)' : `wire=${result.wireProtocol}`
        }`
      );
      setPolishTrace(result.trace);
      setTranslateInput(result.data.polishedText);
    } catch (err) {
      setPolishMeta(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setPolishBusy(false);
    }
  }

  // --- Card 4 Action: Script-Guarded Translate ---
  async function handleRunTranslate() {
    if (!translateInput.trim() || translateBusy) return;
    const langSpec =
      TARGET_LANGUAGES.find((l) => l.code === translateTargetCode) || TARGET_LANGUAGES[0];
    setTranslateBusy(true);
    setTranslateMeta(`Translating → ${langSpec.label}...`);
    setTranslateTrace([]);
    try {
      const result = await taskRunner.translate({
        text: translateInput,
        targetLangCode: langSpec.code,
        targetLangLabel: langSpec.label,
        targetScriptName: langSpec.script,
        preferredModelId: translateModelId || undefined
      });
      setTranslateOutput(result.data.translatedText);
      setTranslateMeta(
        `${result.displayLabel} · Script Verified: ${result.data.scriptVerified ? 'PASS' : 'WARN'}`
      );
      setTranslateTrace(result.trace);
    } catch (err) {
      setTranslateMeta(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setTranslateBusy(false);
    }
  }

  const hasPasskey = workbenchVault.hasPasskeyForVault();

  return (
    <div style={{ maxWidth: 980, margin: '0 auto', padding: '16px 14px 48px', display: 'grid', gap: 16 }}>
      {/* Header & Yantra Vault Strip */}
      <header
        style={{
          background: '#1C1E21',
          color: '#FAF8F3',
          borderRadius: 12,
          padding: '14px 16px',
          display: 'grid',
          gap: 12
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div>
            <h1 style={{ margin: 0, fontSize: 20, letterSpacing: '0.02em' }}>
              Yantra SDK Workbench · Contract Matrix
            </h1>
            <div style={{ fontSize: 12, color: '#BFB7A8', marginTop: 2 }}>{catalogStatus}</div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              style={{
                ...btnStyle,
                background: catalogMode === 'staging' ? '#D8522B' : '#2C3035',
                color: '#FFFFFF',
                borderColor: '#484D54'
              }}
              onClick={() => setCatalogMode((m) => (m === 'staging' ? 'live' : 'staging'))}
            >
              Kosh: {catalogMode.toUpperCase()}
            </button>

            <button
              type="button"
              style={{
                ...btnStyle,
                background: offlineMode ? '#9A5B13' : '#1D6B42',
                color: '#FFFFFF',
                borderColor: '#484D54'
              }}
              onClick={() => setOfflineMode((v) => !v)}
            >
              {offlineMode ? '✈ OFFLINE (ONNX)' : '● ONLINE'}
            </button>

            <button
              type="button"
              style={{ ...btnStyle, background: '#2C3035', color: '#FFFFFF', borderColor: '#484D54' }}
              onClick={() => setShowManualKeys((v) => !v)}
            >
              {showManualKeys ? 'Hide Manual' : 'Manual Keys'}
            </button>
          </div>
        </div>

        {/* Yantra Auth & Key Vault Bar */}
        <div
          style={{
            borderTop: '1px solid #353940',
            paddingTop: 10,
            display: 'grid',
            gap: 8
          }}
        >
          {!authSession ? (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ fontSize: 12.5, color: '#E8C58E' }}>
                Sign in to pull API keys from your encrypted Key Vault:
              </span>
              <button
                type="button"
                style={primaryBtnStyle}
                onClick={() => void workbenchAuth.signIn('google').catch((e) => setVaultMsg(String(e)))}
              >
                Sign in with Google
              </button>
              <button
                type="button"
                style={{ ...btnStyle, background: '#2C3035', color: '#FFFFFF', borderColor: '#484D54' }}
                onClick={() => void workbenchAuth.signIn('microsoft').catch((e) => setVaultMsg(String(e)))}
              >
                Sign in with Microsoft
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ fontSize: 12.5, color: '#BFB7A8' }}>
                Account: <strong style={{ color: '#FAF8F3' }}>{authSession.email}</strong> ({authSession.provider})
              </span>

              {vaultUnlocked ? (
                <>
                  <span
                    style={{
                      ...monoBadge,
                      background: '#1D6B42',
                      color: '#FFFFFF'
                    }}
                  >
                    🔓 VAULT UNLOCKED · {vaultLabs.join(', ') || 'no keys'}
                  </span>
                  <button
                    type="button"
                    style={{ ...btnStyle, padding: '5px 10px', fontSize: 12 }}
                    onClick={handleLockVault}
                  >
                    Lock Vault
                  </button>
                </>
              ) : (
                <>
                  <input
                    type="password"
                    style={{ ...inputStyle, maxWidth: 220, padding: '6px 9px' }}
                    value={vaultPassphrase}
                    onChange={(e) => setVaultPassphrase(e.target.value)}
                    placeholder="Key Vault passphrase..."
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleUnlockVault();
                    }}
                  />
                  <button
                    type="button"
                    style={primaryBtnStyle}
                    disabled={vaultBusy}
                    onClick={() => void handleUnlockVault()}
                  >
                    {vaultBusy ? 'Unlocking...' : 'Unlock Vault'}
                  </button>
                  {hasPasskey && (
                    <button
                      type="button"
                      style={btnStyle}
                      disabled={vaultBusy}
                      onClick={() => void handlePasskeyUnlock()}
                    >
                      1-Tap Passkey
                    </button>
                  )}
                </>
              )}

              <button
                type="button"
                style={{ ...btnStyle, background: '#2C3035', color: '#FFFFFF', borderColor: '#484D54', padding: '5px 10px', fontSize: 12 }}
                onClick={handleSignOut}
              >
                Sign Out
              </button>
            </div>
          )}

          {vaultMsg && (
            <div style={{ fontSize: 12, color: '#E8C58E', fontFamily: 'ui-monospace, monospace' }}>
              {vaultMsg}
            </div>
          )}
        </div>

        {/* Optional Manual Override + ONNX Preload */}
        {showManualKeys && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
              gap: 8,
              paddingTop: 10,
              borderTop: '1px solid #353940'
            }}
          >
            {(['google', 'sarvam', 'openrouter'] as const).map((pid) => (
              <label key={pid} style={{ display: 'grid', gap: 4, fontSize: 12 }}>
                <span style={{ color: '#BFB7A8', textTransform: 'uppercase' }}>{pid} Manual Override (Session Only)</span>
                <input
                  type="password"
                  style={inputStyle}
                  value={manualKeys[pid] || ''}
                  onChange={(e) => setManualKeys((prev) => ({ ...prev, [pid]: e.target.value }))}
                  placeholder={`Optional ${pid} override...`}
                />
              </label>
            ))}
            <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8 }}>
              <button
                type="button"
                style={btnStyle}
                onClick={() => {
                  setOnnxStatus('Caching Xenova/whisper-base...');
                  void preloadLocalOnnxModel('Xenova/whisper-base', setOnnxStatus)
                    .then(setOnnxStatus)
                    .catch((e) => setOnnxStatus(`Error: ${e instanceof Error ? e.message : String(e)}`));
                }}
              >
                Preload Whisper Base
              </button>
              {onnxStatus && <span style={{ fontSize: 11, color: '#E8C58E' }}>{onnxStatus}</span>}
            </div>
          </div>
        )}
      </header>

      {/* CARD 1: Media Ingress & Storage Hydration */}
      <section style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>1. Media Ingress &amp; IndexedDB Hydration</h2>
          <label style={{ fontSize: 12.5, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <input
              type="checkbox"
              checked={normalizeOnIngress}
              onChange={(e) => setNormalizeOnIngress(e.target.checked)}
            />
            Normalize browser audio to 16 kHz WAV on ingress
          </label>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {!isRecording ? (
            <button type="button" style={primaryBtnStyle} onClick={() => void startRecording()}>
              ● Record Clip
            </button>
          ) : (
            <button type="button" style={primaryBtnStyle} onClick={stopRecording}>
              ■ Stop &amp; Ingest
            </button>
          )}

          <label style={{ ...btnStyle, display: 'inline-block' }}>
            + Import Audio
            <input
              type="file"
              accept="audio/*"
              style={{ display: 'none' }}
              onChange={(e) => void handleFileImport(e)}
            />
          </label>

          <button
            type="button"
            style={btnStyle}
            disabled={!selectedMedia}
            onClick={() => void handleListen()}
          >
            ▶ Listen (Test Hydration)
          </button>

          {playbackTier && <span style={monoBadge}>TIER: {playbackTier.toUpperCase()}</span>}
        </div>

        <div style={{ fontSize: 12.5, color: '#5A554C', fontFamily: 'ui-monospace, monospace' }}>
          {mediaLog}
        </div>

        {playbackUrl && (
          <audio controls autoPlay playsInline src={playbackUrl} style={{ width: '100%' }} />
        )}

        {descriptors.length > 0 && (
          <div style={{ display: 'grid', gap: 6 }}>
            {descriptors.map((d) => (
              <div
                key={d.id}
                onClick={() => {
                  setSelectedMediaId(d.id);
                  setPlaybackUrl('');
                }}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 8,
                  padding: '8px 10px',
                  borderRadius: 8,
                  cursor: 'pointer',
                  background: d.id === selectedMedia?.id ? '#F1E6D6' : '#FFFFFF',
                  border:
                    d.id === selectedMedia?.id
                      ? '1.5px solid #D8522B'
                      : '1px solid #E2DCCE'
                }}
              >
                <div style={{ fontSize: 13 }}>
                  <strong>{d.title}</strong>{' '}
                  <span style={monoBadge}>
                    {d.mimeType} · {(d.sizeBytes / 1024).toFixed(1)} KB · {d.localPath || 'no-local'}
                  </span>
                </div>
                <button
                  type="button"
                  style={{ ...btnStyle, padding: '4px 8px', fontSize: 12 }}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleDeleteMedia(d);
                  }}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* CARD 2: Transcribe Contract */}
      <section style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>2. Transcribe Contract (Wire Protocols + Escalation)</h2>
          {sttResolved && <span style={monoBadge}>{sttResolved}</span>}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 8 }}>
          <select style={inputStyle} value={sttModelId} onChange={(e) => setSttModelId(e.target.value)}>
            <option value="">Auto (First Keyed Capable Model)</option>
            {sttModels.map((m) => (
              <option key={m.id} value={m.id}>
                {m.providerLabel} — {m.label} [{m.wireProtocol}]
              </option>
            ))}
          </select>

          <select style={inputStyle} value={sttLang} onChange={(e) => setSttLang(e.target.value)}>
            <option value="auto">Auto / Hinglish</option>
            {TARGET_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label} ({l.code})
              </option>
            ))}
          </select>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
            <input
              type="checkbox"
              checked={sttDiarize}
              onChange={(e) => setSttDiarize(e.target.checked)}
            />
            Diarize (Samwad)
          </label>

          <button
            type="button"
            style={primaryBtnStyle}
            disabled={!selectedMedia || sttBusy}
            onClick={() => void handleRunTranscribe()}
          >
            {sttBusy ? 'Transcribing...' : 'Run Transcribe'}
          </button>
        </div>

        {sttProgress && (
          <div style={{ fontSize: 12.5, color: '#5A554C', fontFamily: 'ui-monospace, monospace' }}>
            {sttProgress}
          </div>
        )}

        {sttRaw && (
          <div style={{ display: 'grid', gap: 6 }}>
            <div style={{ fontSize: 12, fontWeight: 700 }}>RAW TRANSCRIPT</div>
            <textarea style={{ ...inputStyle, minHeight: 84 }} readOnly value={sttRaw} />
          </div>
        )}

        {sttDualPolished && (
          <div style={{ display: 'grid', gap: 6 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: '#1D6B42' }}>
              1-PASS DUAL POLISHED OUTPUT (0 EXTRA TOKENS)
            </div>
            <textarea style={{ ...inputStyle, minHeight: 72 }} readOnly value={sttDualPolished} />
          </div>
        )}

        <TraceTable trace={sttTrace} />
      </section>

      {/* CARD 3: Rambler Polish Contract */}
      <section style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>3. Rambler Polish Contract</h2>
          {polishMeta && <span style={monoBadge}>{polishMeta}</span>}
        </div>

        <textarea
          style={{ ...inputStyle, minHeight: 78 }}
          value={polishInput}
          onChange={(e) => setPolishInput(e.target.value)}
          placeholder='Paste raw transcript or test spoken commands like: "Hey uh let us meet Thursday, actually make that Tuesday at 5 PM and turn this into 3 bullet points."'
        />

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 8 }}>
          <select style={inputStyle} value={polishModelId} onChange={(e) => setPolishModelId(e.target.value)}>
            <option value="">Auto (First Keyed Polish/Text Model)</option>
            {polishModels.map((m) => (
              <option key={m.id} value={m.id}>
                {m.providerLabel} — {m.label}
              </option>
            ))}
          </select>

          <select
            style={inputStyle}
            value={polishStyle}
            onChange={(e) => setPolishStyle(e.target.value as 'rambler' | 'concise')}
          >
            <option value="rambler">Rambler (Command-Aware)</option>
            <option value="concise">Concise Tighten</option>
          </select>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
            <input
              type="checkbox"
              checked={usePrecomputed1Pass}
              onChange={(e) => setUsePrecomputed1Pass(e.target.checked)}
            />
            Use 1-pass dual output if present
          </label>

          <button
            type="button"
            style={primaryBtnStyle}
            disabled={!polishInput.trim() || polishBusy}
            onClick={() => void handleRunPolish()}
          >
            {polishBusy ? 'Polishing...' : 'Run Polish'}
          </button>
        </div>

        {polishOutput && (
          <textarea style={{ ...inputStyle, minHeight: 84 }} readOnly value={polishOutput} />
        )}

        <TraceTable trace={polishTrace} />
      </section>

      {/* CARD 4: Script-Guarded Translate Contract */}
      <section style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>4. Script-Guarded Translate Contract</h2>
          {translateMeta && <span style={monoBadge}>{translateMeta}</span>}
        </div>

        <textarea
          style={{ ...inputStyle, minHeight: 72 }}
          value={translateInput}
          onChange={(e) => setTranslateInput(e.target.value)}
          placeholder="Text to translate and verify against expected Unicode script..."
        />

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 8 }}>
          <select
            style={inputStyle}
            value={translateTargetCode}
            onChange={(e) => setTranslateTargetCode(e.target.value)}
          >
            {TARGET_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label} ({l.code})
              </option>
            ))}
          </select>

          <select
            style={inputStyle}
            value={translateModelId}
            onChange={(e) => setTranslateModelId(e.target.value)}
          >
            <option value="">Auto (First Compatible Keyed Model)</option>
            {translateModels.map((m) => (
              <option key={m.id} value={m.id}>
                {m.providerLabel} — {m.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            style={primaryBtnStyle}
            disabled={!translateInput.trim() || translateBusy}
            onClick={() => void handleRunTranslate()}
          >
            {translateBusy ? 'Translating...' : 'Run Translate'}
          </button>
        </div>

        {translateOutput && (
          <textarea style={{ ...inputStyle, minHeight: 84 }} readOnly value={translateOutput} />
        )}

        <TraceTable trace={translateTrace} />
      </section>
    </div>
  );
};
