/**
 * The React side of the voice session: one `VoiceSession` per mounted panel, its state as a value the panel renders, and the few things the panel
 * asks of it (begin a turn from the settings, unlock the audio at a tap). The decisions are all in `voiceSession.ts`.
 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import i18next from "i18next";
import type { AppSettings } from "@/types/settings";
import { promptIsItalian } from "@/assistant/writers/messages";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { voicePhrases } from "@/i18n/voice";
import "@/i18n/voice";
import { createTurnSpeech, unlockVoiceOutput } from "./engines";
import { VoiceSession, type VoiceNotice, type VoiceSessionEvent, type VoiceState, type VoiceTurn } from "./voiceSession";

/** The voice settings, with their defaults (a setting absent from older saved settings means «on»). */
export function voiceSettingsOf(settings: AppSettings): { autoSpeak: boolean; waitingPhrases: boolean } {
  const voice = settings.speech.voice;
  return { autoSpeak: voice?.autoSpeak !== false, waitingPhrases: voice?.waitingPhrases !== false };
}

export function createAppVoiceSession(): VoiceSession {
  return new VoiceSession({
    phrases: (language, kind) => voicePhrases(language, kind),
    say: (key, language, params) => String(i18next.getFixedT(language)(key.startsWith("status.") ? `voice.${key}` : `voice.narration.${key}`, params as never)),
  });
}

export interface VoiceApi {
  session: VoiceSession;
  state: VoiceState;
  /** Starts the turn of a transcript: its engines come from the settings, its language from the request. */
  beginTurn(settings: AppSettings, transcript: string, linkSignal: AbortSignal): VoiceTurn;
  /** From a tap: unlocks the audio output of the page (iOS Safari). */
  unlock(): void;
}

export function useVoiceSession(onNotice: (notice: VoiceNotice) => void): VoiceApi {
  const ref = useRef<VoiceSession | null>(null);
  ref.current ??= createAppVoiceSession();
  const session = ref.current;
  const notice = useRef(onNotice);
  notice.current = onNotice;
  const state = useSyncExternalStore(
    (notify) => session.subscribe((event: VoiceSessionEvent) => { if (event.type === "state") notify(); }),
    () => session.state,
  );
  useEffect(() => {
    const unsubscribe = session.subscribe((event) => { if (event.type === "notice") notice.current(event.notice); });
    return () => {
      unsubscribe();
      session.interrupt();
    };
  }, [session]);
  return {
    session,
    state,
    beginTurn(settings, transcript, linkSignal) {
      const language = promptIsItalian(transcript, settings) ? "it" : "en";
      const flags = voiceSettingsOf(settings);
      const turn = session.beginTurn({
        language,
        speak: flags.autoSpeak,
        waitingPhrases: flags.waitingPhrases,
        linkSignal,
        speech: createTurnSpeech({ settings, accountScope: localWorkspaceScope(), signal: linkSignal, language }),
      });
      return turn;
    },
    unlock() {
      void unlockVoiceOutput();
    },
  };
}
