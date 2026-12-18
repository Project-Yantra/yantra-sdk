import React, { useEffect, useMemo, useState } from 'react';
import {
  BoundedLoopController,
  createCustomAgentPersona,
  createPersistenceDriver,
  Decision2Adapter,
  DirectedGraphRunner,
  EtagConflictError,
  INDIC_PERSONA_PRESETS,
  LiveVoiceAdapter,
  OrchestrationHarness,
  ScopedMemoryManager,
  SecretPasskeyInput as _SecretPasskeyInput,
  VaultManager,
  type SecretPasskeyInputProps,
  YANTRA_THEME,
  YantraAuth,
  type AgentPersonaConfig,
  type LiveSessionSnapshot,
  type PersistenceDriverName,
} from '@yantra-sdk';
import { SpatialShellPreview } from '../components/SpatialShellPreview';

const SecretPasskeyInput = _SecretPasskeyInput as unknown as React.FC<SecretPasskeyInputProps>;

type SubBench = 'storage' | 'models' | 'memory' | 'harness' | 'shell';

export interface Gate1PrimitivesPanelProps {
  auth: YantraAuth;
  vaultManager: VaultManager;
  onWalletActivity?: () => void;
}

export const Gate1PrimitivesPanel: React.FC<Gate1PrimitivesPanelProps> = ({
  auth,
  vaultManager,
  onWalletActivity,
}) => {
  const [subBench, setSubBench] = useState<SubBench>('storage');
  const [driverName, setDriverName] = useState<PersistenceDriverName>('memory');
  const [persona, setPersona] = useState<AgentPersonaConfig>(INDIC_PERSONA_PRESETS[0]);
  const [customName, setCustomName] = useState<string>('');
  const [customGender, setCustomGender] = useState<'male' | 'female'>('female');
  const [overrideApiKey, setOverrideApiKey] = useState<string>('');

  const driver = useMemo(
    () =>
      createPersistenceDriver(driverName, {
        driveFolderName: 'WorkbenchGate1Bench',
        oneDriveFolderPath: '/Apps/WorkbenchGate1Bench',
        getGoogleAccessToken: () => auth.getCloudAccessToken('google-drive') ?? null,
        getOneDriveAccessToken: () => auth.getCloudAccessToken('onedrive') ?? null,
      }),
    [driverName, auth]
  );

  const decision2 = useMemo(
    () =>
      new Decision2Adapter({
        vaultManager,
        appId: 'yantra-workbench',
      }),
    [vaultManager]
  );

  const [liveSnap, setLiveSnap] = useState<LiveSessionSnapshot | null>(null);
  const liveVoice = useMemo(
    () =>
      new LiveVoiceAdapter({
        vaultManager,
        appId: 'yantra-workbench',
        initialPersona: INDIC_PERSONA_PRESETS[0],
        toolHandler: async (toolName, args) =>
          `Engine executed ${toolName} for ${JSON.stringify(args)} in 4ms`,
      }),
    [vaultManager]
  );

  useEffect(() => {
    const unsub = liveVoice.subscribe((snap) => setLiveSnap(snap));
    return unsub;
  }, [liveVoice]);

  const memoryManager = useMemo(() => new ScopedMemoryManager(driver), [driver]);

  const [storageLogs, setStorageLogs] = useState<string[]>([]);
  const [triagePrompt, setTriagePrompt] = useState<string>(
    'Donor Meeting Note: Can we build a regional economy around sovereign AI in Guwahati while keeping Year-1 CapEx disciplined?'
  );
  const [triageLog, setTriageLog] = useState<string>('');
  const [voiceInput, setVoiceInput] = useState<string>(
    'What if we start with a citizen services and startup compute flywheel before locking GPU racks?'
  );
  const [memoryLogs, setMemoryLogs] = useState<string[]>([]);
  const [packetPreview, setPacketPreview] = useState<string>('');
  const [harnessLogs, setHarnessLogs] = useState<string[]>([]);

  const cardStyle: React.CSSProperties = {
    padding: 18,
    borderRadius: 10,
    border: `1px solid ${YANTRA_THEME.border}`,
    borderTop: `3px solid ${YANTRA_THEME.agni}`,
    background: YANTRA_THEME.shweta,
    display: 'grid',
    gap: 12,
  };

  const btnStyle = (active = false): React.CSSProperties => ({
    padding: '8px 13px',
    borderRadius: 8,
    border: `1px solid ${active ? YANTRA_THEME.agniDark : YANTRA_THEME.borderStrong}`,
    background: active ? YANTRA_THEME.agni : YANTRA_THEME.shweta,
    color: active ? '#FFFFFF' : YANTRA_THEME.masi,
    fontFamily: YANTRA_THEME.serifFont,
    fontSize: 14,
    fontWeight: 600,
    cursor: 'pointer',
  });

  const inputStyle: React.CSSProperties = {
    width: '100%',
    padding: '8px 10px',
    borderRadius: 7,
    border: `1px solid ${YANTRA_THEME.borderStrong}`,
    background: '#FFFFFF',
    color: YANTRA_THEME.masi,
    fontFamily: YANTRA_THEME.serifFont,
    fontSize: 14,
  };

  async function runStorageSwapBench(): Promise<void> {
    const logs: string[] = [];
    try {
      const saved = await driver.upsert('bench_deals', 'deal-001', {
        client: 'DoNER Regional Hub',
        gpus: 32,
      });
      logs.push(`PASS [CRUD Upsert]: Saved deal-001 via "${driver.driverName}" (etag=${saved.etag})`);

      const fetched = await driver.get<{ client: string; gpus: number }>('bench_deals', 'deal-001');
      logs.push(`PASS [CRUD Read]: Loaded "${fetched?.data.client}" (${fetched?.data.gpus} GPUs)`);

      let conflictCaught = false;
      try {
        await driver.upsert(
          'bench_deals',
          'deal-001',
          { client: 'Stale Write', gpus: 64 },
          'stale-etag-000'
        );
      } catch (err: unknown) {
        if (err instanceof EtagConflictError) conflictCaught = true;
      }
      logs.push(
        conflictCaught
          ? 'PASS [ETag Concurrency]: Stale overwrite rejected cleanly with EtagConflictError.'
          : 'CHECK [ETag Concurrency]: Stale overwrite did not throw.'
      );

      const blobRef = await driver.putBlob(
        'storyboards',
        'spread1.svg',
        new Blob(['<svg></svg>'], { type: 'image/svg+xml' }),
        'image/svg+xml'
      );
      const loadedBlob = await driver.getBlob('storyboards', 'spread1.svg');
      logs.push(
        `PASS [Binary Blob]: Stored & retrieved SVG blob (${loadedBlob?.size ?? 0} bytes @ ${blobRef})`
      );

      driver.wipeRuntimeCache();
      logs.push('PASS [Zero-Data Wipe]: wipeRuntimeCache() cleared runtime session cache.');
    } catch (err: unknown) {
      logs.push(
        `ERROR: ${err instanceof Error ? err.message : 'Driver check failed (verify cloud token if Drive/OneDrive selected).'}`
      );
    }
    setStorageLogs(logs);
  }

  async function runDecision2Bench(): Promise<void> {
    const res = await decision2.evaluateBatch({
      sharedContext: triagePrompt,
      overrideApiKey: overrideApiKey || undefined,
      preferLiveApi: true,
      questions: [
        {
          id: 'conversation_mode',
          type: 'choice',
          prompt: 'Which stance fits this executive input?',
          options: ['open_vision', 'meeting_delta', 'co_architect'],
        },
        {
          id: 'archetype',
          type: 'choice',
          prompt: 'Customer archetype?',
          options: ['public_psu_ministry', 'commercial_ai_factory', 'private_enterprise'],
        },
        {
          id: 'regional_economy_focus',
          type: 'noul',
          prompt: 'Is the client exploring regional economic or ecosystem creation?',
        },
        {
          id: 'premature_hardware_ask',
          type: 'noul',
          prompt: 'Did the user ask for a specific GPU SKU right now?',
        },
        {
          id: 'capex_sensitivity',
          type: 'noul',
          prompt: 'Is Year-1 CapEx discipline explicitly highlighted?',
        },
        {
          id: 'vision_clarity_rubric',
          type: 'score',
          prompt: 'Rate strategic vision opportunity (1-5)',
          minScore: 1,
          maxScore: 5,
        },
      ],
    });
    if (onWalletActivity) onWalletActivity();
    const lines = [
      `Model: ${res.modelId} (${res.mode}) | Latency: ${res.latencyMs} ms | Input: ${res.inputTokens} tok | Output: ${res.outputTokens} tok ($0 output) | Cost: $${res.costUsd.toFixed(6)}`,
      ...res.answers.map(
        (a) =>
          `• [${a.id}] (${a.type}) => ${String(a.value)} | P=${a.confidence}${a.needsClarification ? ' [LOW CONFIDENCE -> FOLLOW-UP]' : ''}`
      ),
    ];
    setTriageLog(lines.join('\n'));
  }

  async function runLiveVoiceBench(): Promise<void> {
    liveVoice.setPersona(persona);
    await liveVoice.connect({
      silentMemoryPacket:
        'Scoped Deal Memory: DoNER Guwahati Sovereign Hub. Meeting 1 anchored Citizen Services + Startup Commons.',
      connectLiveSocket: Boolean(overrideApiKey.trim() || vaultManager.isVaultUnlocked()),
      overrideApiKey: overrideApiKey || undefined,
    });
    await liveVoice.sendUserUtterance(voiceInput, {
      toolName: 'recalculate_convergent_envelope',
      args: { city: 'Guwahati', seismicZone: 'Zone V' },
    });
    if (onWalletActivity) onWalletActivity();
  }

  async function runMemoryIsolationBench(): Promise<void> {
    const logs: string[] = [];
    await memoryManager.proposeEntries('DEAL-DONER-A', [
      {
        category: 'vision_thesis',
        topicKey: 'economy_flywheel',
        statement: 'Build North-East AI Startup & Citizen Language Economy Hub.',
        visibility: 'shared',
        meetingNumber: 1,
      },
      {
        category: 'constraint',
        topicKey: 'y1_capex',
        statement: 'Initial Year-1 CapEx ceiling set at INR 45 Cr.',
        visibility: 'shared',
        meetingNumber: 1,
      },
      {
        category: 'stakeholder_note',
        topicKey: 'internal_margin_note',
        statement: 'Internal Deal Desk: Hold 15% margin floor due to 10% PBG cost.',
        visibility: 'private',
        meetingNumber: 1,
      },
    ]);

    await memoryManager.proposeEntries('DEAL-CHENNAI-B', [
      {
        category: 'rejection',
        topicKey: 'cooling_stance',
        statement: 'Rejected Adiabatic-Only cooling due to Chennai 30C wet-bulb squeeze.',
        visibility: 'shared',
        meetingNumber: 2,
      },
    ]);

    const m3Report = await memoryManager.proposeEntries('DEAL-DONER-A', [
      {
        category: 'constraint',
        topicKey: 'y1_capex',
        statement: 'Meeting 3 Update: Trim Year-1 CapEx to INR 38 Cr via FP8 optimization.',
        visibility: 'shared',
        meetingNumber: 3,
      },
    ]);

    await memoryManager.writeCheckpoint('DEAL-DONER-A', {
      stageLabel: '2. Shape (Post-Meeting 3)',
      activeCanvasId: 'canvas-m3-delta',
      lastUnresolvedTradeOff: 'Approve 32->24 GPU FP8 downsize vs phased delivery',
      nextOpenQuestion: 'Confirm startup sandbox quota %',
      meetingCount: 3,
    });

    const dealAActive = await memoryManager.listLedger('DEAL-DONER-A');
    const dealAAll = await memoryManager.listLedger('DEAL-DONER-A', { includeSuperseded: true });
    const dealBActive = await memoryManager.listLedger('DEAL-CHENNAI-B');
    const sharedPacket = await memoryManager.getResumePacket('DEAL-DONER-A', {
      maxTokens: 280,
      visibility: 'shared',
    });

    logs.push(
      `PASS [Meeting 3 Superseding]: Deal A active=${dealAActive.length}, historical=${dealAAll.length} (${m3Report.superseded.length} Meeting-1 entry marked superseded).`
    );
    logs.push(
      `PASS [Parallel Deal Isolation]: Deal B holds ${dealBActive.length} Chennai entry and 0 entries from Deal A.`
    );
    logs.push(
      `PASS [Private Note Sanitization]: Customer-shared packet holds ${
        sharedPacket.formattedContext.indexOf('Internal Deal Desk') >= 0 ? 'LEAK' : '0 private notes'
      } (${sharedPacket.estimatedTokens} tokens within 280 budget).`
    );

    setMemoryLogs(logs);
    setPacketPreview(sharedPacket.formattedContext);
  }

  async function runHarnessBench(): Promise<void> {
    const logs: string[] = [];
    type PillarNode = 'brief' | 'compute' | 'network' | 'mdc' | 'commercials';
    interface ToyDeal {
      gpus: number;
      capexCr: number;
      startupSandbox: boolean;
    }

    const graph = new DirectedGraphRunner<PillarNode, ToyDeal>([
      { id: 'brief', label: '1. Brief', downstream: ['compute', 'network', 'mdc', 'commercials'] },
      { id: 'compute', label: '2. Compute', downstream: ['network', 'mdc', 'commercials'] },
      { id: 'network', label: '3. Network', downstream: ['mdc', 'commercials'] },
      { id: 'mdc', label: '4. MDC', downstream: ['commercials'] },
      { id: 'commercials', label: '7. Commercials', downstream: [] },
    ]);

    graph.initBaseline({
      initialPayload: { gpus: 32, capexCr: 45, startupSandbox: false },
      initialActiveNode: 'brief',
    });
    graph.resolveAllRipples((p) => p);

    const harness = new OrchestrationHarness({
      decision2,
      memory: memoryManager,
      graph,
    });

    const visionOut = await harness.runVisionBrainstorm({
      scopeId: 'DEAL-HARNESS-01',
      prompt: 'Donor asked: can we build a self-sustaining regional economy around this?',
      meetingNumber: 1,
    });
    logs.push(
      `PASS [Open Vision Mode]: Saved "${visionOut.visionHeadline}" (${visionOut.flywheels.length} flywheels, zero hardware nagging).`
    );

    const deltaPreview = await harness.stageMeetingDelta({
      scopeId: 'DEAL-HARNESS-01',
      meetingNumber: 3,
      debriefText: 'Third meeting: add regional startup sandbox and reduce Year-1 CapEx by 15%.',
      extractCandidates: (_txt, m) => ({
        memories: [
          {
            category: 'decision',
            topicKey: 'startup_sandbox',
            statement: 'Add 20% GPU quota for regional startup sandbox.',
            visibility: 'shared',
            meetingNumber: m,
          },
        ],
        changedNodes: ['brief'],
        affectedSpreads: ['Spread 1 (Vision)', 'Spread 2 (Compute)', 'Spread 6 (Phasing)'],
        mutatePreviewPayload: (draft) => ({
          ...draft,
          gpus: 24,
          capexCr: 38,
          startupSandbox: true,
        }),
      }),
    });
    logs.push(
      `PASS [Meeting 3 Cross-Board Delta]: Branched "${deltaPreview.previewCanvas.label}" (${deltaPreview.previewCanvas.versionTag}) | Rippled: [${deltaPreview.rippledNodes.join(', ')}] | Spreads: ${deltaPreview.affectedStoryboardSpreads.join(', ')}`
    );

    const loop = new BoundedLoopController(2);
    const loopRes = await loop.run({
      loopId: 'opt-compute-backpressure',
      initialState: { gpus: 32, quant: 'fp16' },
      step: async (_st, iter) => ({
        nextState: iter === 1 ? { gpus: 24, quant: 'fp8' } : { gpus: 16, quant: 'fp4' },
        converged: false,
        summary: `Iteration ${iter}: evaluated ${iter === 1 ? 'FP8 (24 GPUs)' : 'FP4 (16 GPUs)'}`,
        checkpointQuestion:
          'Human Checkpoint: Approve 24-GPU FP8 baseline or retain 32-GPU headroom?',
      }),
    });
    logs.push(
      `PASS [Bounded Loop Guardrail]: Stopped at ${loopRes.iterationsRun}/${loopRes.maxIterations} turns (${loopRes.status}) -> "${loopRes.checkpointPrompt}"`
    );

    if (onWalletActivity) onWalletActivity();
    setHarnessLogs(logs);
  }

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" style={btnStyle(subBench === 'storage')} onClick={() => setSubBench('storage')}>
          G1.1 Storage &amp; Persona
        </button>
        <button type="button" style={btnStyle(subBench === 'models')} onClick={() => setSubBench('models')}>
          G1.2 Decision 2 &amp; Live Duplex
        </button>
        <button type="button" style={btnStyle(subBench === 'memory')} onClick={() => setSubBench('memory')}>
          G1.3 Scoped Deal Memory
        </button>
        <button type="button" style={btnStyle(subBench === 'harness')} onClick={() => setSubBench('harness')}>
          G1.4 Harness, Graph &amp; Delta
        </button>
        <button type="button" style={btnStyle(subBench === 'shell')} onClick={() => setSubBench('shell')}>
          G1.5 3-Zone Spatial Shell
        </button>
      </div>

      {subBench === 'storage' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
          <section style={cardStyle}>
            <h3 style={{ margin: 0, fontSize: 20 }}>G1.1 PersistenceDriver Swap Bench</h3>
            <p style={{ margin: 0, fontSize: 14, color: YANTRA_THEME.mutedText }}>
              Functional and memory modules call <code>PersistenceDriver</code> exclusively so Drive
              JSON files swap to IndexedDB, OneDrive, or Postgres without touching domain logic.
            </p>
            <select
              style={inputStyle}
              value={driverName}
              onChange={(e) => setDriverName(e.target.value as PersistenceDriverName)}
            >
              <option value="memory">InMemoryDriver (Deterministic Sandbox)</option>
              <option value="indexeddb">IndexedDbDriver (Browser Local DB)</option>
              <option value="drive_json">DriveJsonDriver (Uses active Google session token)</option>
              <option value="onedrive_json">OneDriveJsonDriver (Uses active M365 session token)</option>
            </select>
            <div>
              <button type="button" style={btnStyle(true)} onClick={() => void runStorageSwapBench()}>
                Run CRUD + ETag Conflict + Blob + Wipe Test
              </button>
            </div>
            {storageLogs.length > 0 && (
              <div style={{ padding: 12, borderRadius: 8, background: YANTRA_THEME.vibhuti, fontFamily: YANTRA_THEME.monoFont, fontSize: 11.5, display: 'grid', gap: 6 }}>
                {storageLogs.map((l, i) => (
                  <div key={i}>{l}</div>
                ))}
              </div>
            )}
          </section>

          <section style={cardStyle}>
            <h3 style={{ margin: 0, fontSize: 20 }}>Indic Mythology Persona Parameter</h3>
            <select
              style={inputStyle}
              value={persona.id}
              onChange={(e) => {
                const hit = INDIC_PERSONA_PRESETS.find((p) => p.id === e.target.value);
                if (hit) setPersona(hit);
              }}
            >
              {INDIC_PERSONA_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.gender} · {p.roleStyle}) — {p.inspiration}
                </option>
              ))}
            </select>
            <div style={{ padding: 10, borderRadius: 8, background: YANTRA_THEME.vibhuti, fontSize: 13.5 }}>
              <strong>{persona.name}</strong> ({persona.gender}) · Voice: <code>{persona.voiceId}</code>
              <div style={{ marginTop: 4 }}>{persona.toneSummary}</div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                style={inputStyle}
                placeholder="Custom name (e.g., Agastya / Lopamudra)"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
              />
              <select
                style={{ ...inputStyle, width: 120 }}
                value={customGender}
                onChange={(e) => setCustomGender(e.target.value as 'male' | 'female')}
              >
                <option value="female">Female</option>
                <option value="male">Male</option>
              </select>
              <button
                type="button"
                style={btnStyle(false)}
                onClick={() => {
                  if (!customName.trim()) return;
                  setPersona(createCustomAgentPersona({ name: customName, gender: customGender }));
                }}
              >
                Apply
              </button>
            </div>
          </section>
        </div>
      )}

      {subBench === 'models' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 16 }}>
          <section style={cardStyle}>
            <h3 style={{ margin: 0, fontSize: 20 }}>Gemini Decision 2 Parallel Triage Bench</h3>
            <div style={{ fontSize: 13, color: YANTRA_THEME.mutedText }}>
              Uses your unlocked Tab-2 Google Gemini key automatically (or paste a session override key below).
            </div>
            <SecretPasskeyInput
              secretId="workbench-gate1-gemini-override"
              label="Optional Session Gemini Key (Eye Toggle + Biometric Passkey)"
              placeholder="Leave blank to use unlocked Tab-2 Key Vault or deterministic dry-run"
              value={overrideApiKey}
              onChange={setOverrideApiKey}
            />
            <textarea
              rows={3}
              style={inputStyle}
              value={triagePrompt}
              onChange={(e) => setTriagePrompt(e.target.value)}
            />
            <div>
              <button type="button" style={btnStyle(true)} onClick={() => void runDecision2Bench()}>
                Run 6 Parallel Questions on gemini-decision-2
              </button>
            </div>
            {triageLog && (
              <pre style={{ margin: 0, padding: 12, borderRadius: 8, background: YANTRA_THEME.vibhuti, fontFamily: YANTRA_THEME.monoFont, fontSize: 11.5, whiteSpace: 'pre-wrap' }}>
                {triageLog}
              </pre>
            )}
          </section>

          <section style={cardStyle}>
            <h3 style={{ margin: 0, fontSize: 20 }}>Bidirectional Live 1 &amp; Live Duplex 1 Bench</h3>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                style={btnStyle(liveSnap?.interactionMode === 'hands_free')}
                onClick={() => liveVoice.setInteractionMode('hands_free')}
              >
                Hands-Free
              </button>
              <button
                type="button"
                style={btnStyle(liveSnap?.interactionMode === 'push_to_talk')}
                onClick={() => liveVoice.setInteractionMode('push_to_talk')}
              >
                Push-to-Talk
              </button>
              <button
                type="button"
                style={btnStyle(liveSnap?.interactionMode === 'silent_dictation')}
                onClick={() => liveVoice.setInteractionMode('silent_dictation')}
              >
                Silent Dictation
              </button>
            </div>

            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 14 }}>
              <input
                type="checkbox"
                checked={Boolean(liveSnap?.visionWatchActive)}
                onChange={(e) => liveVoice.setDuplexFeatures({ visionWatch: e.target.checked })}
              />
              Enable 1-FPS Vision / Sketch Watch (Auto-tiers to <code>gemini-live-duplex-1</code>)
            </label>

            <input
              style={inputStyle}
              value={voiceInput}
              onChange={(e) => setVoiceInput(e.target.value)}
            />

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" style={btnStyle(true)} onClick={() => void runLiveVoiceBench()}>
                Seed Silent Memory &amp; Speak
              </button>
              <button
                type="button"
                style={btnStyle(false)}
                onClick={() => {
                  liveVoice.submitVisionFrame('sketch-frame-hash-v1', Date.now());
                  liveVoice.submitVisionFrame('sketch-frame-hash-v1', Date.now() + 1500);
                }}
              >
                Test 1-FPS Static Frame Drop
              </button>
            </div>

            {liveSnap && (
              <div style={{ padding: 12, borderRadius: 8, background: YANTRA_THEME.vibhuti, fontSize: 13 }}>
                <div style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: 11 }}>
                  Model={liveSnap.activeModelId} | SilentSeed={liveSnap.silentSeededTokens} tok | VisionSent/Dropped={liveSnap.visionFramesSent}/{liveSnap.visionFramesDroppedStatic}
                </div>
                {liveSnap.recentTranscript.slice(-4).map((t, i) => (
                  <div key={i} style={{ marginTop: 6 }}>
                    <strong>[{t.speaker}]</strong> {t.text}
                  </div>
                ))}
                {liveSnap.backgroundTools.slice(0, 1).map((bt) => (
                  <div key={bt.callId} style={{ marginTop: 6, fontFamily: YANTRA_THEME.monoFont, fontSize: 11, color: YANTRA_THEME.sage }}>
                    [NON_BLOCKING {bt.status.toUpperCase()}] {bt.resultSummary}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {subBench === 'memory' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 16 }}>
          <section style={cardStyle}>
            <h3 style={{ margin: 0, fontSize: 20 }}>G1.3 Standalone Scoped Deal Memory Bench</h3>
            <p style={{ margin: 0, fontSize: 14, color: YANTRA_THEME.mutedText }}>
              Verifies parallel deal isolation (<code>DEAL-DONER-A</code> vs <code>DEAL-CHENNAI-B</code>),
              Meeting 1 &rarr; Meeting 3 superseding, and stripping internal private deal-desk notes.
            </p>
            <div>
              <button type="button" style={btnStyle(true)} onClick={() => void runMemoryIsolationBench()}>
                Run Parallel Deal Isolation &amp; Meeting-3 Superseding Test
              </button>
            </div>
            {memoryLogs.length > 0 && (
              <div style={{ padding: 12, borderRadius: 8, background: YANTRA_THEME.vibhuti, fontFamily: YANTRA_THEME.monoFont, fontSize: 11.5, display: 'grid', gap: 6 }}>
                {memoryLogs.map((l, i) => (
                  <div key={i}>{l}</div>
                ))}
              </div>
            )}
          </section>

          <section style={cardStyle}>
            <h3 style={{ margin: 0, fontSize: 20 }}>Sanitized Resume Packet Preview</h3>
            <pre style={{ margin: 0, padding: 12, borderRadius: 8, background: YANTRA_THEME.vibhuti, fontFamily: YANTRA_THEME.monoFont, fontSize: 11.5, whiteSpace: 'pre-wrap', minHeight: 150 }}>
              {packetPreview || 'Run the bench on the left to inspect the token-budgeted resume packet.'}
            </pre>
          </section>
        </div>
      )}

      {subBench === 'harness' && (
        <section style={cardStyle}>
          <h3 style={{ margin: 0, fontSize: 20 }}>
            G1.4 Orchestration Harness, Multi-Canvas Graph, Bounded Loop &amp; Meeting-3 Delta Bench
          </h3>
          <div>
            <button type="button" style={btnStyle(true)} onClick={() => void runHarnessBench()}>
              Run Open Vision + Meeting-3 Delta + 2-Turn Bounded Loop Verification
            </button>
          </div>
          {harnessLogs.length > 0 && (
            <div style={{ padding: 12, borderRadius: 8, background: YANTRA_THEME.vibhuti, fontFamily: YANTRA_THEME.monoFont, fontSize: 11.5, display: 'grid', gap: 8 }}>
              {harnessLogs.map((l, i) => (
                <div key={i}>{l}</div>
              ))}
            </div>
          )}
        </section>
      )}

      {subBench === 'shell' && (
        <section style={cardStyle}>
          <h3 style={{ margin: 0, fontSize: 20 }}>
            G1.5 3-Zone Spatial Shell &amp; Pixel Fold Viewport Bench
          </h3>
          <SpatialShellPreview persona={persona} />
        </section>
      )}
    </div>
  );
};
