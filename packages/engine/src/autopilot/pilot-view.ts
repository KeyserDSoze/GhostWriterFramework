import type { ParsedOutline } from "../book/outline.js";
import { loadBookSnapshot, type BookSnapshot } from "../book/snapshot.js";
import type { BookStore } from "../book/store.js";
import { loadOutline } from "../editorial/material.js";
import { isPreviousVersion, listSynopsisCandidates, synopsisCandidateState, SYNOPSIS_CANDIDATES_DIRECTORY } from "../editorial/versions/synopsis.js";
import { loadConsolidationLedger } from "../editorial/consolidation/ledger.js";
import { entryUid } from "../editorial/consolidation/units.js";
import type { ConsolidationLedger, ConsolidationLevel } from "../editorial/consolidation/types.js";
import { listWritingUnits, type WritingChapter } from "../writing/units.js";
import { writingUnitStates, type WritingUnitState } from "../writing/consolidation.js";
import { writingPhaseReadiness, type WritingPhaseChapter } from "../writing/phase.js";
import { scriptingUnitStates, type ScriptingUnitState } from "../script/states.js";
import type { SquadFamily } from "../squads/stages.js";

/** How a stage treats an upstream unit that is not consolidated: wait for it (the default), work in a sandbox linked to the proposal it assumes, or work on the active version. */
export const UPSTREAM_GATINGS = ["require-upstream", "allow-assumed", "skip"] as const;
export type UpstreamGating = (typeof UPSTREAM_GATINGS)[number];

/** The book as the pilot's planner reads it, with the states of the three environments (the view `pilotProgress` is pure over). */
export interface EnvironmentView {
  snapshot: BookSnapshot;
  outline: ParsedOutline;
  ledgers: Record<ConsolidationLevel, ConsolidationLedger>;
  /** The proposals of the Synopsis that wait for a choice, by chapter number (`0`: the description of the book). */
  proposals: Map<number, string[]>;
  writing: WritingChapter[];
  writingStates: WritingUnitState[];
  /** What each chapter asked can be written from, and the Scripts that hold its prose (the Writing's readiness, Scripts read as `any`). */
  writingReadiness: Map<number, WritingPhaseChapter>;
  /** The states of the Scripting's units (read only when a selection works on the Scripts). */
  scripting: ScriptingUnitState[];
}

/**
 * Everything a plan reads, at once: the snapshot, the Synopsis, the three ledgers, the proposals that wait, the Writing's units and states, and — for the families
 * asked (all when none is said) and the chapters asked — the Writing's readiness and the Scripting's states.
 */
export async function loadEnvironmentView(store: BookStore, options: { chapters?: readonly number[]; phases?: readonly SquadFamily[] } = {}): Promise<EnvironmentView> {
  const snapshot = await loadBookSnapshot(store);
  const outline = await loadOutline(store, snapshot);
  const [design, scripting, writingLedger] = await Promise.all([loadConsolidationLedger(store, "design"), loadConsolidationLedger(store, "scripting"), loadConsolidationLedger(store, "writing")]);
  const candidatePaths = [...snapshot.files.keys()].filter((path) => path.startsWith(`${SYNOPSIS_CANDIDATES_DIRECTORY}/`) && path.endsWith(".md"));
  const files = candidatePaths.length ? (store.readMany ? await store.readMany(candidatePaths) : (await Promise.all(candidatePaths.map((path) => store.read(path)))).filter((file): file is NonNullable<typeof file> => Boolean(file))) : [];
  const proposals = new Map<number, string[]>();
  for (const candidate of listSynopsisCandidates(files).candidates) {
    // A version a use replaced is not a proposal: it holds no chapter, and no run assumes it.
    if (candidate.status !== "proposed" || isPreviousVersion(candidate)) continue;
    const byUid = candidate.target.uid ? outline.chapters.find((entry) => entryUid(entry) === candidate.target.uid) : undefined;
    const number = candidate.target.kind === "book" ? 0 : byUid?.number ?? candidate.target.number;
    if (number === undefined) continue;
    const active = number === 0 ? outline.book : outline.chapters.find((entry) => entry.number === number) ?? null;
    if (synopsisCandidateState(candidate, active) !== "pending") continue;
    proposals.set(number, [...(proposals.get(number) ?? []), candidate.id]);
  }
  const writing = await listWritingUnits(store, { snapshot });
  const writingStates = await writingUnitStates(store, { snapshot, units: writing });
  const wants = (family: SquadFamily) => !options.phases || options.phases.includes(family);
  const readiness = wants("writing") ? await writingPhaseReadiness(store, { scripts: "any", snapshot, units: writing, ...(options.chapters ? { chapters: options.chapters } : {}) }) : [];
  const scriptingStates = wants("scripting") ? await scriptingUnitStates(store, { snapshot }) : [];
  return { snapshot, outline, ledgers: { design: design.ledger, scripting: scripting.ledger, writing: writingLedger.ledger }, proposals, writing, writingStates, writingReadiness: new Map(readiness.map((chapter) => [chapter.number, chapter])), scripting: scriptingStates };
}

/** The chapters a plan works on: the numbers it names, or every chapter the Synopsis and the book have. */
export function planChapterNumbers(chapters: "all" | readonly number[], view: Pick<EnvironmentView, "outline" | "snapshot">): number[] {
  const numbers = chapters === "all" ? [...view.outline.chapters.map((entry) => entry.number), ...view.snapshot.chapters.map((chapter) => chapter.number)] : [...chapters];
  return [...new Set(numbers)].filter((number) => Number.isSafeInteger(number) && number >= 1).sort((left, right) => left - right);
}
