import { detectLayout, entityRoots, type EntityRoot, type RepositoryLayout } from "narrarium-engine";
import { REFUSAL_MESSAGES, RepositoryLayoutError, type LayoutEntryRef, type RepositoryLayoutErrorCode } from "@/repository/repositoryLayoutError";

export { isRepositoryLayoutError, RepositoryLayoutError, type LayoutEntryRef, type RepositoryLayoutErrorCode } from "@/repository/repositoryLayoutError";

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

/** Throws `RepositoryLayoutError` when the book cannot be opened in this layout; returns the resolved root otherwise. Pure over the files, so it writes nothing. */
export function assertEntryLayout(layout: RepositoryLayout, entry: LayoutEntryRef): string {
  const resolution = resolveEntryLayout(layout, entry);
  if (resolution.ok) return resolution.root;
  throw new RepositoryLayoutError(resolution.code, REFUSAL_MESSAGES[resolution.code], resolution.healed ? { healed: resolution.healed } : {});
}

/**
 * The root of a book among the files of its repository, or an error that refuses to open it. A repository without `project.md` is schema 1 and costs one set
 * lookup; one with it is read by the engine's `detectLayout`. `files` may hold any file of the repository (binary ones included): only `project.md` and `book.md` are read.
 */
export function resolveRootOfFiles(files: ReadonlyArray<{ path: string; kind?: string; text?: string }>, entry: LayoutEntryRef = {}): string {
  const projectFile = files.find((file) => file.path === "project.md");
  if (!projectFile) {
    if ((entry.root ?? "") !== "") throw new RepositoryLayoutError("LAYOUT_ROOT_MISSING", REFUSAL_MESSAGES.LAYOUT_ROOT_MISSING);
    return "";
  }
  const textOf = (path: string): string | null => files.find((file) => file.path === path)?.text ?? null;
  return assertEntryLayout(layoutOfFiles(files.map((file) => file.path), textOf), entry);
}
