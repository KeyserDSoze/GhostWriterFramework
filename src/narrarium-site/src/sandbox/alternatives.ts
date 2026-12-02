import {
  archiveSandbox,
  cleanupSandbox,
  createSandbox,
  discardSandbox,
  duplicateSandbox,
  listSandboxes,
  loadBookSnapshot,
  loadOutline,
  restoreSandbox,
  sandboxDiff,
  sandboxUsage,
  type BookStore,
  type OutlineChapterEntry,
  type SandboxManifest,
  type SandboxStatus,
  type SandboxUsage,
} from "narrarium-engine";
import type { EditorialWrittenChapter } from "@/editorial/chapters";
import { chapterChoices, type ChapterChoice } from "@/editorial/form";
import { bookStore, listedOnce } from "@/sandbox/store";
import type { BookEntry } from "@/types/settings";

/** An alternative as the list of the Studio shows it: its manifest, and what it changes and costs as far as it can be known. */
export interface AlternativeSummary {
  id: string;
  /** `null` when its manifest cannot be read at all. */
  manifest: SandboxManifest | null;
  /** What cannot be read of it (in English, the engine's): such an alternative is refused by every act but its deletion. */
  problems: string[];
  /** The files of the book it holds differently from the book now (`null`: unknown). */
  changed: number | null;
  /** Those of them the book changed after the alternative took them. */
  conflicts: number | null;
  /** Its own files that never go into the book: its editorial runs, their versions, its memory. */
  own: number | null;
  /** Its editorial runs and what they used (`null`: unknown, never zero). */
  usage: SandboxUsage | null;
}

/** Whether an alternative can be worked on: its manifest is read without problems. */
export function readable(summary: Pick<AlternativeSummary, "manifest" | "problems">): boolean {
  return summary.manifest !== null && summary.problems.length === 0;
}

/** The alternatives of the book, in the order the engine lists them (by creation; those that cannot be read last, never hidden). */
export async function loadAlternatives(book: BookEntry, branch: string): Promise<AlternativeSummary[]> {
  const store = listedOnce(bookStore(book, branch));
  const listings = await listSandboxes(store);
  return Promise.all(listings.map(async (listing): Promise<AlternativeSummary> => {
    const summary: AlternativeSummary = { id: listing.id, manifest: listing.manifest, problems: listing.problems, changed: null, conflicts: null, own: null, usage: null };
    if (!readable(summary)) return summary;
    const [diff, usage] = await Promise.all([sandboxDiff(store, listing.id).catch(() => null), sandboxUsage(store, listing.id).catch(() => null)]);
    if (diff) {
      const book = diff.filter((entry) => entry.promotable);
      summary.changed = book.length;
      summary.conflicts = book.filter((entry) => entry.conflict).length;
      summary.own = diff.length - book.length;
    }
    summary.usage = usage;
    return summary;
  }));
}

/** What a new alternative is: its title, what it explores, and what it is about (in words, and a chapter when there is one). */
export interface NewAlternative {
  title: string;
  description: string;
  label: string;
  chapter: number | null;
}

export async function createAlternative(book: BookEntry, branch: string, input: NewAlternative, language?: string): Promise<SandboxManifest> {
  return createSandbox(bookStore(book, branch), {
    title: input.title,
    description: input.description,
    scope: { refs: input.chapter !== null ? [`chapter:${input.chapter}`] : [], label: input.label },
    createdBy: "author",
    now: new Date(),
    ...(language ? { language } : {}),
  });
}

export async function duplicateAlternative(book: BookEntry, branch: string, id: string, language?: string): Promise<SandboxManifest> {
  return duplicateSandbox(bookStore(book, branch), id, { now: new Date(), by: "author", ...(language ? { language } : {}) });
}

export type AlternativeStatusAct = "archive" | "restore" | "discard";

/** The status an act gives an alternative. */
export const ACT_STATUS: Record<AlternativeStatusAct, SandboxStatus> = { archive: "archived", restore: "active", discard: "discarded" };

export async function changeAlternativeStatus(book: BookEntry, branch: string, id: string, act: AlternativeStatusAct, language?: string): Promise<SandboxManifest> {
  const store = bookStore(book, branch);
  const options = { now: new Date(), by: "author" as const, ...(language ? { language } : {}) };
  if (act === "archive") return archiveSandbox(store, id, options);
  if (act === "discard") return discardSandbox(store, id, options);
  return restoreSandbox(store, id, options);
}

/** Deletes an alternative for good, after the author confirmed it: every file under its folder, in one commit. */
export async function deleteAlternative(book: BookEntry, branch: string, id: string, language?: string): Promise<string[]> {
  return (await cleanupSandbox(bookStore(book, branch), id, { confirm: true, ...(language ? { language } : {}) })).deleted;
}

/** The chapters of a store: the entries of its Synopsis, its written chapters with their scenes, and both as the choices of a chapter. */
export interface StoreChapters {
  entries: OutlineChapterEntry[];
  chapters: EditorialWrittenChapter[];
  choices: ChapterChoice[];
}

export async function chaptersOf(store: BookStore): Promise<StoreChapters> {
  const snapshot = await loadBookSnapshot(store);
  const outline = await loadOutline(store, snapshot);
  const chapters: EditorialWrittenChapter[] = snapshot.chapters
    .filter((chapter) => chapter.number > 0)
    .map((chapter) => ({ number: chapter.number, title: chapter.title, slug: chapter.slug, scenes: chapter.paragraphs.map((paragraph) => ({ slug: paragraph.slug, title: paragraph.title })) }))
    .sort((left, right) => left.number - right.number);
  const entries = outline.chapters;
  return { entries, chapters, choices: chapterChoices({ entries, chapters }) };
}

/** The chapters of the book itself: what the scope of a new alternative may name. */
export async function bookChapterChoices(book: BookEntry, branch: string): Promise<ChapterChoice[]> {
  return (await chaptersOf(bookStore(book, branch))).choices;
}
