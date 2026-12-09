import { useTranslation } from "react-i18next";
import { Clapperboard, Loader2, Users } from "lucide-react";
import { Link } from "react-router-dom";
import type { ScriptingEvaluationView } from "narrarium-engine/script";
import { editorialRunDetailHref } from "@/editorial/links";
import { ScriptScoreBadge } from "@/components/script/ScriptScoreBadge";
import "@/i18n/scripting";
import "@/i18n/squadRound";

const ENDED = new Set(["cancelled", "failed", "budget_exhausted", "incomplete", "needs_human", "completed_proposed", "approved", "applied", "verified", "superseded"]);

/** Whether an evaluation (or a run) of the Scripts is still being carried out. */
export function evaluationRunning(entry: Pick<ScriptingEvaluationView, "status">): boolean {
  return !ENDED.has(entry.status);
}

/** The readers' vote on each scene, round by round: a small table («Scene · round 1 · round 2 …»), the readers' average and the Director's score of each round under it. */
function SceneTable({ table }: { table: NonNullable<ScriptingEvaluationView["sceneTable"]> }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || i18n.language || "en";
  const show = (value: number | null) => (value === null ? t("scriptScore.unknown") : new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value));
  return (
    <div className="mt-2 min-w-0 overflow-x-auto" data-script-scene-table="">
      <table className="w-full min-w-max border-collapse text-xs">
        <caption className="mb-1 text-left font-semibold text-muted-foreground">{t("scriptScore.sceneTable")}</caption>
        <thead>
          <tr>
            <th scope="col" className="border-b px-2 py-1 text-left font-medium">{t("scriptScore.sceneCol")}</th>
            {table.rounds.map((round) => <th key={round.round} scope="col" className="border-b px-2 py-1 text-right font-medium">{t("scriptScore.roundCol", { round: round.round })}</th>)}
          </tr>
        </thead>
        <tbody>
          {table.keys.map((key) => (
            <tr key={key} data-scene-row={key}>
              <th scope="row" className="border-b px-2 py-1 text-left font-normal">{key.includes("#") ? key.slice(key.indexOf("#") + 1) : key}</th>
              {table.rounds.map((round) => <td key={round.round} className="border-b px-2 py-1 text-right tabular-nums">{show(round.scenes[key] ?? null)}</td>)}
            </tr>
          ))}
          <tr data-scene-row="readers">
            <th scope="row" className="px-2 py-1 text-left font-medium">{t("scriptScore.wholeRow")}</th>
            {table.rounds.map((round) => <td key={round.round} className="px-2 py-1 text-right font-medium tabular-nums">{show(round.readers)}</td>)}
          </tr>
          <tr data-scene-row="director">
            <th scope="row" className="px-2 py-1 text-left font-medium">{t("scriptScore.directorRow")}</th>
            {table.rounds.map((round) => <td key={round.round} className="px-2 py-1 text-right font-medium tabular-nums">{show(round.director)}</td>)}
          </tr>
        </tbody>
      </table>
    </div>
  );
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
          {entry.score && <ScriptScoreBadge score={entry.score} className="mt-2" />}
          {entry.sceneTable && entry.sceneTable.keys.length > 0 && <SceneTable table={entry.sceneTable} />}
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
