/**
 * The ears and mouth of the voice dialogue: adapters that make the speech queue's ports (`SpeechEngine`, `PhrasePlayer`) out of the speech module's
 * single-clip functions. The AI engine plays on one shared `<audio>` element that is unlocked at the first tap (iOS Safari plays nothing from an
 * element that was never started by a gesture); the browser engine speaks one utterance at a time, so every stop is exact.
 */
import type { AppSettings } from "@/types/settings";
import { browserSpeechAvailable, createClipSynthesizer, speakBrowserClip, speechLangOf, type ClipSynthesizer, type SynthesizedClip } from "@/assistant/speech";
import type { PhrasePlayer, PreparedClip, SpeechEngine } from "./speechQueue";

/** The part of an `<audio>` element the engine uses (a fake in the tests). */
export interface AudioElementLike {
  src: string;
  volume?: number;
  onended: ((event?: unknown) => void) | null;
  onerror: ((event?: unknown) => void) | null;
  play(): Promise<void>;
  pause(): void;
  removeAttribute(name: string): void;
}

export interface SharedAudio {
  /** True once an element was started by a gesture: later clips may be played from any code. */
  readonly unlocked: boolean;
  /** Call from a tap: plays a tenth of a second of silence through the shared element. Idempotent; a refused attempt may be retried at the next tap. */
  unlock(): Promise<boolean>;
  /** Plays a clip on the shared element. Resolves when it ended, or at once (silent) when `signal` aborts; rejects when playback fails. */
  play(url: string, signal: AbortSignal): Promise<void>;
  pause(): void;
  resume(): void;
  /** Silences whatever sounds right now, locally. */
  stop(): void;
  /** The level of the clips, 0..1 (the author's voice is heard over a quieter assistant before it is interrupted). */
  setVolume(volume: number): void;
}

/** A silent mono 8 kHz 8-bit WAV of `ms` milliseconds, as a data URI. */
export function silentWavDataUri(ms = 100): string {
  const sampleRate = 8000;
  const samples = Math.max(1, Math.round((sampleRate * ms) / 1000));
  const bytes = new Uint8Array(44 + samples);
  const view = new DataView(bytes.buffer);
  const text = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) bytes[offset + index] = value.charCodeAt(index);
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + samples, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, "data");
  view.setUint32(40, samples, true);
  bytes.fill(128, 44);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `data:audio/wav;base64,${btoa(binary)}`;
}

export interface SharedAudioOptions {
  create?: () => AudioElementLike;
  /** Also unlocks the browser synthesiser (its first `speak()` must come from a gesture on iOS). Default: on when the browser has one. */
  unlockSpeech?: () => void;
}

/** Zero-volume empty utterance: the first `speechSynthesis.speak()` of a page must be inside a gesture on iOS. */
function unlockBrowserSpeech(): void {
  if (!browserSpeechAvailable()) return;
  try {
    const utterance = new SpeechSynthesisUtterance("");
    utterance.volume = 0;
    window.speechSynthesis.speak(utterance);
  } catch {
    // Best effort: the dialogue still works where the synthesiser needs no unlock.
  }
}

