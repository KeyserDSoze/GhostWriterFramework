/**
 * Where the three environments of a book are (mandate 2 §2): Design (the Synopsis and its Studio), Scripting (the Script of every chapter and scene) and
 * Writing (the drafts and the prose). They are views over the same files: an entry of the Synopsis, the Scripts of its chapter and its prose are the same
 * chapter, named by its number and, once written, by the folder of the chapter. This module says where each environment is and which one a page belongs to;
 * it is light on purpose (the shell draws the switcher of the environments on every page of a book).
 */

export const ENVIRONMENTS = ["design", "scripting", "writing"] as const;
export type EnvironmentId = (typeof ENVIRONMENTS)[number];

const bookRoot = (bookId: string) => `/app/books/${encodeURIComponent(bookId)}`;

/** The number of a chapter folder (`007-the-wreck` → 7), as the engine reads it (`chapterNumberFromSlug`). */
export function chapterNumberOfSlug(slug: string): number | undefined {
  const match = /^(\d{3,})-/.exec(slug);
  return match ? Number(match[1]) : undefined;
}

/** A chapter as the links know it: the folder when it is written, its number when there is one. */
export interface EnvironmentChapter {
  slug?: string;
  number?: number;
}

/** The Design page of a chapter: its entry of the Synopsis. */
export function designHref(bookId: string, chapter?: EnvironmentChapter): string {
  return `${bookRoot(bookId)}/planning${chapter?.number ? `#outline-chapter-${chapter.number}` : ""}`;
}

/**
 * The states the entries of the Synopsis are filtered by (§5.2): every entry; those to approve (with content, not approved as they are now); those with a
 * draft that waits for the author's choice; the consolidated ones; those changed since they were approved; the reopened ones; the empty ones.
 */
export const SYNOPSIS_STATE_FILTERS = ["all", "toApprove", "decision", "consolidated", "modified", "reopened", "todo"] as const;
export type SynopsisStateFilter = (typeof SYNOPSIS_STATE_FILTERS)[number];

export function isSynopsisStateFilter(value: string | null | undefined): value is SynopsisStateFilter {
  return (SYNOPSIS_STATE_FILTERS as readonly string[]).includes(value ?? "");
}

/** The Synopsis with its entries filtered by a state (`?state=`, read by the page). */
export function synopsisStateHref(bookId: string, state: SynopsisStateFilter): string {
  return `${bookRoot(bookId)}/planning${state === "all" ? "" : `?state=${state}`}`;
}

/** The Scripts of a chapter in Scripting, or the hub of Scripting with the chapter in view when it has no folder yet. */
export function scriptingHref(bookId: string, chapter?: EnvironmentChapter): string {
  if (chapter?.slug) return `${bookRoot(bookId)}/scripting/${encodeURIComponent(chapter.slug)}`;
  return `${bookRoot(bookId)}/scripting${chapter?.number ? `?chapter=${chapter.number}` : ""}`;
}

/** The page of a chapter's Scripts, even when the chapter has no folder yet (`/scripting/<number>`: its Scripts are planned from its Synopsis entry). */
export function scriptingChapterHref(bookId: string, chapter: EnvironmentChapter): string {
  return chapter.slug || !chapter.number ? scriptingHref(bookId, chapter) : `${bookRoot(bookId)}/scripting/${chapter.number}`;
}

/** The prose of a chapter in Writing (its page there: its scenes, drafts and proposals), or the hub of Writing with the chapter in view when it has no folder yet. */
export function writingHref(bookId: string, chapter?: EnvironmentChapter): string {
  if (chapter?.slug) return `${bookRoot(bookId)}/writing/${encodeURIComponent(chapter.slug)}`;
  return `${bookRoot(bookId)}/writing${chapter?.number ? `?chapter=${chapter.number}` : ""}`;
}

export function environmentHref(bookId: string, environment: EnvironmentId, chapter?: EnvironmentChapter): string {
  return environment === "design" ? designHref(bookId, chapter) : environment === "scripting" ? scriptingHref(bookId, chapter) : writingHref(bookId, chapter);
}

export interface EnvironmentLocation {
  bookId: string;
  environment: EnvironmentId;
  /** The chapter the page is about: its folder, from the address. */
  chapterSlug?: string;
  /** Its number: from the folder, or from `?chapter=` of a hub. */
  chapterNumber?: number;
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * The environment a page of the app belongs to, and the chapter it is about: the pages of Planning are Design; the hub of Scripting and the Scripts of a
 * chapter are Scripting; the hub of Writing and every page of a chapter (its scenes, drafts, evaluations) are Writing. `null` elsewhere.
 */
export function environmentOfPath(pathname: string, search = ""): EnvironmentLocation | null {
  const match = /^\/app\/books\/([^/]+)(\/.*)?$/.exec(pathname.replace(/\/+$/, ""));
  if (!match) return null;
  const bookId = decode(match[1]);
  const rest = match[2] ?? "";
  const requested = Number(new URLSearchParams(search).get("chapter"));
  const numbered = Number.isSafeInteger(requested) && requested > 0 ? { chapterNumber: requested } : {};
  const ofSlug = (raw: string) => {
    const slug = decode(raw);
    const number = chapterNumberOfSlug(slug);
    return { chapterSlug: slug, ...(number !== undefined && number > 0 ? { chapterNumber: number } : {}) };
  };
  if (rest === "/planning" || rest.startsWith("/planning/")) return { bookId, environment: "design" };
  if (rest === "/scripting") return { bookId, environment: "scripting", ...numbered };
  const scripted = /^\/scripting\/([^/]+)$/.exec(rest);
  if (scripted) return { bookId, environment: "scripting", ...(/^\d+$/.test(scripted[1]) && Number(scripted[1]) > 0 ? { chapterNumber: Number(scripted[1]) } : ofSlug(scripted[1])) };
  if (rest === "/writing") return { bookId, environment: "writing", ...numbered };
  const writing = /^\/writing\/([^/]+)$/.exec(rest);
  if (writing) return { bookId, environment: "writing", ...ofSlug(writing[1]) };
  const chapter = /^\/chapters\/([^/]+)(?:\/.*)?$/.exec(rest);
  if (chapter) return { bookId, environment: "writing", ...ofSlug(chapter[1]) };
  return null;
}

/** The folder of a chapter number among the written chapters (`007-the-wreck` for 7). */
export function chapterSlugOf(chapters: readonly { slug: string }[], number: number | undefined): string | undefined {
  if (!number) return undefined;
  return chapters.find((chapter) => chapterNumberOfSlug(chapter.slug) === number)?.slug;
}
