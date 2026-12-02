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