export function createSharedAudio(options: SharedAudioOptions = {}): SharedAudio {
  const create = options.create ?? (() => new Audio() as unknown as AudioElementLike);
  const unlockSpeech = options.unlockSpeech ?? unlockBrowserSpeech;
  let element: AudioElementLike | null = null;
  let unlocked = false;
  let current: object | null = null;
  let pausedByUs = false;
  let volume = 1;

  const audio = (): AudioElementLike => {
    if (!element) {
      element = create();
      element.volume = volume;
    }
    return element;
  };

  return {
    get unlocked() {
      return unlocked;
    },
    async unlock() {
      unlockSpeech();
      if (unlocked) return true;
      try {
        const target = audio();
        target.src = silentWavDataUri();
        await target.play();
        target.pause();
        target.removeAttribute("src");
        unlocked = true;
      } catch {
        unlocked = false;
      }
      return unlocked;
    },
    play(url, signal) {
      return new Promise<void>((resolve, reject) => {
        if (signal.aborted) {
          resolve();
          return;
        }
        const target = audio();
        const token = {};
        current = token;
        pausedByUs = false;
        const finish = (settle: () => void) => {
          if (current !== token) return;
          current = null;
          pausedByUs = false;
          signal.removeEventListener("abort", onAbort);
          target.onended = null;
          target.onerror = null;
          settle();
        };
        const onAbort = () => {
          try {
            target.pause();
          } catch {
            // Nothing sounds anyway.
          }
          finish(resolve);
        };
        signal.addEventListener("abort", onAbort, { once: true });
        target.onended = () => finish(resolve);
        target.onerror = () => finish(() => reject(new Error("Audio playback failed.")));
        target.src = url;
        target.play().catch((error: unknown) => finish(() => (signal.aborted ? resolve() : reject(error))));
      });
    },
    pause() {
      if (current === null || !element) return;
      pausedByUs = true;
      element.pause();
    },
    resume() {
      if (current === null || !pausedByUs || !element) return;
      pausedByUs = false;
      void element.play().catch(() => undefined);
    },
    stop() {
      if (!element) return;
      try {
        element.pause();
      } catch {
        // Nothing sounds anyway.
      }
    },
    setVolume(next) {
      volume = Math.min(1, Math.max(0, next));
      if (element) element.volume = volume;
    },
  };
}

let shared: SharedAudio | null = null;

/** The one audio element of the page's voice dialogue (created at the first use, unlocked by the first tap). */
export function sharedAudio(): SharedAudio {
  shared ??= createSharedAudio();
  return shared;
}

/** To be called from every tap that starts or continues a voice turn: unlocks the output devices of the page. */
export function unlockVoiceOutput(): Promise<boolean> {
  return sharedAudio().unlock();
}

/**
 * The suspected start of the author's voice while the assistant speaks (hands-free): the AI voice goes quieter, the browser voice is paused (an utterance in progress
 * has no volume); if the author does not go on, everything is restored.
 */
export function duckVoiceOutput(on: boolean): void {
  sharedAudio().setVolume(on ? 0.25 : 1);
  if (!browserSpeechAvailable()) return;
  try {
    if (on) window.speechSynthesis.pause();
    else if (window.speechSynthesis.paused) window.speechSynthesis.resume();
  } catch {
    // Best effort.
  }
}

export interface BrowserEngineOptions {
  voiceName: string;
  rate: number;
  /** BCP-47 tag, or a function of the sentence when sentences carry their own language. */
  lang: string | ((text: string) => string);
  speak?: typeof speakBrowserClip;
}

/** The browser's voice: no synthesis step, the clip is the utterance. Fed one sentence at a time by a queue with no prefetch. */
export function createBrowserSpeechEngine(options: BrowserEngineOptions): SpeechEngine {
  const speak = options.speak ?? speakBrowserClip;
  const langOf = typeof options.lang === "function" ? options.lang : () => options.lang as string;
  return {
    async synthesize(text, signal) {
      signal.throwIfAborted();
      const clip: PreparedClip = {
        play: (playSignal) => speak(text, { voiceName: options.voiceName, rate: options.rate, lang: langOf(text), signal: playSignal }),
      };
      return clip;
    },
    pause() {
      if (browserSpeechAvailable()) window.speechSynthesis.pause();
    },
    resume() {
      if (browserSpeechAvailable()) window.speechSynthesis.resume();
    },
    stop() {
      if (browserSpeechAvailable()) window.speechSynthesis.cancel();
    },
  };
}

