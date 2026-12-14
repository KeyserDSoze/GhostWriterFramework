import { useVoiceSession } from "@/assistant/voice/useVoiceSession";
import type { VoiceNotice } from "@/assistant/voice/voiceSession";
import type { PanelCtx } from "./ctx";
import "@/i18n/assistant";
import "@/i18n/voice";

const NOTICE_TEXT: Record<VoiceNotice, string> = {
  audioSkipped: "voice.narration.audioSkipped",
  fallbackBrowser: "voice.narration.fallbackBrowser",
  noVoice: "voice.mic.noVoice",
};

/** The panel's voice session: its state is `voiceStatus`, its api is `voice`. Runs right after the core, before every hook that reads them. */
export function usePanelVoice(c: PanelCtx) {
  const { t, toast } = c;
  const voice = useVoiceSession((notice) => toast({ title: t(NOTICE_TEXT[notice]) }));
  Object.assign(c, { voice, voiceStatus: voice.state });
}
