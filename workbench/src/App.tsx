import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  createYantraMediaStore,
  createYantraTaskRunner,
  KoshCatalog,
  KoshModelSpec,
  KoshProviderSpec,
  preloadLocalOnnxModel,
  registerLocalOnnxLoader,
  RuntimeModelCapability,
  TaskAttemptTrace,
  YantraMediaDescriptor
} from '@yantra-runtime';
import {
  AuthGatePanel,
  ByodStorage,
  KeyVaultUnlockModal,
  ModelRegistryPanel,
  RegistryModel,
  VaultManager,
  VaultPanel,
  YANTRA_THEME,
  YantraAuth,
  YantraSealMark
} from '@yantra-sdk';

registerLocalOnnxLoader(async () => {
  const mod = await import('@huggingface/transformers');
  return {
    pipeline: mod.pipeline as unknown as NonNullable<
      Awaited<ReturnType<Parameters<typeof registerLocalOnnxLoader>[0]>>['pipeline']
    >
  };
});

// Canonical Yantra SDK singletons (zero hardcoded models or keys)
const workbenchAuth = new YantraAuth();
const workbenchStorage = new ByodStorage(workbenchAuth);
const workbenchVault = new VaultManager(workbenchAuth, workbenchStorage);

const DESCRIPTORS_STORAGE_KEY = 'yantra_workbench_media_descriptors_v1';
const CUSTOM_STAGES_STORAGE_KEY = 'yantra_workbench_process_stages_v1';

export type ProcessTaskKind =
  | 'transcribe'
  | 'polish'
  | 'translate'
  | 'synthesize'
  | 'offline_whisper';

export interface ProcessStageDefinition {
  id: string;
  label: string;
  description: string;
  taskKind: ProcessTaskKind;
  defaultPrompt?: string;
  builtIn?: boolean;
}

const DEFAULT_PROCESS_STAGES: ProcessStageDefinition[] = [
  {
    id: 'transcription',
    label: 'Transcription (Shruti)',
    description: 'Speech-to-text across Gemini Interactions, Sarvam Saaras/Dictate, or multimodal audio.',
    taskKind: 'transcribe',
    builtIn: true
  },
  {
    id: 'ramble_polish',
    label: 'Ramble / Polish',
    description: 'Removes filler words & executes inline spoken edits (or 1-pass zero-token dual output).',
    taskKind: 'polish',
    builtIn: true
  },
  {
    id: 'translation',
    label: 'Translation (Script-Guarded)',
    description: 'Multilingual translation with Unicode script verification & automatic retry/escalation.',
    taskKind: 'translate',
    builtIn: true
  },
  {
    id: 'summarisation',
    label: 'Summarisation (Smaran)',
    description: 'Distills raw or polished transcripts into structured executive highlights & action items.',
    taskKind: 'synthesize',
    defaultPrompt:
      'Summarize the input into crisp executive highlights, key decisions, and numbered action items. Output clean Markdown with zero preamble.',
    builtIn: true
  },
  {
    id: 'distillation',
    label: 'Distillation (Manan / Manthan)',
    description: 'Deep synthesis extracting core insights, open questions, and structured takeaways.',
    taskKind: 'synthesize',
    defaultPrompt:
      'Perform deep structural distillation: extract core thesis, key arguments, tensions/risks, and next-step recommendations in clean Markdown.',
    builtIn: true
  },
  {
    id: 'offline_whisper',
    label: 'Offline Whisper (On-Device ONNX)',
    description: '100% air-gapped browser transcription via local ONNX Whisper weights (zero network).',
    taskKind: 'offline_whisper',
    builtIn: true
  }
];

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

function loadProcessStages(): ProcessStageDefinition[] {
  try {
    const raw = localStorage.getItem(CUSTOM_STAGES_STORAGE_KEY);
    if (!raw) return DEFAULT_PROCESS_STAGES;
    const custom = JSON.parse(raw) as ProcessStageDefinition[];
    if (!Array.isArray(custom)) return DEFAULT_PROCESS_STAGES;
    const builtInIds = new Set(DEFAULT_PROCESS_STAGES.map((s) => s.id));
    return [...DEFAULT_PROCESS_STAGES, ...custom.filter((c) => c && c.id && !builtInIds.has(c.id))];
  } catch {
    return DEFAULT_PROCESS_STAGES;
  }
}

/**
 * Bridges VaultManager's live Kosh catalog (fetched from yantra-kosh/catalog.json)
 * into the runtime KoshCatalog adapter schema without any hardcoded models.
 */
