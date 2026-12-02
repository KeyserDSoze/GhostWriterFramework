import {
  DESIGN_BOOK_REF,
  INSTRUCTIONS_FILE,
  consolidationLedgerPath,
  designUnits,
  instructionsBlock,
  instructionsFor,
  loadBookSnapshot,
  loadConsolidationLedger,
  loadOutline,
  readInstructions,
  scriptingConsolidationUnits,
  unitConsolidationState,
  writingConsolidationUnits,
  type BookSnapshot,
  type BookStore,
  type ConsolidationLedger,
  type ConsolidationLevel,
  type ConsolidationUnit,
  type InstructionSet,
  type InstructionTarget,
  type OutlineChapterEntry,
  type ParsedOutline,
  type UnitConsolidationState,
  type UnitInstruction,
} from "narrarium-engine";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { sha256Text } from "@/repository/localRepository";
import type { BookEntry } from "@/types/settings";

/**
 * What the Copilot's tools of the environments read of a book: its local working copy (the store the pages of Design, Scripting and Writing read and
 * write through), the units of each environment as the engine lists them, their consolidation records and the author's persistent instructions. Every
 * rule is the engine's; this module only gathers what a tool needs to propose a change and what the author's confirmation checks again.
 */

export interface EnvironmentBook {
  store: BookStore;
  snapshot: BookSnapshot;
  outline: ParsedOutline;
  instructions: InstructionSet;
  /** Why the instructions cannot be read (they are never written over, and a tool that must obey them refuses). */
  instructionsProblem: string | null;
}

export async function openEnvironmentBook(book: BookEntry, branch: string): Promise<EnvironmentBook> {
  const store = createBrowserBookStore(book, branch);
  return readEnvironmentBook(store);
}

/** The same reading over any store (the tests, a host without a working copy). */
export async function readEnvironmentBook(store: BookStore): Promise<EnvironmentBook> {
  const snapshot = await loadBookSnapshot(store);
  const [outline, instructionsFile] = await Promise.all([loadOutline(store, snapshot), store.read(INSTRUCTIONS_FILE)]);
  const reading = readInstructions(instructionsFile?.content);
  return { store, snapshot, outline, instructions: reading.value, instructionsProblem: reading.unreadable ? reading.problems.join("; ") : null };
}

/** The units of an environment as the book has them now, listed by the engine as its page lists them (chapters in order, each followed by its scenes). */
export async function environmentUnits(book: EnvironmentBook, level: ConsolidationLevel): Promise<ConsolidationUnit[]> {
  switch (level) {
    case "design":
      return designUnits(book.outline);
    case "scripting":
      return scriptingConsolidationUnits(book.store, { snapshot: book.snapshot });
    case "writing":
      return writingConsolidationUnits(book.store, { snapshot: book.snapshot });
  }
}

/** Which units of a list a request names: the description of the book, chapters by number (their chapter-level unit), scenes by ref or key. */
export function selectUnits(units: readonly ConsolidationUnit[], request: { book?: boolean; chapters?: readonly number[]; scenes?: readonly string[] }): { selected: ConsolidationUnit[]; missing: string[] } {
  const selected: ConsolidationUnit[] = [];
  const missing: string[] = [];
  const add = (unit: ConsolidationUnit) => {
    if (!selected.some((entry) => entry.ref === unit.ref)) selected.push(unit);
  };
  if (request.book) {
    const unit = units.find((entry) => entry.ref === DESIGN_BOOK_REF);
    if (unit) add(unit);
    else missing.push(DESIGN_BOOK_REF);
  }
  for (const number of request.chapters ?? []) {
    const unit = units.find((entry) => entry.chapter === number && entry.ref.startsWith("chapter:"));
    if (unit) add(unit);
    else missing.push(`chapter:${number}`);
  }
  for (const scene of request.scenes ?? []) {
    const wanted = scene.startsWith("scene:") ? scene : `scene:${scene}`;
    const unit = units.find((entry) => entry.ref === wanted);
    if (unit) add(unit);
    else missing.push(wanted);
  }
  return { selected, missing };
}

export interface LedgerReading {
  ledger: ConsolidationLedger;
  /** Why it cannot be read: it is never written over (the engine refuses). */
  problem: string | null;
}

