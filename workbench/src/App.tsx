import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CapabilityPlanOption,
  CapabilityPlanResult,
  CapabilityTaskKind,
  createYantraMediaStore,
  createYantraTaskRunner,
  MediaModality,
  preloadLocalOnnxModel,
  registerLocalOnnxLoader,
  RoutingGoal,
  TaskAttemptTrace,
  YantraMediaDescriptor
} from '@yantra-runtime';
import {
  AuthGatePanel as _AuthGatePanel,
  ByodStorage,
  KeyVaultUnlockModal as _KeyVaultUnlockModal,
  ModelRegistryPanel as _ModelRegistryPanel,
  ProviderWalletState,
  RegistryModel,
  VaultManager,
  VaultPanel as _VaultPanel,
  YANTRA_THEME,
  YantraAuth,
  YantraSealMark as _YantraSealMark
} from '@yantra-sdk';
import { Gate1PrimitivesPanel } from './panels/Gate1PrimitivesPanel';
import { AppScaffolderPanel } from './panels/AppScaffolderPanel';

const AuthGatePanel = _AuthGatePanel as unknown as React.FC<Record<string, unknown>>;
const ModelRegistryPanel = _ModelRegistryPanel as unknown as React.FC<Record<string, unknown>>;
const VaultPanel = _VaultPanel as unknown as React.FC<Record<string, unknown>>;
const KeyVaultUnlockModal = _KeyVaultUnlockModal as unknown as React.FC<Record<string, unknown>>;
const YantraSealMark = _YantraSealMark as unknown as React.FC<Record<string, unknown>>;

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
const workbenchVault = new VaultManager(workbenchAuth, workbenchStorage, undefined, 'yantra_workbench_cache');

const DESCRIPTORS_STORAGE_KEY = 'yantra_workbench_media_descriptors_v2';
const CUSTOM_STAGES_STORAGE_KEY = 'yantra_workbench_process_stages_v2';

export type ProcessContractKind =
  | 'ramble_audio'
  | 'smaran_audio'
  | 'transcribe'
  | 'polish'
  | 'translate'
  | 'synthesize'
  | 'analyze_media'
  | 'offline_whisper';

export interface ProcessStageDefinition {
  id: string;
  label: string;
  modality: MediaModality;
  contractKind: ProcessContractKind;
  description: string;
  defaultPrompt?: string;
  builtIn?: boolean;
}

