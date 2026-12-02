import {
  consolidationRecord,
  designEntryUnit,
  designUnitRef,
  unitConsolidationState,
  type ConsolidationLedger,
  type OutlineChapterEntry,
  type UnitConsolidationState,
  type UnitPhase,
} from "narrarium-engine";
import type { Chapter } from "@/types/book";
import { chapterNumberOfSlug, type EnvironmentId } from "@/environment/routes";

/**
 * Every chapter of a book as the three environments see it (the rows of the hubs): its entry of the Synopsis and its consolidation in Design, what
 * Scripting and Writing have of it. Nothing here reads or writes the book: the hubs give it what they read.
 */

/** What Scripting has of a chapter: its scenes and how many of them have a Script; the phase, from its record when it has one. */
export interface ScriptingSummary {
  scenes: number;
  scripted: number;
  phase: UnitPhase;
}

/** What Writing has of a chapter: its scenes with prose and its drafts; the phase, from its record when it has one. */
export interface WritingSummary {
  scenes: number;
  drafts: number;
  phase: UnitPhase;
}

/** A chapter of the book in the three environments. */
export interface EnvironmentChapterRow {
  number: number;
  title: string;
  /** The folder of the written chapter, when it has one. */
  slug?: string;
  /** Its entry of the Synopsis, when it has one. */
  entry?: OutlineChapterEntry;
  /** The ref the environments name it by: the entry's uid, else its number. */
  ref: string;
  /** Its consolidation in Design (`null`: it has no entry in the Synopsis). */
  design: UnitConsolidationState | null;
  scripting: ScriptingSummary;
  writing: WritingSummary;
}

function recordedPhase(ledger: Pick<ConsolidationLedger, "records"> | undefined, ref: string): UnitPhase | undefined {
  return ledger ? consolidationRecord(ledger, ref)?.status : undefined;
}

/**
 * Every chapter of the book, in order: the entries of the Synopsis and the written chapters, matched by number (one row each). Design says the
 * consolidation of the entry; Scripting and Writing say what their files have (their own consolidation records, once the environments write them, take
 * the place of the derived phase).
 */
export function environmentChapters(input: {
  entries: readonly OutlineChapterEntry[];
  chapters: readonly Chapter[];
  ledgers: Partial<Record<EnvironmentId, Pick<ConsolidationLedger, "records">>>;
}): EnvironmentChapterRow[] {
  const rows = new Map<number, EnvironmentChapterRow>();
  const design = input.ledgers.design ?? { records: [] };
  for (const entry of input.entries) {
    rows.set(entry.number, {
      number: entry.number,
      title: entry.title,
      entry,
      ref: designUnitRef(entry),
      design: unitConsolidationState(designEntryUnit(entry), design),
      scripting: { scenes: 0, scripted: 0, phase: "todo" },
      writing: { scenes: 0, drafts: 0, phase: "todo" },
    });
  }
  for (const chapter of input.chapters) {
    const number = chapterNumberOfSlug(chapter.slug);
    if (number === undefined || number <= 0) continue;
    const row: EnvironmentChapterRow = rows.get(number) ?? { number, title: chapter.title, ref: `chapter:${number}`, design: null, scripting: { scenes: 0, scripted: 0, phase: "todo" }, writing: { scenes: 0, drafts: 0, phase: "todo" } };
    if (row.slug) continue;
    row.slug = chapter.slug;
    if (!row.title.trim()) row.title = chapter.title;
    const scenes = chapter.paragraphs.length;
    const scripted = chapter.paragraphs.filter((paragraph) => paragraph.scriptPath).length;
    const drafts = chapter.paragraphs.filter((paragraph) => paragraph.draftPath).length + (chapter.draftPath ? 1 : 0);
    row.scripting = { scenes, scripted, phase: recordedPhase(input.ledgers.scripting, row.ref) ?? (scripted > 0 ? "working" : "todo") };
    row.writing = { scenes, drafts, phase: recordedPhase(input.ledgers.writing, row.ref) ?? (scenes > 0 || drafts > 0 ? "working" : "todo") };
    rows.set(number, row);
  }
  return [...rows.values()].sort((left, right) => left.number - right.number);
}
