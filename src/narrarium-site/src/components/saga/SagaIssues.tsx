import { useId } from "react";
import { useTranslation } from "react-i18next";
import { TriangleAlert } from "lucide-react";
import "@/i18n/saga";
import { Button } from "@/components/ui/button";
import { sagaIssueText } from "@/saga/sagaMessages";
import type { SagaIssue, SagaRepair } from "@/saga/sagaView";

export interface SagaIssuesProps {
  issues: SagaIssue[];
  busy: boolean;
  onRepair: (issue: SagaIssue, repair: SagaRepair) => void;
}

/**
 * Where the saga, its books and the library disagree (a link done by half, a removal done by half, the library's cache behind the files), each with the
 * repair that re-runs the missing half; a disagreement only the author can settle (a book in two sagas, two books with one uid) is said without one.
 */
export function SagaIssues({ issues, busy, onRepair }: SagaIssuesProps) {
  const { t, i18n } = useTranslation();
  const id = useId();
  if (!issues.length) return null;
  const language = i18n.resolvedLanguage ?? i18n.language ?? "en";
  const label = (issue: SagaIssue, repair: SagaRepair) => (issue.repairs.length === 1 ? t("saga.page.issues.repair") : repair === "add" ? t("saga.page.issues.addToSaga") : t("saga.page.issues.unlink"));
  return (
    <section aria-labelledby={`${id}-title`} className="space-y-3 rounded-xl border border-amber-500/50 bg-amber-500/5 p-4">
      <div className="space-y-1">
        <h2 id={`${id}-title`} className="flex items-center gap-2 text-base font-semibold">
          <TriangleAlert className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden="true" />
          {t("saga.page.issues.title")}
        </h2>
        <p className="text-sm text-muted-foreground">{t("saga.page.issues.description")}</p>
      </div>
      <ul className="space-y-2">
        {issues.map((issue) => (
          <li key={issue.key} className="flex flex-col gap-2 rounded-lg border bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="min-w-0 text-sm [overflow-wrap:anywhere]">{sagaIssueText(t, issue, language)}</p>
            {issue.repairs.length > 0 && (
              <div className="flex shrink-0 flex-wrap gap-2">
                {issue.repairs.map((repair) => (
                  <Button key={repair} type="button" size="sm" variant={repair === "unlink" && issue.repairs.length > 1 ? "outline" : "default"} className="[@media(pointer:coarse)]:h-11" disabled={busy} onClick={() => onRepair(issue, repair)}>
                    {label(issue, repair)}
                  </Button>
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
