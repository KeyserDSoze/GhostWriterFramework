/**
 * The refusals of the site to open a book of a repository whose layout it cannot read, without the engine: this module is in the first load, the layout
 * reading (`repositoryLayout.ts`, the engine's manifest) is loaded only for a repository that has a `project.md`; one without is refused here.
 */
/** Why the site refuses to open a book of a repository, with nothing written. The texts are `bookStructureError.<code>` (EN and IT). */
export type RepositoryLayoutErrorCode =
  | "LAYOUT_NEWER_SCHEMA"
  | "LAYOUT_UNREADABLE"
  | "LAYOUT_NOT_A_PROJECT"
  | "LAYOUT_ROOT_UNKNOWN";

export const REPOSITORY_LAYOUT_ERROR_CODES: readonly RepositoryLayoutErrorCode[] = ["LAYOUT_NEWER_SCHEMA", "LAYOUT_UNREADABLE", "LAYOUT_NOT_A_PROJECT", "LAYOUT_ROOT_UNKNOWN"];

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

export const REFUSAL_MESSAGES: Record<RepositoryLayoutErrorCode, string> = {
  LAYOUT_NEWER_SCHEMA: "This repository was written by a newer version of Narrarium (its project.md has a newer schema). Update the app; nothing was changed.",
  LAYOUT_UNREADABLE: "This repository has a project.md that Narrarium cannot read. It was not opened and nothing was changed.",
  LAYOUT_NOT_A_PROJECT: "This repository is not a Narrarium project (it has no project.md): a book at the root of a repository was never migrated. It was not opened and nothing was changed.",
  LAYOUT_ROOT_UNKNOWN: "This book is not listed in the project.md of its repository. It was not opened and nothing was changed.",
};


/** The root of a book among the files of its repository. A repository without `project.md` is refused here, with no import. */
export async function resolveRootOfFilesLazy(files: ReadonlyArray<{ path: string; kind?: string; text?: string }>, entry: LayoutEntryRef = {}): Promise<string> {
  if (!files.some((file) => file.path === "project.md")) throw new RepositoryLayoutError("LAYOUT_NOT_A_PROJECT", REFUSAL_MESSAGES.LAYOUT_NOT_A_PROJECT);
  return (await import("@/repository/repositoryLayout")).resolveRootOfFiles(files, entry);
}
