/**
 * Voice activity detection over a stream of energy samples (RMS of the microphone, 0..1, taken every 20-100 ms by whoever owns the analyser).
 * Pure: time comes with the samples, nothing is read from the environment.
 *
 * Speech starts when the energy stays above `max(minSpeechRms, floor × speechFactor)` for `speechMs`; it ends after `endSilenceMs` without energy above
 * `max(floor × endFactor, half the minimum)`. The floor is the median of the last `floorWindowMs` of non-speech samples (adaptive noise floor).
 * During playback of the assistant's own voice the threshold is multiplied and the onset must last longer, so a cough, a clap or the speaker
 * itself does not cut the answer; the first suspected onset is reported at once (`onset`) so the caller can duck the volume, and withdrawn if it
 * does not hold (`onsetRejected`).
 */

export interface VadConfig {
  floorWindowMs: number;
  speechFactor: number;
  minSpeechRms: number;
  speechMs: number;
  endFactor: number;
  endSilenceMs: number;
  minUtteranceMs: number;
  maxUtteranceMs: number;
  /** Threshold multiplier while the assistant is speaking. */
  playbackFactor: number;
  /** Sustained energy needed to confirm speech while the assistant is speaking. */
  playbackSpeechMs: number;
}

export const DEFAULT_VAD_CONFIG: VadConfig = {
  floorWindowMs: 1500,
  speechFactor: 3,
  minSpeechRms: 0.015,
  speechMs: 250,
  endFactor: 1.6,
  endSilenceMs: 900,
  minUtteranceMs: 400,
  maxUtteranceMs: 60_000,
  playbackFactor: 2,
  playbackSpeechMs: 400,
};

export type VadEvent =
  | { type: "onset"; at: number }
  | { type: "onsetRejected"; at: number }
  | { type: "speechStart"; at: number; startedAt: number }
  | { type: "speechEnd"; at: number; startedAt: number; durationMs: number; reason: "silence" | "max-length" }
  | { type: "tooShort"; at: number; durationMs: number };

export type VadPhase = "idle" | "onset" | "speaking";

export interface Vad {
  /** Feeds one energy sample; returns the events it caused (usually none). */
  push(rms: number, at: number): VadEvent[];
  /** The assistant's own voice is playing (stricter thresholds). */
  setPlayback(playing: boolean): void;
  reset(): void;
  phase(): VadPhase;
  noiseFloor(): number;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function createVad(overrides: Partial<VadConfig> = {}): Vad {
  const config: VadConfig = { ...DEFAULT_VAD_CONFIG, ...overrides };
  let history: Array<{ at: number; rms: number }> = [];
  let phase: VadPhase = "idle";
  let playback = false;
  let onsetAt = 0;
  let onsetReported = false;
  let startedAt = 0;
  let lastLoudAt = 0;
  let endThreshold = 0;

  const floor = (): number => median(history.map((sample) => sample.rms));
  const speechThreshold = (): number => Math.max(config.minSpeechRms, floor() * config.speechFactor) * (playback ? config.playbackFactor : 1);
  const requiredMs = (): number => (playback ? config.playbackSpeechMs : config.speechMs);

  const remember = (rms: number, at: number): void => {
    history.push({ at, rms });
    history = history.filter((sample) => at - sample.at <= config.floorWindowMs);
  };

  return {
    push(rms, at) {
      const events: VadEvent[] = [];
      if (phase === "speaking") {
        if (rms > endThreshold) lastLoudAt = at;
        if (at - startedAt >= config.maxUtteranceMs) {
          phase = "idle";
          events.push({ type: "speechEnd", at, startedAt, durationMs: at - startedAt, reason: "max-length" });
        } else if (at - lastLoudAt >= config.endSilenceMs) {
          phase = "idle";
          const durationMs = lastLoudAt - startedAt;
          if (durationMs < config.minUtteranceMs) events.push({ type: "tooShort", at, durationMs });
          else events.push({ type: "speechEnd", at, startedAt, durationMs, reason: "silence" });
        }
        return events;
      }
      const loud = rms > speechThreshold();
      if (phase === "idle") {
        if (!loud) {
          remember(rms, at);
          return events;
        }
        phase = "onset";
        onsetAt = at;
        onsetReported = playback;
        if (playback) events.push({ type: "onset", at });
      } else if (!loud) {
        phase = "idle";
        if (onsetReported) events.push({ type: "onsetRejected", at });
        onsetReported = false;
        remember(rms, at);
        return events;
      }
      if (at - onsetAt >= requiredMs()) {
        phase = "speaking";
        startedAt = onsetAt;
        lastLoudAt = at;
        endThreshold = Math.max(floor() * config.endFactor, config.minSpeechRms * 0.5);
        events.push({ type: "speechStart", at, startedAt });
      }
      return events;
    },
    setPlayback(playing) {
      playback = playing;
    },
    reset() {
      history = [];
      phase = "idle";
      onsetReported = false;
    },
    phase: () => phase,
    noiseFloor: floor,
  };
}
