import { designFingerprint } from "../../book/design.js";
import type { OutlineBookEntry, OutlineChapterEntry, ParsedOutline } from "../../book/outline.js";
import { OUTLINE_BOOK_FILE } from "../../book/paths.js";
import { isUid, newUid } from "../../refs/refs.js";
import type { ConsolidationDependency, ConsolidationUnit } from "./types.js";

/**
 * The units of the Design environment and their identities. A Synopsis entry is named by its stable uid (`chapter:<uid>`, the `uid:` of its
 * frontmatter, kept through renumbering and moves); an entry written before uids existed is named by its number (`chapter:<number>`: it works
 * until the Synopsis is renumbered, see `assignUids`). The description of the book is `outline:book`. The fingerprint of an entry is its outline
 * digest (`outlineEntryDigest`: title, text, ghostwriter and design), the one the autopilot's plan keeps for the chapter it follows.
 */

/** The description of the book as a unit of Design. */
export const DESIGN_BOOK_REF = "outline:book";

/** The uid of an entry's frontmatter, when it is a chapter uid. */
export function entryUid(entry: Pick<OutlineChapterEntry, "frontmatter">): string | undefined {
  const value = entry.frontmatter.uid;
  return typeof value === "string" && isUid(value.trim(), "chapter") ? value.trim() : undefined;
}

/** The ref of the unit of a Synopsis entry: by its uid, else (an entry made before uids existed) by its number. */
export function designUnitRef(entry: Pick<OutlineChapterEntry, "number" | "frontmatter">): string {
  const uid = entryUid(entry);
  return uid ? `chapter:${uid}` : `chapter:${entry.number}`;
}

/** How a person names the unit of an entry, in English (the hosts word it in their language from the number and the title). */
export function designEntryLabel(entry: Pick<OutlineChapterEntry, "number" | "title">): string {
  return entry.title.trim() ? `Chapter ${entry.number} — ${entry.title.trim()}` : `Chapter ${entry.number}`;
}

/** An entry with nothing in it (no title, text, ghostwriter or design): a place still to design. */
export function isEmptyEntry(entry: Pick<OutlineChapterEntry, "title" | "body" | "ghostwriter" | "frontmatter">): boolean {
  return !entry.title.trim() && !entry.body.trim() && !entry.ghostwriter && !designFingerprint(entry.frontmatter.design);
}

/** The unit of the description of the book (`outline/book.md`). */
export function designBookUnit(book: OutlineBookEntry | null): ConsolidationUnit {
  const empty = !book || (!book.title.trim() && !book.body.trim());
  return {
    level: "design",
    ref: DESIGN_BOOK_REF,
    label: "The book",
    fingerprint: book && !book.unreadable && !empty ? book.contentDigest : null,
    empty,
    ...(book?.unreadable ? { unreadable: true } : {}),
    path: OUTLINE_BOOK_FILE,
    dependencies: [],
  };
}

/** The unit of a Synopsis entry. */
export function designEntryUnit(entry: OutlineChapterEntry): ConsolidationUnit {
  const empty = isEmptyEntry(entry);
  return {
    level: "design",
    ref: designUnitRef(entry),
    label: designEntryLabel(entry),
    fingerprint: entry.unreadable || empty ? null : entry.contentDigest,
    empty,
    ...(entry.unreadable ? { unreadable: true } : {}),
    path: entry.path,
    dependencies: [],
    chapter: entry.number,
  };
}

/** The units of Design: the description of the book, then every entry of the Synopsis in order. */
export function designUnits(outline: Pick<ParsedOutline, "book" | "chapters">): ConsolidationUnit[] {
  return [designBookUnit(outline.book), ...outline.chapters.map(designEntryUnit)];
}

/** What a Script or a chapter of prose depends on in Design: the entry of its chapter, with the fingerprint it has now. */
export function designDependency(entry: OutlineChapterEntry): ConsolidationDependency | undefined {
  if (entry.unreadable || isEmptyEntry(entry)) return undefined;
  return { level: "design", ref: designUnitRef(entry), fingerprint: entry.contentDigest };
}

/**
 * The uid a NEW chapter takes (D16): the uid of the Synopsis entry of its number when the entry has one and no other chapter claims it (one identity for
 * the chapter in Design, Scripting and Writing), else a new one. `taken`: the uids of the chapters that exist.
 */
export function uidForNewChapter(entry?: Pick<OutlineChapterEntry, "frontmatter"> | null, taken: ReadonlySet<string> = new Set()): string {
  const uid = entry ? entryUid(entry) : undefined;
  return uid && !taken.has(uid) ? uid : newUid("chapter");
}

/**
 * The uids NEW Synopsis entries take (D16), the counterpart of `uidForNewChapter`: the entry made at the number of a written chapter takes that chapter's
 * uid when no entry of the Synopsis holds it (one identity for the chapter in Design and Writing), else a new one; a uid given once in a series is not
 * given again. The `uidFor` of `composeOutlineEdits`. `chapters`: the written chapters (number and uid); `entries`: the entries of the Synopsis now.
 */
export function newEntryUids(chapters: readonly { number: number; uid?: string }[], entries: readonly Pick<OutlineChapterEntry, "frontmatter">[]): (number: number) => string {
  const taken = new Set(entries.flatMap((entry) => entryUid(entry) ?? []));
  const written = new Map<number, string>();
  for (const chapter of chapters) if (isUid(chapter.uid, "chapter") && !written.has(chapter.number)) written.set(chapter.number, chapter.uid!);
  return (number) => {
    const uid = written.get(number);
    const given = uid && !taken.has(uid) ? uid : newUid("chapter");
    taken.add(given);
    return given;
  };
}

/**
 * `newEntryUids` for a host that has not read the entries (the personal server reads only what a series rewrites): `compose` runs the series with the
 * `uidFor` it is given; only when the series adds an entry at the number of a written chapter that has a uid are the entries read (`entries`, once) and
 * the series composed again with the uids they hold, so an outline of thousands of chapters is not read for an append.
 */
export async function composeWithEntryUids<T>(
  compose: (uidFor: (number: number) => string) => Promise<T>,
  chapters: readonly { number: number; uid?: string }[],
  entries: () => Promise<readonly Pick<OutlineChapterEntry, "frontmatter">[]>,
): Promise<T> {
  const written = new Set(chapters.filter((chapter) => isUid(chapter.uid, "chapter")).map((chapter) => chapter.number));
  let atWritten = false;
  const first = await compose((number) => {
    if (written.has(number)) atWritten = true;
    return newUid("chapter");
  });
  return atWritten ? compose(newEntryUids(chapters, await entries())) : first;
}
