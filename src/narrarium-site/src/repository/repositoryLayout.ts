import { detectLayout, entityRoots, type EntityRoot, type RepositoryLayout } from "narrarium-engine";

/** Why the site refuses to open a book of a repository, with nothing written. The texts are `bookStructureError.<code>` (EN and IT). */
export type RepositoryLayoutErrorCode =
  | "LAYOUT_NEWER_SCHEMA"
  | "LAYOUT_UNREADABLE"
  | "LAYOUT_ROOT_MISSING"
  | "LAYOUT_ROOT_UNKNOWN";

export const REPOSITORY_LAYOUT_ERROR_CODES: readonly RepositoryLayoutErrorCode[] = ["LAYOUT_NEWER_SCHEMA", "LAYOUT_UNREADABLE", "LAYOUT_ROOT_MISSING", "LAYOUT_ROOT_UNKNOWN"];

export class RepositoryLayoutError extends Error {
  /** For `LAYOUT_ROOT_UNKNOWN`: the root and uid the book has in the project now, when the project says it unambiguously (the entry is a stale cache of `project.md`). */
  readonly healed?: { root: string; bookUid?: string };
  constructor(readonly code: RepositoryLayoutErrorCode, message: string, options: { healed?: { root: string; bookUid?: string } } = {}) {
    super(message);
    this.name = "RepositoryLayoutError";
    if (options.healed) this.healed = options.healed;
  }
}

export function isRepositoryLayoutError(error: unknown): error is RepositoryLayoutError {
  return error instanceof RepositoryLayoutError;
}

export interface LayoutEntryRef {
  root?: string;
  bookUid?: string;
  kind?: "book" | "saga";
}

export type EntryLayoutResolution =
  | { ok: true; schema: 1 | 2; root: string; entity?: EntityRoot }
  | { ok: false; code: RepositoryLayoutErrorCode; healed?: { root: string; bookUid?: string }; problems: string[] };

/**
 * The root a library entry reads and writes in a repository with this layout. The manifest is the truth and the entry's `root` a cache of it:
 * - schema 1: the root is `""`; an entry that says otherwise belongs to a repository that is no longer (or not yet) a project: refused, nothing is guessed;
 * - schema 2: the entity is the one of `bookUid`, else the one at the entry's `root`; an entry with neither is healed only when the project has exactly one entity of its kind;
 * - a `project.md` this app cannot use (newer schema, unreadable) is refused: a layout the site cannot read is never opened, and nothing is written to it.
 */
export function resolveEntryLayout(layout: RepositoryLayout, entry: LayoutEntryRef): EntryLayoutResolution {
  const entryRoot = entry.root ?? "";
  if (layout.schema === "unsupported") return { ok: false, code: layout.reason === "newer_schema" ? "LAYOUT_NEWER_SCHEMA" : "LAYOUT_UNREADABLE", problems: layout.problems };
  if (layout.schema === 1) return entryRoot === "" ? { ok: true, schema: 1, root: "" } : { ok: false, code: "LAYOUT_ROOT_MISSING", problems: [] };
  const kind = entry.kind === "saga" ? "saga" : "book";
  const entities = entityRoots(layout).filter((candidate) => candidate.kind === kind);
  const byUid = entry.bookUid ? entities.find((candidate) => candidate.uid === entry.bookUid) : undefined;
  const byRoot = entryRoot ? entities.find((candidate) => candidate.root === entryRoot) : undefined;
  const found = byUid ?? byRoot;
  if (found) return { ok: true, schema: 2, root: found.root, entity: found };
  const only = !entry.bookUid && !entryRoot && entities.length === 1 ? entities[0] : undefined;
  return {
    ok: false,
    code: "LAYOUT_ROOT_UNKNOWN",
    problems: layout.problems,
    ...(only ? { healed: { root: only.root, ...(only.uid ? { bookUid: only.uid } : {}) } } : byUid ? { healed: { root: byUid.root, bookUid: byUid.uid } } : {}),
  };
}

/** The layout of a list of files (`project.md` and `book.md` are read through `readText`). */
export function layoutOfFiles(paths: Iterable<string>, readText: (path: string) => string | null): RepositoryLayout {
  return detectLayout(readText, new Set(paths));
}

const REFUSAL_MESSAGES: Record<RepositoryLayoutErrorCode, string> = {
  LAYOUT_NEWER_SCHEMA: "This repository was written by a newer version of Narrarium (its project.md has a newer schema). Update the app; nothing was changed.",
  LAYOUT_UNREADABLE: "This repository has a project.md that Narrarium cannot read. It was not opened and nothing was changed.",
  LAYOUT_ROOT_MISSING: "This book is set to live in a folder of its repository, but the repository has no project.md. It was not opened and nothing was changed.",
  LAYOUT_ROOT_UNKNOWN: "This book is not listed in the project.md of its repository. It was not opened and nothing was changed.",
};

/** Throws `RepositoryLayoutError` when the book cannot be opened in this layout; returns the resolved root otherwise. Pure over the files, so it writes nothing. */
export function assertEntryLayout(layout: RepositoryLayout, entry: LayoutEntryRef): string {
  const resolution = resolveEntryLayout(layout, entry);
  if (resolution.ok) return resolution.root;
  throw new RepositoryLayoutError(resolution.code, REFUSAL_MESSAGES[resolution.code], resolution.healed ? { healed: resolution.healed } : {});
}
