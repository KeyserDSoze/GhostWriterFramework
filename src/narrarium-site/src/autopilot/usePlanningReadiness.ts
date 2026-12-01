import { useEffect, useMemo, useState } from "react";
import type { AutopilotState, OutlineChapterEntry } from "narrarium-engine";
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
}

export function planningReadinessOf(snapshot: OutlineSnapshot | null, state: AutopilotState | null, readable = true): PlanningReadiness {
  const entries = snapshot?.outline.chapters ?? [];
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
  const gateWaiting = Boolean(planningGates && (
    planningGates["synopsis-consolidated"]?.status === "waiting-author"
    || planningGates["plan-approved"]?.status === "waiting-author"
  ));
  const planApproved = state?.plan?.approved === true
    && planningGates?.["synopsis-consolidated"]?.status === "acknowledged"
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
  };
}

function isPopulatedEntry(entry: OutlineChapterEntry): boolean {
  return entry.body.trim().length > 0 && !entry.body.trim().match(/^(?:todo|tbd|to do)$/i);
}

/** Planning readiness shared by the Dashboard and the guard that permits prose work. */
export function usePlanningReadiness(book: BookEntry | undefined, branch: string | undefined, generation = 0, authoritativeState?: AutopilotState | null): PlanningReadiness {
  const [value, setValue] = useState<{ snapshot: OutlineSnapshot | null; state: AutopilotState | null; readable: boolean }>({
    snapshot: null,
    state: null,
    readable: true,
  });
  const bookKey = book ? `${book.id}|${book.owner}/${book.repo}|${book.localRepositoryId ?? ""}` : "";

  useEffect(() => {
    if (!book || !branch) {
      setValue({ snapshot: null, state: null, readable: false });
      return undefined;
    }
    let active = true;
    const source = browserOutlineSource(book, branch);
    Promise.all([source.files(), source.readState().catch(() => null)])
      .then(async ([files, state]) => {
        const snapshot = await snapshotOf(files);
        if (active) setValue({ snapshot, state, readable: true });
      })
      .catch(() => {
        if (active) setValue({ snapshot: null, state: null, readable: false });
      });
    return () => {
      active = false;
    };
  }, [bookKey, branch, generation]);

  return useMemo(
    () => planningReadinessOf(value.snapshot, authoritativeState === undefined ? value.state : authoritativeState, value.readable),
    [authoritativeState, value],
  );
}
