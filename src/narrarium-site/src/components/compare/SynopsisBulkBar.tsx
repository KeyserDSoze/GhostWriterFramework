import { useEffect, useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import { CheckCheck, Clapperboard, ListChecks, Loader2, Repeat, Undo2, Users, X } from "lucide-react";
import type { SynopsisResolveAdoptMode, SynopsisResolveBy } from "narrarium-engine";
import "@/i18n/compare";
import { Button } from "@/components/ui/button";
import { DirectorJobConfirm, type DirectorJobProblem } from "@/components/compare/DirectorJobConfirm";
import { BULK_READERS_PER_DRAFT, type BulkAction, type BulkPlan, type DirectorJobPlan, type SynopsisDraftItem } from "@/compare/synopsisCompareModel";

/** What happened to one draft of a choice made for several. */
export interface BulkResult {
  id: string;
  label: string;
  outcome: "kept" | "used" | "skipped" | "failed" | "judged";
  detail?: string;
}

/** The Director's advice of a resolution of the proposals that can be applied together, and the rest of it, which stays on the drafts. */
export interface DirectorAdviceCounts {
  /** The drafts its advice can be applied to, in one change. */
  ready: number;
  use: number;
  keep: number;
  /** The advice that stays on its draft (the choice is the author's, the draft needs work, or it cannot be applied with the others). */
  others: number;
}

/** «Let the Director decide»: where it would run, whether it is being started or one goes on already, and why it could not be started. */
export interface DirectorJobControls {
  host: "browser" | "server";
  starting: boolean;
  running: boolean;
  problem: DirectorJobProblem | null;
  onStart: (by: SynopsisResolveBy, adoptMode: SynopsisResolveAdoptMode) => void;
}

export interface SynopsisBulkBarProps {
  selectedCount: number;
  onClearSelection: () => void;
  plan: BulkPlan | DirectorJobPlan | null;
  results: BulkResult[] | null;
  /** Something is being written (a choice for the selection, or one draft's): every action waits. */
  busy: boolean;
  /** The choice for the selected drafts is being carried out. */
  working: boolean;
  director: DirectorJobControls;
  /** The Director's advice that can be applied together (`null` or none ready: nothing to offer). */
  advice: DirectorAdviceCounts | null;
  labelOf: (item: SynopsisDraftItem) => string;
  onAsk: (action: BulkAction) => void;
  onConfirm: () => void;
  onCancel: () => void;
  onApplyDirector: () => void;
  onCloseResults: () => void;
}

const ACTIONS = { keep: "compare.bulk.actions.keep", use: "compare.bulk.actions.use", director: "compare.bulk.actions.director", readers: "compare.bulk.actions.readers", redo: "compare.bulk.actions.redo" } as const;
const SUMMARY = { keep: "compare.bulk.summary.keep", use: "compare.bulk.summary.use", readers: "compare.bulk.summary.readers", redo: "compare.bulk.summary.redo" } as const;
const OUTCOME = {
  kept: "compare.bulk.outcome.kept",
  used: "compare.bulk.outcome.used",
  skipped: "compare.bulk.outcome.skipped",
  failed: "compare.bulk.outcome.failed",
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
const TARGET = "h-auto min-h-11 whitespace-normal text-left [@media(pointer:fine)]:min-h-9";

/** The words of why a draft is left out of a choice made for several. */
export function useSkipWords(): (reason: keyof typeof SKIP) => string {
  const { t } = useTranslation();
  return (reason) => t(SKIP[reason]);
}

/**
 * The choices made for the drafts the author selected: it is there only while something is selected (or a choice is being read, carried out or reported, or the Director's advice
 * waits to be applied), and stays at the bottom of the screen while the list scrolls. Choose an action, read first what will happen (how many, which are left out and why, how many
 * AI calls, where it runs), then confirm; afterwards, what happened to each. «Let the Director decide» starts a resolution of the proposals for exactly the drafts selected; its
 * advice is applied only when the author asks, all together here or draft by draft on the cards.
 */
export function SynopsisBulkBar({ selectedCount, onClearSelection, plan, results, busy, working, director, advice, labelOf, onAsk, onConfirm, onCancel, onApplyDirector, onCloseResults }: SynopsisBulkBarProps) {
  const { t } = useTranslation();
  const id = useId();
  const summaryRef = useRef<HTMLParagraphElement | null>(null);
  const skip = useSkipWords();
  useEffect(() => {
    if (plan && plan.action !== "director") summaryRef.current?.focus();
  }, [plan]);
  const adviceReady = advice && advice.ready > 0 ? advice : null;
  if (!selectedCount && !plan && !results && !working && !adviceReady) return null;
  return (
    <div
      data-drafts-bulk=""
      role="group"
      aria-label={t("compare.bulk.label")}
      className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))] z-20 max-h-[60dvh] min-w-0 space-y-2 overflow-y-auto rounded-xl border border-layer bg-card p-3 shadow-lg lg:bottom-20"
    >
      {selectedCount > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-sm font-medium" aria-live="polite">{t("compare.bulk.selected", { count: selectedCount })}</span>
            <Button type="button" size="sm" variant="ghost" data-bulk-clear="" className={TARGET} disabled={busy} onClick={onClearSelection}><X aria-hidden="true" />{t("compare.bulk.clear")}</Button>
          </div>
          <div className="flex flex-wrap gap-2">
            {(["keep", "use", "director", "readers", "redo"] as const).map((action) => {
              const Icon = ICON[action];
              return (
                <Button key={action} type="button" size="sm" variant="outline" data-bulk-action={action} className={TARGET} disabled={busy || director.starting} onClick={() => onAsk(action)}>
                  <Icon aria-hidden="true" />{t(ACTIONS[action])}
                </Button>
              );
            })}
          </div>
        </>
      )}
      {plan?.action === "director" && (
        <DirectorJobConfirm plan={plan} host={director.host} starting={director.starting} running={director.running} problem={director.problem} labelOf={labelOf} onStart={director.onStart} onCancel={onCancel} />
      )}
      {plan && plan.action !== "director" && (
        <div data-bulk-summary={plan.action} role="group" aria-labelledby={`${id}-summary`} className="space-y-2 rounded-lg border border-layer bg-background p-3">
          <p id={`${id}-summary`} ref={summaryRef} tabIndex={-1} className="rounded text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {t(SUMMARY[plan.action], { count: plan.run.length })}
          </p>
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
            <Button type="button" size="sm" data-bulk-confirm="" className={TARGET} disabled={busy || plan.run.length === 0} onClick={onConfirm}>
              {working && <Loader2 className="motion-safe:animate-spin" aria-hidden="true" />}{t(plan.action === "redo" ? "compare.bulk.confirmRedo" : "compare.bulk.confirm")}
            </Button>
            <Button type="button" size="sm" variant="ghost" className={TARGET} disabled={busy} onClick={onCancel}>{t("compare.bulk.cancel")}</Button>
          </div>
        </div>
      )}
      {working && !plan && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />{t("compare.bulk.working")}</p>}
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
          <Button type="button" size="sm" variant="ghost" data-bulk-close="" className={TARGET} disabled={busy} onClick={onCloseResults}>{t("compare.bulk.closeResults")}</Button>
        </div>
      )}
      {adviceReady && !plan && (
        <div data-bulk-director-advice={adviceReady.ready} role="group" aria-labelledby={`${id}-advice`} className="space-y-1.5 rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm">
          <p id={`${id}-advice`} className="flex items-start gap-2 font-medium"><Clapperboard className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" /><span>{t("compare.bulk.advice.ready", { count: adviceReady.ready })}</span></p>
          <p data-bulk-advice-split="">{t("compare.bulk.advice.split", { use: adviceReady.use, keep: adviceReady.keep })}</p>
          {adviceReady.others > 0 && <p className="text-xs text-muted-foreground">{t("compare.bulk.advice.others", { count: adviceReady.others })}</p>}
          <p className="text-xs text-muted-foreground">{t("compare.bulk.advice.hint")}</p>
          <Button type="button" size="sm" data-bulk-apply-director={adviceReady.ready} className={TARGET} disabled={busy} onClick={onApplyDirector}>
            <ListChecks aria-hidden="true" />{t("compare.bulk.applyDirector", { count: adviceReady.ready })}
          </Button>
        </div>
      )}
    </div>
  );
}
