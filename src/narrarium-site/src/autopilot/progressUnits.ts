import { designUnits, listWritingUnits, loadBookSnapshot, loadConsolidationLedger, loadOutline, loadScriptingBook, scriptingUnitStates, unitConsolidationState, writingSceneRef, writingUnitStates, type ConsolidationLevel, type UnitConsolidationState } from "narrarium-engine";
import type { BookStore } from "narrarium-engine";
import type { DotsUnits, UnitRow } from "@/autopilot/progressDots";

/**
 * The rows of the three consolidation ledgers as the progress dots read them: for each chapter and each scene of the Scripting and of the Writing, the phase the engine derives
 * (`unitConsolidationState`), and for each chapter of the Synopsis the phase of its entry in Design. It reads the book once, from its local working copy, and nothing here is saved.
 * Loaded on demand (it carries the engine's readers): the page asks for it when it shows the dots, and the dock and the hub never do.
 */

/** A consolidated unit that changed since, or whose upstream did, is to be looked at again: the dots show it in review. */
function attentionOf(state: Pick<UnitConsolidationState, "phase" | "flags">): boolean {
  return state.phase === "consolidated" && (state.flags.modified || state.flags.stale.length > 0 || state.flags.upstreamReopened.length > 0);
}

function rowOf(chapter: number, scene: number | undefined, state: Pick<UnitConsolidationState, "phase" | "flags">): UnitRow {
  return { chapter, ...(scene !== undefined ? { scene } : {}), phase: state.phase === "decision" || state.phase === "review" || state.phase === "working" || state.phase === "todo" || state.phase === "reopened" ? state.phase : "consolidated", ...(attentionOf(state) ? { attention: true } : {}) };
}

/** The rows of a ledger's units: a chapter unit is a row of its chapter, a scene unit one of its scene (`sceneOf` says which scene a ref is). */
function rowsOf(states: ReadonlyArray<Pick<UnitConsolidationState, "ref" | "phase" | "flags"> & { unit: { chapter?: number } }>, sceneOf: ReadonlyMap<string, number>): UnitRow[] {
  const rows: UnitRow[] = [];
  for (const state of states) {
    const chapter = state.unit.chapter;
    if (chapter === undefined) continue;
    if (state.ref.startsWith("chapter:")) rows.push(rowOf(chapter, undefined, state));
    else if (sceneOf.has(state.ref)) rows.push(rowOf(chapter, sceneOf.get(state.ref), state));
  }
  return rows;
}

/** Reads the three ledgers of a book, with the chapters of its Synopsis, from the store. */
export async function loadProgressUnits(store: BookStore): Promise<DotsUnits & { chapters: Array<{ number: number; title: string }> }> {
  const snapshot = await loadBookSnapshot(store);
  const outline = await loadOutline(store, snapshot);
  const [scriptingBook, writingChapters] = await Promise.all([loadScriptingBook(store, { snapshot }), listWritingUnits(store, { snapshot })]);
  const [scriptingStates, writingStates, designLedger] = await Promise.all([
    scriptingUnitStates(store, { snapshot, book: scriptingBook }),
    writingUnitStates(store, { snapshot, units: writingChapters }),
    loadConsolidationLedger(store, "design" satisfies ConsolidationLevel),
  ]);

  const design: UnitRow[] = designUnits(outline)
    .filter((unit) => unit.chapter !== undefined)
    .map((unit) => rowOf(unit.chapter as number, undefined, unitConsolidationState(unit, designLedger.ledger)));

  const sceneRefs = new Map<string, number>();
  for (const chapter of scriptingBook.chapters) for (const scene of chapter.scenes) sceneRefs.set(writingSceneRef(chapter.slug, { slot: scene.slot, ...(scene.sceneUid ? { uid: scene.sceneUid } : {}) }), scene.number);
  const writingRefs = new Map<string, number>();
  for (const chapter of writingChapters) for (const scene of chapter.scenes) writingRefs.set(writingSceneRef(chapter.slug, scene), scene.number);
  const scripting = rowsOf(scriptingStates, sceneRefs);
  const writing = rowsOf(writingStates, writingRefs);

  return { design, scripting, writing, chapters: outline.chapters.map((entry) => ({ number: entry.number, title: entry.title })) };
}