export async function readLedger(store: Pick<BookStore, "read">, level: ConsolidationLevel): Promise<LedgerReading> {
  const loaded = await loadConsolidationLedger(store, level);
  return { ledger: loaded.ledger, problem: loaded.unreadable ? loaded.problems.join("; ") : null };
}

/** The state of each unit (§5.2), with the ledgers of the environments upstream (a reopened entry of the Synopsis is said beside its Script). */
export async function unitStates(book: EnvironmentBook, level: ConsolidationLevel, units: readonly ConsolidationUnit[]): Promise<UnitConsolidationState[]> {
  const [own, design, scripting] = await Promise.all([readLedger(book.store, level), readLedger(book.store, "design"), readLedger(book.store, "scripting")]);
  return units.map((unit) => unitConsolidationState(unit, own.ledger, { upstream: { design: design.ledger, scripting: scripting.ledger } }));
}

/** The entry of the Synopsis of a chapter, when it has one. */
export function entryOf(book: Pick<EnvironmentBook, "outline">, number: number): OutlineChapterEntry | undefined {
  return book.outline.chapters.find((entry) => entry.number === number);
}

/** The written chapter of a number, when there is one. */
export function writtenChapterOf(book: Pick<EnvironmentBook, "snapshot">, number: number) {
  return book.snapshot.chapters.find((chapter) => chapter.number === number);
}

/**
 * The work of a tool on a unit, as the persistent instructions see it (B32): the environment, the chapter (its uid, as the entry of the Synopsis or the
 * written chapter has it, its number and its folder) and its scenes.
 */
export function instructionTargetOf(book: Pick<EnvironmentBook, "outline" | "snapshot">, level: ConsolidationLevel, chapter?: number, scenes?: ReadonlyArray<{ uid?: string; key?: string }>): InstructionTarget {
  if (chapter === undefined) return { level, ...(scenes?.length ? { scenes } : {}) };
  const entry = entryOf(book, chapter);
  const written = writtenChapterOf(book, chapter);
  const entryUid = typeof entry?.frontmatter.uid === "string" ? entry.frontmatter.uid.trim() : "";
  const uid = written?.uid || entryUid || undefined;
  const ownScenes = scenes ?? (written?.paragraphs ?? []).map((scene) => ({ ...(scene.uid ? { uid: scene.uid } : {}), key: `${written!.slug}#${scene.slug}` }));
  return { level, chapter: { ...(uid ? { uid } : {}), number: chapter, ...(written ? { slug: written.slug } : {}) }, ...(ownScenes.length ? { scenes: ownScenes } : {}) };
}

/** The persistent instructions that apply to a work, in their order (the engine's), and the block every agent receives. */
export function effectiveInstructions(book: Pick<EnvironmentBook, "instructions">, target: InstructionTarget): { items: UnitInstruction[]; block: string } {
  const items = instructionsFor(book.instructions, target);
  return { items, block: instructionsBlock(items) };
}

/** An instruction as a card shows it: its id, where it applies, its text. */
export function instructionLine(item: Pick<UnitInstruction, "id" | "label" | "scope" | "target" | "text">): string {
  const where = item.label ?? item.target ?? item.scope;
  return `[${item.id} · ${where}] ${item.text}`;
}

/** The versions of files a proposal was made on (path → hash of the text, `null` when absent): what the author's confirmation checks again. */
export async function fileRevisions(store: Pick<BookStore, "read">, paths: readonly string[]): Promise<Record<string, string | null>> {
  const unique = [...new Set(paths)].sort();
  const files = await Promise.all(unique.map((path) => store.read(path)));
  const revisions: Record<string, string | null> = {};
  for (const [index, path] of unique.entries()) revisions[path] = files[index] ? await sha256Text(files[index]!.content) : null;
  return revisions;
}

/** The files a consolidation of these units depends on: the ledger of the environment, and the files of the units. */
export function consolidationPaths(level: ConsolidationLevel, units: readonly ConsolidationUnit[]): string[] {
  return [consolidationLedgerPath(level), ...units.flatMap((unit) => (unit.path ? [unit.path] : []))];
}
