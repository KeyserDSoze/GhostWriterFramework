import { freezeChapterChanges } from "../book/freeze.js";
import { loadBookSnapshot } from "../book/snapshot.js";
import { isBookConflictError, type BookStore } from "../book/store.js";
import { listWritingUnits } from "../writing/units.js";
import { isItalian } from "../util/text.js";
import type { PilotInsight } from "./pilot-types.js";

/**
 * Freezing and the facts the writing validation reports (docs-internal/autopilot-squads-spec.md §2.1, §2.2, §5.4, WP2b-1). The pilot freezes a chapter its validation
 * approved with the same record and the same writer the autopilot's `freeze` step uses (`freezeChapterChanges`, `by: "autopilot"`), so the frozen-edit detection
 * (`frozenChanges`, the questions of `frozen.ts`) keeps working on it. A chapter the author froze is never frozen again by the pilot: it keeps its record.
 */

export type PilotFreezeOutcome =
  | { status: "frozen" }
  /** It had a record already (the author's, or an earlier pass): left as it is. */
  | { status: "already" }
  | { status: "skipped"; reason: string };

/** Freezes the chapter (`slug`) as it is now, in one commit. Never throws for a chapter that is gone or a file that changed meanwhile: it says why it did not. */
export async function freezeApprovedChapter(store: BookStore, slug: string, options: { now: Date; language?: string }): Promise<PilotFreezeOutcome> {
  const italian = isItalian(options.language);
  const snapshot = await loadBookSnapshot(store);
  const chapter = snapshot.chapters.find((entry) => entry.slug === slug);
  if (!chapter) return { status: "skipped", reason: italian ? `Il capitolo ${slug} non c'è più.` : `The chapter ${slug} is gone.` };
  if (chapter.frozen) return { status: "already" };
  if (chapter.frozenProblem) return { status: "skipped", reason: italian ? `Il record di congelamento di ${slug} non si legge: non lo tocco.` : `The freeze record of ${slug} cannot be read: it is left alone.` };
  if (!chapter.paragraphs.length) return { status: "skipped", reason: italian ? `Il capitolo ${slug} non ha scene.` : `The chapter ${slug} has no scenes.` };
  try {
    const changes = freezeChapterChanges(snapshot, slug, "autopilot", options.now.toISOString());
    await store.commit(changes, italian ? `Congela il capitolo ${slug} approvato` : `Freeze the approved chapter ${slug}`);
    return { status: "frozen" };
  } catch (error) {
    if (isBookConflictError(error)) return { status: "skipped", reason: italian ? `${error.path ?? "Un file"} è cambiato mentre congelavo il capitolo ${slug}.` : `${error.path ?? "A file"} changed while the chapter ${slug} was frozen.` };
    throw error;
  }
}

/**
 * The chapters written before an earlier one was revised by its validation (insight `laterChaptersMayDepend`): for each revised chapter, the written chapters
 * after it. Nothing is rewritten by itself; the pilot reports it at its end.
 */
export async function laterChaptersInsights(store: BookStore, revised: readonly number[]): Promise<PilotInsight[]> {
  if (!revised.length) return [];
  const units = await listWritingUnits(store);
  const written = units.filter((unit) => !unit.draftOnly && unit.scenes.some((scene) => scene.final)).map((unit) => unit.number);
  return [...new Set(revised)].sort((left, right) => left - right).flatMap((number) => {
    const later = written.filter((other) => other > number).sort((left, right) => left - right);
    return later.length ? [{ kind: "laterChaptersMayDepend" as const, chapters: later, revised: number }] : [];
  });
}
