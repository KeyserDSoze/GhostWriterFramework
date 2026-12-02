import { useEffect, useMemo, useState } from "react";
import { consolidationLedgerPath, readConsolidationLedger, synopsisConsolidationOf, type AutopilotState, type ConsolidationLedger, type OutlineChapterEntry } from "narrarium-engine";
import { browserOutlineSource } from "@/outline/outlineSource";
import { snapshotOf, type OutlineSnapshot } from "@/outline/outlineModel";
import type { BookEntry } from "@/types/settings";

export type PlanningReadinessStage = "missing" | "draft" | "review" | "approved" | "writing";

export interface PlanningReadiness {
  loaded: boolean;
  readable: boolean;
  entries: number;
  populatedEntries: number;
  expectedEntries: number;
  synopsisComplete: boolean;
  planApproved: boolean;
  stage: PlanningReadinessStage;
  readyForWriting: boolean;
  /** The entries consolidated as they are now (D15: the ledger of Design, unit by unit). */
  consolidatedEntries: number;
  /** Every populated entry is consolidated as it is: the Synopsis is reviewed, whether or not the autopilot recorded it on its gate yet. */
  synopsisConsolidated: boolean;
}

export function planningReadinessOf(snapshot: OutlineSnapshot | null, state: AutopilotState | null, readable = true, design: Pick<ConsolidationLedger, "records"> | null = null): PlanningReadiness {
  const entries = snapshot?.outline.chapters ?? [];
  // The units of Design as their ledger says them (D15): an entry counts only consolidated as it is now.
  const consolidated = design ? synopsisConsolidationOf(entries, design).chapters : new Map<number, string>();
  const populated = entries.filter((entry) => isPopulatedEntry(entry));
  const synopsisConsolidated = populated.length > 0 && populated.every((entry) => consolidated.has(entry.number));
  const planEntries = state?.plan?.chapters.length ?? 0;
  const expectedEntries = Math.max(entries.length, planEntries);
  const outlinePopulatedEntries = entries.filter((entry) => isPopulatedEntry(entry)).length;
  const planningGates = state?.planning?.gates;
  const hasPlanningContract = Boolean(
    state?.plan?.approved
    && planningGates
    && ["synopsis-consolidated", "plan-approved"].some((kind) => {
      const status = planningGates[kind as keyof typeof planningGates]?.status;
      return status === "waiting-author" || status === "acknowledged";
    }),
  );
  const synopsisComplete = hasPlanningContract || expectedEntries > 0
    && entries.length >= expectedEntries
    && outlinePopulatedEntries >= expectedEntries;
  const populatedEntries = synopsisComplete && hasPlanningContract
    ? expectedEntries
    : outlinePopulatedEntries;
  // Consolidating every entry IS the review of the Synopsis (D15): the autopilot records it on its gate at its next start.
  const synopsisReviewed = planningGates?.["synopsis-consolidated"]?.status === "acknowledged" || (synopsisConsolidated && expectedEntries > 0 && populated.length >= expectedEntries);
  const gateWaiting = Boolean(planningGates && (
    (planningGates["synopsis-consolidated"]?.status === "waiting-author" && !synopsisReviewed)
    || planningGates["plan-approved"]?.status === "waiting-author"
  ));
  const planApproved = state?.plan?.approved === true
    && synopsisReviewed
    && planningGates?.["plan-approved"]?.status === "acknowledged";
  const readyForWriting = synopsisComplete && planApproved;
  const stage: PlanningReadinessStage = !hasPlanningContract && (!readable || entries.length === 0)
    ? "missing"
    : !synopsisComplete
      ? "draft"
      : (state?.plan?.approved === true && !planApproved) || gateWaiting
        ? "review"
        : readyForWriting
          ? (state?.status === "completed" ? "approved" : "writing")
          : "review";
  return {
    loaded: Boolean(snapshot) || !readable || hasPlanningContract,
    readable,
    entries: entries.length,
    populatedEntries,
    expectedEntries,
    synopsisComplete,
    planApproved,
    stage,
    readyForWriting,
    consolidatedEntries: consolidated.size,
    synopsisConsolidated,
  };
}

function isPopulatedEntry(entry: OutlineChapterEntry): boolean {
  return entry.body.trim().length > 0 && !entry.body.trim().match(/^(?:todo|tbd|to do)$/i);
}

/** Planning readiness shared by the Dashboard and the guard that permits prose work. */
export function usePlanningReadiness(book: BookEntry | undefined, branch: string | undefined, generation = 0, authoritativeState?: AutopilotState | null): PlanningReadiness {
  const [value, setValue] = useState<{ snapshot: OutlineSnapshot | null; state: AutopilotState | null; readable: boolean; design: ConsolidationLedger | null }>({
    snapshot: null,
    state: null,
    readable: true,
    design: null,
  });
  const bookKey = book ? `${book.id}|${book.owner}/${book.repo}|${book.localRepositoryId ?? ""}` : "";

  useEffect(() => {
    if (!book || !branch) {
      setValue({ snapshot: null, state: null, readable: false, design: null });
      return undefined;
    }
    let active = true;
    const source = browserOutlineSource(book, branch);
    // The ledger of Design is read beside the outline; one that cannot be read counts no entry as consolidated.
    const design = source.readFiles([consolidationLedgerPath("design")]).then(([file]) => {
      const reading = readConsolidationLedger(file?.content, "design");
      return reading.unreadable ? null : reading.value;
    }, () => null);
    Promise.all([source.files(), source.readState().catch(() => null), design])
      .then(async ([files, state, ledger]) => {
        const snapshot = await snapshotOf(files);
        if (active) setValue({ snapshot, state, readable: true, design: ledger });
      })
      .catch(() => {
        if (active) setValue({ snapshot: null, state: null, readable: false, design: null });
      });
    return () => {
      active = false;
    };
  }, [bookKey, branch, generation]);

  return useMemo(
    () => planningReadinessOf(value.snapshot, authoritativeState === undefined ? value.state : authoritativeState, value.readable, value.design),
    [authoritativeState, value],
  );
}
