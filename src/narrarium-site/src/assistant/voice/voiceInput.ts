/**
 * The ears of the voice dialogue: one controller that owns the microphone while the voice is open and decides, from the energy of the signal (the VAD of
 * `vad.ts`) and the mode the author chose, when an utterance begins and ends. Pure over ports (the media devices, the recorder, the level meter, a clock):
 * no React, no globals except the default ports, so every transition is tested with fakes.
 *
 * - The stream is opened once (`open`) with explicit echo cancellation, noise suppression and gain control, and stays open between turns: no new
 *   permission prompt, no start-up latency at each tap. `close` stops its tracks.
 * - One recorder per «take»; the MIME type is negotiated once (`pickRecordingMime`) and the file is named from what the recorder says it produced.
 * - Modes: `push` (tap to talk, tap to send: no VAD), `autoSend` (tap to talk, the VAD sends after the silence), `handsFree` (armed while the voice is open:
 *   the VAD starts and ends the utterance, also while the assistant speaks, where it is stricter and first ducks the output before it interrupts).
 * - Hands-free keeps a recorder running while it waits (a «pre-roll», renewed every few seconds) so the first syllables are not lost; while the assistant
 *   speaks no pre-roll runs (it would record the speaker), and a recorder starts at the first suspected onset instead.
 * - The level of the microphone while the assistant speaks is measured for a moment before the VAD is let loose (`settleMs`) and raises its threshold: a
 *   speaker the microphone hears does not interrupt itself.
 */
import { RECORDING_MIME_TYPES } from "@/assistant/speech";
import type { SpeechInputMode } from "@/types/settings";
import { createVad, DEFAULT_VAD_CONFIG, type Vad, type VadConfig, type VadEvent } from "./vad";

export type VoiceInputMode = SpeechInputMode;

export const VOICE_INPUT_MODES: readonly VoiceInputMode[] = ["push", "autoSend", "handsFree"];

/** What the assistant is doing to the ears' environment: nothing, working (silent but about to speak), or sounding. */
export type OutputLevel = "silent" | "busy" | "sound";

export type MicFailureKind = "denied" | "unavailable" | "unsupported" | "failed";

export class MicError extends Error {
  readonly kind: MicFailureKind;
  constructor(kind: MicFailureKind, cause?: unknown) {
    super(`The microphone cannot be used (${kind}).`);
    if (cause !== undefined) (this as { cause?: unknown }).cause = cause;
    this.name = "MicError";
    this.kind = kind;
  }
}

export function classifyMicError(error: unknown): MicFailureKind {
  const name = typeof error === "object" && error && "name" in error ? String((error as { name: unknown }).name) : "";
  if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError") return "denied";
  if (name === "NotFoundError" || name === "DevicesNotFoundError" || name === "OverconstrainedError" || name === "NotReadableError") return "unavailable";
  if (name === "TypeError") return "unsupported";
  return "failed";
}

export const MIC_CONSTRAINTS: MediaStreamConstraints = {
  audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
};

/** The first MIME type the browser's recorder supports, or `undefined` (the recorder then chooses its own, which `RecordedClip.mimeType` reports). */
export function pickRecordingMime(isTypeSupported: ((mime: string) => boolean) | undefined, candidates: readonly string[] = RECORDING_MIME_TYPES): string | undefined {
  if (typeof isTypeSupported !== "function") return undefined;
  return candidates.find((mime) => {
    try {
      return isTypeSupported(mime);
    } catch {
      return false;
    }
  });
}

export interface RecordedClip {
  blob: Blob;
  mimeType: string;
  durationMs: number;
}

export interface RecorderLike {
  readonly state: string;
  readonly mimeType: string;
  ondataavailable: ((event: { data: Blob }) => void) | null;
  onstop: (() => void) | null;
  onerror: ((event: unknown) => void) | null;
  start(): void;
  stop(): void;
}

export interface LevelMeter {
  /** RMS of the microphone now, 0..1. */
  read(): number;
  dispose(): void;
}

export interface AudioContextLike {
  readonly state: string;
  resume(): Promise<void>;
  close(): Promise<void>;
  /** Builds the analyser of a stream. */
  meter(stream: MediaStream): LevelMeter;
}