async function buildLiveKoshRuntimeCatalog(vault: VaultManager): Promise<KoshCatalog> {
  const globalCat = await vault.fetchGlobalCatalog(false);
  const providers: KoshProviderSpec[] = [];

  for (const lab of globalCat.labs || []) {
    const ep = vault.getProviderEndpointConfig(lab.id);
    const defaultWireProtocol =
      lab.protocol === 'local'
        ? 'local_onnx'
        : lab.protocol === 'sarvam'
        ? 'multipart_stt'
        : lab.protocol === 'google-gemini'
        ? 'gemini_generate'
        : 'openai_chat';

    const models: KoshModelSpec[] = (lab.models || [])
      .filter((m) => m.enabled)
      .map((m) => {
        const idLow = m.id.toLowerCase();
        const caps = new Set<RuntimeModelCapability>();
        for (const c of m.capabilities || []) {
          if (c === 'transcription') caps.add('stt');
          if (c === 'audio') caps.add('multimodal_audio');
          if (c === 'chat' || c === 'reasoning') {
            caps.add('text');
            caps.add('polish');
          }
          if (c === 'translation') caps.add('translate');
          if (c === 'offline') caps.add('offline');
        }
        if (lab.protocol === 'local') {
          caps.add('stt');
          caps.add('offline');
        }

        let wireProtocol = defaultWireProtocol;
        let endpointPath: string | undefined;
        let requestDefaults: Record<string, unknown> | undefined;
        let chunking: { chunkSec: number; overlapSec: number; concurrency: number } | undefined;

        if (idLow.includes('transcribe')) {
          wireProtocol = 'gemini_interactions';
          caps.add('stt');
          caps.add('diarize');
          requestDefaults = {
            mode: { type: 'verbatim', timestamp_granularities: ['word'] },
            diarizationField: 'diarization_mode',
            diarizationValue: 'speaker'
          };
        } else if (lab.protocol === 'sarvam') {
          if (idLow.includes('dictate')) {
            wireProtocol = 'multipart_stt';
            endpointPath = '/v2/dictate';
            caps.add('stt');
            caps.add('polish_dual_output');
            chunking = { chunkSec: 25, overlapSec: 1.5, concurrency: 3 };
            requestDefaults = { mode: 'codemix', languageFallback: 'auto' };
          } else if (idLow.includes('saaras') || idLow.includes('saarika') || caps.has('stt')) {
            wireProtocol = 'multipart_stt';
            endpointPath = '/speech-to-text';
            caps.add('stt');
            caps.add('diarize');
            chunking = { chunkSec: 25, overlapSec: 1.5, concurrency: 3 };
            requestDefaults = {
              mode: 'codemix',
              languageFallback: 'unknown',
              diarizationField: 'with_diarization'
            };
          } else {
            wireProtocol = 'openai_chat';
            endpointPath = '/v1/chat/completions';
            caps.add('text');
            caps.add('polish');
          }
        }

        return {
          id: m.id,
          label: m.label,
          providerId: lab.id,
          wireProtocol,
          endpointPath,
          capabilities: Array.from(caps),
          chunking,
          requestDefaults
        };
      });

    providers.push({
      id: lab.id,
      label: lab.name,
      baseUrl: ep?.baseUrl || lab.baseUrl || '',
      authHeader: ep?.authHeader || '',
      authPrefix: ep?.authPrefix || '',
      defaultWireProtocol,
      filesApi:
        lab.protocol === 'google-gemini'
          ? { enabled: true, inlineMaxBytes: 12582912, chunkBytes: 8388608 }
          : undefined,
      timeoutMs: lab.id.includes('openrouter') ? 25000 : undefined,
      models
    });
  }

  return {
    version: globalCat.version || '2.0.0',
    updatedAt: globalCat.updatedAt,
    providers
  };
}

function isModelEligibleForStage(m: RegistryModel, kind: ProcessTaskKind): boolean {
  const caps = m.capabilities as string[];
  if (kind === 'offline_whisper') {
    return m.protocol === 'local' || caps.includes('offline');
  }
  if (kind === 'transcribe') {
    return m.protocol !== 'local' && (caps.includes('transcription') || caps.includes('audio'));
  }
  if (kind === 'translate') {
    return (
      m.protocol !== 'local' &&
      (caps.includes('translation') || caps.includes('chat') || caps.includes('reasoning'))
    );
  }
  return m.protocol !== 'local' && (caps.includes('chat') || caps.includes('reasoning'));
}