/** The waiting phrases are always said by the browser voice: free, local, instant. */
export function createPhrasePlayer(options: BrowserEngineOptions): PhrasePlayer {
  const speak = options.speak ?? speakBrowserClip;
  const langOf = typeof options.lang === "function" ? options.lang : () => options.lang as string;
  return (text, signal) => speak(text, { voiceName: options.voiceName, rate: options.rate, lang: langOf(text), signal });
}

export interface AiEngineOptions {
  synthesizer: Pick<ClipSynthesizer, "synthesize">;
  audio: SharedAudio;
  /** Used when the route answers «use the browser voice» for a clip. */
  browser?: SpeechEngine;
}

/** The AI voice: the clip is the audio fetched from the `tts` route, played on the shared element. */
export function createAiSpeechEngine(options: AiEngineOptions): SpeechEngine {
  const { audio } = options;
  return {
    async synthesize(text, signal) {
      const made: SynthesizedClip | null = await options.synthesizer.synthesize(text, signal);
      if (!made) {
        if (!options.browser) throw new Error("The text-to-speech route has no voice for this clip.");
        return options.browser.synthesize(text, signal);
      }
      let played = false;
      return {
        async play(playSignal) {
          try {
            await audio.play(made.url, playSignal);
            played = !playSignal.aborted;
            made.settle(played);
          } catch (error) {
            made.settle(false, error);
            throw error;
          }
        },
        release() {
          URL.revokeObjectURL(made.url);
          made.settle(played);
        },
      };
    },
    pause: () => audio.pause(),
    resume: () => audio.resume(),
    stop: () => audio.stop(),
  };
}

export interface TurnSpeech {
  engine: SpeechEngine | null;
  /** For a clip the main engine could not make: the browser voice, when the route allows it. */
  fallbackEngine?: SpeechEngine;
  phrasePlayer?: PhrasePlayer;
  /** Clips synthesised ahead: 2 for the AI voice, 0 for the browser voice (it queues natively and is fed one sentence at a time). */
  prefetch: number;
  /** The AI request is asked again by the router's retry policy already: the queue asks once. */
  retries: number;
  /** `no-voice` when the device has no voice and no AI route exists: the answer stays written. */
  silent: "no-voice" | null;
  dispose(): void;
}

export interface TurnSpeechInput {
  settings: AppSettings;
  accountScope: string | null;
  signal: AbortSignal;
  language: "it" | "en";
  /** Test seam. */
  audio?: SharedAudio;
}

/** The engines of one turn, from the `tts` route: the AI voice when the route starts with one, else the browser's. */
export function createTurnSpeech(input: TurnSpeechInput): TurnSpeech {
  const lang = speechLangOf(input.language);
  const browserOptions: BrowserEngineOptions = { voiceName: input.settings.speech.ttsVoice, rate: input.settings.speech.ttsRate, lang };
  const hasBrowser = browserSpeechAvailable();
  const phrasePlayer = hasBrowser ? createPhrasePlayer(browserOptions) : undefined;
  const browser = hasBrowser ? createBrowserSpeechEngine(browserOptions) : null;
  let synthesizer: ClipSynthesizer | null = null;
  try {
    synthesizer = createClipSynthesizer(input.settings, { accountScope: input.accountScope, signal: input.signal });
  } catch {
    synthesizer = null;
  }
  if (!synthesizer || synthesizer.browserFirst) {
    synthesizer?.dispose();
    return { engine: browser, ...(phrasePlayer ? { phrasePlayer } : {}), prefetch: 0, retries: 0, silent: browser ? null : "no-voice", dispose: () => undefined };
  }
  const owned = synthesizer;
  const aiEngine = createAiSpeechEngine({ synthesizer: owned, audio: input.audio ?? sharedAudio(), ...(browser ? { browser } : {}) });
  return {
    engine: aiEngine,
    ...(browser && owned.hasBrowserCandidate ? { fallbackEngine: browser } : {}),
    ...(phrasePlayer ? { phrasePlayer } : {}),
    prefetch: 2,
    retries: 0,
    silent: null,
    dispose: () => owned.dispose(),
  };
}
