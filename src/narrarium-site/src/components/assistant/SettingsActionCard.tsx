import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, CircleAlert, Loader2, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { liveRouteChangeDeps, executeRouteChange, undoRouteChange } from "@/assistant/pages/routeChanges";
import { executePilotEdit } from "@/assistant/pages/autopilot";
import { useAssistantStore, type AssistantAction, type AssistantMessage } from "@/assistant/store";
import type { SettingsActionOutcome } from "@/assistant/settingsActions";
import { loadAutopilotRuntime } from "@/autopilot/loader";
import { useSettingsStore } from "@/store/settingsStore";
import { resolveWorkingCopyToken, type RoutingTaskKind } from "@/types/settings";
import "@/i18n/settingsCopilot";

type SettingsAction = Extract<AssistantAction, { kind: "confirm-route-change" | "confirm-pilot-edit" }>;

export interface SettingsActionCardProps {
  message: AssistantMessage & { action: SettingsAction };
  /** The Copilot is working on a request: the buttons wait. */
  busy: boolean;
  /** The tool that proposed it is on (Settings > Tools for Copilot, «Change This Page»). */
  enabled: boolean;
  /** The branch of the open book (what a pilot edit reads its plan on). */
  branch: string;
}

/**
 * A change of the author's own settings that the Copilot proposes — the route of one task of the AI router, or the autopilot's plan: what to know before confirming (the price difference
 * of a route is in the proposal above), then the author's choice. Once confirmed it says what was done, or the engine's own reason it was not; a route can be put back from here, and a
 * plan says that its page has no Undo. It carries out the change itself (the same save the AI Router page uses; the runtime's `updatePilot`), so the panel only places it.
 */
export function SettingsActionCard({ message, busy, enabled, branch }: SettingsActionCardProps) {
  const { t } = useTranslation();
  const { action } = message;
  const [running, setRunning] = useState(false);
  const settings = useSettingsStore((store) => store.settings);
  const italian = settings.ui.language === "it";
  const { preview, outcome } = action;
  const kind = action.kind === "confirm-route-change" ? "route" : "pilot";
  const current = action.kind === "confirm-route-change" ? settings.taskRouting?.[action.task as RoutingTaskKind] : undefined;
  const target = action.kind === "confirm-route-change" ? (action.level === 0 ? current?.primary : current?.fallbacks?.[action.level - 1]) : undefined;
  const canPutBack = action.kind === "confirm-route-change" && outcome?.status === "done" && enabled && target?.integrationId === action.target.integrationId && target?.model === action.target.model;

  const record = (done: SettingsActionOutcome) => {
    useAssistantStore.getState().updateMessage(message.id, { action: { ...action, outcome: done } as SettingsAction, text: `${message.text}\n\n${done.text}` });
  };

  const confirm = async () => {
    if (running || outcome) return;
    setRunning(true);
    try {
      if (action.kind === "confirm-route-change") {
        record(await executeRouteChange(action, await liveRouteChangeDeps(), italian));
      } else {
        const book = settings.books.find((entry) => entry.id === action.bookId);
        record(await executePilotEdit({ action, book, branch, token: book ? resolveWorkingCopyToken(book, settings) : "", settings, italian, runtime: await loadAutopilotRuntime() }));
      }
    } catch (error) {
      record({ status: "failed", text: error instanceof Error ? error.message : String(error), at: new Date().toISOString() });
    } finally {
      setRunning(false);
    }
  };

  const putBack = async () => {
    if (running || action.kind !== "confirm-route-change") return;
    setRunning(true);
    try {
      record(await undoRouteChange(action, await liveRouteChangeDeps(), italian));
    } finally {
      setRunning(false);
    }
  };

  const cancel = () => useAssistantStore.getState().updateMessage(message.id, { action: undefined, text: `${message.text}\n\n${t("settingsCopilot.card.cancelled")}` });

  const good = outcome?.status === "done" || outcome?.status === "restored";
  return (
    <section className="mt-2 space-y-2 rounded-lg border border-layer bg-card p-2.5 text-sm" aria-label={t("settingsCopilot.card.label")} data-settings-action={kind} data-settings-outcome={outcome?.status ?? "pending"}>
      {preview.warnings?.length ? (
        <div>
          <p className="flex items-center gap-1.5 text-xs font-medium text-amber-800 dark:text-amber-300"><CircleAlert className="h-3.5 w-3.5" aria-hidden="true" />{t("settingsCopilot.card.warnings")}</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs" data-settings-warnings="">
            {preview.warnings.map((line) => <li key={line} className="break-words">{line}</li>)}
          </ul>
        </div>
      ) : null}
      {outcome ? (
        <div role="status" className="space-y-1" data-settings-result="">
          <p className={good ? "flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300" : "flex items-center gap-1.5 text-xs font-semibold text-destructive"}>
            {good ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <X className="h-3.5 w-3.5" aria-hidden="true" />}
            {t(`settingsCopilot.card.outcome.${outcome.status}`)}
          </p>
          <p className="whitespace-pre-wrap break-words text-xs">{outcome.text}</p>
          {kind === "pilot" && outcome.status === "done" ? <p className="text-xs text-muted-foreground" data-settings-no-undo="">{t("settingsCopilot.card.nothingAfter")}</p> : null}
          {canPutBack ? (
            <Button size="sm" variant="outline" className="min-h-11 min-w-11" onClick={() => void putBack()} disabled={busy || running} aria-label={t("settingsCopilot.card.putBackFor", { task: action.kind === "confirm-route-change" ? action.task : "" })} data-settings-put-back="">
              {running ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <RotateCcw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />}
              {t("settingsCopilot.card.putBack")}
            </Button>
          ) : null}
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" className="min-h-11 min-w-11" onClick={() => void confirm()} disabled={busy || running || !enabled} data-settings-confirm="">
              {running ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Check className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />}
              {running ? t("settingsCopilot.card.running") : preview.confirm}
            </Button>
            <Button size="sm" variant="outline" className="min-h-11 min-w-11" onClick={cancel} disabled={busy || running}>{t("settingsCopilot.card.cancel")}</Button>
          </div>
          <p className="text-xs text-muted-foreground" data-settings-undo-note="">{preview.undo}</p>
        </>
      )}
    </section>
  );
}
