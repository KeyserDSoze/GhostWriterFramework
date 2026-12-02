import { OutlineReader, outlineIndex, type OutlineChapterEntry, type ParsedOutline } from "../../book/outline.js";
import type { BookStore } from "../../book/store.js";
import { acknowledgeConsolidatedSynopsis } from "../../autopilot/author-review.js";
import type { AutopilotState, PlanningGate } from "../../autopilot/types.js";
import { consolidationRecord, loadConsolidationLedger } from "./ledger.js";
import { designUnitRef } from "./units.js";
import type { ConsolidationLedger } from "./types.js";

/**
 * One notion of «consolidated Synopsis» (D15): the autopilot's planning gate `synopsis-consolidated` asks the author to review the Synopsis its
 * approved plan follows; consolidating every entry of that Synopsis in Design, with the fingerprints the plan followed, IS that review. The gate is
 * then acknowledged in the author's name (with a note that says how), as an explicit acknowledgement would. An entry consolidated and changed since
 * counts for nothing, and so does a plan chapter that follows no entry: the author acknowledges those plans explicitly.
 */

export interface SynopsisConsolidation {
  /** The chapters whose entry is consolidated as it is now: chapter number → the consolidated fingerprint (the entry's outline digest). */
  chapters: ReadonlyMap<number, string>;
}

/** The entries of the Synopsis consolidated as they are now, by chapter number. */
export function synopsisConsolidationOf(outline: Pick<ParsedOutline, "chapters"> | readonly OutlineChapterEntry[], ledger: Pick<ConsolidationLedger, "records">): SynopsisConsolidation {
  const entries = Array.isArray(outline) ? (outline as readonly OutlineChapterEntry[]) : (outline as Pick<ParsedOutline, "chapters">).chapters;
  const chapters = new Map<number, string>();
  for (const entry of entries) {
    if (entry.unreadable) continue;
    const record = consolidationRecord(ledger, designUnitRef(entry));
    if (record?.status === "consolidated" && record.fingerprint === entry.contentDigest) chapters.set(entry.number, record.fingerprint);
  }
  return { chapters };
}

/**
 * Acknowledges the `synopsis-consolidated` gate that waits when the Design ledger covers the plan (see above). Mutates `state`; reads the ledger
 * and the entries of the planned chapters only when the gate waits. Returns the gate it acknowledged. `outline`: the reader of the outline a run
 * keeps (default: one made from the list of the book's files).
 */
export async function acknowledgeConsolidatedSynopsisGate(
  store: BookStore,
  state: AutopilotState,
  input: { at: string; outline?: Pick<OutlineReader, "chapters"> },
): Promise<PlanningGate | undefined> {
  const gate = state.planning?.gates["synopsis-consolidated"];
  if (gate?.status !== "waiting-author" || state.plan?.approved !== true || !state.plan.chapters.length) return undefined;
  const loaded = await loadConsolidationLedger(store, "design");
  if (loaded.unreadable || !loaded.ledger.records.some((record) => record.status === "consolidated")) return undefined;
  const reader = input.outline ?? new OutlineReader(store, outlineIndex((await store.list()).map((file) => [file.path, file.hash] as const)));
  const entries = await reader.chapters(state.plan.chapters.map((chapter) => chapter.number));
  return acknowledgeConsolidatedSynopsis(state, synopsisConsolidationOf(entries, loaded.ledger).chapters, input.at);
}
