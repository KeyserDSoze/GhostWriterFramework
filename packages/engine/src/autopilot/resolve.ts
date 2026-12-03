import { loadBookSnapshot } from "../book/snapshot.js";
import type { BookStore } from "../book/store.js";
import { loadConsolidationLedger } from "../editorial/consolidation/ledger.js";
import { unitConsolidationState } from "../editorial/consolidation/state.js";
import { designBookUnit, designEntryUnit } from "../editorial/consolidation/units.js";
import { readEditorialRunFromStore } from "../editorial/driver.js";
import { loadOutline } from "../editorial/material.js";
import { runStatePath, serializeEditorialRun } from "../editorial/run-store.js";
import { EDITORIAL_FINAL_STATUSES } from "../editorial/types.js";
import type { AutopilotState } from "./types.js";

/**
 * «And for the next ones too»: the runs the autopilot has queued (`state.editorial.runs`) that had their result left to the author (`apply: ask` or `never`) have it
 * decided by the Director from now on (`apply: delegate`), so that they think about it when they end, as the author now asks. A run that already ended, one that
 * works on a unit that is consolidated (what is made for it stays a proposal until it is reopened), and one that is not a run of the Synopsis are left as they are.
 * Answers how many runs changed. Each run is saved with its own file's hash: a run that changed meanwhile is left as it is.
 */
export async function delegateQueuedEditorialRuns(store: BookStore, state: AutopilotState, now: Date): Promise<number> {
  const queued = state.editorial?.runs ?? [];
  if (!queued.length) return 0;
  const snapshot = await loadBookSnapshot(store);
  const outline = await loadOutline(store, snapshot);
  const ledger = await loadConsolidationLedger(store, "design");
  let changed = 0;
  for (const runId of queued) {
    const read = await readEditorialRunFromStore(store, runId).catch(() => null);
    if (!read) continue;
    const { config } = read.state;
    if (read.state.status && (EDITORIAL_FINAL_STATUSES as readonly string[]).includes(read.state.status)) continue;
    if (config.apply !== "ask" && config.apply !== "never") continue;
    const scope = config.scope;
    let unit;
    if (scope.kind === "book") unit = designBookUnit(outline.book ?? null);
    else if (scope.kind === "chapter" && scope.chapter !== undefined) {
      const entry = outline.chapters.find((candidate) => candidate.number === scope.chapter);
      if (!entry) continue;
      unit = designEntryUnit(entry);
    } else continue;
    if (unitConsolidationState(unit, ledger.ledger).phase === "consolidated") continue;
    const next = { ...read.state, config: { ...config, apply: "delegate" as const }, updatedAt: now.toISOString(), version: read.state.version + 1 };
    try {
      await store.commit([{ path: runStatePath(runId), content: serializeEditorialRun(next), expectedHash: read.hash }], `Editorial run ${runId}: the Director decides its result`);
      changed += 1;
    } catch {
      // The run changed while it was read: it is left as it is.
    }
  }
  return changed;
}