const DEFAULT_PROCESS_STAGES: ProcessStageDefinition[] = [
  {
    id: 'ramble_capture',
    label: 'Ramble Capture (1-Pass Audio → Polished)',
    modality: 'audio',
    contractKind: 'ramble_audio',
    description:
      'Goal-driven CaaS Rambler: routes Audio → Clean Prose in 1 pass (native dual or multimodal) with 2-pass fallback.',
    builtIn: true
  },
  {
    id: 'smaran_direct',
    label: 'Direct Smaran (Audio → Summary, Skips Shruti)',
    modality: 'audio',
    contractKind: 'smaran_audio',
    description:
      'Goal-driven CaaS Smaran: summarizes audio directly (or reuses cached Shruti) without paying for verbatim STT unless requested.',
    defaultPrompt:
      'Summarize into crisp executive highlights, key decisions, and numbered action items. Output clean Markdown with zero preamble.',
    builtIn: true
  },
  {
    id: 'transcription',
    label: 'Transcription (Shruti)',
    modality: 'audio',
    contractKind: 'transcribe',
    description: 'Speech-to-text across Gemini Interactions, Sarvam Saaras/Dictate, or multimodal audio.',
    builtIn: true
  },
  {
    id: 'ramble_polish',
    label: 'Ramble / Polish',
    modality: 'text',
    contractKind: 'polish',
    description: 'Removes filler words & executes inline spoken edits (or 1-pass zero-token dual output).',
    builtIn: true
  },
  {
    id: 'offline_whisper',
    label: 'Offline Whisper (On-Device ONNX)',
    modality: 'audio',
    contractKind: 'offline_whisper',
    description: 'Air-gapped browser transcription via local ONNX Whisper weights (zero network).',
    builtIn: true
  },
  {
    id: 'translation',
    label: 'Translation (Script-Guarded)',
    modality: 'text',
    contractKind: 'translate',
    description: 'Multilingual translation with Unicode script verification & automatic retry/escalation.',
    builtIn: true
  },
  {
    id: 'summarisation',
    label: 'Summarisation (Smaran)',
    modality: 'text',
    contractKind: 'synthesize',
    description: 'Distills raw or polished text into structured executive highlights & action items.',
    defaultPrompt:
      'Summarize the input into crisp executive highlights, key decisions, and numbered action items. Output clean Markdown with zero preamble.',
    builtIn: true
  },
  {
    id: 'distillation',
    label: 'Distillation (Manan / Manthan)',
    modality: 'text',
    contractKind: 'synthesize',
    description: 'Deep synthesis extracting core thesis, open questions, and structured takeaways.',
    defaultPrompt:
      'Perform deep structural distillation: extract core thesis, key arguments, tensions/risks, and next-step recommendations in clean Markdown.',
    builtIn: true
  },
  {
    id: 'document_extraction',
    label: 'Document Extraction & Synthesis',
    modality: 'document',
    contractKind: 'analyze_media',
    description: 'Extracts structured facts, tables, and summaries from PDF, Markdown, CSV, or text files.',
    defaultPrompt:
      'Analyze this document thoroughly. Extract key facts, structured sections, and an executive summary in clean Markdown.',
    builtIn: true
  },
  {
    id: 'image_understanding',
    label: 'Image Vision Analysis',
    modality: 'image',
    contractKind: 'analyze_media',
    description: 'Inspects screenshots, diagrams, whiteboards, or photos using multimodal vision models.',
    defaultPrompt:
      'Describe and analyze this image in detail, extracting all visible text, structure, and key insights in clean Markdown.',
    builtIn: true
  },
  {
    id: 'video_analysis',
    label: 'Video Summary & Breakdown',
    modality: 'video',
    contractKind: 'analyze_media',
    description: 'Uploads video clips via resumable Files API for multimodal timeline summary & Q&A.',
    defaultPrompt:
      'Watch and listen to this video. Provide a chronological breakdown, key spoken points, and visual takeaways in clean Markdown.',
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

function isModelEligibleForStage(m: RegistryModel, stage: ProcessStageDefinition): boolean {
  const caps = m.capabilities as string[];
  if (stage.contractKind === 'offline_whisper') {
    return m.protocol === 'local';
  }
  if (m.protocol === 'local') return false;

  if (
    stage.contractKind === 'transcribe' ||
    stage.contractKind === 'ramble_audio' ||
    stage.contractKind === 'smaran_audio'
  ) {
    return caps.includes('transcription') || caps.includes('audio');
  }
  if (stage.contractKind === 'translate') {
    return caps.includes('translation') || caps.includes('chat') || caps.includes('reasoning');
  }
  if (stage.modality === 'image' || stage.modality === 'video') {
    return caps.includes('vision') || caps.includes('chat') || caps.includes('reasoning');
  }
  return caps.includes('chat') || caps.includes('reasoning') || caps.includes('vision');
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
            <th style={{ padding: '6px 8px' }}>Tokens (in/out)</th>
            <th style={{ padding: '6px 8px' }}>Cost</th>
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
              <td style={{ padding: '6px 8px' }}>
                {row.usageTokens
                  ? `${row.usageTokens.inputTokens}/${row.usageTokens.outputTokens}`
                  : '—'}
              </td>
              <td style={{ padding: '6px 8px' }}>
                {typeof row.actualCostUsd === 'number'
                  ? `$${row.actualCostUsd.toFixed(5)}`
                  : '—'}
              </td>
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

type WorkbenchTab = 'registry' | 'vault' | 'process' | 'testlab' | 'gate1' | 'scaffolder';

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<WorkbenchTab>('registry');
  const [stateTick, setStateTick] = useState<number>(0);
  const bump = () => setStateTick((t) => t + 1);

  // Key Vault Modal state
  const [vaultModalOpen, setVaultModalOpen] = useState<boolean>(false);
  const [vaultModalReason, setVaultModalReason] = useState<string>('');
  const [walletPopoverOpen, setWalletPopoverOpen] = useState<boolean>(false);
  const [isRefreshingWallet, setIsRefreshingWallet] = useState<boolean>(false);

  // Tab 3: Extensible Multimodal Process Stages
  const [stages, setStages] = useState<ProcessStageDefinition[]>(() => loadProcessStages());
  const [modalityFilter, setModalityFilter] = useState<'all' | MediaModality>('all');
  const [newStageLabel, setNewStageLabel] = useState<string>('');
  const [newStageModality, setNewStageModality] = useState<MediaModality>('text');
  const [newStageContract, setNewStageContract] = useState<ProcessContractKind>('synthesize');
  const [newStagePrompt, setNewStagePrompt] = useState<string>('');
  const [processStatus, setProcessStatus] = useState<string>('');

  // Media Store state (Audio, Document, Image, Video fixtures)
  const mediaStore = useMemo(() => createYantraMediaStore(), []);
  const [descriptors, setDescriptors] = useState<YantraMediaDescriptor[]>(() =>
    loadSavedDescriptors()
  );
  const [selectedAssetByModality, setSelectedAssetByModality] = useState<
    Partial<Record<MediaModality, string>>
  >(() => {
    const initial = loadSavedDescriptors();
    const map: Partial<Record<MediaModality, string>> = {};
    for (const d of initial) {
      const mod = d.modality || 'audio';
      if (!map[mod]) map[mod] = d.id;
    }
    return map;
  });
  const [normalizeOnIngress, setNormalizeOnIngress] = useState<boolean>(true);
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [assetLog, setAssetLog] = useState<string>('Ready.');
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [previewTier, setPreviewTier] = useState<string>('');
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);

  // Tab 4: Polymorphic Test Lab Execution state + Block 1 CaaS Goal Planner
  const [activeTestStageId, setActiveTestStageId] = useState<string>('ramble_capture');
  const [routingGoal, setRoutingGoal] = useState<RoutingGoal>('cheapest');
  const [rambleIncludeRaw, setRambleIncludeRaw] = useState<boolean>(false);
  const [smaranIncludeShruti, setSmaranIncludeShruti] = useState<boolean>(false);
  const [smaranUseCachedShruti, setSmaranUseCachedShruti] = useState<boolean>(true);
  const [planResult, setPlanResult] = useState<CapabilityPlanResult | null>(null);
  const [selectedPlanOverrideId, setSelectedPlanOverrideId] = useState<string>('');
  const [testTextInput, setTestTextInput] = useState<string>('');
  const [testCustomPrompt, setTestCustomPrompt] = useState<string>('');
  const [testDualPolishedCache, setTestDualPolishedCache] = useState<string>('');
  const [testSecondaryOutput, setTestSecondaryOutput] = useState<string>('');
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
    const onWalletUpdated = () => bump();
    window.addEventListener('yantra:auth-updated', onAuthUpdated);
    window.addEventListener('yantra:wallet-updated', onWalletUpdated);
    if (workbenchAuth.getSession()) {
      onAuthUpdated();
    }
    return () => {
      window.removeEventListener('yantra:auth-updated', onAuthUpdated);
      window.removeEventListener('yantra:wallet-updated', onWalletUpdated);
    };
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

  // Generic YantraTaskRunner bound directly to VaultManager (zero hardcoded catalog or keys)
  const taskRunner = useMemo(
    () =>
      createYantraTaskRunner({
        vaultManager: workbenchVault,
        mediaStore,
        appId: 'yantra-workbench'
      }),
    [mediaStore]
  );

  // Strict intersection: (Toggled ON in Tab 1) ∩ (Keyed in Tab 2, or Local ONNX)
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

  const session = workbenchAuth.getSession();
  const vaultStatus = workbenchVault.getKeyVaultStatus();
  const walletSummary = useMemo(() => {
    void stateTick;
    return workbenchVault.getWalletSummary();
  }, [stateTick]);

  const providerWallets = useMemo(() => {
    void stateTick;
    return workbenchVault.getProviderWallets();
  }, [stateTick]);

  const recentLedger = useMemo(() => {
    void stateTick;
    return workbenchVault.listWalletLedger(6);
  }, [stateTick]);

  const keyedProviderIds = useMemo(() => {
    void stateTick;
    if (vaultStatus !== 'unlocked') return [];
    return Array.from(
      new Set([...workbenchVault.getConfiguredLabIds(), ...Object.keys(providerWallets)])
    );
  }, [stateTick, vaultStatus, providerWallets]);

  function formatProviderTitle(labId: string, w?: ProviderWalletState): string {
    const low = labId.toLowerCase();
    if (low.includes('openrouter')) return 'OpenRouter';
    if (low.includes('sarvam')) return 'Sarvam AI';
    if (low.includes('google') || low.includes('gemini')) return 'Google Gemini';
    if (low.includes('anthropic')) return 'Anthropic';
    if (low.includes('openai')) return 'OpenAI';
    if (low.includes('subq')) return 'SubQ';
    const raw = (w?.label || labId || '').trim();
    return !raw || /^sk-or-/i.test(raw) ? labId : raw;
  }

  function formatProviderPeek(w?: ProviderWalletState): { primary: string; secondary: string } {
    if (!w) return { primary: 'Spend tracking', secondary: 'Set balance in Tab 2' };
    if (w.exhausted) return { primary: '⚠ 0.00 (402)', secondary: 'Top up required' };
    if (w.mode === 'live_api') {
      const capTag = w.limitReset ? ` (${w.limitReset})` : '';
      const primary =
        typeof w.remainingUsd === 'number'
          ? `$${w.remainingUsd.toFixed(4)} left${capTag}`
          : w.isFreeTier
          ? 'Free Tier'
          : 'Pay-as-you-go';
      const today =
        typeof w.spentTodayUsd === 'number' ? ` · $${w.spentTodayUsd.toFixed(4)} today` : '';
      return { primary, secondary: `$${w.spentTotalUsd.toFixed(4)} total${today}` };
    }
    if (w.mode === 'self_tracked' && typeof w.remainingInCurrency === 'number') {
      const pol = w.resetPolicy === 'monthly_reset' ? ' · Monthly' : '';
      if (w.currency === 'CREDITS') {
        return {
          primary: `${w.remainingInCurrency.toLocaleString()} credits left`,
          secondary: `$${w.spentTotalUsd.toFixed(4)} spent${pol}`
        };
      }
      if (w.currency === 'MINUTES') {
        return {
          primary: `${w.remainingInCurrency.toFixed(1)} min left`,
          secondary: `$${w.spentTotalUsd.toFixed(4)} spent${pol}`
        };
      }
      const sym = w.currency === 'INR' ? '₹' : '$';
      const spent =
        w.currency === 'INR'
          ? `₹${(w.spentTotalUsd * 85).toFixed(2)} spent`
          : `$${w.spentTotalUsd.toFixed(4)} spent`;
      return {
        primary: `${sym}${w.remainingInCurrency.toFixed(w.currency === 'INR' ? 2 : 4)} left`,
        secondary: `${spent}${pol}`
      };
    }
    return {
      primary: `$${w.spentTotalUsd.toFixed(5)} spent`,
      secondary: `~₹${(w.spentTotalUsd * 85).toFixed(2)} · no balance cap`
    };
  }

  const activeTestStage =
    stages.find((s) => s.id === activeTestStageId) || stages[0];

  useEffect(() => {
    setTestCustomPrompt(activeTestStage.defaultPrompt || '');
    setPreviewUrl('');
    setPreviewTier('');
    if (activeTestStage.contractKind === 'translate' && testLangCode === 'auto') {
      setTestLangCode('hi-IN');
    }
  }, [activeTestStage.id]);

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
      modality: newStageModality,
      contractKind: newStageContract,
      description:
        newStagePrompt.trim() ||
        `Custom ${newStageModality} stage (${newStageContract})`,
      defaultPrompt: newStagePrompt.trim() || undefined,
      builtIn: false
    };
    setStages((prev) => [...prev, created]);
    setNewStageLabel('');
    setNewStagePrompt('');
    setProcessStatus(`Added "${label}" (${newStageModality} · ${newStageContract}) — zero code changes required.`);
  }

  function handleRemoveCustomStage(stageId: string) {
    setStages((prev) => prev.filter((s) => s.id !== stageId));
    const next = { ...workbenchVault.getStageAssignments() };
    delete next[stageId];
    workbenchVault.setStageAssignments(next);
    bump();
  }

  // --- Tab 4: Polymorphic Media Fixture Handlers ---
  const currentModalityAssets = descriptors.filter(
    (d) => (d.modality || 'audio') === activeTestStage.modality
  );
  const selectedAsset =
    currentModalityAssets.find((d) => d.id === selectedAssetByModality[activeTestStage.modality]) ||
    currentModalityAssets[0];

  function stageToCapabilityTask(kind: ProcessContractKind): CapabilityTaskKind {
    if (kind === 'ramble_audio') return 'ramble';
    if (kind === 'smaran_audio') return 'smaran';
    if (kind === 'offline_whisper') return 'transcribe';
    return kind;
  }

  function cacheTranscriptOnAsset(assetId: string, transcriptText: string) {
    if (!assetId || !transcriptText.trim()) return;
    setDescriptors((prev) =>
      prev.map((d) => (d.id === assetId ? { ...d, cachedTranscript: transcriptText.trim() } : d))
    );
  }

  // Live Pre-Flight CaaS Plan Estimator whenever stage, goal, roster, or input changes
  useEffect(() => {
    if (activeTab !== 'testlab' || !session) return;
    let cancelled = false;
    const mappedModelId = stageAssignments[activeTestStage.id]?.modelId || undefined;
    const cachedText =
      activeTestStage.contractKind === 'smaran_audio' && smaranUseCachedShruti
        ? selectedAsset?.cachedTranscript || ''
        : '';

    void taskRunner
      .planCapability({
        task: stageToCapabilityTask(activeTestStage.contractKind),
        goal: routingGoal,
        media: activeTestStage.modality !== 'text' ? selectedAsset : undefined,
        text: activeTestStage.modality === 'text' ? testTextInput : undefined,
        cachedTranscript: cachedText || undefined,
        includeRawTranscript:
          activeTestStage.contractKind === 'ramble_audio'
            ? rambleIncludeRaw
            : activeTestStage.contractKind === 'smaran_audio'
            ? smaranIncludeShruti
            : undefined,
        targetLangCode: testLangCode,
        diarize: testDiarize,
        offlineMode: activeTestStage.contractKind === 'offline_whisper',
        preferredModelId: mappedModelId
      })
      .then((res) => {
        if (!cancelled) {
          setPlanResult(res);
          setSelectedPlanOverrideId('');
        }
      })
      .catch(() => {
        if (!cancelled) setPlanResult(null);
      });

    return () => {
      cancelled = true;
    };
  }, [
    activeTab,
    session,
    stateTick,
    activeTestStage.id,
    routingGoal,
    selectedAsset?.id,
    selectedAsset?.cachedTranscript,
    testTextInput,
    rambleIncludeRaw,
    smaranIncludeShruti,
    smaranUseCachedShruti,
    testLangCode,
    testDiarize
  ]);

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
          title: `AudioClip_${stamp}`,
          normalizeToWav: normalizeOnIngress
        });
        const tagged: YantraMediaDescriptor = { ...desc, modality: 'audio' };
        setDescriptors((prev) => [tagged, ...prev]);
        setSelectedAssetByModality((prev) => ({ ...prev, audio: tagged.id }));
        setPreviewUrl('');
        setAssetLog(
          `Ingested "${tagged.title}" (${tagged.mimeType}, ${(tagged.sizeBytes / 1024).toFixed(1)} KB)`
        );
      };

      mediaRecorderRef.current = rec;
      rec.start();
      setIsRecording(true);
      setAssetLog('Recording live audio...');
    } catch (err) {
      setAssetLog(`Mic error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  function stopRecording() {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  }

  async function handleAssetImport(
    e: React.ChangeEvent<HTMLInputElement>,
    modality: MediaModality
  ) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const desc =
        modality === 'audio'
          ? {
              ...(await mediaStore.ingestAudio(file, {
                title: file.name,
                normalizeToWav: normalizeOnIngress
              })),
              modality: 'audio' as MediaModality
            }
          : await mediaStore.ingestAsset(file, {
              title: file.name,
              modality
            });

      setDescriptors((prev) => [desc, ...prev]);
      setSelectedAssetByModality((prev) => ({ ...prev, [modality]: desc.id }));
      setPreviewUrl('');
      setAssetLog(
        `Ingested ${modality} "${desc.title}" (${desc.mimeType}, ${(desc.sizeBytes / 1024).toFixed(1)} KB)`
      );
    } catch (err) {
      setAssetLog(`Import error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function handlePreviewAsset() {
    if (!selectedAsset) return;
    try {
      const { blob, sourceTier } = await mediaStore.resolveBlob(selectedAsset);
      setPreviewUrl(URL.createObjectURL(blob));
      setPreviewTier(sourceTier);
    } catch (err) {
      setAssetLog(`Hydration error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  function formatCostBadge(est?: number | null, actual?: number): string {
    const parts: string[] = [];
    if (typeof est === 'number') parts.push(`Est $${est.toFixed(5)}`);
    if (typeof actual === 'number') parts.push(`Actual $${actual.toFixed(5)} (~₹${(actual * 85).toFixed(2)})`);
    return parts.length > 0 ? ` · ${parts.join(' / ')}` : '';
  }

  async function handleRunProcessStage(stage: ProcessStageDefinition) {
    if (testBusy) return;
    const mappedModelId = stageAssignments[stage.id]?.modelId || undefined;
    const chosenPlanId = selectedPlanOverrideId || planResult?.selectedPlanId || undefined;
    setTestBusy(true);
    setTestProgress(`Executing "${stage.label}" (${routingGoal}) via YantraTaskRunner...`);
    setTestTrace([]);
    setTestMeta('');
    setTestSecondaryOutput('');

    try {
      if (stage.contractKind === 'ramble_audio') {
        if (!selectedAsset) {
          throw new Error('Record or import an audio clip first.');
        }
        const res = await taskRunner.captureRamble({
          media: selectedAsset,
          mode: rambleIncludeRaw ? 'dual' : 'polished_only',
          goal: routingGoal,
          planId: chosenPlanId,
          style: 'rambler',
          languageHint: testLangCode,
          preferredModelId: mappedModelId,
          onProgress: setTestProgress
        });
        setTestOutput(res.data.polishedText);
        setTestSecondaryOutput(res.data.rawText || '');
        setTestTextInput(res.data.polishedText);
        if (res.data.rawText) {
          cacheTranscriptOnAsset(selectedAsset.id, res.data.rawText);
        }
        setTestMeta(
          `${stage.label} → ${res.displayLabel} [${res.data.strategy} · ${res.data.hopsExecuted} hop]${formatCostBadge(
            res.estimatedCostUsd,
            res.actualCostUsd
          )}`
        );
        setTestTrace(res.trace);
        setTestProgress('Completed.');
      } else if (stage.contractKind === 'smaran_audio') {
        if (!selectedAsset) {
          throw new Error('Record or import an audio clip first.');
        }
        const res = await taskRunner.runSmaran({
          media: selectedAsset,
          cachedTranscript: smaranUseCachedShruti ? selectedAsset.cachedTranscript : undefined,
          includeShruti: smaranIncludeShruti,
          systemPrompt: testCustomPrompt.trim() || stage.defaultPrompt,
          goal: routingGoal,
          planId: chosenPlanId,
          languageHint: testLangCode,
          preferredModelId: mappedModelId,
          onProgress: setTestProgress
        });
        setTestOutput(res.data.summaryMarkdown);
        setTestSecondaryOutput(res.data.shrutiText || '');
        if (res.data.shrutiText && !res.data.usedCachedTranscript) {
          cacheTranscriptOnAsset(selectedAsset.id, res.data.shrutiText);
        }
        setTestMeta(
          `${stage.label} → ${res.displayLabel} [${res.data.strategy} · ${
            res.data.usedCachedTranscript
              ? 'Reused Cached Shruti'
              : res.data.skippedShruti
              ? 'Skipped Shruti'
              : 'Shruti Included'
          }]${formatCostBadge(res.estimatedCostUsd, res.actualCostUsd)}`
        );
        setTestTrace(res.trace);
        setTestProgress('Completed.');
      } else if (stage.contractKind === 'transcribe' || stage.contractKind === 'offline_whisper') {
        if (!selectedAsset) {
          throw new Error('Record or import an audio clip first.');
        }
        const isOffline = stage.contractKind === 'offline_whisper';
        const res = await taskRunner.transcribe({
          media: selectedAsset,
          preferredModelId: mappedModelId,
          goal: routingGoal,
          languageHint: testLangCode,
          diarize: testDiarize,
          offlineMode: isOffline,
          onProgress: setTestProgress
        });
        setTestOutput(res.data.rawText);
        setTestDualPolishedCache(res.data.polishedText || '');
        cacheTranscriptOnAsset(selectedAsset.id, res.data.rawText);
        setTestTextInput(res.data.polishedText || res.data.rawText);
        setTestMeta(
          `${stage.label} → ${res.displayLabel} [${res.wireProtocol}]${
            res.data.polishedText ? ' · 1-Pass Dual Output Ready' : ''
          }`
        );
        setTestTrace(res.trace);
        setTestProgress('Completed.');
      } else if (stage.contractKind === 'polish') {
        if (!testTextInput.trim() && !(usePrecomputed1Pass && testDualPolishedCache)) {
          throw new Error('Provide raw text (or run Transcription first).');
        }
        const res = await taskRunner.polish({
          rawText: testTextInput,
          precomputedPolishedText: usePrecomputed1Pass ? testDualPolishedCache : undefined,
          preferredModelId: mappedModelId,
          goal: routingGoal,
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
      } else if (stage.contractKind === 'translate') {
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
          preferredModelId: mappedModelId,
          goal: routingGoal
        });
        setTestOutput(res.data.translatedText);
        setTestMeta(
          `${stage.label} → ${res.displayLabel} · Script Verified: ${
            res.data.scriptVerified ? 'PASS' : 'WARN'
          }`
        );
        setTestTrace(res.trace);
        setTestProgress('Completed.');
      } else if (stage.contractKind === 'analyze_media') {
        if (!selectedAsset || stage.modality === 'text') {
          throw new Error(`Import a ${stage.modality} file first.`);
        }
        const res = await taskRunner.analyzeMedia({
          media: selectedAsset,
          modality: stage.modality,
          systemPrompt:
            testCustomPrompt.trim() ||
            stage.defaultPrompt ||
            `Analyze this ${stage.modality} asset and return structured Markdown.`,
          preferredModelId: mappedModelId,
          goal: routingGoal,
          onProgress: setTestProgress
        });
        setTestOutput(res.data.markdownText);
        setTestTextInput(res.data.markdownText);
        setTestMeta(`${stage.label} → ${res.displayLabel} [${res.wireProtocol}]`);
        setTestTrace(res.trace);
        setTestProgress('Completed.');
      } else {
        if (!testTextInput.trim()) {
          throw new Error('Provide input text for synthesis.');
        }
        const res = await taskRunner.synthesize({
          systemPrompt:
            testCustomPrompt.trim() ||
            stage.defaultPrompt ||
            `You are executing the "${stage.label}" process stage. Output clean Markdown with zero preamble.`,
          userContent: testTextInput,
          preferredModelId: mappedModelId,
          goal: routingGoal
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
      bump();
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

  const visibleStages =
    modalityFilter === 'all'
      ? stages
      : stages.filter((s) => s.modality === modalityFilter);

  const acceptAttrForModality = (mod: MediaModality): string => {
    if (mod === 'audio') return 'audio/*';
    if (mod === 'document') return '.pdf,.txt,.md,.csv,.json,.xml,application/pdf,text/*';
    if (mod === 'image') return 'image/*';
    if (mod === 'video') return 'video/*';
    return '*/*';
  };

  return (
    <div
      onClick={() => walletPopoverOpen && setWalletPopoverOpen(false)}
      style={{
        maxWidth: 1040,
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
                PROJECT YANTRA · MULTIMODAL SDK VERIFICATION HARNESS
              </div>
              <h1 style={{ margin: 0, fontSize: 21, fontWeight: 700 }}>
                Yantra SDK Workbench
              </h1>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {session && (
              <span
                style={{
                  fontFamily: YANTRA_THEME.monoFont,
                  fontSize: 11,
                  padding: '4px 9px',
                  borderRadius: 6,
                  background: '#2C3035',
                  color: '#E8E2D5'
                }}
              >
                {session.email} ({session.provider})
              </span>
            )}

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
              VAULT: {vaultStatus.toUpperCase()} · {runnableModels.length} RUNNABLE
            </span>

            {vaultStatus === 'unlocked' && (
              <div style={{ position: 'relative' }} onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  onClick={() => setWalletPopoverOpen((v) => !v)}
                  title="Peek into per-provider balances, credits & recent runs"
                  style={{
                    fontFamily: YANTRA_THEME.monoFont,
                    fontSize: 11,
                    padding: '4px 9px',
                    borderRadius: 6,
                    border: `1px solid ${YANTRA_THEME.chandan}`,
                    background: '#2C3035',
                    color: YANTRA_THEME.chandan,
                    cursor: 'pointer'
                  }}
                >
                  CREDITS / WALLET
                  {walletSummary.ledgerCount > 0
                    ? ` · $${walletSummary.totalSpentUsd.toFixed(4)}`
                    : ''}
                  {' ▾'}
                </button>

                {walletPopoverOpen && (
                  <div
                    role="dialog"
                    aria-label="Provider Wallets & Credits"
                    style={{
                      position: 'fixed',
                      top: 66,
                      right: 16,
                      width: 'min(400px, calc(100vw - 24px))',
                      maxHeight: 'calc(100vh - 88px)',
                      overflowY: 'auto',
                      overflowX: 'hidden',
                      boxSizing: 'border-box',
                      background: YANTRA_THEME.shweta,
                      color: YANTRA_THEME.masi,
                      border: `1px solid ${YANTRA_THEME.borderStrong}`,
                      borderTop: `3px solid ${YANTRA_THEME.agni}`,
                      borderRadius: 12,
                      padding: 14,
                      boxShadow: '0 14px 36px rgba(0, 0, 0, 0.28)',
                      zIndex: 1100,
                      display: 'grid',
                      gridTemplateColumns: 'minmax(0, 1fr)',
                      gap: 10
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                        borderBottom: `1px solid ${YANTRA_THEME.borderSubtle}`,
                        paddingBottom: 8
                      }}
                    >
                      <div>
                        <div style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: 9.5, color: YANTRA_THEME.rudraksha }}>
                          PROVIDER CREDITS &amp; BALANCES
                        </div>
                        <strong style={{ fontSize: 17 }}>Credit Passbook</strong>
                      </div>
                      <div style={{ display: 'inline-flex', gap: 5 }}>
                        {workbenchVault.hasProviderKey('openrouter') && (
                          <button
                            type="button"
                            style={{ ...btnStyle, padding: '4px 8px', fontSize: 12 }}
                            disabled={isRefreshingWallet}
                            onClick={() => {
                              setIsRefreshingWallet(true);
                              void workbenchVault
                                .refreshOpenRouterWallet('openrouter')
                                .then(bump)
                                .catch(() => {})
                                .finally(() => setIsRefreshingWallet(false));
                            }}
                            title="Refresh live OpenRouter balance"
                          >
                            {isRefreshingWallet ? '…' : '↻'}
                          </button>
                        )}
                        <button
                          type="button"
                          style={{ ...btnStyle, padding: '4px 8px', fontSize: 12 }}
                          onClick={() => {
                            setWalletPopoverOpen(false);
                            setActiveTab('vault');
                          }}
                        >
                          Manage →
                        </button>
                        <button
                          type="button"
                          style={{ ...btnStyle, padding: '4px 8px', fontSize: 12 }}
                          onClick={() => setWalletPopoverOpen(false)}
                        >
                          ✕
                        </button>
                      </div>
                    </div>

                    {keyedProviderIds.length === 0 ? (
                      <div style={{ fontSize: 13, color: YANTRA_THEME.rudraksha }}>
                        No API keys saved yet. Open Tab 2 to add keys &amp; set balances.
                      </div>
                    ) : (
                      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 7 }}>
                        {keyedProviderIds.map((labId) => {
                          const w = workbenchVault.getProviderWallet(labId);
                          const parts = formatProviderPeek(w);
                          const badgeBg = w?.exhausted
                            ? '#9E2A1C'
                            : w?.mode === 'live_api'
                            ? '#1D6B42'
                            : w?.mode === 'self_tracked'
                            ? '#5C4033'
                            : '#6D6860';
                          return (
                            <div
                              key={labId}
                              style={{
                                padding: '8px 10px',
                                borderRadius: 8,
                                background: YANTRA_THEME.vibhuti,
                                border: `1px solid ${w?.exhausted ? YANTRA_THEME.agniDark : YANTRA_THEME.border}`,
                                display: 'grid',
                                gridTemplateColumns: 'minmax(0, 1fr)',
                                gap: 3
                              }}
                            >
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                                <strong style={{ fontSize: 14.5 }}>{formatProviderTitle(labId, w)}</strong>
                                <span
                                  style={{
                                    fontFamily: YANTRA_THEME.monoFont,
                                    fontSize: 9,
                                    fontWeight: 700,
                                    padding: '2px 6px',
                                    borderRadius: 4,
                                    background: badgeBg,
                                    color: '#FFFFFF'
                                  }}
                                >
                                  {w?.exhausted
                                    ? '402'
                                    : w?.mode === 'live_api'
                                    ? 'LIVE'
                                    : w?.currency === 'CREDITS'
                                    ? 'CREDITS'
                                    : w?.currency === 'MINUTES'
                                    ? 'MINUTES'
                                    : w?.mode === 'self_tracked'
                                    ? 'TRACKED'
                                    : 'SPEND'}
                                </span>
                              </div>
                              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                                <span style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: 11.5, fontWeight: 700 }}>
                                  {parts.primary}
                                </span>
                                <span style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: 10, color: YANTRA_THEME.rudraksha }}>
                                  {parts.secondary}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {recentLedger.length > 0 && (
                      <div style={{ borderTop: `1px solid ${YANTRA_THEME.borderSubtle}`, paddingTop: 8, display: 'grid', gap: 5 }}>
                        <div style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: 9.5, fontWeight: 700, color: YANTRA_THEME.rudraksha }}>
                          RECENT RUNS ({walletSummary.ledgerCount} TOTAL)
                        </div>
                        {recentLedger.map((row) => (
                          <div
                            key={row.id}
                            style={{
                              display: 'grid',
                              gridTemplateColumns: 'minmax(0, 1fr) auto',
                              alignItems: 'center',
                              gap: 10,
                              padding: '4px 6px',
                              borderRadius: 5,
                              background: YANTRA_THEME.vibhuti,
                              fontFamily: YANTRA_THEME.monoFont,
                              fontSize: 10
                            }}
                          >
                            <span
                              title={`${row.appId} · ${row.capability} · ${row.modelId}`}
                              style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                            >
                              <strong>{row.capability}</strong> · {row.modelId}
                            </span>
                            <strong style={{ whiteSpace: 'nowrap' }}>${row.actualCostUsd.toFixed(5)}</strong>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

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

            {session && (
              <button
                type="button"
                style={{
                  ...btnStyle,
                  background: '#2C3035',
                  color: '#FFFFFF',
                  borderColor: '#484D54'
                }}
                onClick={() => {
                  workbenchVault.lockVault();
                  workbenchAuth.signOut();
                  bump();
                }}
              >
                Sign Out
              </button>
            )}
          </div>
        </div>

        {/* 4-Tab Navigation mirroring Saar's Keys Architecture */}
        {session && (
        <nav style={{ display: 'flex', gap: 6, flexWrap: 'wrap', borderTop: '1px solid #353940', paddingTop: 10 }}>
          {(
            [
              { id: 'registry', label: '1. Model Registry (Kosh)' },
              { id: 'vault', label: '2. Key Vault & API Keys' },
              { id: 'process', label: '3. Process Map (Multimodal)' },
              { id: 'testlab', label: '4. Live Test Lab' },
              { id: 'gate1', label: '5. Gate 1 Primitives Lab' },
              { id: 'scaffolder', label: '6. Instantiate App (Scaffolder)' }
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
        )}
      </header>

      {/* Account Sign-In Gate (blocks all tabs until signed in or offline mode selected) */}
      {!session ? (
        <AuthGatePanel
          auth={workbenchAuth}
          appTitle="Yantra SDK Workbench"
          onAuthenticated={bump}
          onContinueOffline={() => {
            void workbenchAuth.signIn('local').then(bump);
          }}
        />
      ) : (
        <>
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
          onOpenKeyVaultModal={(reason?: string) => {
            setVaultModalReason(reason || '');
            setVaultModalOpen(true);
          }}
        />
      )}

      {/* TAB 3: Multimodal Extensible Process Map */}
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
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <div
                style={{
                  fontFamily: YANTRA_THEME.monoFont,
                  fontSize: 10,
                  letterSpacing: '0.1em',
                  color: YANTRA_THEME.rudraksha
                }}
              >
                MULTIMODAL PROCESS ORCHESTRATION · ZERO HARDCODED ROUTING
              </div>
              <h2 style={{ margin: 0, fontSize: 21, fontWeight: 700 }}>
                Process Map (Modality &amp; Stage → Runnable Model)
              </h2>
              <div style={{ fontSize: 14, color: YANTRA_THEME.rudraksha }}>
                Only models toggled <strong>ON</strong> in Tab 1 with an active key in Tab 2 appear below. Add new Audio, Text, Document, Image, or Video stages on the fly.
              </div>
            </div>

            {/* Modality Filter Pills */}
            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
              {(['all', 'audio', 'text', 'document', 'image', 'video'] as const).map((mod) => (
                <button
                  key={mod}
                  type="button"
                  onClick={() => setModalityFilter(mod)}
                  style={{
                    padding: '5px 10px',
                    borderRadius: 999,
                    border: `1px solid ${
                      modalityFilter === mod ? YANTRA_THEME.agni : YANTRA_THEME.borderStrong
                    }`,
                    background:
                      modalityFilter === mod ? YANTRA_THEME.vibhuti : YANTRA_THEME.shweta,
                    fontFamily: YANTRA_THEME.monoFont,
                    fontSize: 11,
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  {mod.toUpperCase()}
                </button>
              ))}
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

          {/* Process Stage Rows */}
          <div style={{ display: 'grid', gap: 10 }}>
            {visibleStages.map((stage) => {
              const eligible = runnableModels.filter((m) =>
                isModelEligibleForStage(m, stage)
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
                            background: YANTRA_THEME.masi,
                            color: YANTRA_THEME.shweta
                          }}
                        >
                          {stage.modality.toUpperCase()}
                        </span>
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
                          {stage.contractKind}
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

          {/* Add New Multimodal Process Stage on the fly */}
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
            <strong style={{ fontSize: 15.5 }}>+ Add Custom Process Stage (Zero Code Change)</strong>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 8 }}>
              <input
                type="text"
                style={inputStyle}
                value={newStageLabel}
                onChange={(e) => setNewStageLabel(e.target.value)}
                placeholder="Stage name (e.g. Invoice PDF Extractor)"
              />
              <select
                style={inputStyle}
                value={newStageModality}
                onChange={(e) => {
                  const mod = e.target.value as MediaModality;
                  setNewStageModality(mod);
                  if (mod === 'document' || mod === 'image' || mod === 'video') {
                    setNewStageContract('analyze_media');
                  } else if (mod === 'audio') {
                    setNewStageContract('transcribe');
                  } else {
                    setNewStageContract('synthesize');
                  }
                }}
              >
                <option value="audio">Modality: Audio</option>
                <option value="text">Modality: Text</option>
                <option value="document">Modality: Document (PDF/CSV/MD)</option>
                <option value="image">Modality: Image</option>
                <option value="video">Modality: Video</option>
              </select>
              <select
                style={inputStyle}
                value={newStageContract}
                onChange={(e) => setNewStageContract(e.target.value as ProcessContractKind)}
              >
                <option value="synthesize">Contract: Text Synthesis / Prompt</option>
                <option value="analyze_media">Contract: Multimodal File Analysis</option>
                <option value="transcribe">Contract: Audio Transcription</option>
                <option value="polish">Contract: Rambler / Text Polish</option>
                <option value="translate">Contract: Script-Guarded Translation</option>
                <option value="offline_whisper">Contract: Offline ONNX Whisper</option>
              </select>
              <button type="button" style={primaryBtnStyle} onClick={handleAddProcessStage}>
                Add Process Stage
              </button>
            </div>
            {(newStageContract === 'synthesize' || newStageContract === 'analyze_media') && (
              <textarea
                style={{ ...inputStyle, minHeight: 60 }}
                value={newStagePrompt}
                onChange={(e) => setNewStagePrompt(e.target.value)}
                placeholder="System instruction / prompt for this custom process stage..."
              />
            )}
          </div>
        </section>
      )}

      {/* TAB 4: Polymorphic Live Test Lab (Adapts Input Fixture to Selected Stage Modality) */}
      {activeTab === 'testlab' && (
        <div style={{ display: 'grid', gap: 16 }}>
          {/* Stage Selector Bar */}
          <section
            style={{
              padding: 16,
              borderRadius: 10,
              border: `1px solid ${YANTRA_THEME.border}`,
              borderTop: `3px solid ${YANTRA_THEME.agni}`,
              background: YANTRA_THEME.shweta,
              display: 'grid',
              gap: 12
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <div
                  style={{
                    fontFamily: YANTRA_THEME.monoFont,
                    fontSize: 10,
                    letterSpacing: '0.1em',
                    color: YANTRA_THEME.rudraksha
                  }}
                >
                  ACTIVE STAGE · {activeTestStage.modality.toUpperCase()} · {activeTestStage.contractKind}
                </div>
                <h2 style={{ margin: 0, fontSize: 20 }}>Live Contract Verification</h2>
              </div>

              <select
                style={{ ...inputStyle, maxWidth: 360 }}
                value={activeTestStage.id}
                onChange={(e) => setActiveTestStageId(e.target.value)}
              >
                {stages.map((s) => {
                  const mapped = stageAssignments[s.id]?.modelId;
                  return (
                    <option key={s.id} value={s.id}>
                      [{s.modality.toUpperCase()}] {s.label} → {mapped || 'Auto'}
                    </option>
                  );
                })}
              </select>
            </div>

            {/* POLYMORPHIC INPUT FIXTURE */}
            {activeTestStage.modality !== 'text' ? (
              <div
                style={{
                  padding: 12,
                  borderRadius: 8,
                  border: `1px solid ${YANTRA_THEME.border}`,
                  background: YANTRA_THEME.vibhuti,
                  display: 'grid',
                  gap: 10
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <strong style={{ fontSize: 15 }}>
                    {activeTestStage.modality.toUpperCase()} Input Fixture (IndexedDB Hydrated)
                  </strong>
                  {activeTestStage.modality === 'audio' && (
                    <label style={{ fontSize: 12.5, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <input
                        type="checkbox"
                        checked={normalizeOnIngress}
                        onChange={(e) => setNormalizeOnIngress(e.target.checked)}
                      />
                      Normalize browser audio to 16 kHz WAV on ingress
                    </label>
                  )}
                </div>

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  {activeTestStage.modality === 'audio' && (
                    <>
                      {!isRecording ? (
                        <button type="button" style={primaryBtnStyle} onClick={() => void startRecording()}>
                          ● Record Clip
                        </button>
                      ) : (
                        <button type="button" style={primaryBtnStyle} onClick={stopRecording}>
                          ■ Stop &amp; Ingest
                        </button>
                      )}
                    </>
                  )}

                  <label style={{ ...btnStyle, display: 'inline-block' }}>
                    + Import {activeTestStage.modality.toUpperCase()} File
                    <input
                      type="file"
                      accept={acceptAttrForModality(activeTestStage.modality)}
                      style={{ display: 'none' }}
                      onChange={(e) => void handleAssetImport(e, activeTestStage.modality)}
                    />
                  </label>

                  <button
                    type="button"
                    style={btnStyle}
                    disabled={!selectedAsset}
                    onClick={() => void handlePreviewAsset()}
                  >
                    ▶ Preview / Hydrate
                  </button>

                  {activeTestStage.contractKind === 'offline_whisper' && (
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
                  )}

                  {previewTier && (
                    <span style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: 11 }}>
                      TIER: {previewTier.toUpperCase()}
                    </span>
                  )}
                </div>

                <div style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: 11.5, color: YANTRA_THEME.rudraksha }}>
                  {onnxCacheStatus || assetLog}
                </div>

                {previewUrl && activeTestStage.modality === 'audio' && (
                  <audio controls autoPlay playsInline src={previewUrl} style={{ width: '100%' }} />
                )}
                {previewUrl && activeTestStage.modality === 'video' && (
                  <video controls playsInline src={previewUrl} style={{ maxHeight: 240, borderRadius: 8 }} />
                )}
                {previewUrl && activeTestStage.modality === 'image' && (
                  <img src={previewUrl} alt="Preview" style={{ maxHeight: 240, objectFit: 'contain', borderRadius: 8 }} />
                )}

                {currentModalityAssets.length > 0 && (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {currentModalityAssets.map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => {
                          setSelectedAssetByModality((prev) => ({
                            ...prev,
                            [activeTestStage.modality]: d.id
                          }));
                          setPreviewUrl('');
                        }}
                        style={{
                          ...btnStyle,
                          fontSize: 12.5,
                          background:
                            d.id === selectedAsset?.id ? YANTRA_THEME.shweta : YANTRA_THEME.vibhuti,
                          borderColor:
                            d.id === selectedAsset?.id ? YANTRA_THEME.agni : YANTRA_THEME.border
                        }}
                      >
                        {d.title} ({(d.sizeBytes / 1024).toFixed(0)} KB)
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <textarea
                style={{ ...inputStyle, minHeight: 96 }}
                value={testTextInput}
                onChange={(e) => setTestTextInput(e.target.value)}
                placeholder="Text input (auto-populated from previous stage output, or paste text to test Ramble/Polish, Translation, Summarisation, or Distillation)..."
              />
            )}

            {/* BLOCK 1: CaaS Goal Selector (Economy / Fast / Best) + Pre-Flight Plan Cards */}
            <div
              style={{
                padding: 12,
                borderRadius: 8,
                border: `1px solid ${YANTRA_THEME.border}`,
                background: YANTRA_THEME.vibhuti,
                display: 'grid',
                gap: 10
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <div>
                  <div style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: 10, letterSpacing: '0.1em', color: YANTRA_THEME.rudraksha }}>
                    CAAS GOAL ROUTING · PRE-FLIGHT TOKEN &amp; COST ESTIMATOR
                  </div>
                  <div style={{ fontSize: 13.5, color: YANTRA_THEME.rudraksha }}>
                    {planResult?.workloadSummary || 'Select an input or unlock provider keys to preview candidate execution plans.'}
                    {planResult?.openRouterFreeOnlyActive ? ' · OR Free-Only Active (402 Guard)' : ''}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {(
                    [
                      { id: 'cheapest', label: 'Economy (Cheapest)' },
                      { id: 'fastest', label: 'Fast (Lowest Latency)' },
                      { id: 'best_quality', label: 'Best Quality' }
                    ] as Array<{ id: RoutingGoal; label: string }>
                  ).map((g) => {
                    const active = routingGoal === g.id;
                    return (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => {
                          setRoutingGoal(g.id);
                          setSelectedPlanOverrideId('');
                        }}
                        style={{
                          padding: '6px 11px',
                          borderRadius: 999,
                          border: `1px solid ${active ? YANTRA_THEME.agniDark : YANTRA_THEME.borderStrong}`,
                          background: active ? YANTRA_THEME.agni : YANTRA_THEME.shweta,
                          color: active ? '#FFFFFF' : YANTRA_THEME.masi,
                          fontFamily: YANTRA_THEME.serifFont,
                          fontSize: 13,
                          fontWeight: 600,
                          cursor: 'pointer'
                        }}
                      >
                        {g.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {planResult && planResult.plans.length > 0 && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 8 }}>
                  {planResult.plans.map((p: CapabilityPlanOption) => {
                    const isSelected = (selectedPlanOverrideId || planResult.selectedPlanId) === p.id;
                    const costText =
                      p.pricingConfidence === 'free'
                        ? '$0.00 (Free)'
                        : p.estimatedCostUsd !== null
                        ? `~$${p.estimatedCostUsd.toFixed(5)} (~₹${(p.estimatedCostInr ?? 0).toFixed(2)})`
                        : 'Unlisted Price';

                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setSelectedPlanOverrideId(p.id)}
                        style={{
                          textAlign: 'left',
                          padding: '10px 12px',
                          borderRadius: 8,
                          border: isSelected
                            ? `2px solid ${YANTRA_THEME.agni}`
                            : `1px solid ${YANTRA_THEME.border}`,
                          background: YANTRA_THEME.shweta,
                          color: YANTRA_THEME.masi,
                          cursor: 'pointer',
                          display: 'grid',
                          gap: 4
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                          <strong style={{ fontSize: 14 }}>{p.label}</strong>
                          <span
                            style={{
                              fontFamily: YANTRA_THEME.monoFont,
                              fontSize: 10,
                              padding: '2px 5px',
                              borderRadius: 4,
                              background: isSelected ? YANTRA_THEME.agni : YANTRA_THEME.vibhuti,
                              color: isSelected ? '#FFFFFF' : YANTRA_THEME.masi
                            }}
                          >
                            {p.hops} HOP{p.hops === 1 ? '' : 'S'}
                          </span>
                        </div>
                        <div style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: 11.5, color: YANTRA_THEME.masi }}>
                          {costText} · ~{p.estimatedLatencySec}s
                        </div>
                        <div style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: 10.5, color: YANTRA_THEME.rudraksha }}>
                          Pred Tokens: {p.predictedInputTokens} in / {p.predictedOutputTokens} out
                          {p.steps.some((s) => s.routingModifier)
                            ? ` · OR ${p.steps.map((s) => s.routingModifier).filter(Boolean).join(',')}`
                            : ''}
                        </div>
                        <div style={{ fontSize: 12.5, color: YANTRA_THEME.rudraksha }}>
                          {p.tradeoffNote}
                        </div>
                        {p.recommendedFor.length > 0 && (
                          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 2 }}>
                            {p.recommendedFor.map((tag) => (
                              <span
                                key={tag}
                                style={{
                                  fontFamily: YANTRA_THEME.monoFont,
                                  fontSize: 9.5,
                                  padding: '1px 5px',
                                  borderRadius: 4,
                                  background: YANTRA_THEME.vibhuti,
                                  border: `1px solid ${YANTRA_THEME.chandan}`
                                }}
                              >
                                {tag.toUpperCase()}
                              </span>
                            ))}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Stage-Specific Prompt / Options & Run Button */}
            {(activeTestStage.contractKind === 'synthesize' ||
              activeTestStage.contractKind === 'analyze_media' ||
              activeTestStage.contractKind === 'smaran_audio') && (
              <textarea
                style={{ ...inputStyle, minHeight: 60 }}
                value={testCustomPrompt}
                onChange={(e) => setTestCustomPrompt(e.target.value)}
                placeholder="Stage instruction / prompt..."
              />
            )}

            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              {(activeTestStage.contractKind === 'ramble_audio' ||
                activeTestStage.contractKind === 'smaran_audio' ||
                activeTestStage.contractKind === 'transcribe' ||
                activeTestStage.contractKind === 'offline_whisper' ||
                activeTestStage.contractKind === 'translate') && (
                <select
                  style={{ ...inputStyle, maxWidth: 230 }}
                  value={testLangCode}
                  onChange={(e) => setTestLangCode(e.target.value)}
                >
                  {activeTestStage.contractKind !== 'translate' && (
                    <option value="auto">Auto / Hinglish</option>
                  )}
                  {TARGET_LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label} ({l.code})
                    </option>
                  ))}
                </select>
              )}

              {activeTestStage.contractKind === 'ramble_audio' && (
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13.5 }}>
                  <input
                    type="checkbox"
                    checked={rambleIncludeRaw}
                    onChange={(e) => setRambleIncludeRaw(e.target.checked)}
                  />
                  Dual mode (also return verbatim Shruti)
                </label>
              )}

              {activeTestStage.contractKind === 'smaran_audio' && (
                <>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13.5 }}>
                    <input
                      type="checkbox"
                      checked={smaranIncludeShruti}
                      onChange={(e) => setSmaranIncludeShruti(e.target.checked)}
                    />
                    Demand verbatim Shruti alongside Smaran
                  </label>
                  {selectedAsset?.cachedTranscript && (
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13.5 }}>
                      <input
                        type="checkbox"
                        checked={smaranUseCachedShruti}
                        onChange={(e) => setSmaranUseCachedShruti(e.target.checked)}
                      />
                      Reuse cached Shruti (skip audio upload)
                    </label>
                  )}
                </>
              )}

              {activeTestStage.contractKind === 'transcribe' && (
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13.5 }}>
                  <input
                    type="checkbox"
                    checked={testDiarize}
                    onChange={(e) => setTestDiarize(e.target.checked)}
                  />
                  Diarize (Samwad)
                </label>
              )}

              {activeTestStage.contractKind === 'polish' && (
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

              {testMeta && (
                <span
                  style={{
                    fontFamily: YANTRA_THEME.monoFont,
                    fontSize: 11,
                    padding: '4px 8px',
                    borderRadius: 6,
                    background: YANTRA_THEME.vibhuti
                  }}
                >
                  {testMeta}
                </span>
              )}
            </div>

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
                <textarea style={{ ...inputStyle, minHeight: 120 }} readOnly value={testOutput} />
              </div>
            )}

            {testSecondaryOutput && (
              <div style={{ display: 'grid', gap: 6 }}>
                <div style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: 11, fontWeight: 700 }}>
                  SECONDARY OUTPUT (VERBATIM SHRUTI · CACHED ON CLIP)
                </div>
                <textarea style={{ ...inputStyle, minHeight: 88 }} readOnly value={testSecondaryOutput} />
              </div>
            )}

            <TraceTable trace={testTrace} />
          </section>
        </div>
      )}

      {/* TAB 5: Gate 1 Primitives Verification Lab */}
      {activeTab === 'gate1' && (
        <Gate1PrimitivesPanel
          auth={workbenchAuth}
          vaultManager={workbenchVault}
          onWalletActivity={bump}
        />
      )}

      {/* TAB 6: Drag-and-Drop App Scaffolder */}
      {activeTab === 'scaffolder' && <AppScaffolderPanel />}

        </>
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
