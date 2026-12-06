import { forwardRef, useId } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { ConsolidationOutcome } from "narrarium-engine";
import { cn } from "@/lib/utils";
import "@/i18n/environments";

/** What an approval (or a reopening) did to one entry of the Synopsis, as the pages list it. */
export interface ConsolidationOutcomeRow {
  number?: number;
  title: string;
  outcome: ConsolidationOutcome;
}

/** The rows of a batch, each named by its chapter (an entry that is gone is named by what the engine says of it). */
export function consolidationOutcomeRows(outcomes: readonly ConsolidationOutcome[], entries: ReadonlyMap<string, { number: number; title: string }>, untitled: string): ConsolidationOutcomeRow[] {
  return outcomes.map((outcome) => {
    const entry = entries.get(outcome.ref);
    return { ...(entry ? { number: entry.number } : {}), title: entry?.title.trim() || untitled, outcome };
  });
}

/** What happened to an entry, in words: approved, approved again, reopened, or left as it was and why (with what held it, when the page held it). */
export function consolidationOutcomeText(t: TFunction, outcome: ConsolidationOutcome): string {
  if (outcome.outcome !== "skipped") return t(`environments.consolidation.outcome.${outcome.outcome}`);
  const reason = t(`environments.consolidation.outcome.skipped.${outcome.reason ?? "already"}`);
  return outcome.reason === "held" && outcome.detail ? `${reason} (${outcome.detail})` : reason;
}

/**
 * What a batch of approval or reopening did to each entry, in the words of the page (the engine's detail of a held entry beside it). It takes the focus
 * once it is shown (`ref`), so that the outcome is read where the action was.
 */
export const ConsolidationOutcomes = forwardRef<HTMLElement, { rows: readonly ConsolidationOutcomeRow[]; language?: string; className?: string }>(function ConsolidationOutcomes({ rows, language, className }, ref) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <section ref={ref} tabIndex={-1} data-consolidation-results="" aria-labelledby={id} className={cn("space-y-1 rounded-xl border border-layer bg-background/60 p-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-ring", className)}>
      <h3 id={id} className="text-sm font-semibold">{t("environments.consolidation.resultsTitle")}</h3>
      <ul className="space-y-0.5">
        {rows.map((row) => (
          <li key={row.outcome.ref} data-consolidation-outcome={row.outcome.outcome} className="break-words">
            {row.number !== undefined
              ? <>{t("environments.hub.chapter", { number: row.number })} — <span lang={language}>{row.title}</span></>
              : <span lang="en">{row.outcome.label ?? row.outcome.ref}</span>}
            {": "}
            {consolidationOutcomeText(t, row.outcome)}
          </li>
        ))}
      </ul>
    </section>
  );
});