function TraceTable({ trace }: { trace: TaskAttemptTrace[] }) {
  if (!trace || trace.length === 0) return null;
  return (
    <div style={{ overflowX: 'auto', marginTop: 6 }}>
      <table
        style={{
          width: '100%',
          borderCollapse: 'collapse',
          fontSize: 12,
          fontFamily: YANTRA_THEME.monoFont
        }}
      >
        <thead>
          <tr style={{ background: YANTRA_THEME.vibhuti, textAlign: 'left' }}>
            <th style={{ padding: '6px 8px' }}>Provider / Model</th>
            <th style={{ padding: '6px 8px' }}>Wire</th>
            <th style={{ padding: '6px 8px' }}>Reason</th>
            <th style={{ padding: '6px 8px' }}>Outcome</th>
            <th style={{ padding: '6px 8px' }}>ms</th>
            <th style={{ padding: '6px 8px' }}>Detail</th>
          </tr>
        </thead>
        <tbody>
          {trace.map((row, idx) => (
            <tr key={idx} style={{ borderTop: `1px solid ${YANTRA_THEME.borderSubtle}` }}>
              <td style={{ padding: '6px 8px' }}>
                {row.providerId}/{row.modelId}
              </td>
              <td style={{ padding: '6px 8px' }}>{row.wireProtocol}</td>
              <td style={{ padding: '6px 8px' }}>{row.reason}</td>
              <td
                style={{
                  padding: '6px 8px',
                  fontWeight: 700,
                  color:
                    row.outcome === 'success'
                      ? YANTRA_THEME.sage
                      : row.outcome === 'error'
                      ? YANTRA_THEME.agniDark
                      : '#9A5B13'
                }}
              >
                {row.outcome}
              </td>
              <td style={{ padding: '6px 8px' }}>{row.durationMs}</td>
              <td style={{ padding: '6px 8px', color: YANTRA_THEME.rudraksha }}>
                {row.detail || '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type WorkbenchTab = 'registry' | 'vault' | 'process' | 'testlab';

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<WorkbenchTab>('registry');
  const [stateTick, setStateTick] = useState<number>(0);
  const bump = () => setStateTick((t) => t + 1);

  // Key Vault Modal state
  const [vaultModalOpen, setVaultModalOpen] = useState<boolean>(false);
  const [vaultModalReason, setVaultModalReason] = useState<string>('');

  // Extensible Process Stages (pre-seeded + user-defined on the fly)
  const [stages, setStages] = useState<ProcessStageDefinition[]>(() => loadProcessStages());
  const [newStageLabel, setNewStageLabel] = useState<string>('');
  const [newStageKind, setNewStageKind] = useState<ProcessTaskKind>('synthesize');
  const [newStagePrompt, setNewStagePrompt] = useState<string>('');
  const [processStatus, setProcessStatus] = useState<string>('');

  // Media Store state for Test Lab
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

  // Test Lab Execution state
  const [activeTestStageId, setActiveTestStageId] = useState<string>('transcription');
  const [testTextInput, setTestTextInput] = useState<string>('');
  const [testDualPolishedCache, setTestDualPolishedCache] = useState<string>('');
  const [usePrecomputed1Pass, setUsePrecomputed1Pass] = useState<boolean>(true);
  const [testLangCode, setTestLangCode] = useState<string>('auto');
  const [testDiarize, setTestDiarize] = useState<boolean>(false);
  const [testBusy, setTestBusy] = useState<boolean>(false);
  const [testProgress, setTestProgress] = useState<string>('');
  const [testOutput, setTestOutput] = useState<string>('');
  const [testMeta, setTestMeta] = useState<string>('');
  const [testTrace, setTestTrace] = useState<TaskAttemptTrace[]>([]);
  const [onnxCacheStatus, setOnnxCacheStatus] = useState<string>('');

  // Auto-discover cloud vault on Google/Microsoft sign-in
  useEffect(() => {
    const onAuthUpdated = () => {
      bump();
      const s = workbenchAuth.getSession();
      if (s && (s.provider === 'google' || s.provider === 'microsoft')) {
        void workbenchVault
          .syncWorkspacesWithCloud()
          .catch(() => {})
          .finally(() => {
            void workbenchVault.autoDiscoverAndRegisterCloudVault().finally(bump);
          });
      }
    };
    window.addEventListener('yantra:auth-updated', onAuthUpdated);
    if (workbenchAuth.getSession()) {
      onAuthUpdated();
    }
    return () => window.removeEventListener('yantra:auth-updated', onAuthUpdated);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(DESCRIPTORS_STORAGE_KEY, JSON.stringify(descriptors));
    } catch {
      // ignore
    }
  }, [descriptors]);

  useEffect(() => {
    try {
      const customOnly = stages.filter((s) => !s.builtIn);
      localStorage.setItem(CUSTOM_STAGES_STORAGE_KEY, JSON.stringify(customOnly));
    } catch {
      // ignore
    }
  }, [stages]);

  // Generic YantraTaskRunner wired directly to VaultManager (live Kosh + selected roster + Vault keys)
  const taskRunner = useMemo(
    () =>
      createYantraTaskRunner({
        getCatalog: () => buildLiveKoshRuntimeCatalog(workbenchVault),
        getProviderKey: (providerId) => workbenchVault.getProviderKey(providerId),
        isModelSelected: (modelId) => {
          const selected = workbenchVault.getSelectedModelIds();
          return selected.length === 0 ? true : selected.includes(modelId);
        },
        mediaStore
      }),
    [mediaStore, stateTick]
  );

  // Selected + Keyed runnable models from VaultManager (Tab 1 ∩ Tab 2)
  const runnableModels = useMemo(() => {
    void stateTick;
    return workbenchVault
      .listAllModels()
      .filter(
        (m) =>
          m.protocol === 'local' ||
          (workbenchVault.isVaultUnlocked() && workbenchVault.hasProviderKey(m.labId || m.provider))
      );
  }, [stateTick]);

  const stageAssignments = useMemo(() => {
    void stateTick;
    return workbenchVault.getStageAssignments();
  }, [stateTick]);

  const selectedMedia = descriptors.find((d) => d.id === selectedMediaId) || descriptors[0];
  const session = workbenchAuth.getSession();
  const vaultStatus = workbenchVault.getKeyVaultStatus();

  // --- Tab 3: Process Map Handlers ---
  function handleAssignStageModel(stageId: string, modelId: string) {
    const next = { ...workbenchVault.getStageAssignments() };
    if (!modelId) {
      delete next[stageId];
    } else {
      const model = runnableModels.find((m) => m.id === modelId);
      next[stageId] = {
        labId: model?.labId || model?.provider || '',
        modelId
      };
    }
    workbenchVault.setStageAssignments(next);
    bump();
    setProcessStatus(`Updated process mapping for "${stageId}".`);
  }

  function handleAddProcessStage() {
    const label = newStageLabel.trim();
    if (!label) return;
    const slug = label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '');
    const id = slug || `stage_${Date.now()}`;
    if (stages.some((s) => s.id === id)) {
      setProcessStatus(`Process stage "${id}" already exists.`);
      return;
    }
    const created: ProcessStageDefinition = {
      id,
      label,
      description:
        newStageKind === 'synthesize'
          ? newStagePrompt.trim() || 'Custom LLM synthesis stage'
          : `Custom ${newStageKind} process stage`,
      taskKind: newStageKind,
      defaultPrompt: newStagePrompt.trim() || undefined,
      builtIn: false
    };
    setStages((prev) => [...prev, created]);
    setNewStageLabel('');
    setNewStagePrompt('');
    setProcessStatus(`Added process stage "${label}" (${id}) — zero code changes required.`);
  }

  function handleRemoveCustomStage(stageId: string) {
    setStages((prev) => prev.filter((s) => s.id !== stageId));
    const next = { ...workbenchVault.getStageAssignments() };
    delete next[stageId];
    workbenchVault.setStageAssignments(next);
    bump();
  }

  // --- Tab 4: Media Ingress & Execution ---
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
        const stamp = new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit'
        });
        const desc = await mediaStore.ingestAudio(rawBlob, {
          title: `LabClip_${stamp}`,
          normalizeToWav: normalizeOnIngress
        });
        setDescriptors((prev) => [desc, ...prev]);
        setSelectedMediaId(desc.id);
        setPlaybackUrl('');
        setMediaLog(
          `Ingested "${desc.title}" (${desc.mimeType}, ${(desc.sizeBytes / 1024).toFixed(1)} KB)`
        );
      };

      mediaRecorderRef.current = rec;
      rec.start();
      setIsRecording(true);
      setMediaLog('Recording live...');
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
    try {
      const desc = await mediaStore.ingestAudio(file, {
        title: file.name,
        normalizeToWav: normalizeOnIngress
      });
      setDescriptors((prev) => [desc, ...prev]);
      setSelectedMediaId(desc.id);
      setPlaybackUrl('');
      setMediaLog(
        `Imported "${desc.title}" (${desc.mimeType}, ${(desc.sizeBytes / 1024).toFixed(1)} KB)`
      );
    } catch (err) {
      setMediaLog(`Import error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function handleListen() {
    if (!selectedMedia) return;
    try {
      const { url, sourceTier } = await mediaStore.resolvePlaybackUrl(selectedMedia);
      setPlaybackUrl(url);
      setPlaybackTier(sourceTier);
    } catch (err) {
      setMediaLog(`Playback error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function handleRunProcessStage(stage: ProcessStageDefinition) {
    if (testBusy) return;
    const mappedModelId = stageAssignments[stage.id]?.modelId || undefined;
    setTestBusy(true);
    setTestProgress(`Executing "${stage.label}" via YantraTaskRunner...`);
    setTestTrace([]);
    setTestMeta('');

    try {
      if (stage.taskKind === 'transcribe' || stage.taskKind === 'offline_whisper') {
        if (!selectedMedia) {
          throw new Error('Record or import an audio clip first.');
        }
        const isOffline = stage.taskKind === 'offline_whisper';
        const res = await taskRunner.transcribe({
          media: selectedMedia,
          preferredModelId: mappedModelId,
          languageHint: testLangCode,
          diarize: testDiarize,
          offlineMode: isOffline,
          onProgress: setTestProgress
        });
        setTestOutput(res.data.rawText);
        setTestDualPolishedCache(res.data.polishedText || '');
        setTestTextInput(res.data.polishedText || res.data.rawText);
        setTestMeta(
          `${stage.label} → ${res.displayLabel} [${res.wireProtocol}]${
            res.data.polishedText ? ' · 1-Pass Dual Output Ready' : ''
          }`
        );
        setTestTrace(res.trace);
        setTestProgress('Completed.');
      } else if (stage.taskKind === 'polish') {
        if (!testTextInput.trim() && !(usePrecomputed1Pass && testDualPolishedCache)) {
          throw new Error('Provide raw text (or run Transcription first).');
        }
        const res = await taskRunner.polish({
          rawText: testTextInput,
          precomputedPolishedText: usePrecomputed1Pass ? testDualPolishedCache : undefined,
          preferredModelId: mappedModelId,
          style: 'rambler'
        });
        setTestOutput(res.data.polishedText);
        setTestTextInput(res.data.polishedText);
        setTestMeta(
          `${stage.label} → ${res.displayLabel} · ${
            res.data.skippedSecondPass ? '0 extra tokens (1-pass)' : `wire=${res.wireProtocol}`
          }`
        );
        setTestTrace(res.trace);
        setTestProgress('Completed.');
      } else if (stage.taskKind === 'translate') {
        if (!testTextInput.trim()) {
          throw new Error('Provide text to translate.');
        }
        const langSpec =
          TARGET_LANGUAGES.find((l) => l.code === testLangCode) || TARGET_LANGUAGES[1];
        const res = await taskRunner.translate({
          text: testTextInput,
          targetLangCode: langSpec.code,
          targetLangLabel: langSpec.label,
          targetScriptName: langSpec.script,
          preferredModelId: mappedModelId
        });
        setTestOutput(res.data.translatedText);
        setTestMeta(
          `${stage.label} → ${res.displayLabel} · Script Verified: ${
            res.data.scriptVerified ? 'PASS' : 'WARN'
          }`
        );
        setTestTrace(res.trace);
        setTestProgress('Completed.');
      } else {
        if (!testTextInput.trim()) {
          throw new Error('Provide text to synthesize/summarize.');
        }
        const res = await taskRunner.synthesize({
          systemPrompt:
            stage.defaultPrompt ||
            `You are executing the "${stage.label}" process stage. Output clean, structured Markdown with zero preamble.`,
          userContent: testTextInput,
          preferredModelId: mappedModelId
        });
        setTestOutput(res.data.markdownText);
        setTestMeta(`${stage.label} → ${res.displayLabel} [${res.wireProtocol}]`);
        setTestTrace(res.trace);
        setTestProgress('Completed.');
      }
    } catch (err) {
      setTestProgress(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setTestBusy(false);
    }
  }

  const btnStyle: React.CSSProperties = {
    padding: '8px 12px',
    borderRadius: 8,
    border: `1px solid ${YANTRA_THEME.borderStrong}`,
    background: YANTRA_THEME.shweta,
    color: YANTRA_THEME.masi,
    fontFamily: YANTRA_THEME.serifFont,
    fontSize: 13.5,
    fontWeight: 600,
    cursor: 'pointer'
  };

  const primaryBtnStyle: React.CSSProperties = {
    ...btnStyle,
    background: `linear-gradient(180deg, ${YANTRA_THEME.kesari} 0%, ${YANTRA_THEME.agni} 100%)`,
    borderColor: YANTRA_THEME.agniDark,
    color: YANTRA_THEME.shweta
  };

  const inputStyle: React.CSSProperties = {
    padding: '8px 10px',
    borderRadius: 8,
    border: `1px solid ${YANTRA_THEME.borderStrong}`,
    background: YANTRA_THEME.shweta,
    color: YANTRA_THEME.masi,
    fontFamily: YANTRA_THEME.serifFont,
    fontSize: 14,
    width: '100%',
    boxSizing: 'border-box'
  };

  const activeTestStage =
    stages.find((s) => s.id === activeTestStageId) || stages[0];

  return (
    <div
      style={{
        maxWidth: 1020,
        margin: '0 auto',
        padding: '16px 14px 56px',
        display: 'grid',
        gap: 16,
        fontFamily: YANTRA_THEME.serifFont,
        color: YANTRA_THEME.masi
      }}
    >
      {/* Top Yantra SDK Workbench Header */}
      <header
        style={{
          background: YANTRA_THEME.masi,
          color: YANTRA_THEME.shweta,
          borderRadius: 12,
          padding: '14px 16px',
          display: 'grid',
          gap: 12
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 10
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
            <YantraSealMark size={34} />
            <div>
              <div
                style={{
                  fontFamily: YANTRA_THEME.monoFont,
                  fontSize: 10,
                  letterSpacing: '0.12em',
                  color: YANTRA_THEME.chandan
                }}
              >
                PROJECT YANTRA · GENERIC SDK VERIFICATION HARNESS
              </div>
              <h1 style={{ margin: 0, fontSize: 21, fontWeight: 700 }}>
                Yantra SDK Workbench
              </h1>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <span
              style={{
                fontFamily: YANTRA_THEME.monoFont,
                fontSize: 11,
                padding: '4px 9px',
                borderRadius: 6,
                background: vaultStatus === 'unlocked' ? '#1D6B42' : '#353940',
                color: '#FFFFFF'
              }}
            >
              VAULT: {vaultStatus.toUpperCase()} · {runnableModels.length} RUNNABLE MODELS
            </span>

            <button
              type="button"
              style={primaryBtnStyle}
              onClick={() => {
                setVaultModalReason('Unlock, create, or manage your Ecosystem Key Vault.');
                setVaultModalOpen(true);
              }}
            >
              {vaultStatus === 'unlocked' ? 'Manage Key Vault' : 'Unlock Key Vault'}
            </button>
          </div>
        </div>

        {/* 4-Tab Navigation mirroring Saar's Keys Architecture */}
        <nav style={{ display: 'flex', gap: 6, flexWrap: 'wrap', borderTop: '1px solid #353940', paddingTop: 10 }}>
          {(
            [
              { id: 'registry', label: '1. Model Registry (Kosh)' },
              { id: 'vault', label: '2. Key Vault & API Keys' },
              { id: 'process', label: '3. Process Map (Extensible)' },
              { id: 'testlab', label: '4. Live Contract Test Lab' }
            ] as Array<{ id: WorkbenchTab; label: string }>
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                style={{
                  padding: '8px 14px',
                  borderRadius: 8,
                  border: active ? `1px solid ${YANTRA_THEME.kesari}` : '1px solid #484D54',
                  background: active ? YANTRA_THEME.agni : '#2C3035',
                  color: '#FFFFFF',
                  fontFamily: YANTRA_THEME.serifFont,
                  fontSize: 14,
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Account Sign-In Gate (only shown when signed out) */}
      {!session && (
        <AuthGatePanel
          auth={workbenchAuth}
          appTitle="Yantra SDK Workbench"
          subtitle="Sign in with Google or Microsoft to connect your cloud Key Vault and live Kosh roster."
          onAuthenticated={bump}
        />
      )}

      {/* TAB 1: Live Yantra Kosh Model Registry (SDK Component) */}
      {activeTab === 'registry' && (
        <ModelRegistryPanel
          vaultManager={workbenchVault}
          allowCustomModels={false}
          onRegistryChange={bump}
        />
      )}

      {/* TAB 2: Ecosystem Key Vault & Masked BYOK Keys (SDK Component) */}
      {activeTab === 'vault' && (
        <VaultPanel
          auth={workbenchAuth}
          vaultManager={workbenchVault}
          onVaultStateChange={bump}
          onOpenKeyVaultModal={(reason) => {
            setVaultModalReason(reason || '');
            setVaultModalOpen(true);
          }}
        />
      )}

      {/* TAB 3: Extensible Generic Process Map (Pre-seeded + Add on the fly) */}
      {activeTab === 'process' && (
        <section
          style={{
            padding: 18,
            borderRadius: 10,
            border: `1px solid ${YANTRA_THEME.border}`,
            borderTop: `3px solid ${YANTRA_THEME.agni}`,
            background: YANTRA_THEME.shweta,
            display: 'grid',
            gap: 14
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <div
                style={{
                  fontFamily: YANTRA_THEME.monoFont,
                  fontSize: 10,
                  letterSpacing: '0.1em',
                  color: YANTRA_THEME.rudraksha
                }}
              >
                GENERIC ORCHESTRATION · ZERO HARDCODED ROUTING
              </div>
              <h2 style={{ margin: 0, fontSize: 21, fontWeight: 700 }}>
                Process Map (Stage → Runnable Model)
              </h2>
              <div style={{ fontSize: 14, color: YANTRA_THEME.rudraksha }}>
                Only models toggled <strong>ON</strong> in Tab 1 with an active key in Tab 2 appear below. Add new process stages on the fly without code changes.
              </div>
            </div>
          </div>

          {processStatus && (
            <div
              style={{
                padding: '8px 12px',
                borderRadius: 7,
                background: YANTRA_THEME.vibhuti,
                border: `1px solid ${YANTRA_THEME.chandan}`,
                fontSize: 13.5
              }}
            >
              {processStatus}
            </div>
          )}

          {/* Pre-seeded & Custom Process Rows */}
          <div style={{ display: 'grid', gap: 10 }}>
            {stages.map((stage) => {
              const eligible = runnableModels.filter((m) =>
                isModelEligibleForStage(m, stage.taskKind)
              );
              const assignedId = stageAssignments[stage.id]?.modelId || '';

              return (
                <div
                  key={stage.id}
                  style={{
                    padding: '12px 14px',
                    borderRadius: 8,
                    border: `1px solid ${YANTRA_THEME.border}`,
                    background: YANTRA_THEME.vibhuti,
                    display: 'grid',
                    gap: 8
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'flex-start',
                      gap: 10,
                      flexWrap: 'wrap'
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 240 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: 16 }}>{stage.label}</strong>
                        <span
                          style={{
                            fontFamily: YANTRA_THEME.monoFont,
                            fontSize: 10,
                            padding: '2px 6px',
                            borderRadius: 5,
                            background: YANTRA_THEME.shweta,
                            border: `1px solid ${YANTRA_THEME.border}`
                          }}
                        >
                          {stage.id} · {stage.taskKind}
                        </span>
                      </div>
                      <div style={{ fontSize: 13.5, color: YANTRA_THEME.rudraksha, marginTop: 2 }}>
                        {stage.description}
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <select
                        style={{ ...inputStyle, minWidth: 250, width: 'auto' }}
                        value={assignedId}
                        onChange={(e) => handleAssignStageModel(stage.id, e.target.value)}
                      >
                        <option value="">
                          Auto ({eligible.length} eligible keyed model{eligible.length === 1 ? '' : 's'})
                        </option>
                        {eligible.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label} ({m.id})
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        style={primaryBtnStyle}
                        onClick={() => {
                          setActiveTestStageId(stage.id);
                          setActiveTab('testlab');
                        }}
                      >
                        Test Stage →
                      </button>

                      {!stage.builtIn && (
                        <button
                          type="button"
                          style={btnStyle}
                          onClick={() => handleRemoveCustomStage(stage.id)}
                          title="Remove custom stage"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Add New Process Stage on the fly (Zero code changes) */}
          <div
            style={{
              padding: 14,
              borderRadius: 8,
              border: `1px dashed ${YANTRA_THEME.borderStrong}`,
              background: YANTRA_THEME.vibhuti,
              display: 'grid',
              gap: 10
            }}
          >
            <strong style={{ fontSize: 15.5 }}>+ Add Custom Process Stage (No Code Change)</strong>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 8 }}>
              <input
                type="text"
                style={inputStyle}
                value={newStageLabel}
                onChange={(e) => setNewStageLabel(e.target.value)}
                placeholder="Stage name (e.g. Action Items Extractor)"
              />
              <select
                style={inputStyle}
                value={newStageKind}
                onChange={(e) => setNewStageKind(e.target.value as ProcessTaskKind)}
              >
                <option value="synthesize">LLM Synthesis / Prompt Stage</option>
                <option value="transcribe">Audio Transcription Stage</option>
                <option value="polish">Rambler / Text Polish Stage</option>
                <option value="translate">Script-Guarded Translation Stage</option>
                <option value="offline_whisper">Offline ONNX Whisper Stage</option>
              </select>
              <button type="button" style={primaryBtnStyle} onClick={handleAddProcessStage}>
                Add Process Stage
              </button>
            </div>
            {newStageKind === 'synthesize' && (
              <textarea
                style={{ ...inputStyle, minHeight: 60 }}
                value={newStagePrompt}
                onChange={(e) => setNewStagePrompt(e.target.value)}
                placeholder="System instruction for this custom stage (e.g. Extract owners, deadlines, and blockers in Markdown)..."
              />
            )}
          </div>
        </section>
      )}

      {/* TAB 4: Live Contract Test Lab (Executes any mapped Process Stage) */}
      {activeTab === 'testlab' && (
        <div style={{ display: 'grid', gap: 16 }}>
          {/* Audio Ingress & Hydration Bar */}
          <section
            style={{
              padding: 16,
              borderRadius: 10,
              border: `1px solid ${YANTRA_THEME.border}`,
              background: YANTRA_THEME.shweta,
              display: 'grid',
              gap: 10
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <h3 style={{ margin: 0, fontSize: 17 }}>Audio Fixture (For Transcription &amp; Offline Whisper)</h3>
              <label style={{ fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <input
                  type="checkbox"
                  checked={normalizeOnIngress}
                  onChange={(e) => setNormalizeOnIngress(e.target.checked)}
                />
                Normalize to 16 kHz WAV on ingress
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
                ▶ Listen
              </button>

              <button
                type="button"
                style={btnStyle}
                onClick={() => {
                  setOnnxCacheStatus('Caching Xenova/whisper-base...');
                  void preloadLocalOnnxModel('Xenova/whisper-base', setOnnxCacheStatus)
                    .then(setOnnxCacheStatus)
                    .catch((e) =>
                      setOnnxCacheStatus(`Error: ${e instanceof Error ? e.message : String(e)}`)
                    );
                }}
              >
                Preload Offline Whisper
              </button>

              {playbackTier && (
                <span style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: 11 }}>
                  TIER: {playbackTier.toUpperCase()}
                </span>
              )}
            </div>

            <div style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: 11.5, color: YANTRA_THEME.rudraksha }}>
              {onnxCacheStatus || mediaLog}
            </div>

            {playbackUrl && (
              <audio controls autoPlay playsInline src={playbackUrl} style={{ width: '100%' }} />
            )}

            {descriptors.length > 0 && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {descriptors.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => {
                      setSelectedMediaId(d.id);
                      setPlaybackUrl('');
                    }}
                    style={{
                      ...btnStyle,
                      fontSize: 12.5,
                      background:
                        d.id === selectedMedia?.id ? YANTRA_THEME.vibhuti : YANTRA_THEME.shweta,
                      borderColor:
                        d.id === selectedMedia?.id ? YANTRA_THEME.agni : YANTRA_THEME.border
                    }}
                  >
                    {d.title} ({(d.sizeBytes / 1024).toFixed(0)} KB)
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* Process Stage Runner */}
          <section
            style={{
              padding: 18,
              borderRadius: 10,
              border: `1px solid ${YANTRA_THEME.border}`,
              borderTop: `3px solid ${YANTRA_THEME.agni}`,
              background: YANTRA_THEME.shweta,
              display: 'grid',
              gap: 12
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <h2 style={{ margin: 0, fontSize: 20 }}>Execute Mapped Process Stage</h2>
              {testMeta && (
                <span
                  style={{
                    fontFamily: YANTRA_THEME.monoFont,
                    fontSize: 11,
                    padding: '3px 8px',
                    borderRadius: 6,
                    background: YANTRA_THEME.vibhuti
                  }}
                >
                  {testMeta}
                </span>
              )}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 8 }}>
              <select
                style={inputStyle}
                value={activeTestStage.id}
                onChange={(e) => setActiveTestStageId(e.target.value)}
              >
                {stages.map((s) => {
                  const mapped = stageAssignments[s.id]?.modelId;
                  return (
                    <option key={s.id} value={s.id}>
                      {s.label} → {mapped || 'Auto'}
                    </option>
                  );
                })}
              </select>

              {(activeTestStage.taskKind === 'transcribe' ||
                activeTestStage.taskKind === 'offline_whisper' ||
                activeTestStage.taskKind === 'translate') && (
                <select
                  style={inputStyle}
                  value={testLangCode}
                  onChange={(e) => setTestLangCode(e.target.value)}
                >
                  {activeTestStage.taskKind !== 'translate' && (
                    <option value="auto">Auto / Hinglish</option>
                  )}
                  {TARGET_LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label} ({l.code})
                    </option>
                  ))}
                </select>
              )}

              {activeTestStage.taskKind === 'transcribe' && (
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13.5 }}>
                  <input
                    type="checkbox"
                    checked={testDiarize}
                    onChange={(e) => setTestDiarize(e.target.checked)}
                  />
                  Diarize (Samwad)
                </label>
              )}

              {activeTestStage.taskKind === 'polish' && (
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13.5 }}>
                  <input
                    type="checkbox"
                    checked={usePrecomputed1Pass}
                    onChange={(e) => setUsePrecomputed1Pass(e.target.checked)}
                  />
                  Use 1-pass dual output if available
                </label>
              )}

              <button
                type="button"
                style={primaryBtnStyle}
                disabled={testBusy}
                onClick={() => void handleRunProcessStage(activeTestStage)}
              >
                {testBusy ? 'Running...' : `Run ${activeTestStage.label}`}
              </button>
            </div>

            {activeTestStage.taskKind !== 'transcribe' &&
              activeTestStage.taskKind !== 'offline_whisper' && (
                <textarea
                  style={{ ...inputStyle, minHeight: 84 }}
                  value={testTextInput}
                  onChange={(e) => setTestTextInput(e.target.value)}
                  placeholder="Input text (auto-populated from Transcription output, or paste any text to test Ramble/Polish, Translation, Summarisation, or Distillation)..."
                />
              )}

            {testProgress && (
              <div style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: 12, color: YANTRA_THEME.rudraksha }}>
                {testProgress}
              </div>
            )}

            {testOutput && (
              <div style={{ display: 'grid', gap: 6 }}>
                <div style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: 11, fontWeight: 700 }}>
                  VERIFIED OUTPUT
                </div>
                <textarea style={{ ...inputStyle, minHeight: 110 }} readOnly value={testOutput} />
              </div>
            )}

            <TraceTable trace={testTrace} />
          </section>
        </div>
      )}

      {/* SDK Key Vault Unlock / Create / Scan Modal */}
      <KeyVaultUnlockModal
        isOpen={vaultModalOpen}
        auth={workbenchAuth}
        vaultManager={workbenchVault}
        reason={vaultModalReason}
        onClose={() => {
          setVaultModalOpen(false);
          bump();
        }}
        onUnlocked={() => {
          setVaultModalOpen(false);
          bump();
        }}
      />
    </div>
  );
};
