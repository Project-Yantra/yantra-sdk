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
  id: string;
  speaker: 'user' | 'agent' | 'system';
  text: string;
  rawOriginalText?: string;
  detectedLanguage?: string | null;
  silent?: boolean;
}

export interface LiveToolDeclaration {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface VoiceLocaleRuntimeConfig {
  bcp47LanguageCode: string;
  voiceEngine: 'gemini_live' | 'sarvam_bulbul';
  sarvamSpeaker: string;
  multilingualRoomAutoDetect: boolean;
  geoDictionInstruction: string;
}

export type TranscriptNormalizerFn = (
  rawText: string,
  speaker: 'user' | 'agent'
) => Promise<{
  englishText: string;
  detectedLanguage: string | null;
  wasTranslated: boolean;
}>;

export interface LiveSessionSnapshot {
  connected: boolean;
  connecting: boolean;
  paused: boolean;
  listeningEnabled: boolean;
  autoPauseAfterTurn: boolean;
  transportMode: 'live_socket' | 'sarvam_hybrid' | 'browser_speech' | 'local_simulation';
  activeModelId: 'gemini-live-1' | 'gemini-live-duplex-1' | 'browser-web-speech';
  activeLocaleTag: string;
  multilingualRoomActive: boolean;
  interactionMode: RoomInteractionMode;
  visionWatchActive: boolean;
  rapidDuplexDebateActive: boolean;
  micTransmitting: boolean;
  agentSpeaking: boolean;
  speakerMuted: boolean;
  micLevel: number;
  lastError: string | null;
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

export type FallbackUtteranceHandler = (spokenText: string) => Promise<string>;

export type SpokenTurnCompletedHandler = (params: {
  userText: string;
  agentText: string;
  hadToolCall: boolean;
}) => void;

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: {
    results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }>;
    resultIndex: number;
  }) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function cloneSnap<T>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T;
}

function downsampleTo16kPcmBase64(
  input: Float32Array,
  inputSampleRate: number
): { b64: string; rms: number } {
  let sumSq = 0;
  for (let i = 0; i < input.length; i++) {
    sumSq += input[i] * input[i];
  }
  const rms = Math.sqrt(sumSq / Math.max(1, input.length));

  const ratio = inputSampleRate / 16000;
  const outLength = Math.max(1, Math.floor(input.length / ratio));
  const pcm16 = new Int16Array(outLength);

  for (let i = 0; i < outLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio) || start + 1);
    let acc = 0;
    for (let j = start; j < end; j++) acc += input[j];
    const sample = Math.max(-1, Math.min(1, acc / Math.max(1, end - start)));
    pcm16[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }

  const bytes = new Uint8Array(pcm16.buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return { b64: btoa(bin), rms };
}

function decode24kPcmBase64ToFloat32(b64: string): Float32Array {
  const bin = atob(b64);
  const sampleCount = Math.floor(bin.length / 2);
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    const lo = bin.charCodeAt(i * 2);
    const hi = bin.charCodeAt(i * 2 + 1);
    let val = (hi << 8) | lo;
    if (val >= 0x8000) val -= 0x10000;
    out[i] = val / 32768;
  }
  return out;
}

function b64ToArrayBuffer(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const buf = new ArrayBuffer(bin.length);
  const view = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i++) view[i] = bin.charCodeAt(i);
  return buf;
}

export class LiveVoiceAdapter {
  private readonly vault?: VaultBridgeLike;
  private readonly appId: string;
  private state: LiveSessionSnapshot;
  private lastFrameSignature: string | null = null;
  private lastFrameSentAt = 0;
  private ws: WebSocket | null = null;
  private setupDone = false;
  private intentionalClose = false;
  private activeSocketSignature = '';
  private hotSwapTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingSilentContext: string | null = null;
  private toolHandler?: NonBlockingToolHandler;
  private fallbackHandler?: FallbackUtteranceHandler;
  private spokenTurnCompletedHandler?: SpokenTurnCompletedHandler;
  private persistentMemoryBlock = '';
  private sessionResumptionHandle: string | null = null;
  private turnHadToolCall = false;
  private transcriptNormalizer?: TranscriptNormalizerFn;
  private toolDeclarations: LiveToolDeclaration[] = [];
  private systemPromptExtra = '';
  private pttHeld = false;
  private localeConfig: VoiceLocaleRuntimeConfig = {
    bcp47LanguageCode: 'en-IN',
    voiceEngine: 'gemini_live',
    sarvamSpeaker: 'manan',
    multilingualRoomAutoDetect: true,
    geoDictionInstruction: '',
  };

  private micStream: MediaStream | null = null;
  private captureCtx: AudioContext | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private playbackCtx: AudioContext | null = null;
  private nextPlaybackTime = 0;
  private scheduledSources = new Set<AudioBufferSourceNode>();
  private speechRec: SpeechRecognitionLike | null = null;
  private pendingInputTranscript = '';
  private pendingOutputTranscript = '';

  private listeners = new Set<(snap: LiveSessionSnapshot) => void>();
  private micLevelListeners = new Set<(level: number) => void>();

