import { consolidationRecord } from "./ledger.js";
import type { ConsolidationDependency, ConsolidationLedger, ConsolidationLevel, ConsolidationUnit, UnitActivity, UnitConsolidationState, UnitPhase } from "./types.js";

/**
 * The state of a unit as the author sees it (§5.2), derived from its record, from what the book has and from what the host knows of the work on it:
 *
 * - `consolidated` while the record says so (a proposal that waits, or a change made since, is a flag beside it: the active version stays the approved
 *   one until it is reconsolidated or reopened);
 * - otherwise `decision` while a proposal of it waits for the author, `review` while a run reviews it, `reopened` when it was reopened, `working`
 *   when it has content, `todo` when it has none.
 *
 * Beside the phase: `modified` (consolidated, and changed since), `stale` (an upstream unit is not at the fingerprint the consolidated version was made
 * from), `upstreamReopened` (an upstream unit is reopened now: the ledgers of the upstream environments say it), `reopened`, `proposal`, `baseline`.
 */
export function unitConsolidationState(
  unit: Pick<ConsolidationUnit, "level" | "ref" | "fingerprint" | "empty" | "dependencies">,
  ledger: Pick<ConsolidationLedger, "records">,
  options: { activity?: UnitActivity; upstream?: Partial<Record<ConsolidationLevel, Pick<ConsolidationLedger, "records">>> } = {},
): UnitConsolidationState {
  const record = consolidationRecord(ledger, unit.ref);
  const activity = options.activity ?? {};
  const consolidated = record?.status === "consolidated";
  const reopened = record?.status === "reopened";
  const phase: UnitPhase = consolidated
    ? "consolidated"
    : activity.decision
      ? "decision"
      : activity.review
        ? "review"
        : reopened
          ? "reopened"
          : unit.empty
            ? "todo"
            : "working";
  // Staleness is about the version that was consolidated: what it was made from, compared with what its upstream units are now.
  const stale: ConsolidationDependency[] = consolidated
    ? record.dependencies.filter((dependency) => {
        const now = unit.dependencies.find((current) => current.level === dependency.level && current.ref === dependency.ref);
        return !now || now.fingerprint !== dependency.fingerprint;
      })
    : [];
  const upstreamReopened: string[] = [];
  for (const dependency of record?.dependencies.length ? record.dependencies : unit.dependencies) {
    const upstream = options.upstream?.[dependency.level];
    if (upstream && consolidationRecord(upstream, dependency.ref)?.status === "reopened" && !upstreamReopened.includes(dependency.ref)) upstreamReopened.push(dependency.ref);
  }
  return {
    level: unit.level,
    ref: unit.ref,
    phase,
    ...(record ? { record } : {}),
    flags: {
      modified: consolidated && unit.fingerprint !== record.fingerprint,
      stale,
      upstreamReopened,
      reopened,
      proposal: Boolean(activity.decision),
      baseline: Boolean(record?.baseline),
    },
  };
}

/** How many units of a list are in each phase: what a hub shows for a chapter or a book. */
export function countUnitPhases(states: readonly Pick<UnitConsolidationState, "phase">[]): Record<UnitPhase, number> {
  const counts: Record<UnitPhase, number> = { todo: 0, working: 0, review: 0, decision: 0, consolidated: 0, reopened: 0 };
  for (const state of states) counts[state.phase] += 1;
  return counts;
}
