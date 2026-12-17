import type { AgentPersonaConfig } from '../personas/agentPersonas.js';
import type { VaultBridgeLike } from './decision2Adapter.js';

export type RoomInteractionMode = 'hands_free' | 'push_to_talk' | 'silent_dictation';

export interface NonBlockingToolCall {
  callId: string;
  toolName: string;
  args: Record<string, unknown>;
  startedAt: string;
  status: 'running' | 'completed';
  resultSummary?: string;
}

export interface LiveTranscriptTurn {
  speaker: 'user' | 'agent' | 'system';
  text: string;
  silent?: boolean;
}

export interface LiveSessionSnapshot {
  connected: boolean;
  transportMode: 'live_socket' | 'local_simulation';
  activeModelId: 'gemini-live-1' | 'gemini-live-duplex-1' | 'browser-web-speech';
  interactionMode: RoomInteractionMode;
  visionWatchActive: boolean;
  rapidDuplexDebateActive: boolean;
  micTransmitting: boolean;
  vadSuppressedFrames: number;
  visionFramesSent: number;
  visionFramesDroppedStatic: number;
  silentSeededTokens: number;
  contextUpdatesSent: number;
  persona: AgentPersonaConfig;
  recentTranscript: LiveTranscriptTurn[];
  backgroundTools: NonBlockingToolCall[];
}

export type NonBlockingToolHandler = (
  toolName: string,
  args: Record<string, unknown>
) => Promise<string>;

function cloneSnap<T>(val: T): T {
  const g = globalThis as unknown as { structuredClone?: <U>(x: U) => U };
  if (typeof g.structuredClone === 'function') return g.structuredClone(val);
  return JSON.parse(JSON.stringify(val)) as T;
}

export class LiveVoiceAdapter {
  private readonly vault?: VaultBridgeLike;
  private readonly appId: string;
  private state: LiveSessionSnapshot;
  private lastFrameSignature: string | null = null;
  private lastFrameSentAt = 0;
  private ws: WebSocket | null = null;
  private toolHandler?: NonBlockingToolHandler;
  private listeners = new Set<(snap: LiveSessionSnapshot) => void>();

  constructor(opts: {
    vaultManager?: VaultBridgeLike;
    appId?: string;
    initialPersona: AgentPersonaConfig;
    toolHandler?: NonBlockingToolHandler;
  }) {
    this.vault = opts.vaultManager;
    this.appId = opts.appId || 'app-shell';
    this.toolHandler = opts.toolHandler;
    this.state = {
      connected: false,
      transportMode: 'local_simulation',
      activeModelId: 'gemini-live-1',
      interactionMode: 'hands_free',
      visionWatchActive: false,
      rapidDuplexDebateActive: false,
      micTransmitting: false,
      vadSuppressedFrames: 0,
      visionFramesSent: 0,
      visionFramesDroppedStatic: 0,
      silentSeededTokens: 0,
      contextUpdatesSent: 0,
      persona: cloneSnap(opts.initialPersona),
      recentTranscript: [],
      backgroundTools: [],
    };
  }

