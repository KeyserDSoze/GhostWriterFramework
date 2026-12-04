import { useEffect, useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import { CheckCheck, Clapperboard, ListChecks, Loader2, Repeat, Undo2, Users } from "lucide-react";
import "@/i18n/compare";
import { Button } from "@/components/ui/button";
import { BULK_READERS_PER_DRAFT, type BulkAction, type BulkPlan, type SynopsisDraftItem } from "@/compare/synopsisCompareModel";

/** What happened to one draft of a choice made for several. */
export interface BulkResult {
  id: string;
  label: string;
  outcome: "kept" | "used" | "skipped" | "failed" | "recommended" | "unusable" | "judged";
  detail?: string;
}

export interface SynopsisBulkBarProps {
  /** The drafts the filter shows: «Select all» selects them. */
  shown: readonly SynopsisDraftItem[];
  selectedCount: number;
  allShownSelected: boolean;
  onSelectShown: (selected: boolean) => void;
  plan: BulkPlan | null;
  results: BulkResult[] | null;
  busy: boolean;
  /** The Director's recommendations of the last choice made for several that can be applied together. */
  directorReady: number;
  labelOf: (item: SynopsisDraftItem) => string;
  onAsk: (action: BulkAction) => void;
  onConfirm: () => void;
  onCancel: () => void;
  onApplyDirector: () => void;
}

const ACTIONS = { keep: "compare.bulk.actions.keep", use: "compare.bulk.actions.use", director: "compare.bulk.actions.director", readers: "compare.bulk.actions.readers", redo: "compare.bulk.actions.redo" } as const;
const SUMMARY = { keep: "compare.bulk.summary.keep", use: "compare.bulk.summary.use", director: "compare.bulk.summary.director", readers: "compare.bulk.summary.readers", redo: "compare.bulk.summary.redo" } as const;
const OUTCOME = {
  kept: "compare.bulk.outcome.kept",
  used: "compare.bulk.outcome.used",
  skipped: "compare.bulk.outcome.skipped",
  failed: "compare.bulk.outcome.failed",
  recommended: "compare.bulk.outcome.recommended",
  unusable: "compare.bulk.outcome.unusable",
  judged: "compare.bulk.outcome.judged",
} as const;
const SKIP = {
  stale: "compare.bulk.skip.stale",
  applied: "compare.bulk.skip.applied",
  kept: "compare.bulk.skip.kept",
  identical: "compare.bulk.skip.identical",
  discarded: "compare.bulk.skip.discarded",
  locked: "compare.bulk.skip.locked",
  decisions: "compare.bulk.skip.decisions",
  confirm: "compare.bulk.skip.confirm",
  sameChapter: "compare.bulk.skip.sameChapter",
  noText: "compare.bulk.skip.noText",
  noEntry: "compare.bulk.skip.noEntry",
} as const;
const ICON = { keep: Undo2, use: CheckCheck, director: Clapperboard, readers: Users, redo: Repeat } as const;

/** The words of why a draft is left out of a choice made for several. */
export function useSkipWords(): (reason: keyof typeof SKIP) => string {
  const { t } = useTranslation();
  return (reason) => t(SKIP[reason]);
}

/**
 * The choices made for several drafts at once: select them, choose, read first what will happen (how many, which are left out and why, how many AI calls),
 * then confirm; afterwards, what happened to each.
 */
export function SynopsisBulkBar({ shown, selectedCount, allShownSelected, onSelectShown, plan, results, busy, directorReady, labelOf, onAsk, onConfirm, onCancel, onApplyDirector }: SynopsisBulkBarProps) {
  const { t } = useTranslation();
  const id = useId();
  const summaryRef = useRef<HTMLParagraphElement | null>(null);
  const skip = useSkipWords();
  useEffect(() => {
    if (plan) summaryRef.current?.focus();
  }, [plan]);
  return (
    <div data-drafts-bulk="" role="group" aria-label={t("compare.bulk.label")} className="min-w-0 space-y-2 rounded-lg border border-layer p-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="flex min-h-9 items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 shrink-0 accent-primary" checked={allShownSelected && shown.length > 0} disabled={busy || !shown.length} onChange={(event) => onSelectShown(event.target.checked)} />
          {t("compare.bulk.selectShown")}
        </label>
        <span className="text-sm text-muted-foreground" aria-live="polite">{t("compare.bulk.selected", { count: selectedCount })}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {(["keep", "use", "director", "readers", "redo"] as const).map((action) => {
          const Icon = ICON[action];
          return (
            <Button key={action} type="button" size="sm" variant="outline" data-bulk-action={action} className="h-auto min-h-9 whitespace-normal text-left" disabled={busy || selectedCount === 0} onClick={() => onAsk(action)}>
              <Icon aria-hidden="true" />{t(ACTIONS[action])}
            </Button>
          );
        })}
      </div>
      {plan && (
        <div data-bulk-summary={plan.action} role="group" aria-labelledby={`${id}-summary`} className="space-y-2 rounded-lg border border-layer bg-background p-3">
          <p id={`${id}-summary`} ref={summaryRef} tabIndex={-1} className="rounded text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {t(SUMMARY[plan.action], { count: plan.run.length })}
          </p>
          {plan.action === "director" && <p className="text-sm">{t("compare.bulk.calls", { count: plan.calls })}</p>}
          {plan.action === "readers" && plan.run.length > 0 && <p className="text-sm">{t("compare.bulk.readersCalls", { count: plan.calls, readers: BULK_READERS_PER_DRAFT })}</p>}
          {plan.action === "use" && plan.run.length > 0 && <p className="text-xs text-muted-foreground">{t("compare.bulk.useVersion")}</p>}
          {plan.skipped.length > 0 && (
            <div className="space-y-1">
              <p className="text-sm">{t("compare.bulk.skipped", { count: plan.skipped.length })}</p>
              <ul className="space-y-0.5 text-sm">
                {plan.skipped.map(({ item, reason }) => (
                  <li key={item.candidate.id} data-bulk-skip={item.candidate.id} className="break-words">
                    <span className="font-medium">{labelOf(item)}</span> — {skip(reason)}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" data-bulk-confirm="" className="h-auto min-h-9 whitespace-normal text-left" disabled={busy || plan.run.length === 0} onClick={onConfirm}>
              {busy && <Loader2 className="animate-spin" aria-hidden="true" />}{t(plan.action === "redo" ? "compare.bulk.confirmRedo" : "compare.bulk.confirm")}
            </Button>
            <Button type="button" size="sm" variant="ghost" className="h-auto min-h-9 whitespace-normal text-left" disabled={busy} onClick={onCancel}>{t("compare.bulk.cancel")}</Button>
          </div>
        </div>
      )}
      {busy && !plan && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t("compare.bulk.working")}</p>}
      {results && (
        <div data-bulk-results="" role="status" className="space-y-2 rounded-lg border border-layer bg-background p-3">
          <p className="text-sm font-medium">{t("compare.bulk.results")}</p>
          <ul className="space-y-0.5 text-sm">
            {results.map((result) => (
              <li key={result.id} data-bulk-result={result.id} data-bulk-outcome={result.outcome} className="break-words">
                <span className="font-medium">{result.label}</span> — {t(OUTCOME[result.outcome])}{result.detail ? `: ${result.detail}` : ""}
              </li>
            ))}
          </ul>
          {directorReady > 0 && (
            <Button type="button" size="sm" data-bulk-apply-director="" className="h-auto min-h-9 whitespace-normal text-left" disabled={busy} onClick={onApplyDirector}>
              <ListChecks aria-hidden="true" />{t("compare.bulk.applyDirector", { count: directorReady })}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
