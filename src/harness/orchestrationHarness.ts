import type { Decision2Adapter } from '../models/decision2Adapter.js';
import type {
  CandidateMemory,
  CommitReport,
  ScopedMemoryManager,
} from '../memory/scopedMemory.js';
import type { CanvasBranch, DirectedGraphRunner } from './graphRunner.js';

export type ConversationStance = 'open_vision' | 'co_architect' | 'meeting_delta';

export interface VisionBrainstormOutput {
  stance: 'open_vision';
  visionHeadline: string;
  flywheels: string[];
  savedToMemory: boolean;
  optionalBridgePrompt: string;
}

export interface MeetingDeltaPreview<NodeId extends string, Payload> {
  stance: 'meeting_delta';
  meetingNumber: number;
  extractedChanges: CandidateMemory[];
  commitReport: CommitReport;
  rippledNodes: NodeId[];
  affectedStoryboardSpreads: string[];
  previewCanvas: CanvasBranch<NodeId, Payload>;
}

export class OrchestrationHarness<NodeId extends string, Payload> {
  private readonly decision2: Decision2Adapter;
  private readonly memory: ScopedMemoryManager;
  private readonly graph: DirectedGraphRunner<NodeId, Payload>;

  constructor(opts: {
    decision2: Decision2Adapter;
    memory: ScopedMemoryManager;
    graph: DirectedGraphRunner<NodeId, Payload>;
  }) {
    this.decision2 = opts.decision2;
    this.memory = opts.memory;
    this.graph = opts.graph;
  }

  public async classifyTurnStance(utterance: string): Promise<{
    stance: ConversationStance;
    confidence: number;
    latencyMs: number;
  }> {
    const batch = await this.decision2.evaluateBatch({
      sharedContext: utterance,
      questions: [
        {
          id: 'stance',
          type: 'choice',
          prompt:
            'Classify the user utterance into open vision brainstorming, multi-meeting delta update, or direct architecture shaping.',
          options: ['open_vision', 'meeting_delta', 'co_architect'],
        },
      ],
    });
    const ans = batch.answers[0];
    return {
      stance: (ans.value as ConversationStance) ?? 'co_architect',
      confidence: ans.confidence,
      latencyMs: batch.latencyMs,
    };
  }

  public async runVisionBrainstorm(params: {
    scopeId: string;
    prompt: string;
    meetingNumber?: number;
  }): Promise<VisionBrainstormOutput> {
    this.memory.appendWorkingTurn(params.scopeId, params.prompt);
    const visionHeadline =
      'Regional Sovereign AI Economy — Public Mission Anchor + Startup Compute Commons + Applied Talent Flywheel';
    const flywheels = [
      '1. Public Service Demand Anchor: Digitize regional citizen workflows (healthcare, agriculture, local language portals) as baseline utilization.',
      '2. Startup & MSME Compute Commons: Allocate metered token/compute grants so regional founders build locally instead of migrating out.',
      '3. University & Skilling Residency: Pair cluster capacity with applied AI fellowships tied directly to regional industry challenges.',
    ];

    await this.memory.proposeEntries(params.scopeId, [
      {
        category: 'vision_thesis',
        topicKey: 'primary_vision_thesis',
        statement: `${visionHeadline} (Context: "${params.prompt.slice(0, 120)}")`,
        visibility: 'shared',
        meetingNumber: params.meetingNumber ?? 1,
        tags: ['vision', 'spread_1'],
      },
    ]);

    return {
      stance: 'open_vision',
      visionHeadline,
      flywheels,
      savedToMemory: true,
      optionalBridgePrompt:
        'Saved to Spread-1 Vision Thesis. Keep exploring the economic model freely, or signal when ready to translate Citizen Services + Startup Commons into baseline workload anchors.',
    };
  }

  public async stageMeetingDelta(params: {
    scopeId: string;
    meetingNumber: number;
    debriefText: string;
    extractCandidates: (debriefText: string, meetingNumber: number) => {
      memories: CandidateMemory[];
      changedNodes: NodeId[];
      affectedSpreads: string[];
      mutatePreviewPayload: (draft: Payload) => Payload;
    };
  }): Promise<MeetingDeltaPreview<NodeId, Payload>> {
    this.memory.appendWorkingTurn(params.scopeId, params.debriefText);
    const extracted = params.extractCandidates(params.debriefText, params.meetingNumber);

    const commitReport = await this.memory.proposeEntries(
      params.scopeId,
      extracted.memories,
      async (_sid, cands) => {
        const check = await this.decision2.evaluateBatch({
          sharedContext: params.debriefText,
          questions: cands.map((c, idx) => ({
            id: `admit_${idx}`,
            type: 'noul',
            prompt: `Is "${c.statement}" a durable deal decision, constraint, rejection, or vision thesis?`,
          })),
        });
        return check.answers.map((a) => ({
          admit: Boolean(a.value) || a.confidence >= 0.5,
        }));
      }
    );

    const previewCanvas = this.graph.branchCanvas({
      label: `Meeting ${params.meetingNumber} Delta`,
      versionTag: `v1.${params.meetingNumber}-delta`,
      changedNodes: extracted.changedNodes,
      mutatePayload: extracted.mutatePreviewPayload,
    });

    const rippledNodes = (Object.keys(previewCanvas.nodeStates) as NodeId[]).filter(
      (n) => previewCanvas.nodeStates[n] === 'ripple'
    );

    await this.memory.writeCheckpoint(params.scopeId, {
      stageLabel: `Meeting ${params.meetingNumber} Delta Staged`,
      activeCanvasId: previewCanvas.canvasId,
      lastUnresolvedTradeOff: `Review ${rippledNodes.length} rippled pillar(s) from Meeting ${params.meetingNumber}`,
      nextOpenQuestion: 'Promote Meeting Delta to Active Baseline or retain as Parallel Option B?',
      meetingCount: params.meetingNumber,
    });

    return {
      stance: 'meeting_delta',
      meetingNumber: params.meetingNumber,
      extractedChanges: extracted.memories,
      commitReport,
      rippledNodes,
      affectedStoryboardSpreads: extracted.affectedSpreads,
      previewCanvas,
    };
  }
}
