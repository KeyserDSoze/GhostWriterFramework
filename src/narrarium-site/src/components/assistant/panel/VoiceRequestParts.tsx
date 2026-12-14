import { Loader2, Square, X } from "lucide-react";
import type { PanelCtx } from "./ctx";
import "@/i18n/voice";

/**
 * «Stop the request»: small on the screen, a full tap target (44 px). The one control that aborts the model call itself; the text so far stays, marked interrupted.
 * Shown only while a request is running.
 */
export function StopRequestButton({ c, className = "" }: { c: PanelCtx; className?: string }) {
  const { stopRequest, t } = c;
  return (
    <button
      type="button"
      data-testid="stop-request"
      title={t("voice.stopRequestHint")}
      onClick={stopRequest}
      className={`inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-full border border-layer bg-background px-3 text-xs text-muted-foreground transition hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 motion-reduce:transition-none ${className}`}
    >
      <Square className="h-3 w-3" aria-hidden="true" />
      <span>{t("voice.action.stopRequest")}</span>
    </button>
  );
}

/**
 * The author's spoken messages that wait for the request in progress, as messages of the chat: dimmed, with what they will wait for and a small cancel control. The list is a
 * polite live region, so a message that is queued (or cancelled) is announced.
 */
export function QueuedVoiceMessages({ c, align = "end" }: { c: PanelCtx; align?: "end" | "center" }) {
  const { t, voiceQueue } = c;
  if (!voiceQueue.items.length) return null;
  return (
    <ul role="status" aria-live="polite" aria-label={t("voice.queue.listLabel")} data-testid="voice-queued-list" className={`space-y-2 ${align === "center" ? "w-full max-w-lg" : ""}`}>
      {voiceQueue.items.map((item) => (
        <li key={item.id} data-testid="voice-queued" className={`flex items-center gap-1 ${align === "center" ? "justify-center" : "justify-end"}`}>
          <div className="max-w-[85%] rounded-2xl rounded-br-sm border border-dashed border-layer bg-background px-4 py-2.5 text-left text-sm leading-6 text-muted-foreground">
            <p className="whitespace-pre-wrap">{item.text ?? <span className="inline-flex items-center gap-1"><Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />{t("voice.queue.transcribing")}</span>}</p>
            <p className="mt-1 text-xs"><span className="font-medium">{t("voice.queue.label")}</span> · {t("voice.queue.waiting")}</p>
          </div>
          <button
            type="button"
            data-testid="voice-queued-cancel"
            aria-label={t("voice.queue.cancelLabel", { text: item.text ?? t("voice.queue.transcribing") })}
            title={t("voice.queue.cancel")}
            onClick={() => voiceQueue.cancel(item.id)}
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-muted-foreground transition hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 motion-reduce:transition-none"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  );
}