export interface InputClock {
  now(): number;
  setInterval(callback: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

export interface VoiceInputPorts {
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>;
  createRecorder(stream: MediaStream, mimeType: string | undefined): RecorderLike;
  isTypeSupported: ((mime: string) => boolean) | undefined;
  /** Created synchronously from a tap (iOS Safari starts an audio context only from a gesture); `null` where there is none. */
  createAudioContext(): AudioContextLike | null;
  stopTracks(stream: MediaStream): void;
  clock: InputClock;
}

export function browserVoiceInputPorts(): VoiceInputPorts {
  return {
    getUserMedia(constraints) {
      const devices = typeof navigator === "undefined" ? undefined : navigator.mediaDevices;
      if (!devices || typeof devices.getUserMedia !== "function") return Promise.reject(new TypeError("Media devices are not available."));
      return devices.getUserMedia(constraints);
    },
    createRecorder(stream, mimeType) {
      if (typeof MediaRecorder === "undefined") throw new TypeError("MediaRecorder is not available.");
      if (mimeType) {
        try {
          return new MediaRecorder(stream, { mimeType }) as unknown as RecorderLike;
        } catch {
          // The browser said it supports it and then refused: let it choose.
        }
      }
      return new MediaRecorder(stream) as unknown as RecorderLike;
    },
    isTypeSupported: typeof MediaRecorder !== "undefined" && typeof MediaRecorder.isTypeSupported === "function" ? (mime) => MediaRecorder.isTypeSupported(mime) : undefined,
    createAudioContext() {
      const Ctor = typeof window === "undefined" ? undefined : window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      let context: AudioContext;
      try {
        context = new Ctor();
      } catch {
        return null;
      }
      return {
        get state() {
          return context.state;
        },
        resume: () => context.resume(),
        close: () => context.close(),
        meter(stream) {
          const source = context.createMediaStreamSource(stream);
          const analyser = context.createAnalyser();
          analyser.fftSize = 1024;
          source.connect(analyser);
          const buffer = new Uint8Array(analyser.fftSize);
          return {
            read() {
              analyser.getByteTimeDomainData(buffer);
              let sum = 0;
              for (const value of buffer) {
                const normalized = (value - 128) / 128;
                sum += normalized * normalized;
              }
              return Math.sqrt(sum / buffer.length);
            },
            dispose() {
              try {
                source.disconnect();
              } catch {
                // Already gone with the stream.
              }
            },
          };
        },
      };
    },
    stopTracks(stream) {
      stream.getTracks().forEach((track) => track.stop());
    },
    clock: {
      now: () => Date.now(),
      setInterval: (callback, ms) => globalThis.setInterval(callback, ms),
      clearInterval: (handle) => globalThis.clearInterval(handle as ReturnType<typeof globalThis.setInterval>),
    },
  };
}

export type InputPhase = "closed" | "ready" | "armed" | "recording";

export type UtteranceReason = "silence" | "max-length" | "manual";

export type VoiceInputEvent =
  | { type: "phase"; phase: InputPhase; previous: InputPhase }
  /** An utterance ended (the author's tap, or the silence after speech): its clip is to be transcribed. */
  | { type: "utterance"; clip: RecordedClip; reason: UtteranceReason }
  /** Auto-send: nothing was said for a while; hands-free: a noise too short to be speech. */
  | { type: "noSpeech" }
  /** Hands-free, the assistant speaking: the author spoke (the VAD confirmed it). The assistant is to be interrupted. */
  | { type: "bargeIn" }
  /** A suspected onset while the assistant speaks: the output is to be ducked (`on`), or restored if the onset did not hold. */
  | { type: "duck"; on: boolean }
  /** The stream ended by itself (the device was unplugged, or the system took it). */
  | { type: "streamEnded" };

export interface VoiceInputOptions {
  vad?: Partial<VadConfig>;
  /** Sampling period of the analyser (default 50 ms). */
  sampleMs?: number;
  /** Hands-free: how long an idle pre-roll recorder runs before it is renewed (default 4 s). */
  prerollMs?: number;
  /** Auto-send: how long to wait for the author to start speaking (default 8 s). */
  noSpeechMs?: number;
  /** The longest take whatever the mode (default 2 minutes). */
  maxTakeMs?: number;
  /** While the assistant sounds, the VAD is held back for this long and the level of its own voice at the microphone is measured (default 450 ms). */
  settleMs?: number;
  /** How much of the measured echo the threshold covers (default 1.5 times the median, on top of the playback factor). */
  echoMargin?: number;
}

interface Take {
  recorder: RecorderLike;
  chunks: Blob[];
  startedAt: number;
  ended: Promise<void>;
  endedResolve: () => void;
}

const median = (values: number[]): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

export class VoiceInput {
  private readonly ports: VoiceInputPorts;
  private readonly options: Required<Omit<VoiceInputOptions, "vad">>;
  private readonly vadConfig: VadConfig;
  private readonly listeners = new Set<(event: VoiceInputEvent) => void>();
  private mode: VoiceInputMode = "push";
  private currentPhase: InputPhase = "closed";
  private stream: MediaStream | null = null;
  private context: AudioContextLike | null = null;
  private meter: LevelMeter | null = null;
  private timer: unknown = null;
  private vad: Vad;
  private take: Take | null = null;
  private mime: string | undefined;
  private mimeChosen = false;
  private output: OutputLevel = "silent";
  private soundSince = 0;
  private echo: number[] = [];
  private settled = true;
  private wantArmed = false;
  private opening: Promise<void> | null = null;
  private heardSpeech = false;
  private takeStartedAt = 0;
  private ducking = false;
  private lastRms = 0;
  /** The VAD of an utterance in progress was left as it was when the assistant went quiet: it is renewed when the utterance ends. */
  private staleVad = false;

  constructor(ports: VoiceInputPorts, options: VoiceInputOptions = {}) {
    this.ports = ports;
    this.vadConfig = { ...DEFAULT_VAD_CONFIG, ...options.vad };
    this.options = {
      sampleMs: options.sampleMs ?? 50,
      prerollMs: options.prerollMs ?? 4000,
      noSpeechMs: options.noSpeechMs ?? 8000,
      maxTakeMs: options.maxTakeMs ?? 120_000,
      settleMs: options.settleMs ?? 450,
      echoMargin: options.echoMargin ?? 1.5,
    };
    this.vad = createVad(this.vadConfig);
  }

  get phase(): InputPhase {
    return this.currentPhase;
  }

  get isOpen(): boolean {
    return this.stream !== null;
  }

  get level(): number {
    return this.lastRms;
  }

  /** The MIME type the recorder uses, once a take was started. */
  get recordingMime(): string | undefined {
    return this.mime;
  }

  subscribe(listener: (event: VoiceInputEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  setMode(mode: VoiceInputMode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    if (mode !== "handsFree") this.disarm();
  }

  get currentMode(): VoiceInputMode {
    return this.mode;
  }

  /** From a tap, synchronously: creates the audio context and starts it, as iOS Safari wants. Idempotent. */
  prime(): void {
    this.context ??= this.ports.createAudioContext();
    if (this.context && this.context.state === "suspended") void this.context.resume().catch(() => undefined);
  }

  /** Opens the microphone (once). Rejects with a `MicError`. */
  open(): Promise<void> {
    if (this.stream) return Promise.resolve();
    this.opening ??= this.doOpen().finally(() => {
      this.opening = null;
    });
    return this.opening;
  }

  private async doOpen(): Promise<void> {
    this.prime();
    let stream: MediaStream;
    try {
      stream = await this.ports.getUserMedia(MIC_CONSTRAINTS);
    } catch (error) {
      throw new MicError(classifyMicError(error), error);
    }
    this.stream = stream;
    if (!this.mimeChosen) {
      this.mime = pickRecordingMime(this.ports.isTypeSupported);
      this.mimeChosen = true;
    }
    try {
      this.meter = this.context?.meter(stream) ?? null;
    } catch {
      this.meter = null;
    }
    for (const track of stream.getAudioTracks?.() ?? []) {
      track.addEventListener?.("ended", () => {
        if (this.stream !== stream) return;
        this.close();
        this.emit({ type: "streamEnded" });
      });
    }
    this.timer = this.ports.clock.setInterval(() => this.tick(), this.options.sampleMs);
    this.setPhase("ready");
    if (this.wantArmed) this.startArming();
  }

  /** Stops everything and gives the microphone back. */
  close(): void {
    this.wantArmed = false;
    this.discardTake();
    if (this.timer !== null) this.ports.clock.clearInterval(this.timer);
    this.timer = null;
    this.meter?.dispose();
    this.meter = null;
    if (this.stream) this.ports.stopTracks(this.stream);
    this.stream = null;
    const context = this.context;
    this.context = null;
    if (context) void context.close().catch(() => undefined);
    this.vad.reset();
    this.heardSpeech = false;
    this.setDucking(false);
    this.setPhase("closed");
  }

  /** Hands-free: from now on the VAD starts and ends the utterances (opens the microphone if it is not open). */
  async arm(): Promise<void> {
    this.wantArmed = true;
    if (!this.stream) await this.open();
    else this.startArming();
  }

  disarm(): void {
    this.wantArmed = false;
    if (this.currentPhase === "armed") {
      this.discardTake();
      this.vad.reset();
      this.setPhase(this.stream ? "ready" : "closed");
    }
  }

  /** The tap that starts talking: a take begins (in hands-free the pre-roll already running is kept). */
  async startRecording(): Promise<void> {
    await this.open();
    if (this.currentPhase === "recording") return;
    this.vad.reset();
    this.heardSpeech = false;
    if (!this.take) this.startTake();
    this.takeStartedAt = this.take?.startedAt ?? this.ports.clock.now();
    this.setPhase("recording");
  }

  /** The tap that sends: the take ends and its clip comes as an `utterance` (nothing, when it is empty). */
  async finish(reason: UtteranceReason = "manual"): Promise<void> {
    if (this.currentPhase !== "recording") return;
    await this.endUtterance(reason);
  }

  /** The take is thrown away. */
  cancel(): void {
    this.discardTake();
    this.vad.reset();
    this.heardSpeech = false;
    this.setDucking(false);
    if (this.stream) this.setPhase(this.wantArmed && this.mode === "handsFree" ? "armed" : "ready");
    if (this.wantArmed && this.stream) this.rearmIfSilent();
  }

  /** What the assistant does to the room: tells the VAD to be stricter and measures its own echo. */
  setOutput(level: OutputLevel): void {
    if (level === this.output) return;
    const previous = this.output;
    this.output = level;
    this.vad.setPlayback(level !== "silent");
    if (level === "sound" && previous !== "sound") {
      this.soundSince = this.ports.clock.now();
      this.echo = [];
      this.settled = false;
      this.vad.reset();
      this.vad.setPlayback(true);
    } else if (level !== "sound" && previous === "sound") {
      this.restoreVad();
    }
    if (level === "silent") {
      this.setDucking(false);
      if (this.currentPhase === "armed") this.rearmIfSilent();
    } else if (this.currentPhase === "armed" && this.take && !this.heardSpeech) {
      // The pre-roll would record the speaker: it is dropped, a take starts at the first onset.
      this.discardTake();
    }
  }

  get outputLevel(): OutputLevel {
    return this.output;
  }

  /** Hands-free is listening, with nothing said yet. */
  get isArmed(): boolean {
    return this.currentPhase === "armed";
  }

  // ─── internals ──────────────────────────────────────────────────────────────

  private emit(event: VoiceInputEvent): void {
    for (const listener of [...this.listeners]) listener(event);
  }

  private setPhase(next: InputPhase): void {
    if (next === this.currentPhase) return;
    const previous = this.currentPhase;
    this.currentPhase = next;
    this.emit({ type: "phase", phase: next, previous });
  }

  private setDucking(on: boolean): void {
    if (this.ducking === on) return;
    this.ducking = on;
    this.emit({ type: "duck", on });
  }

  private startArming(): void {
    if (this.mode !== "handsFree" || !this.stream) return;
    if (this.currentPhase === "recording") return;
    this.vad.reset();
    this.vad.setPlayback(this.output !== "silent");
    this.heardSpeech = false;
    this.setPhase("armed");
    this.rearmIfSilent();
  }

  /** A pre-roll recorder runs while hands-free waits and the assistant is silent. */
  private rearmIfSilent(): void {
    if (this.currentPhase !== "armed" || this.output !== "silent" || this.take) return;
    this.startTake();
  }

  private startTake(): void {
    if (!this.stream) return;
    let recorder: RecorderLike;
    try {
      recorder = this.ports.createRecorder(this.stream, this.mime);
    } catch {
      return;
    }
    let endedResolve!: () => void;
    const ended = new Promise<void>((resolve) => {
      endedResolve = resolve;
    });
    const take: Take = { recorder, chunks: [], startedAt: this.ports.clock.now(), ended, endedResolve };
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) take.chunks.push(event.data);
    };
    recorder.onstop = () => take.endedResolve();
    recorder.onerror = () => take.endedResolve();
    this.take = take;
    try {
      recorder.start();
    } catch {
      this.take = null;
    }
  }

  private discardTake(): void {
    const take = this.take;
    this.take = null;
    if (!take) return;
    take.recorder.ondataavailable = null;
    take.recorder.onstop = null;
    take.recorder.onerror = null;
    if (take.recorder.state !== "inactive") {
      try {
        take.recorder.stop();
      } catch {
        // Already stopped.
      }
    }
  }

  private async endUtterance(reason: UtteranceReason): Promise<void> {
    const take = this.take;
    this.take = null;
    this.vad.reset();
    this.heardSpeech = false;
    this.setDucking(false);
    const afterwards: InputPhase = this.wantArmed && this.mode === "handsFree" ? "armed" : this.stream ? "ready" : "closed";
    this.setPhase(afterwards);
    if (this.staleVad && this.output !== "sound") {
      this.staleVad = false;
      this.restoreVad();
    }
    if (afterwards === "armed") this.rearmIfSilent();
    if (!take) return;
    const durationMs = Math.max(0, this.ports.clock.now() - take.startedAt);
    if (take.recorder.state !== "inactive") {
      try {
        take.recorder.stop();
      } catch {
        take.endedResolve();
      }
    } else take.endedResolve();
    await take.ended;
    const mimeType = take.recorder.mimeType || this.mime || "audio/webm";
    const blob = new Blob(take.chunks, { type: mimeType });
    if (blob.size === 0) {
      this.emit({ type: "noSpeech" });
      return;
    }
    this.emit({ type: "utterance", clip: { blob, mimeType, durationMs }, reason });
  }

  private restoreVad(): void {
    if (this.currentPhase === "recording") {
      // Mid-utterance (the author spoke over the assistant): the detector that heard it start is the one that hears it end.
      this.vad.setPlayback(this.output !== "silent");
      this.staleVad = true;
      return;
    }
    this.vad = createVad(this.vadConfig);
    this.vad.setPlayback(this.output !== "silent");
  }

  /** The threshold after the echo was measured: the speaker's own level is not speech. */
  private adaptToEcho(): void {
    const level = median(this.echo);
    this.echo = [];
    const minSpeechRms = Math.min(0.2, Math.max(this.vadConfig.minSpeechRms, level * this.options.echoMargin));
    this.vad = createVad({ ...this.vadConfig, minSpeechRms });
    this.vad.setPlayback(true);
  }

  private vadRuns(): boolean {
    if (this.mode === "handsFree") return this.currentPhase === "armed" || this.currentPhase === "recording";
    if (this.mode === "autoSend") return this.currentPhase === "recording";
    return false;
  }

  private tick(): void {
    if (!this.stream) return;
    const now = this.ports.clock.now();
    const rms = this.meter ? this.meter.read() : 0;
    this.lastRms = rms;
    if (this.currentPhase === "recording" && now - this.takeStartedAt >= this.options.maxTakeMs) {
      void this.endUtterance("max-length");
      return;
    }
    if (!this.settled) {
      this.echo.push(rms);
      if (now - this.soundSince < this.options.settleMs) return;
      this.settled = true;
      this.adaptToEcho();
      return;
    }
    if (!this.vadRuns()) return;
    for (const event of this.vad.push(rms, now)) this.onVad(event, now);
    if (this.currentPhase === "armed" && this.take && !this.heardSpeech && this.vad.phase() === "idle" && now - this.take.startedAt >= this.options.prerollMs) {
      this.discardTake();
      this.rearmIfSilent();
    }
    if (this.mode === "autoSend" && this.currentPhase === "recording" && !this.heardSpeech && now - this.takeStartedAt >= this.options.noSpeechMs) {
      this.discardTake();
      this.vad.reset();
      this.setPhase("ready");
      this.emit({ type: "noSpeech" });
    }
  }

  private onVad(event: VadEvent, _now: number): void {
    switch (event.type) {
      case "onset":
        // Only reported while the assistant speaks: duck it, and start recording at once so the first word is not lost.
        if (this.mode !== "handsFree") break;
        this.setDucking(true);
        if (!this.take) this.startTake();
        break;
      case "onsetRejected":
        this.setDucking(false);
        if (this.currentPhase === "armed" && this.take && this.output !== "silent") this.discardTake();
        break;
      case "speechStart": {
        this.heardSpeech = true;
        if (this.mode === "handsFree" && this.currentPhase === "armed") {
          const interrupts = this.output !== "silent";
          if (!this.take) this.startTake();
          this.takeStartedAt = this.take?.startedAt ?? this.ports.clock.now();
          this.setPhase("recording");
          this.setDucking(false);
          if (interrupts) this.emit({ type: "bargeIn" });
        }
        break;
      }
      case "speechEnd":
        if (this.currentPhase === "recording") void this.endUtterance(event.reason);
        break;
      case "tooShort":
        this.heardSpeech = false;
        this.setDucking(false);
        if (this.mode === "handsFree" && this.currentPhase === "armed") {
          this.discardTake();
          this.rearmIfSilent();
          this.emit({ type: "noSpeech" });
        }
        break;
    }
  }
}
