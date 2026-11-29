import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Loader2, Shuffle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/autopilot/format";
import type { FindingView } from "@/outline/designReviewModel";

export interface FindingSolutionsProps {
  view: FindingView;
  /** Something holds the book: nothing is asked or chosen. */
  disabled: boolean;
  /** Why solutions cannot be asked or chosen here (a personal server without them), or `null`. */
  blocked: string | null;
  onAnother: (view: FindingView) => void;
  onChoose: (view: FindingView, solution: string) => void;
  onWriteOwn: (view: FindingView, text: string) => Promise<boolean>;
}

const OWN_MAX = 700;

/**
 * The solutions of a finding of the analysis of the design (#134): the one that stands, said first; another one asked of the Brainstormer; every solution so far, the newest
 * first, to choose the one that stands; or the author's own words. A phone first: everything one above the other, the buttons at least 44 pixels high there.
 */
export function FindingSolutions({ view, disabled, blocked, onAnother, onChoose, onWriteOwn }: FindingSolutionsProps) {
  const { t } = useTranslation();
  const id = useId();
  const [own, setOwn] = useState("");
  const [saving, setSaving] = useState(false);
  const { standing, solutions, asking } = view;
  const holds = disabled || blocked !== null || asking;
  const by = (who: string) => t(`designReview.findings.solution.by.${who}`);
  const chapters = (list: readonly number[]) => (list.length ? t(list.length === 1 ? "designReview.findings.solution.chapter" : "designReview.findings.solution.chapters", { chapters: list.join(", ") }) : "");
  const save = async () => {
    setSaving(true);
    try {
      if (await onWriteOwn(view, own.trim())) setOwn("");
    } finally {
      setSaving(false);
    }
  };
  return (
    <div data-finding-solutions="" className="space-y-2 rounded-lg border border-primary/30 bg-primary/5 p-2.5">
      {standing ? (
        <div data-finding-solution={standing.id} data-finding-solution-by={standing.by}>
          <p className="text-xs font-semibold">{t("designReview.findings.solution.title")} <span className="font-normal text-muted-foreground">· {by(standing.by)}</span></p>
          <p className="whitespace-pre-wrap break-words text-sm">{standing.text}</p>
          {standing.chapters.length > 0 && <p className="text-xs text-muted-foreground">{chapters(standing.chapters)}</p>}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{t("designReview.findings.solution.none")}</p>
      )}
      {asking && <p role="status" data-finding-solution-asking="" className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />{t("designReview.findings.solution.asking")}</p>}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Button type="button" size="sm" variant="outline" data-finding-another="" className="min-h-11 justify-start sm:min-h-9" disabled={holds} aria-describedby={blocked ? `${id}-blocked` : undefined} onClick={() => onAnother(view)}>
          <Shuffle className="h-4 w-4" aria-hidden="true" />{standing ? t("designReview.findings.solution.another") : t("designReview.findings.solution.first")}
        </Button>
      </div>
      {blocked && <p id={`${id}-blocked`} className="text-xs text-muted-foreground">{blocked}</p>}
      <details data-finding-solutions-all="" className="rounded-lg border border-layer bg-background">
        <summary className="flex min-h-11 cursor-pointer items-center rounded-lg px-3 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9">
          {solutions.length ? t("designReview.findings.solution.all", { count: solutions.length }) : t("designReview.findings.solution.writeOwn")}
        </summary>
        <div className="space-y-3 border-t px-3 pb-3 pt-2">
          {solutions.length > 0 && (
            <fieldset className="space-y-2">
              <legend className="text-xs text-muted-foreground">{t("designReview.findings.solution.legend")}</legend>
              {solutions.map((solution) => (
                <label key={solution.id} data-finding-solution-option={solution.id} className="flex min-h-11 cursor-pointer items-start gap-2 rounded-md border border-layer p-2 text-sm has-[:checked]:border-primary has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
                  <input
                    type="radio"
                    name={`${id}-solution`}
                    className="mt-1 h-4 w-4 shrink-0 accent-primary"
                    checked={standing?.id === solution.id}
                    disabled={holds}
                    onChange={() => onChoose(view, solution.id)}
                  />
                  <span className="min-w-0 space-y-0.5">
                    <span className="block whitespace-pre-wrap break-words">{solution.text}</span>
                    <span className="block text-xs text-muted-foreground">{[by(solution.by), chapters(solution.chapters)].filter(Boolean).join(" · ")}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          <div className="space-y-1">
            <label htmlFor={`${id}-own`} className="text-xs font-medium">{t("designReview.findings.solution.ownLabel")}</label>
            <textarea
              id={`${id}-own`}
              data-finding-solution-own=""
              value={own}
              rows={3}
              maxLength={OWN_MAX}
              disabled={holds || saving}
              className="block w-full rounded-md border border-field bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              placeholder={t("designReview.findings.solution.ownPlaceholder")}
              onChange={(event) => setOwn(event.target.value)}
            />
            <Button type="button" size="sm" data-finding-solution-own-save="" className="min-h-11 sm:min-h-9" disabled={holds || saving || !own.trim()} onClick={() => void save()}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Check className="h-4 w-4" aria-hidden="true" />}{t("designReview.findings.solution.ownSave")}
            </Button>
          </div>
        </div>
      </details>
    </div>
  );
}

/**
 * What a finding being fixed, or fixed, keeps of its solutions (#134): the design run asked to resolve it, when it began and the solution that stood then; and, once it
 * is fixed, every solution that was proposed, the one applied marked.
 */
export function FindingHistory({ view }: { view: FindingView }) {
  const { t } = useTranslation();
  const { applied, solutions, finding } = view;
  const fixed = finding.status === "fixed";
  if (!applied && !(fixed && solutions.length)) return null;
  const by = (who: string) => t(`designReview.findings.solution.by.${who}`);
  return (
    <div data-finding-history="" className="space-y-1">
      {applied && (
        <p data-finding-applied={applied.solution?.id ?? ""} className="text-sm text-muted-foreground">
          {t(fixed ? "designReview.findings.history.resolved" : "designReview.findings.history.resolving", { date: formatDate(applied.run) })}{" "}
          {applied.solution ? t("designReview.findings.history.with", { text: applied.solution.text, by: by(applied.solution.by) }) : t("designReview.findings.history.without")}
        </p>
      )}
      {fixed && solutions.length > 0 && (
        <details data-finding-history-all="" className="rounded-lg border border-layer">
          <summary className="flex min-h-11 cursor-pointer items-center rounded-lg px-3 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9">{t("designReview.findings.history.proposed", { count: solutions.length })}</summary>
          <ul className="space-y-1.5 border-t px-3 pb-3 pt-2 text-sm">
            {solutions.map((solution) => (
              <li key={solution.id} data-finding-history-solution={solution.id} className="break-words">
                {solution.text}
                <span className="block text-xs text-muted-foreground">{[by(solution.by), solution.id === applied?.solution?.id ? t("designReview.findings.history.appliedMark") : ""].filter(Boolean).join(" · ")}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