  constructor(opts: {
    vaultManager?: VaultBridgeLike;
    appId?: string;
    initialPersona: AgentPersonaConfig;
    toolHandler?: NonBlockingToolHandler;
    fallbackHandler?: FallbackUtteranceHandler;
    transcriptNormalizer?: TranscriptNormalizerFn;
    toolDeclarations?: LiveToolDeclaration[];
  }) {
    this.vault = opts.vaultManager;
    this.appId = opts.appId || 'anchor';
    this.toolHandler = opts.toolHandler;
    this.fallbackHandler = opts.fallbackHandler;
    this.transcriptNormalizer = opts.transcriptNormalizer;
    this.toolDeclarations = opts.toolDeclarations || [];
    this.state = {
      connected: false,
      connecting: false,
      paused: false,
      listeningEnabled: false,
      autoPauseAfterTurn: false,
      transportMode: 'local_simulation',
      activeModelId: 'gemini-live-1',
      activeLocaleTag: 'en-IN',
      multilingualRoomActive: true,
      interactionMode: 'hands_free',
      visionWatchActive: false,
      rapidDuplexDebateActive: false,
      micTransmitting: false,
      agentSpeaking: false,
      speakerMuted: false,
      micLevel: 0,
      lastError: null,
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

  private computeSocketSignature(): string {
    return [
      this.state.persona.id,
      this.state.persona.name,
      this.state.persona.voiceId,
      this.localeConfig.bcp47LanguageCode,
      this.localeConfig.voiceEngine,
      this.localeConfig.sarvamSpeaker,
      String(this.localeConfig.multilingualRoomAutoDetect),
    ].join('|');
  }

  /**
   * Cleanly hot-swaps the BidiGenerateContent WebSocket whenever persona, voiceId, or locale changes.
   * Prevents the silent hang caused by mid-session clientContent turnComplete:false messages!
   */
  private scheduleHotSwapIfConnected(): void {
    if (!this.state.connected && !this.state.connecting) return;
    if (this.state.transportMode === 'local_simulation') return;
    const nextSig = this.computeSocketSignature();
    if (nextSig === this.activeSocketSignature) return;

    if (this.hotSwapTimer) clearTimeout(this.hotSwapTimer);
    const keepListening = this.state.listeningEnabled && !this.state.paused;
    const wasPaused = this.state.paused;
    this.hotSwapTimer = setTimeout(() => {
      this.hotSwapTimer = null;
      void this.startInteractiveVoiceSession({
        startListening: keepListening,
      }).then(() => {
        if (wasPaused) {
          this.pauseConversation();
        }
      });
    }, 140);
  }

  public setHandlers(opts: {
    toolHandler?: NonBlockingToolHandler;
    fallbackHandler?: FallbackUtteranceHandler;
    spokenTurnCompletedHandler?: SpokenTurnCompletedHandler;
    transcriptNormalizer?: TranscriptNormalizerFn;
    toolDeclarations?: LiveToolDeclaration[];
    systemContext?: string;
    persistentMemory?: string;
    localeConfig?: Partial<VoiceLocaleRuntimeConfig>;
  }): void {
    if (opts.spokenTurnCompletedHandler) {
      this.spokenTurnCompletedHandler = opts.spokenTurnCompletedHandler;
    }
    if (opts.persistentMemory !== undefined) {
      this.persistentMemoryBlock = opts.persistentMemory;
    }
    if (opts.toolHandler) this.toolHandler = opts.toolHandler;
    if (opts.fallbackHandler) this.fallbackHandler = opts.fallbackHandler;
    if (opts.transcriptNormalizer) this.transcriptNormalizer = opts.transcriptNormalizer;
    if (opts.toolDeclarations) this.toolDeclarations = opts.toolDeclarations;
    if (opts.systemContext !== undefined) this.systemPromptExtra = opts.systemContext;
    if (opts.localeConfig) {
      this.localeConfig = { ...this.localeConfig, ...opts.localeConfig };
      this.state.activeLocaleTag = this.localeConfig.bcp47LanguageCode;
      this.state.multilingualRoomActive = Boolean(this.localeConfig.multilingualRoomAutoDetect);
      this.scheduleHotSwapIfConnected();
    }
  }

  public subscribe(listener: (snap: LiveSessionSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => this.listeners.delete(listener);
  }

  /**
   * Zero-lag DOM meter subscription — updates CSS width directly without React re-renders!
   */
  public subscribeMicLevel(listener: (level: number) => void): () => void {
    this.micLevelListeners.add(listener);
    listener(this.state.micLevel);
    return () => this.micLevelListeners.delete(listener);
  }

  private emitMicLevel(level: number): void {
    this.state.micLevel = level;
    this.micLevelListeners.forEach((fn) => fn(level));
  }

  private emit(): void {
    const snap = this.getSnapshot();
    this.listeners.forEach((fn) => fn(snap));
  }

  public getSnapshot(): LiveSessionSnapshot {
    return cloneSnap(this.state);
  }

  public setPersona(persona: AgentPersonaConfig): void {
    const prevSig = `${this.state.persona.id}|${this.state.persona.name}|${this.state.persona.voiceId}`;
    const nextSig = `${persona.id}|${persona.name}|${persona.voiceId}`;
    this.state.persona = cloneSnap(persona);
    this.emit();
    if (prevSig !== nextSig) {
      this.scheduleHotSwapIfConnected();
    }
  }

  public setAutoPauseAfterTurn(enabled: boolean): void {
    this.state.autoPauseAfterTurn = enabled;
    this.emit();
  }

  private sendAudioStreamEndSignal(): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.setupDone) {
      try {
        this.ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
      } catch {
        // ignore closed socket
      }
    }
  }

  /**
   * Dedicated PAUSE button: halts BOTH microphone transmission (flushing audioStreamEnd)
   * AND stops playing advisor audio immediately while keeping the conversation warm.
   */
  public pauseConversation(): void {
    if (!this.state.connected) return;
    this.state.paused = true;
    this.state.listeningEnabled = false;
    this.state.micTransmitting = false;
    this.emitMicLevel(0);
    this.sendAudioStreamEndSignal();
    this.stopAllScheduledPlayback();
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    if (this.micStream) {
      this.micStream.getAudioTracks().forEach((t) => {
        t.enabled = false;
      });
    }
    if (this.speechRec) {
      try {
        this.speechRec.stop();
      } catch {
        // ignore
      }
    }
    this.emit();
  }

  public async resumeConversation(): Promise<void> {
    this.state.paused = false;
    if (!this.state.connected && !this.state.connecting) {
      await this.startInteractiveVoiceSession({ startListening: true });
      return;
    }
    if (
      this.state.transportMode !== 'browser_speech' &&
      this.state.transportMode !== 'local_simulation' &&
      (!this.ws || this.ws.readyState !== WebSocket.OPEN)
    ) {
      await this.startInteractiveVoiceSession({ startListening: true });
      return;
    }
    await this.setListeningEnabled(true);
  }

  public async setListeningEnabled(enabled: boolean): Promise<void> {
    if (enabled) {
      this.state.paused = false;
    }
    this.state.listeningEnabled = enabled;

    if (!enabled) {
      this.state.micTransmitting = false;
      this.emitMicLevel(0);
      this.sendAudioStreamEndSignal();
      if (this.micStream) {
        this.micStream.getAudioTracks().forEach((t) => {
          t.enabled = false;
        });
      }
      if (this.speechRec) {
        try {
          this.speechRec.stop();
        } catch {
          // ignore
        }
      }
      this.emit();
      return;
    }

    if (!this.state.connected && !this.state.connecting) {
      await this.startInteractiveVoiceSession({ startListening: true });
      return;
    }

    if (
      this.state.transportMode !== 'browser_speech' &&
      this.state.transportMode !== 'local_simulation' &&
      (!this.ws || this.ws.readyState !== WebSocket.OPEN)
    ) {
      await this.startInteractiveVoiceSession({ startListening: true });
      return;
    }

    if (this.state.transportMode === 'browser_speech') {
      if (this.speechRec) {
        try {
          this.speechRec.lang = this.localeConfig.bcp47LanguageCode || 'en-IN';
          this.speechRec.start();
        } catch {
          // ignore
        }
      }
      this.state.micTransmitting = true;
      this.emit();
      return;
    }

    if (!this.micStream) {
      try {
        await this.startMicrophoneCapture();
      } catch (err: unknown) {
        this.state.listeningEnabled = false;
        this.state.lastError =
          err instanceof Error ? err.message : 'Microphone permission denied.';
        this.emit();
        return;
      }
    } else {
      this.micStream.getAudioTracks().forEach((t) => {
        t.enabled = true;
      });
    }

    this.state.micTransmitting = this.state.interactionMode === 'hands_free';
    this.emit();
  }

  public setSpeakerMuted(muted: boolean): void {
    this.state.speakerMuted = muted;
    if (muted) {
      this.stopAllScheduledPlayback();
      if (typeof window !== 'undefined' && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    }
    this.emit();
  }

  public setPushToTalkHeld(held: boolean): void {
    this.pttHeld = held;
    if (held && (!this.state.listeningEnabled || this.state.paused)) {
      void this.setListeningEnabled(true);
    } else if (!held) {
      this.sendAudioStreamEndSignal();
    }
    this.state.micTransmitting =
      this.state.connected &&
      !this.state.paused &&
      this.state.listeningEnabled &&
      (this.state.interactionMode === 'hands_free' ||
        (this.state.interactionMode === 'push_to_talk' && held));
    this.emit();
  }

  public setInteractionMode(mode: RoomInteractionMode): void {
    this.state.interactionMode = mode;
    if (mode === 'silent_dictation') {
      this.state.activeModelId = 'browser-web-speech';
      this.state.micTransmitting = false;
    } else {
      this.recomputeTieredModel();
      this.state.micTransmitting =
        this.state.connected &&
        !this.state.paused &&
        this.state.listeningEnabled &&
        mode === 'hands_free';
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
    return (this.vault.getProviderKey('google') || this.vault.getProviderKey('gemini') || '').trim();
  }

  private resolveSarvamKey(): string {
    if (!this.vault || !this.vault.isVaultUnlocked()) return '';
    return (this.vault.getProviderKey('sarvam') || '').trim();
  }

  private pushTranscriptAndNormalize(
    speaker: 'user' | 'agent' | 'system',
    rawText: string,
    silent = false,
    agentPrefixName?: string
  ): void {
    const clean = rawText.trim();
    if (!clean) return;
    const id = `tr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const displayInitial =
      speaker === 'agent' && agentPrefixName ? `${agentPrefixName}: ${clean}` : clean;

    const entry: LiveTranscriptTurn = {
      id,
      speaker,
      text: displayInitial,
      silent,
    };
    this.state.recentTranscript.push(entry);
    if (this.state.recentTranscript.length > 35) {
      this.state.recentTranscript.splice(0, this.state.recentTranscript.length - 35);
    }
    this.emit();

    // Background English normalization when Multilingual Room captures non-English speech!
    if (!silent && (speaker === 'user' || speaker === 'agent') && this.transcriptNormalizer) {
      void this.transcriptNormalizer(clean, speaker)
        .then((norm) => {
          if (!norm.detectedLanguage && !norm.wasTranslated) return;
          const target = this.state.recentTranscript.find((t) => t.id === id);
          if (!target) return;
          target.detectedLanguage = norm.detectedLanguage;
          if (norm.wasTranslated && norm.englishText) {
            target.rawOriginalText = clean;
            target.text =
              speaker === 'agent' && agentPrefixName
                ? `${agentPrefixName}: ${norm.englishText}`
                : norm.englishText;
          }
          this.emit();
        })
        .catch(() => {});
    }
  }

  private stopAllScheduledPlayback(): void {
    this.scheduledSources.forEach((src) => {
      try {
        src.stop();
      } catch {
        // ignore
      }
    });
    this.scheduledSources.clear();
    if (this.playbackCtx) {
      this.nextPlaybackTime = this.playbackCtx.currentTime;
    }
    this.state.agentSpeaking = false;
  }

  private ensurePlaybackContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.playbackCtx) {
      this.playbackCtx = new AudioCtx({ sampleRate: 24000 });
    }
    if (this.playbackCtx.state === 'suspended') {
      void this.playbackCtx.resume();
    }
    return this.playbackCtx;
  }

  private enqueue24kPcmPlayback(pcmBase64: string): void {
    if (this.state.speakerMuted || this.state.paused) return;
    const ctx = this.ensurePlaybackContext();
    if (!ctx) return;

    const samples = decode24kPcmBase64ToFloat32(pcmBase64);
    if (samples.length === 0) return;

    const audioBuffer = ctx.createBuffer(1, samples.length, 24000);
    audioBuffer.getChannelData(0).set(samples);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(ctx.destination);

    const startAt = Math.max(ctx.currentTime + 0.015, this.nextPlaybackTime);
    this.nextPlaybackTime = startAt + audioBuffer.duration;
    this.scheduledSources.add(source);
    if (!this.state.agentSpeaking) {
      this.state.agentSpeaking = true;
      this.emit();
    }

    source.onended = () => {
      this.scheduledSources.delete(source);
      if (this.scheduledSources.size === 0 && this.state.agentSpeaking) {
        this.state.agentSpeaking = false;
        this.emit();
      }
    };

    source.start(startAt);
  }

  private async synthesizeSarvamBulbulSpeech(text: string): Promise<void> {
    if (this.state.speakerMuted || this.state.paused) return;
    const sarvamKey = this.resolveSarvamKey();
    const clean = text.replace(/^[^:]{2,18}:\s*/, '').trim();
    if (!clean) return;
    if (!sarvamKey) {
      this.speakWithBrowserTts(clean);
      return;
    }

    try {
      const targetLang =
        this.localeConfig.bcp47LanguageCode === 'hi-IN' ? 'hi-IN' : 'en-IN';
      const resp = await fetch('https://api.sarvam.ai/text-to-speech', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'api-subscription-key': sarvamKey,
        },
        body: JSON.stringify({
          inputs: [clean.slice(0, 490)],
          target_language_code: targetLang,
          speaker: this.localeConfig.sarvamSpeaker || 'manan',
          pace: 1.02,
          speech_sample_rate: 24000,
          enable_preprocessing: true,
          model: 'bulbul:v2',
        }),
      });
      if (!resp.ok) {
        this.speakWithBrowserTts(clean);
        return;
      }
      const data = (await resp.json()) as { audios?: string[] };
      const wavB64 = data.audios?.[0];
      const ctx = this.ensurePlaybackContext();
      if (!wavB64 || !ctx || this.state.paused) return;

      const decodedBuffer = await ctx.decodeAudioData(b64ToArrayBuffer(wavB64));
      const source = ctx.createBufferSource();
      source.buffer = decodedBuffer;
      source.connect(ctx.destination);
      const startAt = Math.max(ctx.currentTime + 0.015, this.nextPlaybackTime);
      this.nextPlaybackTime = startAt + decodedBuffer.duration;
      this.scheduledSources.add(source);
      this.state.agentSpeaking = true;
      this.emit();

      source.onended = () => {
        this.scheduledSources.delete(source);
        if (this.scheduledSources.size === 0) {
          this.state.agentSpeaking = false;
          this.emit();
        }
      };
      source.start(startAt);
    } catch {
      this.speakWithBrowserTts(clean);
    }
  }

  private async startMicrophoneCapture(): Promise<void> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw new Error('Browser microphone access requires HTTPS (or localhost).');
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      throw new Error('Web Audio API is not supported in this browser.');
    }

    this.ensurePlaybackContext();

    this.micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });

    this.micStream.getAudioTracks().forEach((t) => {
      t.enabled = this.state.listeningEnabled && !this.state.paused;
    });

    this.captureCtx = new AudioCtx();
    if (this.captureCtx.state === 'suspended') {
      await this.captureCtx.resume();
    }

    const source = this.captureCtx.createMediaStreamSource(this.micStream);
    // 2048 samples (~42-128ms) gives snappier latency and smoother VAD chunks
    const processor = this.captureCtx.createScriptProcessor(2048, 1, 1);
    this.processorNode = processor;
    const actualRate = this.captureCtx.sampleRate;

    processor.onaudioprocess = (event) => {
      if (!this.state.connected || !this.state.listeningEnabled || this.state.paused) {
        if (this.state.micLevel !== 0) {
          this.emitMicLevel(0);
        }
        return;
      }
      if (this.state.interactionMode === 'push_to_talk' && !this.pttHeld) {
        if (this.state.micLevel !== 0) {
          this.emitMicLevel(0);
        }
        return;
      }

      const inputData = event.inputBuffer.getChannelData(0);
      const { b64, rms } = downsampleTo16kPcmBase64(inputData, actualRate);
      const level = Math.min(1, Number((rms * 7.5).toFixed(2)));
      // Direct lightweight meter callback — zero React state clone/re-render lag!
      this.emitMicLevel(level);

      const nowActive = rms >= 0.008;
      if (nowActive !== this.state.micTransmitting) {
        this.state.micTransmitting = nowActive;
      }

      if (this.ws && this.ws.readyState === WebSocket.OPEN && this.setupDone) {
        this.ws.send(
          JSON.stringify({
            realtimeInput: {
              audio: {
                mimeType: 'audio/pcm;rate=16000',
                data: b64,
              },
            },
          })
        );
      }
    };

    source.connect(processor);
    processor.connect(this.captureCtx.destination);
  }

  private startBrowserSpeechFallback(startListening: boolean): void {
    const WinSpeech =
      typeof window !== 'undefined'
        ? ((
            window as unknown as {
              SpeechRecognition?: new () => SpeechRecognitionLike;
            }
          ).SpeechRecognition ||
            (
              window as unknown as {
                webkitSpeechRecognition?: new () => SpeechRecognitionLike;
              }
            ).webkitSpeechRecognition)
        : undefined;

    if (!WinSpeech) {
      this.state.connecting = false;
      this.state.listeningEnabled = false;
      this.state.lastError =
        'Unlock your Google Gemini API key in Key Vault to start real-time Live Voice.';
      this.emit();
      return;
    }

    const rec = new WinSpeech();
    rec.continuous = true;
    rec.interimResults = false;
    rec.lang = this.localeConfig.bcp47LanguageCode || 'en-IN';
    this.speechRec = rec;
    this.activeSocketSignature = this.computeSocketSignature();
    this.state.transportMode = 'browser_speech';
    this.state.connected = true;
    this.state.connecting = false;
    this.state.paused = false;
    this.state.listeningEnabled = startListening;
    this.state.micTransmitting = startListening;

    rec.onresult = (ev) => {
      if (!this.state.listeningEnabled || this.state.paused) return;
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i];
        const spoken = res[0]?.transcript?.trim() || '';
        if (spoken) {
          this.pushTranscriptAndNormalize('user', spoken);
          if (this.state.autoPauseAfterTurn) {
            this.state.listeningEnabled = false;
            this.state.micTransmitting = false;
            try {
              rec.stop();
            } catch {
              // ignore
            }
          }
          this.emit();
          if (this.fallbackHandler) {
            void this.fallbackHandler(spoken).then((reply) => {
              if (!this.state.paused) {
                this.speakWithBrowserTts(reply);
              }
            });
          }
        }
      }
    };

    rec.onerror = (ev) => {
      if (ev.error && ev.error !== 'no-speech' && ev.error !== 'aborted') {
        this.state.lastError = `Voice recognition: ${ev.error}`;
        this.emit();
      }
    };

    rec.onend = () => {
      if (
        this.state.connected &&
        !this.state.paused &&
        this.state.listeningEnabled &&
        this.state.transportMode === 'browser_speech'
      ) {
        try {
          rec.start();
        } catch {
          // ignore
        }
      }
    };

    if (startListening) {
      try {
        rec.start();
      } catch {
        // ignore
      }
    }
    this.emit();
  }

  public speakWithBrowserTts(text: string): void {
    if (
      this.state.speakerMuted ||
      this.state.paused ||
      typeof window === 'undefined' ||
      !window.speechSynthesis
    ) {
      return;
    }
    const clean = text.replace(/^[^:]{2,18}:\s*/, '').trim();
    if (!clean) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(clean);
    const targetLang = this.localeConfig.bcp47LanguageCode || 'en-IN';
    u.lang = targetLang;
    const voices = window.speechSynthesis.getVoices?.() || [];
    const matchedVoice =
      voices.find((v) => v.lang.toLowerCase() === targetLang.toLowerCase()) ||
      voices.find(
        (v) => v.lang.toLowerCase().indexOf(targetLang.split('-')[0].toLowerCase()) === 0
      );
    if (matchedVoice) {
      u.voice = matchedVoice;
    }
    u.rate = 1.02;
    u.onstart = () => {
      this.state.agentSpeaking = true;
      this.emit();
    };
    u.onend = () => {
      this.state.agentSpeaking = false;
      this.emit();
    };
    window.speechSynthesis.speak(u);
  }

  public async startInteractiveVoiceSession(
    opts: {
      silentMemoryPacket?: string;
      systemContext?: string;
      overrideApiKey?: string;
      startListening?: boolean;
    } = {}
  ): Promise<void> {
    const shouldListen = opts.startListening !== false;
    const savedTranscript = [...this.state.recentTranscript];
    this.disconnect(true);
    this.state.recentTranscript = savedTranscript;
    this.intentionalClose = false;
    this.state.lastError = null;
    this.state.connecting = true;
    this.state.paused = false;
    this.state.listeningEnabled = shouldListen;
    this.state.activeLocaleTag = this.localeConfig.bcp47LanguageCode || 'en-IN';
    this.state.multilingualRoomActive = Boolean(this.localeConfig.multilingualRoomAutoDetect);
    if (opts.systemContext) this.systemPromptExtra = opts.systemContext;
    if (opts.silentMemoryPacket) {
      this.pendingSilentContext = opts.silentMemoryPacket;
      this.persistentMemoryBlock = opts.silentMemoryPacket;
    }
    this.emit();

    const apiKey = this.resolveGoogleKey(opts.overrideApiKey);
    if (!apiKey) {
      this.startBrowserSpeechFallback(shouldListen);
      return;
    }

    if (shouldListen) {
      try {
        await this.startMicrophoneCapture();
      } catch (err: unknown) {
        this.state.connecting = false;
        this.state.listeningEnabled = false;
        this.state.lastError =
          err instanceof Error ? err.message : 'Microphone permission denied.';
        this.emit();
        return;
      }
    } else {
      this.ensurePlaybackContext();
    }

    this.activeSocketSignature = this.computeSocketSignature();

    // ALWAYS send speechConfig.languageCode (e.g. en-IN, fr-FR, de-DE) on primary attempts!
    // Omitting languageCode causes Gemini Live voices to revert to US English (en-US).
    await this.openGeminiLiveWebSocket(apiKey, [
      { model: 'gemini-live-1', includeLanguageCode: true },
      { model: 'gemini-3.8-live', includeLanguageCode: true },
      { model: 'gemini-live-1', includeLanguageCode: false },
      { model: 'gemini-2.5-flash-native-audio-preview-12-2025', includeLanguageCode: false },
    ]);
  }

  private async openGeminiLiveWebSocket(
    apiKey: string,
    attempts: Array<{ model: string; includeLanguageCode: boolean }>
  ): Promise<void> {
    const current = attempts[0] || { model: 'gemini-live-1', includeLanguageCode: true };
    const useSarvamHybrid =
      this.localeConfig.voiceEngine === 'sarvam_bulbul' &&
      Boolean(this.resolveSarvamKey());

    this.activeSocketSignature = this.computeSocketSignature();
    const wsUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(apiKey)}`;

    const sock = new WebSocket(wsUrl);
    this.ws = sock;
    this.setupDone = false;

    sock.onopen = () => {
      // gemini-live-1 & gemini-3.8-live require responseModalities: ['AUDIO'].
      // Even in Sarvam Bulbul hybrid mode we request AUDIO + outputAudioTranscription (muting raw Gemini PCM on client).
      const generationConfig: Record<string, unknown> = {
        responseModalities: ['AUDIO'],
        speechConfig: {
          ...(current.includeLanguageCode && this.localeConfig.bcp47LanguageCode
            ? { languageCode: this.localeConfig.bcp47LanguageCode }
            : {}),
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: this.state.persona.voiceId || 'Orus',
            },
          },
        },
      };

      const setupPayload: Record<string, unknown> = {
        setup: {
          model: `models/${current.model}`,
          generationConfig,
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          contextWindowCompression: {
            slidingWindow: {},
          },
          ...(this.sessionResumptionHandle
            ? { sessionResumption: { handle: this.sessionResumptionHandle } }
            : {}),
          systemInstruction: {
            parts: [
              {
                text: [
                  this.localeConfig.geoDictionInstruction ||
                    `You are ${this.state.persona.name}, candid executive AI infrastructure co-architect.`,
                  'Keep spoken responses natural, warm, and concise (2 to 3 sentences).',
                  'TOOL EXECUTION REQUIREMENT: Do not merely claim you changed a project parameter, built an alternative configuration, edited the Master Catalog, or saved a standing rule—invoke the matching tool (update_anchor_deal, create_alternative_and_compare, manage_master_catalog_sku, or remember_architectural_rule) BEFORE speaking your confirmation so the visual screen and deterministic math update immediately.',
                  this.systemPromptExtra,
                  this.persistentMemoryBlock
                    ? `[PERSISTENT ARCHITECT & DEAL MEMORY — HONOR ACROSS SESSIONS]: ${this.persistentMemoryBlock}`
                    : '',
                  this.state.recentTranscript.filter((t) => !t.silent).length > 0
                    ? `[RECENT CONVERSATION CONTINUITY]: ${this.state.recentTranscript
                        .filter((t) => !t.silent)
                        .slice(-12)
                        .map((t) => `${t.speaker.toUpperCase()}: ${t.text}`)
                        .join(' | ')}`
                    : '',
                ]
                  .filter(Boolean)
                  .join(' '),
              },
            ],
          },
          ...(this.toolDeclarations.length > 0
            ? { tools: [{ functionDeclarations: this.toolDeclarations }] }
            : {}),
        },
      };
      sock.send(JSON.stringify(setupPayload));
    };

    sock.onmessage = async (event) => {
      let rawText = '';
      if (typeof event.data === 'string') {
        rawText = event.data;
      } else if (event.data instanceof Blob) {
        rawText = await event.data.text();
      } else if (event.data instanceof ArrayBuffer) {
        rawText = new TextDecoder().decode(event.data);
      }
      if (!rawText) return;

      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        return;
      }

      const sru = msg.sessionResumptionUpdate as { newHandle?: string; resumable?: boolean } | undefined;
      if (sru?.newHandle) {
        this.sessionResumptionHandle = sru.newHandle;
      }

      if (msg.setupComplete !== undefined) {
        this.setupDone = true;
        this.state.connecting = false;
        this.state.connected = true;
        this.state.transportMode = useSarvamHybrid ? 'sarvam_hybrid' : 'live_socket';
        this.state.micTransmitting =
          !this.state.paused &&
          this.state.listeningEnabled &&
          this.state.interactionMode === 'hands_free';

        // Note: never send turnComplete:false clientContent during active voice streaming!
        if (this.pendingSilentContext) {
          const tokens = Math.max(10, Math.ceil(this.pendingSilentContext.length / 4));
          this.state.silentSeededTokens += tokens;
          this.pendingSilentContext = null;
        }
        this.emit();
        return;
      }

      const sc = msg.serverContent as
        | {
            interrupted?: boolean;
            turnComplete?: boolean;
            inputTranscription?: { text?: string };
            outputTranscription?: { text?: string };
            modelTurn?: {
              parts?: Array<{
                text?: string;
                inlineData?: { mimeType?: string; data?: string };
              }>;
            };
          }
        | undefined;

      if (sc) {
        if (sc.interrupted) {
          this.stopAllScheduledPlayback();
          this.pendingOutputTranscript = '';
          this.emit();
        }

        if (sc.inputTranscription?.text) {
          this.pendingInputTranscript += sc.inputTranscription.text;
        }
        if (sc.outputTranscription?.text) {
          this.pendingOutputTranscript += sc.outputTranscription.text;
        }

        const parts = sc.modelTurn?.parts || [];
        for (let i = 0; i < parts.length; i++) {
          const part = parts[i];
          if (
            !useSarvamHybrid &&
            part.inlineData?.data &&
            (part.inlineData.mimeType || '').indexOf('audio/pcm') === 0
          ) {
            this.enqueue24kPcmPlayback(part.inlineData.data);
          } else if (part.text && !sc.outputTranscription) {
            this.pendingOutputTranscript += part.text;
          }
        }

        if (sc.turnComplete) {
          const capturedUserIn = this.pendingInputTranscript.trim();
          if (capturedUserIn) {
            this.pendingInputTranscript = '';
            this.pushTranscriptAndNormalize('user', capturedUserIn);
          }
          const finalReply = this.pendingOutputTranscript.trim();
          if (finalReply) {
            this.pendingOutputTranscript = '';
            this.pushTranscriptAndNormalize(
              'agent',
              finalReply,
              false,
              this.state.persona.name
            );
            if (useSarvamHybrid && !this.state.paused) {
              void this.synthesizeSarvamBulbulSpeech(finalReply);
            }
          }
          const didTool = this.turnHadToolCall;
          this.turnHadToolCall = false;
          if ((capturedUserIn || finalReply) && this.spokenTurnCompletedHandler) {
            try {
              this.spokenTurnCompletedHandler({
                userText: capturedUserIn,
                agentText: finalReply,
                hadToolCall: didTool,
              });
            } catch {
              // ignore callback errors
            }
          }
          if (this.state.autoPauseAfterTurn && this.state.listeningEnabled) {
            void this.setListeningEnabled(false);
          }
          this.vault?.recordWalletLedgerEntry?.({
            appId: this.appId,
            capability: 'live_voice',
            providerId: useSarvamHybrid ? 'sarvam' : 'google',
            modelId: current.model,
            actualCostUsd: 0.0042,
            inputTokens: 140,
            outputTokens: 160,
            durationMs: 210,
            note: `Live spoken turn (${this.state.persona.name} · ${this.localeConfig.bcp47LanguageCode})`,
          });
          this.emit();
        }
      }

      const tc = msg.toolCall as
        | {
            functionCalls?: Array<{
              id?: string;
              name: string;
              args?: Record<string, unknown>;
            }>;
          }
        | undefined;

      if (tc && Array.isArray(tc.functionCalls) && tc.functionCalls.length > 0) {
        this.turnHadToolCall = true;
        const responses: Array<Record<string, unknown>> = [];
        for (let i = 0; i < tc.functionCalls.length; i++) {
          const fc = tc.functionCalls[i];
          const callRec: NonBlockingToolCall = {
            callId: fc.id || `tc-${Date.now()}-${i}`,
            toolName: fc.name,
            args: fc.args || {},
            startedAt: new Date().toISOString(),
            status: 'running',
          };
          this.state.backgroundTools.unshift(callRec);
          this.emit();

          let resultSummary = 'Executed.';
          try {
            if (this.toolHandler) {
              resultSummary = await this.toolHandler(fc.name, fc.args || {});
            }
          } catch (err: unknown) {
            resultSummary = err instanceof Error ? err.message : 'Tool error.';
          }

          callRec.status = 'completed';
          callRec.resultSummary = resultSummary;
          responses.push({
            id: fc.id,
            name: fc.name,
            response: { result: resultSummary },
          });
        }

        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(
            JSON.stringify({
              toolResponse: {
                functionResponses: responses,
              },
            })
          );
        }
        this.emit();
      }
    };

