import type { OutlineChapterEntry, UnitConsolidationState } from "narrarium-engine";
import { approvedAsItIs } from "@/environment/designReadiness";
import { SYNOPSIS_STATE_FILTERS, type SynopsisStateFilter } from "@/environment/routes";

/**
 * The one state a row of the Synopsis shows. The states overlap (unsaved, a draft to decide, changed since approved, reopened, approved…): the row says the one that
 * needs the author first, and the opened entry lists the rest in words. The order is the priority.
 */
export const ENTRY_CHIPS = ["unreadable", "unsaved", "decide", "modified", "reopened", "approved", "empty", "notApproved"] as const;
export type EntryChip = (typeof ENTRY_CHIPS)[number];

export function entryChip(input: { entry: Pick<OutlineChapterEntry, "unreadable">; dirty: boolean; state: UnitConsolidationState | undefined }): EntryChip {
  const { entry, dirty, state } = input;
  if (entry.unreadable) return "unreadable";
  if (dirty) return "unsaved";
  if (!state) return "notApproved";
  if (state.flags.proposal) return "decide";
  if (state.flags.modified) return "modified";
  if (state.phase === "reopened" || state.flags.reopened) return "reopened";
  if (state.phase === "consolidated") return "approved";
  if (state.phase === "todo") return "empty";
  return "notApproved";
}

/** The words of a phase of the entry in Design, the same as the row's state: «approved», «reopened», «draft to decide»… */
export function phaseWord(phase: UnitConsolidationState["phase"]): EntryChip {
  if (phase === "consolidated") return "approved";
  if (phase === "reopened") return "reopened";
  if (phase === "decision") return "decide";
  if (phase === "todo") return "empty";
  return "notApproved";
}

/** What the row does first with the entry, by what holds it: the one primary action (never a disabled button). */
export type EntryAction = "save" | "decide" | "approve" | "approveAgain" | "reopen" | "write";

export function entryAction(chip: EntryChip, state: UnitConsolidationState | undefined): EntryAction {
  if (chip === "unsaved") return "save";
  if (chip === "decide") return "decide";
  if (chip === "empty" || chip === "unreadable" || !state) return "write";
  if (chip === "approved") return "reopen";
  return chip === "modified" || chip === "reopened" ? "approveAgain" : "approve";
}

/** Whether an entry is in a state of the filter: to approve (with content, not approved as it is now), with a draft to decide, approved, changed, reopened, empty. */
export function matchesState(state: UnitConsolidationState | undefined, filter: SynopsisStateFilter): boolean {
  if (filter === "all") return true;
  if (!state) return false;
  if (filter === "toApprove") return state.phase !== "todo" && !approvedAsItIs(state);
  if (filter === "modified") return state.flags.modified;
  if (filter === "reopened") return state.flags.reopened;
  if (filter === "decision") return state.flags.proposal;
  if (filter === "consolidated") return approvedAsItIs(state);
  return state.phase === filter;
}

export interface OutlineCounts {
  total: number;
  /** Entries in each state of the filter (`all` is the total). */
  byFilter: Record<SynopsisStateFilter, number>;
  /** Entries with changes the author did not save. */
  unsaved: number;
}

export function outlineCounts(numbers: readonly number[], states: ReadonlyMap<number, UnitConsolidationState>, dirty: ReadonlySet<number>): OutlineCounts {
  const byFilter = Object.fromEntries(SYNOPSIS_STATE_FILTERS.map((filter) => [filter, 0])) as Record<SynopsisStateFilter, number>;
  for (const number of numbers) {
    const state = states.get(number);
    for (const filter of SYNOPSIS_STATE_FILTERS) if (matchesState(state, filter)) byFilter[filter] += 1;
  }
  return { total: numbers.length, byFilter, unsaved: numbers.filter((number) => dirty.has(number)).length };
}

/** The first lines of what happens, for the row: whitespace folded, cut at a word, `""` for an empty entry. */
export function excerptOf(body: string, max = 220): string {
  const text = body.replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${cut.slice(0, space > max / 2 ? space : max).trimEnd()}…`;
}
