import { joinRoot, normalizeRoot, stripRoot } from "narrarium-engine";

/**
 * A path of the repository (what GitHub and the working copy call a path), as opposed to a path of the book (what the book logic writes: `chapters/001/chapter.md`).
 * In a schema-1 repository the two are the same string; in a schema-2 repository (`project.md`) the book lives under a root (`books/book_001`) and a repository
 * path is `root/` + the book path. Only `inBook` / `inProject` make one, so a book path can never reach the repository by accident.
 */
export type RepoPath = string & { readonly __repoPath: unique symbol };

/** Where a book is: the repository and the folder inside it (`""` for a schema-1 book, whose repository root is the book). */
export interface BookLocator {
  owner: string;
  repo: string;
  branch?: string;
  /** `""` or a safe relative folder without a trailing slash (`books/book_001`). */
  root: string;
}

/** What `inBook` needs of a book: a library entry, a locator, or a test double without a root all satisfy it. */
export interface BookRootCarrier {
  root?: string;
}

/** The root of a book: `""` when it has none (every entry written before schema 2). Throws for a root that is not a safe folder. */
export function bookRoot(book: BookRootCarrier | null | undefined): string {
  return normalizeRoot(book?.root ?? "");
}

/** The repository path of a book path. The identity for a book at the root of its repository. */
export function inBook(book: BookRootCarrier | null | undefined, path: string): RepoPath {
  return inRoot(bookRoot(book), path);
}

/** The repository path of a book path for a bare root (the identity for `""`). */
export function inRoot(root: string, path: string): RepoPath {
  return (root ? joinRoot(root, path) : path) as RepoPath;
}

/** The repository path of a folder of the book, for a prefix filter (`chapters/001/`): the folder is not validated as a file path, so a trailing slash is kept. */
export function inBookDir(book: BookRootCarrier | null | undefined, directory: string): string {
  const root = bookRoot(book);
  return root ? `${root}/${directory}` : directory;
}

/** A file of the project itself (`project.md`, the saga folder's canon, `README.md`, `reader/`): a path of the repository, never prefixed. */
export function inProject(path: string): RepoPath {
  return path as RepoPath;
}

/** The book path of a repository path, or `null` when the file is not part of the book (outside its root). */
export function bookPathOf(book: BookRootCarrier | null | undefined, repoPath: string): string | null {
  return stripRoot(bookRoot(book), repoPath);
}

/** Whether a repository path is inside a folder of the book (its folder name with a trailing slash): the folder is looked for under the book's root, not at the root of the repository. */
export function isInBookFolder(book: BookRootCarrier | null | undefined, repoPath: string, folder: string): boolean {
  return bookPathOf(book, repoPath)?.startsWith(folder) ?? false;
}

/** The repository paths of a list, as the book sees them; paths outside the book are dropped. */
export function bookPathsOf(book: BookRootCarrier | null | undefined, repoPaths: readonly string[]): string[] {
  const root = bookRoot(book);
  if (!root) return [...repoPaths];
  const result: string[] = [];
  for (const path of repoPaths) {
    const relative = stripRoot(root, path);
    if (relative !== null) result.push(relative);
  }
  return result;
}

/** The locator of a library entry (or any `{ owner, repo, root? }`) on a branch. */
export function bookLocatorOf(book: { owner: string; repo: string; root?: string }, branch?: string): BookLocator {
  return { owner: book.owner, repo: book.repo, ...(branch ? { branch } : {}), root: bookRoot(book) };
}

/** Whether two books share one repository working copy (same owner/repo) but are different books of it. */
export function isSameBookLocation(left: BookLocator, right: BookLocator): boolean {
  return left.owner === right.owner && left.repo === right.repo && left.root === right.root;
}

/**
 * A stable key of a book for caches, queues and sync state keyed by repository: two books of one repository get two keys. The key of a schema-1 book is
 * exactly the one it had (`owner/repo`), so nothing stored before is orphaned.
 */
export function bookCacheKey(book: { owner: string; repo: string; root?: string }): string {
  const root = bookRoot(book);
  return root ? `${book.owner}/${book.repo}#${root}` : `${book.owner}/${book.repo}`;
}

/** The `id` a working copy of the repository is recorded under (`LocalRepositoryMeta.bookId`): the owning entry of a project, or the entry itself. */
export function workingCopyOwnerId(book: { id: string; projectId?: string }): string {
  return book.projectId ?? book.id;
}

/**
 * What a registration on the personal server says of where the book lives in its repository: the folder, the uid and the entry that owns the working copy. Nothing for a book at the root of its
 * own repository, so that its registration is what it always was; the server resolves the only book of a project by itself, but a project of several books needs all three.
 */
export function serverLayoutOf(book: { id: string; root?: string; projectId?: string; bookUid?: string }): { root?: string; projectId?: string; bookUid?: string } {
  const root = bookRoot(book);
  return {
    ...(root ? { root } : {}),
    ...(book.bookUid ? { bookUid: book.bookUid } : {}),
    ...(root && book.projectId && book.projectId !== book.id ? { projectId: book.projectId } : {}),
  };
}

/** The entries of a repository (files, tree nodes) that belong to a book, with book-relative paths; the same entries, untouched, for a book at the root. */
export function scopeToBookRoot<T extends { path?: string }>(entries: readonly T[], root: string): T[] {
  if (!root) return [...entries];
  const prefix = `${root}/`;
  return entries
    .filter((entry) => (entry.path ?? "").startsWith(prefix) && (entry.path ?? "").length > prefix.length)
    .map((entry) => ({ ...entry, path: (entry.path ?? "").slice(prefix.length) }));
}

/** The mutations of a book (`{ path, … }`) with repository paths, for the functions that write many files at once. */
export function inBookItems<T extends { path: string }>(book: BookRootCarrier | null | undefined, items: readonly T[]): T[] {
  const root = bookRoot(book);
  return root ? items.map((item) => ({ ...item, path: inRoot(root, item.path) })) : [...items];
}

/** The changed files of a branch comparison (`filename`, a repository path) that belong to a book, with book-relative names; every file for a book at the root. */
export function scopeDiffToBook<T extends { filename: string }>(files: readonly T[], book: BookRootCarrier | null | undefined): T[] {
  const root = bookRoot(book);
  if (!root) return [...files];
  return scopeToBookRoot(files.map((file) => ({ file, path: file.filename })), root).map(({ file, path }) => ({ ...file, filename: path }));
}
