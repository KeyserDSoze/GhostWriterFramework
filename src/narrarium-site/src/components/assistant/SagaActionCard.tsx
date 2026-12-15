import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, CircleAlert, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { confirmCreateSaga, type CreateSagaAction } from "@/assistant/pages/sagaConfirm";
import type { ProjectAction } from "@/assistant/pages/projectConfirm";
import { useAssistantStore, type AssistantMessage } from "@/assistant/store";
import "@/i18n/settingsCopilot";

export interface SagaActionCardProps {
  message: AssistantMessage & { action: CreateSagaAction | ProjectAction };
  /** The Copilot is working on a request: the buttons wait. */
  busy: boolean;
  /** The tool that proposed it is on (Settings > Tools for Copilot, «Change This Page»). */
  enabled: boolean;
  /** Opens a page of the app (the saga, the form of its first volume). */
  onOpen(to: string): void;
}

/**
 * The card of an operation on a project or a saga the Copilot proposes (a new project with its saga and first books, a book or a saga added, a volume added or taken out, a title
 * changed): what will happen and that it costs nothing, then the author's choice. Confirming runs the function the pages run (`confirm-project-action`; the older
 * `confirm-create-saga` runs the «New saga» creation); once it is done the card says so and offers the next places (the saga, the book, the project).
 */
export function SagaActionCard({ message, busy, enabled, onOpen }: SagaActionCardProps) {
  const { t } = useTranslation();
  const { action } = message;
  const [running, setRunning] = useState(false);
  const { preview, outcome } = action;

  const confirm = async () => {
    if (running || outcome) return;
    setRunning(true);
    try {
      if (message.action.kind === "confirm-project-action") await (await import("@/assistant/pages/projectConfirm")).confirmProjectAction(message as AssistantMessage & { action: ProjectAction });
      else await confirmCreateSaga(message as AssistantMessage & { action: CreateSagaAction });
    } finally {
      setRunning(false);
    }
  };
  const cancel = () => useAssistantStore.getState().updateMessage(message.id, { action: undefined, text: `${message.text}\n\n${t("settingsCopilot.card.cancelled")}` });

  const good = outcome?.status === "done";
  return (
    <section className="mt-2 space-y-2 rounded-lg border border-layer bg-card p-2.5 text-sm" aria-label={t(action.kind === "confirm-project-action" ? "settingsCopilot.projectCard.label" : "settingsCopilot.sagaCard.label")} data-saga-action={outcome?.status ?? "pending"} data-project-action={action.kind === "confirm-project-action" ? action.op.type : undefined}>
      {preview.warnings?.length && !outcome ? (
        <div>
          <p className="flex items-center gap-1.5 text-xs font-medium text-amber-800 dark:text-amber-300"><CircleAlert className="h-3.5 w-3.5" aria-hidden="true" />{t("settingsCopilot.card.warnings")}</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs">{preview.warnings.map((line) => <li key={line} className="break-words">{line}</li>)}</ul>
        </div>
      ) : null}
      {outcome ? (
        <div role="status" className="space-y-2" data-saga-result="">
          <p className={good ? "flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300" : "flex items-center gap-1.5 text-xs font-semibold text-destructive"}>
            {good ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <X className="h-3.5 w-3.5" aria-hidden="true" />}
            {t(`settingsCopilot.card.outcome.${outcome.status}`)}
          </p>
          {good && outcome.links?.length ? (
            <div className="flex flex-wrap gap-2">
              {outcome.links.map((link) => <Button key={link.to} size="sm" variant="outline" className="min-h-11 min-w-11" onClick={() => onOpen(link.to)}>{link.label}</Button>)}
            </div>
          ) : null}
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" className="min-h-11 min-w-11" onClick={() => void confirm()} disabled={busy || running || !enabled} data-saga-confirm="">
              {running ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Check className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />}
              {running ? t("settingsCopilot.card.running") : preview.confirm}
            </Button>
            <Button size="sm" variant="outline" className="min-h-11 min-w-11" onClick={cancel} disabled={busy || running}>{t("settingsCopilot.card.cancel")}</Button>
          </div>
          <p className="text-xs text-muted-foreground">{preview.undo}</p>
        </>
      )}
    </section>
  );
}
