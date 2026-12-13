import { useTranslation } from "react-i18next";
import { ArrowRightLeft, Check, CircleAlert, Loader2, NotebookPen, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { AssistantAction } from "@/assistant/store";
import "@/i18n/environmentCopilot";

type EnvironmentAction = Extract<AssistantAction, { kind: "confirm-environment-action" }>;

export interface EnvironmentActionCardProps {
  action: EnvironmentAction;
  /** The Copilot is working (this change, or another request): the buttons wait. */
  busy: boolean;
  /** This change is being carried out now. */
  running: boolean;
  /** The tool that proposed it is on (Settings > Tools for Copilot). */
  enabled: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * A change of the environments that the Copilot proposes (consolidate, reopen, an instruction, a run, a proposal): what the units' persistent instructions say
 * and what to know before confirming, then the author's choice. Once confirmed it says what was done (or why not), and offers nothing more.
 */
export function EnvironmentActionCard({ action, busy, running, enabled, onConfirm, onCancel }: EnvironmentActionCardProps) {
  const { t } = useTranslation();
  const { preview, outcome } = action;
  return (
    <section className="mt-2 space-y-2 rounded-lg border p-2.5 text-sm" aria-label={t("environmentCopilot.card.label")} data-environment-action={action.tool} data-environment-outcome={outcome?.status ?? "pending"}>
      {preview.changes?.length ? (
        <div>
          <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><ArrowRightLeft className="h-3.5 w-3.5" aria-hidden="true" />{t("environmentCopilot.card.changes")}</p>
          <ul className="mt-1 space-y-1.5" data-environment-changes="">
            {preview.changes.map((change) => (
              <li key={`${change.label}|${change.before}|${change.after}`} className="rounded-md border border-layer p-2 text-xs" data-environment-change="">
                <p className="break-all font-medium">{change.label}</p>
                <p className="break-words"><span className="font-semibold">{t("environmentCopilot.card.before")}:</span> {change.before}</p>
                <p className="break-words"><span className="font-semibold">{t("environmentCopilot.card.after")}:</span> {change.after}</p>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {preview.instructions?.length ? (
        <div>
          <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><NotebookPen className="h-3.5 w-3.5" aria-hidden="true" />{t("environmentCopilot.card.instructions")}</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs" data-environment-instructions="">
            {preview.instructions.map((line) => <li key={line} className="break-words">{line}</li>)}
          </ul>
        </div>
      ) : null}
      {preview.warnings?.length ? (
        <div>
          <p className="flex items-center gap-1.5 text-xs font-medium text-amber-800 dark:text-amber-300"><CircleAlert className="h-3.5 w-3.5" aria-hidden="true" />{t("environmentCopilot.card.warnings")}</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs" data-environment-warnings="">
            {preview.warnings.map((line) => <li key={line} className="break-words">{line}</li>)}
          </ul>
        </div>
      ) : null}
      {outcome ? (
        <div role="status" className="space-y-0.5" data-environment-result="">
          <p className={outcome.status === "done" ? "flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300" : "flex items-center gap-1.5 text-xs font-semibold text-destructive"}>
            {outcome.status === "done" ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <X className="h-3.5 w-3.5" aria-hidden="true" />}
            {t(`environmentCopilot.card.outcome.${outcome.status}`)}
          </p>
          <p className="whitespace-pre-wrap break-words text-xs">{outcome.text}</p>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={onConfirm} disabled={busy || !enabled} data-environment-confirm="">
            {running ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Check className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />}
            {running ? t("environmentCopilot.card.running") : preview.confirm}
          </Button>
          <Button size="sm" variant="outline" onClick={onCancel} disabled={busy}>{t("environmentCopilot.card.cancel")}</Button>
        </div>
      )}
    </section>
  );
}
