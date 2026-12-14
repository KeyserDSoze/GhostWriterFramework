import { Button } from "@/components/ui/button";
import { Ghost, Mic, Pause, Play, Send, Square } from "lucide-react";
import type { PanelCtx } from "./ctx";
import "@/i18n/assistant";

export function LiveVoicePanel({ c }: { c: PanelCtx }) {
  const { closeAssistant, contextLabel, finishTurn, interruptLiveVoice, lastVoiceTranscript, listening, livePaused, liveStrofeCount, liveStrofeIndex, manualEnd, setManualEnd, setVoiceMode, speechController, startVoiceTurn, t, togglePauseReading, voiceModeRef, voiceStatus } = c;
  return (
    <div className="relative flex h-full min-h-0 flex-col overflow-hidden bg-[radial-gradient(circle_at_50%_20%,hsl(var(--primary)/0.18),transparent_34%),linear-gradient(180deg,hsl(var(--card)),hsl(var(--background)))]">
      <div className="flex items-center justify-between border-b px-4 py-3">
        <div>
          <p className="font-semibold">{t("assistant.liveVoice")}</p>
          <p className="text-xs text-muted-foreground">{contextLabel}</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => { interruptLiveVoice(); voiceModeRef.current = false; setVoiceMode(false); }}>{t("assistant.backToChat")}</Button>
          <Button variant="ghost" size="sm" onClick={closeAssistant}>{t("assistant.close")}</Button>
        </div>
      </div>

      <div data-testid="live-voice-scroll" className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <div className="flex min-h-full flex-col items-center justify-center gap-4 px-3 py-4 text-center sm:gap-8 sm:px-6 sm:py-8">
        <div className="relative">
          <div className={voiceStatus === "speaking" ? "absolute inset-0 animate-ping rounded-full bg-primary/20" : "absolute inset-0 rounded-full bg-primary/10"} />
          <div className="relative flex h-28 w-28 items-center justify-center rounded-full border bg-background/80 shadow-2xl backdrop-blur sm:h-56 sm:w-56">
            <Ghost className={voiceStatus === "listening" ? "h-16 w-16 animate-pulse text-primary sm:h-32 sm:w-32" : "h-16 w-16 text-primary sm:h-32 sm:w-32"} />
          </div>
        </div>

        <div className="max-w-lg space-y-2" role="status" aria-live="polite" aria-atomic="true">
          <p className="text-2xl font-semibold tracking-tight">{voiceStatus === "idle" ? t("assistant.liveReady") : t(`assistant.voiceStatusTitle.${voiceStatus}`)}</p>
          <p className="text-sm leading-6 text-muted-foreground">{t(`assistant.voiceStatus.${voiceStatus}`)}</p>
          {liveStrofeCount > 0 && (
            <p className="text-xs font-medium text-muted-foreground">
              {t("assistant.strofaCounter", { current: Math.min(liveStrofeIndex + 1, liveStrofeCount), total: liveStrofeCount })}
            </p>
          )}
          {lastVoiceTranscript && <p className="rounded-2xl border bg-background/70 px-4 py-3 text-sm text-muted-foreground">“{lastVoiceTranscript}”</p>}
        </div>

        <div className="flex items-center gap-4">
          {(voiceStatus === "speaking" || voiceStatus === "paused") && speechController && (
            <button
              type="button"
              onClick={togglePauseReading}
              title={livePaused ? t("assistant.resumeAudio") : t("assistant.pauseAudio")}
              className="flex h-16 w-16 items-center justify-center rounded-full border border-layer bg-background text-foreground shadow-lg transition hover:scale-105 active:scale-95"
            >
              {livePaused ? <Play className="h-7 w-7" /> : <Pause className="h-7 w-7" />}
              <span className="sr-only">{livePaused ? t("assistant.resumeAudio") : t("assistant.pauseAudio")}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void startVoiceTurn()}
            className={voiceStatus === "idle" || voiceStatus === "not-heard" || voiceStatus === "paused" ? "flex h-24 w-24 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-2xl transition hover:scale-105 active:scale-95 sm:h-44 sm:w-44" : "flex h-24 w-24 items-center justify-center rounded-full bg-destructive text-destructive-foreground shadow-2xl transition hover:scale-105 active:scale-95 sm:h-44 sm:w-44"}
          >
            {voiceStatus === "idle" || voiceStatus === "not-heard" || voiceStatus === "paused" ? <Mic className="h-14 w-14" /> : <Square className="h-14 w-14" />}
            <span className="sr-only">{voiceStatus === "idle" || voiceStatus === "not-heard" || voiceStatus === "paused" ? t("assistant.talk") : t("assistant.interrupt")}</span>
          </button>

          {manualEnd && listening && (
            <button
              type="button"
              onClick={finishTurn}
              title={t("assistant.doneTalking")}
              className="flex h-16 w-16 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg transition hover:scale-105 active:scale-95"
            >
              <Send className="h-6 w-6" />
              <span className="sr-only">{t("assistant.doneTalking")}</span>
            </button>
          )}
        </div>

        <div className="text-xs text-muted-foreground">
          {voiceStatus === "paused"
            ? t("assistant.pausedHint")
            : voiceStatus === "idle" || voiceStatus === "not-heard"
              ? (manualEnd ? t("assistant.manualTalkHint") : t("assistant.bigTalkHint"))
              : t("assistant.interruptHint")}
        </div>

        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            className="h-4 w-4 rounded border"
            checked={manualEnd}
            onChange={(event) => setManualEnd(event.target.checked)}
          />
          {t("assistant.manualEndLabel")}
        </label>
      </div>
      </div>
    </div>
  );
}