  public subscribe(listener: (snap: LiveSessionSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    const snap = this.getSnapshot();
    this.listeners.forEach((fn) => fn(snap));
  }

  public getSnapshot(): LiveSessionSnapshot {
    return cloneSnap(this.state);
  }

  public setPersona(persona: AgentPersonaConfig): void {
    this.state.persona = cloneSnap(persona);
    if (this.state.connected) {
      this.sendContextUpdate(`Persona switched to ${persona.name} (${persona.toneSummary})`);
    } else {
      this.emit();
    }
  }

  public setInteractionMode(mode: RoomInteractionMode): void {
    this.state.interactionMode = mode;
    if (mode === 'silent_dictation') {
      this.state.activeModelId = 'browser-web-speech';
      this.state.micTransmitting = false;
    } else {
      this.recomputeTieredModel();
      this.state.micTransmitting = this.state.connected && mode === 'hands_free';
    }
    this.emit();
  }

  public setDuplexFeatures(opts: { visionWatch?: boolean; rapidDuplexDebate?: boolean }): void {
    if (opts.visionWatch !== undefined) {
      this.state.visionWatchActive = opts.visionWatch;
    }
    if (opts.rapidDuplexDebate !== undefined) {
      this.state.rapidDuplexDebateActive = opts.rapidDuplexDebate;
    }
    this.recomputeTieredModel();
    this.emit();
  }

  private recomputeTieredModel(): void {
    if (this.state.interactionMode === 'silent_dictation') {
      this.state.activeModelId = 'browser-web-speech';
      return;
    }
    const needsDuplex = this.state.visionWatchActive || this.state.rapidDuplexDebateActive;
    this.state.activeModelId = needsDuplex ? 'gemini-live-duplex-1' : 'gemini-live-1';
  }

  private resolveGoogleKey(overrideKey?: string): string {
    if (overrideKey && overrideKey.trim()) return overrideKey.trim();
    if (!this.vault || !this.vault.isVaultUnlocked()) return '';
    return (
      this.vault.getProviderKey('google') ||
      this.vault.getProviderKey('gemini') ||
      ''
    ).trim();
  }

  public async connect(opts: {
    silentMemoryPacket?: string;
    connectLiveSocket?: boolean;
    overrideApiKey?: string;
  } = {}): Promise<void> {
    this.recomputeTieredModel();
    this.state.connected = true;
    this.state.micTransmitting = this.state.interactionMode === 'hands_free';
    this.state.transportMode = 'local_simulation';

    const apiKey = this.resolveGoogleKey(opts.overrideApiKey);
    if (opts.connectLiveSocket && apiKey && typeof WebSocket !== 'undefined') {
      try {
        const wsUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(apiKey)}`;
        const sock = new WebSocket(wsUrl);
        this.ws = sock;
        this.state.transportMode = 'live_socket';
        sock.onopen = () => {
          sock.send(
            JSON.stringify({
              setup: {
                model: `models/${this.state.activeModelId}`,
                generationConfig: {
                  responseModalities: ['AUDIO'],
                  speechConfig: {
                    voiceConfig: {
                      prebuiltVoiceConfig: { voiceName: this.state.persona.voiceId },
                    },
                  },
                },
                systemInstruction: {
                  parts: [
                    {
                      text: `You are ${this.state.persona.name}. ${this.state.persona.toneSummary} Keep spoken responses crisp (2-3 sentences), explore vision questions freely without premature hardware forms, and delegate all numeric calculations to NON_BLOCKING tools.`,
                    },
                  ],
                },
              },
            })
          );
        };
        sock.onerror = () => {
          this.state.transportMode = 'local_simulation';
          this.emit();
        };
      } catch {
        this.ws = null;
        this.state.transportMode = 'local_simulation';
      }
    }

    if (opts.silentMemoryPacket) {
      this.seedSilentContext(opts.silentMemoryPacket);
    } else {
      this.emit();
    }
  }

  public disconnect(): void {
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore close errors
      }
      this.ws = null;
    }
    this.state.connected = false;
    this.state.transportMode = 'local_simulation';
    this.state.micTransmitting = false;
    this.lastFrameSignature = null;
    this.emit();
  }

  public seedSilentContext(memoryPacketText: string): void {
    const tokens = Math.max(10, Math.ceil(memoryPacketText.length / 4));
    this.state.silentSeededTokens += tokens;
    this.state.recentTranscript.push({
      speaker: 'system',
      text: `[input_mode="silent"] Seeded ${tokens} tokens of scoped deal memory into ${this.state.activeModelId}.`,
      silent: true,
    });
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(
        JSON.stringify({
          clientContent: {
            inputMode: 'silent',
            turns: [{ role: 'user', parts: [{ text: memoryPacketText }] }],
            turnComplete: false,
          },
        })
      );
    }
    this.emit();
  }

  public sendContextUpdate(contextDelta: string): void {
    this.state.contextUpdatesSent += 1;
    this.state.recentTranscript.push({
      speaker: 'system',
      text: `[send_context_update] ${contextDelta}`,
      silent: true,
    });
    this.emit();
  }

  public processAudioChunk(rmsEnergy: number, pttButtonHeld = false): boolean {
    if (!this.state.connected) return false;
    if (this.state.interactionMode === 'push_to_talk' && !pttButtonHeld) {
      this.state.micTransmitting = false;
      this.state.vadSuppressedFrames += 1;
      this.emit();
      return false;
    }
    if (rmsEnergy < 0.018) {
      this.state.vadSuppressedFrames += 1;
      this.emit();
      return false;
    }
    this.state.micTransmitting = true;
    this.emit();
    return true;
  }

  public submitVisionFrame(frameSignature: string, nowMs = Date.now()): boolean {
    if (!this.state.connected || !this.state.visionWatchActive) {
      return false;
    }
    if (nowMs - this.lastFrameSentAt < 1000) {
      return false;
    }
    if (frameSignature === this.lastFrameSignature) {
      this.state.visionFramesDroppedStatic += 1;
      this.emit();
      return false;
    }
    this.lastFrameSignature = frameSignature;
    this.lastFrameSentAt = nowMs;
    this.state.visionFramesSent += 1;
    this.emit();
    return true;
  }

  public async sendUserUtterance(
    utterance: string,
    nonBlockingTool?: { toolName: string; args: Record<string, unknown> }
  ): Promise<string> {
    if (!this.state.connected) {
      await this.connect();
    }
    this.state.recentTranscript.push({ speaker: 'user', text: utterance });

    let reply = `${this.state.persona.name}: Understood. We can shape this step cleanly without locking premature hardware forms.`;
    const low = utterance.toLowerCase();
    if (low.includes('economy') || low.includes('donor') || low.includes('ecosystem') || low.includes('flywheel')) {
      reply = `${this.state.persona.name}: A regional AI economy stands on three mutually reinforcing pillars—citizen-service baseline demand, subsidized startup compute credits, and applied university residencies. Shall I capture that as our Spread-1 Vision Thesis before we touch cluster sizing?`;
    } else if (nonBlockingTool) {
      reply = `${this.state.persona.name}: Triggering ${nonBlockingTool.toolName} asynchronously in the background while we continue talking—watch the right canvas update.`;
    }

    this.state.recentTranscript.push({ speaker: 'agent', text: reply });

    const isDuplex = this.state.activeModelId === 'gemini-live-duplex-1';
    const estAudioCost =
      this.state.transportMode === 'live_socket'
        ? Number(((isDuplex ? 0.09 : 0.005) * 0.2 + (isDuplex ? 0.105 : 0.018) * 0.2).toFixed(6))
        : 0;

    this.vault?.recordWalletLedgerEntry?.({
      appId: this.appId,
      capability: 'live_voice',
      providerId: 'google',
      modelId: this.state.activeModelId,
      actualCostUsd: estAudioCost,
      inputTokens: Math.ceil(utterance.length / 4),
      outputTokens: Math.ceil(reply.length / 4),
      durationMs: isDuplex ? 165 : 205,
      note: `Persona=${this.state.persona.name} (${this.state.transportMode})`,
    });

    this.emit();

    if (nonBlockingTool) {
      const callRecord: NonBlockingToolCall = {
        callId: `tool-${Date.now()}`,
        toolName: nonBlockingTool.toolName,
        args: nonBlockingTool.args,
        startedAt: new Date().toISOString(),
        status: 'running',
      };
      this.state.backgroundTools.unshift(callRecord);
      this.emit();

      const resultSummary = this.toolHandler
        ? await this.toolHandler(nonBlockingTool.toolName, nonBlockingTool.args)
        : `Completed ${nonBlockingTool.toolName} (${JSON.stringify(nonBlockingTool.args)})`;

      callRecord.status = 'completed';
      callRecord.resultSummary = resultSummary;
      this.emit();
    }

    return reply;
  }
}
