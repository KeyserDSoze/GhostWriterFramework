import { Button } from "@/components/ui/button";
import { Ghost, Headphones, Mic, MicOff, Pause, Play, Send, Square } from "lucide-react";
import { renderAssistantMarkdownHtml } from "@/assistant/chatArtifacts";
import { VOICE_BUSY_STATES } from "@/assistant/voice/voiceSession";
import { VoicePrivacyNote } from "@/components/voice/VoicePrivacyNote";
import { QueuedVoiceMessages, StopRequestButton } from "./VoiceRequestParts";
import type { PanelCtx } from "./ctx";
import "@/i18n/assistant";
import "@/i18n/voice";

const PRESS = "transition hover:scale-105 active:scale-95 motion-reduce:transition-none motion-reduce:hover:scale-100 motion-reduce:active:scale-100";

export function LiveVoicePanel({ c }: { c: PanelCtx }) {
  const { cancelMediaOperations, closeAssistant, contextLabel, currentSession, interruptVoice, lastVoiceTranscript, listening, liveStrofeCount, liveStrofeIndex, patchSettings, setVoiceMode, settings, speechController, tapVoice, t, togglePauseReading, voice, voiceInput, voiceModeRef, voiceStatus } = c;
  const mode = voiceInput.mode;
  const flags = settings.speech.voice;
  const busy = (VOICE_BUSY_STATES as readonly string[]).includes(voiceStatus);
  const paused = voiceStatus === "paused";
  const canPause = (voiceStatus === "speaking" || voiceStatus === "paused") && (Boolean(speechController) || Boolean(voice.session.turn));
  const interrupted = voice.lastOutcome?.status === "interrupted" && !busy && !listening;
  const answer = [...(currentSession?.messages ?? [])].reverse().find((message) => message.role === "assistant");
  const micIssue = voiceInput.micIssue ?? (voiceInput.permission === "denied" ? "denied" : null);
  const patchVoice = (patch: NonNullable<typeof flags>) => patchSettings({ speech: { ...settings.speech, voice: { ...flags, ...patch } } });
  const showPrivacy = flags?.privacyAccepted !== true;
  const showHeadphones = mode.chosen === "handsFree" && flags?.headphonesNoteDismissed !== true;

  const statusText = listening || voiceStatus === "listening"
    ? t("voice.status.listening")
    : interrupted && (voiceStatus === "idle" || voiceStatus === "ended")
      ? t("voice.status.interrupted")
      : voiceStatus === "idle" ? t("assistant.liveReady") : t(`voice.status.${voiceStatus === "not-heard" ? "notHeard" : voiceStatus}`);

  const hint = paused
    ? t("assistant.pausedHint")
    : busy
      ? t("voice.hint.interrupt")
      : mode.effective === "handsFree"
        ? t("voice.hint.handsFree")
        : mode.effective === "autoSend"
          ? t("voice.hint.autoSend")
          : listening ? t("voice.hint.send") : t("voice.hint.talk");

  const mainLabel = listening ? t("voice.action.send") : busy ? t("assistant.interrupt") : t("assistant.talk");
  const mainClass = busy
    ? `flex h-24 w-24 items-center justify-center rounded-full bg-destructive text-destructive-foreground shadow-2xl ${PRESS} sm:h-44 sm:w-44`
    : `flex h-24 w-24 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-2xl ${PRESS} sm:h-44 sm:w-44`;

  return (
    <div className="relative flex h-full min-h-0 flex-col overflow-hidden bg-[radial-gradient(circle_at_50%_20%,hsl(var(--primary)/0.18),transparent_34%),linear-gradient(180deg,hsl(var(--card)),hsl(var(--background)))]">
      <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
        <div className="min-w-0">
          <p className="font-semibold">{t("assistant.liveVoice")}</p>
          <p className="truncate text-xs text-muted-foreground">{contextLabel}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span data-testid="voice-mode-chip" aria-label={t("voice.modeChip", { mode: t(`voice.settings.modeOptions.${mode.effective}`) })} className="hidden rounded-full border border-layer px-2 py-1 text-xs text-muted-foreground sm:inline-block">{t(`voice.settings.modeOptions.${mode.effective}`)}</span>
          <Button variant="outline" size="sm" className="min-h-11 min-w-11" onClick={() => { cancelMediaOperations(); voiceModeRef.current = false; setVoiceMode(false); }}>{t("assistant.backToChat")}</Button>
          <Button variant="ghost" size="sm" className="min-h-11 min-w-11" onClick={closeAssistant}>{t("assistant.close")}</Button>
        </div>
      </div>

      <div data-testid="live-voice-scroll" className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <div className="flex min-h-full flex-col items-center justify-center gap-4 px-3 py-4 text-center sm:gap-6 sm:px-6 sm:py-8">
        {(showPrivacy || micIssue || showHeadphones || mode.chosen === "handsFree" && !mode.handsFreeAvailable) && (
          <div className="flex w-full max-w-lg flex-col gap-2">
            {micIssue && (
              <div role="alert" data-testid="voice-mic-issue" className="flex items-start gap-2 rounded-xl border border-destructive/50 bg-card p-3 text-left text-xs">
                <MicOff className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
                <div>
                  <p className="text-sm font-semibold">{t(micIssue === "denied" ? "voice.mic.denied" : "voice.mic.unavailable")}</p>
                  <p className="text-muted-foreground">{t(micIssue === "denied" ? "voice.mic.deniedHelp" : "voice.mic.unavailableHelp")}</p>
                </div>
              </div>
            )}
            {showPrivacy && <VoicePrivacyNote settings={settings} onAccept={() => patchVoice({ privacyAccepted: true })} onNavigate={closeAssistant} />}
            {mode.chosen === "handsFree" && !mode.handsFreeAvailable && (
              <p data-testid="voice-needs-ai-stt" className="rounded-xl border border-layer bg-card p-3 text-left text-xs text-muted-foreground">{t("voice.headphones.needsAiStt")}</p>
            )}
            {showHeadphones && mode.handsFreeAvailable && (
              <div data-testid="voice-headphones" className="flex items-start gap-2 rounded-xl border border-layer bg-card p-3 text-left text-xs text-muted-foreground">
                <Headphones className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                <p className="flex-1">{mode.browserVoice ? t("voice.headphones.browserVoice") : t("voice.headphones.advice")}</p>
                <Button type="button" variant="ghost" size="sm" className="min-h-11 min-w-11" onClick={() => patchVoice({ headphonesNoteDismissed: true })}>{t("voice.headphones.dismiss")}</Button>
              </div>
            )}
          </div>
        )}

        <div className="relative">
          <div className={voiceStatus === "speaking" ? "absolute inset-0 animate-ping rounded-full bg-primary/20 motion-reduce:animate-none" : "absolute inset-0 rounded-full bg-primary/10"} />
          <div className="relative flex h-28 w-28 items-center justify-center rounded-full border border-layer bg-background/80 shadow-2xl backdrop-blur sm:h-56 sm:w-56">
            <Ghost className={listening || voiceStatus === "listening" ? "h-16 w-16 animate-pulse text-primary motion-reduce:animate-none sm:h-32 sm:w-32" : "h-16 w-16 text-primary sm:h-32 sm:w-32"} />
          </div>
        </div>

        <div className="max-w-lg space-y-2" role="status" aria-live="polite" aria-atomic="true">
          <p className="text-2xl font-semibold tracking-tight">{statusText}</p>
          {interrupted && <p data-testid="voice-interrupted" className="inline-block rounded-full border border-layer px-2 py-0.5 text-xs text-muted-foreground">{t("voice.interruptedChip")}</p>}
          {liveStrofeCount > 0 && (
            <p className="text-xs font-medium text-muted-foreground">
              {t("assistant.strofaCounter", { current: Math.min(liveStrofeIndex + 1, liveStrofeCount), total: liveStrofeCount })}
            </p>
          )}
          {lastVoiceTranscript && <p className="rounded-2xl border border-layer bg-background/70 px-4 py-3 text-sm text-muted-foreground">“{lastVoiceTranscript}”</p>}
          {voice.speaking && <p className="text-xs text-muted-foreground"><span className="font-medium">{t("voice.hint.sentence")}:</span> {voice.speaking}</p>}
        </div>

        <div className="flex items-center gap-4">
          {canPause && (
            <button
              type="button"
              onClick={togglePauseReading}
              title={paused ? t("assistant.resumeAudio") : t("assistant.pauseAudio")}
              className={`flex h-16 w-16 items-center justify-center rounded-full border border-layer bg-background text-foreground shadow-lg ${PRESS}`}
            >
              {paused ? <Play className="h-7 w-7" /> : <Pause className="h-7 w-7" />}
              <span className="sr-only">{paused ? t("assistant.resumeAudio") : t("assistant.pauseAudio")}</span>
            </button>
          )}

          <button type="button" onClick={() => void tapVoice()} className={mainClass}>
            {listening ? <Send className="h-14 w-14" aria-hidden="true" /> : busy ? <Square className="h-14 w-14" aria-hidden="true" /> : <Mic className="h-14 w-14" aria-hidden="true" />}
            <span className="sr-only">{mainLabel}</span>
          </button>

          {busy && !voice.audioStopped && (
            <button
              type="button"
              onClick={interruptVoice}
              title={t("voice.action.stop")}
              className={`flex h-16 w-16 items-center justify-center rounded-full border border-layer bg-background text-foreground shadow-lg ${PRESS}`}
            >
              <Square className="h-6 w-6" aria-hidden="true" />
              <span className="sr-only">{t("voice.action.stop")}</span>
            </button>
          )}
        </div>

        <p className="text-xs text-muted-foreground">{hint}</p>

        {c.busy && c.activePromptRef.current && <StopRequestButton c={c} />}
        <QueuedVoiceMessages c={c} align="center" />

        <section aria-label={t("voice.answerLabel")} data-testid="voice-answer" className="w-full max-w-2xl rounded-2xl border border-layer bg-background/80 px-4 py-3 text-left shadow-sm">
          {answer?.text.trim() ? (
            <>
              <div className="doc-prose max-w-none text-sm leading-7" dangerouslySetInnerHTML={{ __html: renderAssistantMarkdownHtml(answer.text) }} />
              {answer.interrupted && <p data-testid="interrupted-chip" aria-label={t("voice.interruptedLabel")} className="mt-1 inline-block rounded-full border border-layer px-2 py-0.5 text-xs text-muted-foreground">{t("voice.interruptedChip")}</p>}
              {answer.audioStopped && !answer.interrupted && <p data-testid="audio-stopped-chip" aria-label={t("voice.audioStoppedLabel")} className="mt-1 inline-block rounded-full border border-layer px-2 py-0.5 text-xs text-muted-foreground">{t("voice.audioStoppedChip")}</p>}
            </>
          ) : answer?.interrupted ? <p data-testid="interrupted-chip" aria-label={t("voice.interruptedEmptyLabel")} className="inline-block rounded-full border border-layer px-2 py-0.5 text-xs text-muted-foreground">{t("voice.interruptedChip")}</p> : <p className="text-xs text-muted-foreground">{t("voice.answerEmpty")}</p>}
        </section>
      </div>
      </div>
    </div>
  );
}
