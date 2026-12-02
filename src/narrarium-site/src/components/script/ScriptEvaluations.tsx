import { useTranslation } from "react-i18next";
import { Clapperboard, Loader2, Users } from "lucide-react";
import { Link } from "react-router-dom";
import type { ScriptingEvaluationView } from "narrarium-engine/script";
import { editorialRunDetailHref } from "@/editorial/links";
import "@/i18n/scripting";

const ENDED = new Set(["cancelled", "failed", "budget_exhausted", "incomplete", "needs_human", "completed_proposed", "approved", "applied", "verified", "superseded"]);

/** Whether an evaluation (or a run) of the Scripts is still being carried out. */
export function evaluationRunning(entry: Pick<ScriptingEvaluationView, "status">): boolean {
  return !ENDED.has(entry.status);
}

/**
 * What the readers and the Director said of a chapter's Scripts (B15): each evaluation or run with its scene, each reader's vote, reaction and the Script's
 * criteria, the Director's verdict and summary — read from the runs in the book, so they stay after a reload.
 */
export function ScriptEvaluations({ bookId, evaluations }: { bookId: string; evaluations: readonly ScriptingEvaluationView[] }) {
  const { t } = useTranslation();
  if (!evaluations.length) return <p className="text-sm text-muted-foreground">{t("scripting.evaluations.none")}</p>;
  return (
    <ol className="space-y-3">
      {evaluations.map((entry) => (
        <li key={entry.runId} data-script-evaluation={entry.runId} className="rounded-xl border p-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">{entry.scene ? t("scripting.evaluations.scene", { scene: entry.scene }) : t("scripting.evaluations.chapter")}</span>
            {evaluationRunning(entry) && <span role="status" className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />{t("scripting.evaluations.running")}</span>}
            <Link to={editorialRunDetailHref(bookId, entry.runId)} className="ml-auto text-xs underline underline-offset-4">{t("scripting.evaluations.open")}</Link>
          </div>
          {entry.objective && <p className="mt-1 text-xs text-muted-foreground">{entry.objective}</p>}
          {entry.readers.length > 0 && (
            <div className="mt-2 space-y-2">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground"><Users className="h-3.5 w-3.5" aria-hidden="true" />{t("scripting.evaluations.readers")}</p>
              <ul className="space-y-2">
                {entry.readers.map((reader, index) => (
                  <li key={`${reader.name}-${index}`} data-script-reader={reader.name} className="text-sm">
                    <p><span className="font-medium">{reader.name}</span>{" — "}{reader.score === null ? t("scripting.evaluations.noScore") : t("scripting.evaluations.score", { score: reader.score })}</p>
                    <p className="break-words text-muted-foreground">{reader.reaction}</p>
                    {reader.criteria.length > 0 && (
                      <dl className="mt-1 grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs sm:grid-cols-3">
                        {reader.criteria.map((criterion) => (
                          <div key={criterion.criterion} className="flex justify-between gap-2">
                            <dt className="text-muted-foreground">{t(`scripting.evaluations.criteria.${criterion.criterion}`, { defaultValue: criterion.criterion })}</dt>
                            <dd className="font-medium">{criterion.score ?? "—"}</dd>
                          </div>
                        ))}
                      </dl>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {entry.director && (
            <div className="mt-2 text-sm" data-script-director="">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground"><Clapperboard className="h-3.5 w-3.5" aria-hidden="true" />{t("scripting.evaluations.director")}</p>
              <p className="font-medium">{t("scripting.evaluations.verdict", { verdict: entry.director.verdict, score: entry.director.score ?? "—" })}</p>
              <p className="break-words text-muted-foreground">{entry.director.summary}</p>
            </div>
          )}
          {!entry.readers.length && !entry.director && entry.stop && !evaluationRunning(entry) && <p className="mt-1 text-xs text-muted-foreground">{entry.stop}</p>}
        </li>
      ))}
    </ol>
  );
}
