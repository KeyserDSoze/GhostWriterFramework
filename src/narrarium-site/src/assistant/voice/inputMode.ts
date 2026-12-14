/**
 * How the author talks to the voice dialogue, from the settings: the chosen mode, the mode that is in force (hands-free needs an AI speech-to-text route: the browser's
 * recognition cannot listen while the assistant speaks and hears the speaker), and why hands-free is not offered when it is not.
 */
import { isBrowserTtsPreferred, resolveTaskCandidates, sttMode } from "@/assistant/router";
import { VOICE_INPUT_MODES } from "./voiceInput";
import type { AppSettings, SpeechInputMode } from "@/types/settings";

export interface InputModeStatus {
  /** What the author chose (`push` when nothing, or something unknown, is saved). */
  chosen: SpeechInputMode;
  /** What is in force: hands-free falls back to auto-send when the recognition is the browser's. */
  effective: SpeechInputMode;
  handsFreeAvailable: boolean;
  /** Why hands-free is not offered. */
  handsFreeBlockedBy: "browser-stt" | null;
  /** The assistant's voice is the browser's: hands-free may interrupt itself unless the author wears headphones. */
  browserVoice: boolean;
}

export function savedInputMode(settings: AppSettings): SpeechInputMode {
  const mode = settings.speech.voice?.mode;
  return mode && VOICE_INPUT_MODES.includes(mode) ? mode : "push";
}

export function inputModeOf(settings: AppSettings): InputModeStatus {
  const chosen = savedInputMode(settings);
  const handsFreeAvailable = sttMode(settings, 0) === "ai";
  return {
    chosen,
    effective: chosen === "handsFree" && !handsFreeAvailable ? "autoSend" : chosen,
    handsFreeAvailable,
    handsFreeBlockedBy: handsFreeAvailable ? null : "browser-stt",
    browserVoice: isBrowserTtsPreferred(settings),
  };
}

export interface VoiceProviders {
  /** The name of the integration that turns the voice into text, `null` when it is the browser's recognition. */
  stt: string | null;
  /** The name of the integration that speaks, `null` when it is the browser's voice. */
  tts: string | null;
}

/** Where the voice goes with the routes as they are now (for the note on the first use). */
export function voiceProvidersOf(settings: AppSettings): VoiceProviders {
  const first = (task: "stt" | "tts"): string | null => {
    const candidate = resolveTaskCandidates(settings, task)[0];
    return candidate && !candidate.browser && candidate.integration ? candidate.integration.name : null;
  };
  return { stt: first("stt"), tts: first("tts") };
}
