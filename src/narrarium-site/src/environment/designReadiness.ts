import { designEntryUnit, isPreviousVersion, synopsisCandidateState, unitConsolidationState, type ConsolidationLedger, type ConsolidationUnit, type OutlineChapterEntry, type SynopsisCandidate, type UnitConsolidationState } from "narrarium-engine";

/**
 * Which entries of the Synopsis can be approved now (consolidated in Design, mandate 2 §5.2), and why the others cannot: what the card «Approve the
 * Synopsis entries» says and does, wherever it is shown (the Synopsis, the Studio, the hub of Scripting). Approving an entry records its current version as
 * the base of its Scripts and its prose; the rules of the record are the engine's (`unitConsolidationState`, `consolidateUnits`), this module only sorts
 * the entries by what holds them. Pure: the hosts read the book.
 */

/**
 * The drafts of the Synopsis that wait for the author's choice, by chapter (how many each entry has): a proposal still to choose, or one made on a version of
 * the entry that changed since (it waits to be compared again). The version a use replaced (`previous`) and a draft another one replaced are not choices
 * to make. A draft that waits holds the approval of its entry: the author decides it first (in the Studio), then approves the entry.
 */
export function waitingSynopsisDrafts(candidates: readonly SynopsisCandidate[], entries: readonly OutlineChapterEntry[]): Map<number, number> {
  const byNumber = new Map(entries.map((entry) => [entry.number, entry]));
  const waiting = new Map<number, number>();
  for (const candidate of candidates) {
    const number = candidate.target.number;
    if (candidate.target.kind !== "entry" || !number || isPreviousVersion(candidate) || candidate.status === "superseded") continue;
    const state = synopsisCandidateState(candidate, byNumber.get(number) ?? null);
    if (state !== "pending" && state !== "stale") continue;
    waiting.set(number, (waiting.get(number) ?? 0) + 1);
  }
  return waiting;
}

/**
 * Where an entry stands for its approval: `consolidated` (approved as it is now), `ready` (it can be approved now), or what holds it — `drafts` (a draft of
 * the Synopsis waits for the author's choice), `unsaved` (the author changed it and did not save: only what is saved is approved), `empty` (nothing in it
 * yet), `unreadable` (its file cannot be read).
 */
export type DesignEntryStatus = "consolidated" | "ready" | "drafts" | "unsaved" | "empty" | "unreadable";

export interface DesignEntryReadiness {
  entry: OutlineChapterEntry;
  unit: ConsolidationUnit;
  state: UnitConsolidationState;
  status: DesignEntryStatus;
  /** Approved before: reopened, or changed since it was approved. Approving it again records the version it has now. */
  again: boolean;
  /** The drafts that wait for the author's choice. */
  drafts: number;
}

export interface DesignReadiness {
  entries: DesignEntryReadiness[];
  total: number;
  /** The entries approved as they are now: what the Scripts are generated from. */
  consolidated: number;
  ready: DesignEntryReadiness[];
  drafts: DesignEntryReadiness[];
  unsaved: DesignEntryReadiness[];
  empty: DesignEntryReadiness[];
  unreadable: DesignEntryReadiness[];
}

/** The state of an entry in Design, with the drafts that wait for its author's choice (the engine's phase «awaiting a decision»). */
export function designEntryState(entry: OutlineChapterEntry, ledger: Pick<ConsolidationLedger, "records">, drafts = 0): UnitConsolidationState {
  return unitConsolidationState(designEntryUnit(entry), ledger, drafts > 0 ? { activity: { decision: true } } : {});
}

/** Whether an entry is approved as it is now (consolidated, and not changed since). */
export function approvedAsItIs(state: Pick<UnitConsolidationState, "phase" | "flags">): boolean {
  return state.phase === "consolidated" && !state.flags.modified;
}

export function designReadiness(input: {
  entries: readonly OutlineChapterEntry[];
  ledger: Pick<ConsolidationLedger, "records">;
  /** The drafts that wait for a choice, by chapter (`waitingSynopsisDrafts`). */
  waiting?: ReadonlyMap<number, number>;
  /** The chapters whose entry has changes the author did not save. */
  unsaved?: ReadonlySet<number>;
}): DesignReadiness {
  const rows = input.entries.map((entry): DesignEntryReadiness => {
    const unit = designEntryUnit(entry);
    const drafts = input.waiting?.get(entry.number) ?? 0;
    const state = unitConsolidationState(unit, input.ledger, drafts > 0 ? { activity: { decision: true } } : {});
    const current = approvedAsItIs(state);
    const status: DesignEntryStatus = current
      ? "consolidated"
      : unit.empty
        ? "empty"
        : unit.unreadable
          ? "unreadable"
          : drafts > 0
            ? "drafts"
            : input.unsaved?.has(entry.number)
              ? "unsaved"
              : "ready";
    return { entry, unit, state, status, again: !current && (state.phase === "consolidated" || state.flags.reopened), drafts };
  });
  const of = (status: DesignEntryStatus) => rows.filter((row) => row.status === status);
  return {
    entries: rows,
    total: rows.length,
    consolidated: of("consolidated").length,
    ready: of("ready"),
    drafts: of("drafts"),
    unsaved: of("unsaved"),
    empty: of("empty"),
    unreadable: of("unreadable"),
  };
}