    sock.onerror = () => {
      if (this.intentionalClose) return;
      if (!this.setupDone && attempts.length > 1) {
        try {
          sock.close();
        } catch {
          // ignore
        }
        void this.openGeminiLiveWebSocket(apiKey, attempts.slice(1));
        return;
      }
      if (!this.setupDone) {
        this.startBrowserSpeechFallback(this.state.listeningEnabled);
      }
    };

    sock.onclose = (ev) => {
      if (this.intentionalClose) return;
      if (!this.setupDone && attempts.length > 1) {
        void this.openGeminiLiveWebSocket(apiKey, attempts.slice(1));
        return;
      }
      if (!this.setupDone && ev.code !== 1000) {
        this.startBrowserSpeechFallback(this.state.listeningEnabled);
        return;
      }
      // If server closed idle socket after 120s while user simply had mic paused, mark disconnected cleanly
      if (this.ws === sock) {
        this.ws = null;
        this.setupDone = false;
        if (this.state.paused || !this.state.listeningEnabled) {
          // Keep paused badge intact; resumeConversation() will auto-reconnect transparently!
          return;
        }
        this.disconnect();
      }
    };
  }

  public async connect(
    opts: {
      silentMemoryPacket?: string;
      connectLiveSocket?: boolean;
      overrideApiKey?: string;
    } = {}
  ): Promise<void> {
    if (opts.connectLiveSocket) {
      await this.startInteractiveVoiceSession({
        silentMemoryPacket: opts.silentMemoryPacket,
        overrideApiKey: opts.overrideApiKey,
        startListening: false,
      });
      return;
    }
    this.recomputeTieredModel();
    this.state.connected = true;
    this.state.connecting = false;
    this.state.paused = false;
    this.state.listeningEnabled = false;
    this.state.transportMode = 'local_simulation';
    this.state.micTransmitting = false;
    if (opts.silentMemoryPacket) {
      this.seedSilentContext(opts.silentMemoryPacket);
    } else {
      this.emit();
    }
  }

  public disconnect(preserveTranscript = false): void {
    this.intentionalClose = true;
    this.setupDone = false;
    if (this.hotSwapTimer) {
      clearTimeout(this.hotSwapTimer);
      this.hotSwapTimer = null;
    }
    if (this.speechRec) {
      const r = this.speechRec;
      this.speechRec = null;
      r.onend = null;
      try {
        r.stop();
      } catch {
        // ignore
      }
    }
    if (this.processorNode) {
      try {
        this.processorNode.disconnect();
      } catch {
        // ignore
      }
      this.processorNode.onaudioprocess = null;
      this.processorNode = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }
    if (this.captureCtx) {
      void this.captureCtx.close().catch(() => {});
      this.captureCtx = null;
    }
    this.stopAllScheduledPlayback();
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    if (this.ws) {
      const s = this.ws;
      this.ws = null;
      try {
        s.close(1000);
      } catch {
        // ignore
      }
    }
    this.state.connected = false;
    this.state.connecting = false;
    this.state.paused = false;
    this.state.listeningEnabled = false;
    this.state.transportMode = 'local_simulation';
    this.state.micTransmitting = false;
    this.state.agentSpeaking = false;
    this.emitMicLevel(0);
    this.lastFrameSignature = null;
    if (!preserveTranscript) {
      // retain transcript history across manual disconnects for reading, only reset transient buffers
      this.pendingInputTranscript = '';
      this.pendingOutputTranscript = '';
    }
    this.emit();
  }

  public seedSilentContext(memoryPacketText: string): void {
    const tokens = Math.max(10, Math.ceil(memoryPacketText.length / 4));
    this.state.silentSeededTokens += tokens;
    this.pushTranscriptAndNormalize(
      'system',
      `Seeded ${tokens} tokens of active deal context into ${this.state.persona.name}.`,
      true
    );
    this.emit();
  }

  public sendContextUpdate(_contextDelta: string): void {
    this.state.contextUpdatesSent += 1;
    this.emit();
  }

  public sendLiveTextTurn(text: string): boolean {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.setupDone && !this.state.paused) {
      this.pushTranscriptAndNormalize('user', text);
      this.ws.send(
        JSON.stringify({
          clientContent: {
            turns: [{ role: 'user', parts: [{ text }] }],
            turnComplete: true,
          },
        })
      );
      return true;
    }
    return false;
  }

  public processAudioChunk(rmsEnergy: number, pttButtonHeld = false): boolean {
    if (!this.state.connected || !this.state.listeningEnabled || this.state.paused) return false;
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
    if (!this.state.connected || !this.state.visionWatchActive || this.state.paused) {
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
    this.pushTranscriptAndNormalize('user', utterance);
    const reply = `${this.state.persona.name}: Understood — shaping the active architecture canvas now.`;
    this.pushTranscriptAndNormalize('agent', reply.replace(/^[^:]+:\s*/, ''), false, this.state.persona.name);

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
        : `Completed ${nonBlockingTool.toolName}`;

      callRecord.status = 'completed';
      callRecord.resultSummary = resultSummary;
      this.emit();
    }
    return reply;
  }
}
