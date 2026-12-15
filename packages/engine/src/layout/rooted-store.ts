import { isSafeBookPath } from "../book/paths.js";
import { BookConflictError, type BookCommitResult, type BookFileChange, type BookFileContent, type BookFileEntry, type BookStore } from "../book/store.js";

/** The whole repository as a store (root `""`): reads `project.md`, lists the folders, commits across several roots. */
export type ProjectStore = BookStore;

/** A path that is not a safe relative path, or a root that is not one: nothing is read or written, and the store says why. */
export class RootedStorePathError extends Error {
  readonly code = "path_escape";
  constructor(readonly path: string, readonly reason: string) {
    super(`${reason}: ${path}`);
    this.name = "RootedStorePathError";
  }
}

/**
 * The root of a path of the repository: `""` (a file of the project itself: `project.md`) or a safe relative folder path without a trailing slash (`books/book_001`).
 * Throws `RootedStorePathError` for anything else (`..`, an absolute path, a backslash, `.git`, an empty segment).
 */
export function normalizeRoot(root: string): string {
  if (root === "") return "";
  if (typeof root !== "string" || root.endsWith("/") || !isSafeBookPath(root)) throw new RootedStorePathError(String(root), "The root is not a safe relative folder");
  return root;
}

function safeRelative(path: string): string {
  if (typeof path !== "string" || !isSafeBookPath(path)) throw new RootedStorePathError(String(path), "The path is not a safe relative path");
  return path;
}

/** The repository path of a path of a rooted store. Refuses a path that could leave the root. */
export function joinRoot(root: string, path: string): string {
  const base = normalizeRoot(root);
  const relative = safeRelative(path);
  return base ? `${base}/${relative}` : relative;
}

/** The path relative to `root` of a repository path (`""` is the project itself: the path is its own), or `null` when it is outside (the prefix is `root + "/"`, so `books/book_0011/x` is not in `books/book_001`). */
export function stripRoot(root: string, path: string): string | null {
  if (!root) return path;
  return path.startsWith(`${root}/`) && path.length > root.length + 1 ? path.slice(root.length + 1) : null;
}

function unprefixed(root: string, error: unknown): unknown {
  if (error instanceof BookConflictError && error.path !== undefined) {
    const relative = stripRoot(root, error.path);
    if (relative !== null) return Object.assign(new BookConflictError(error.message.split(error.path).join(relative), relative), { cause: error });
  }
  return error;
}

/**
 * The same store seen from a folder: every path is relative to `root`. `list` returns only what is under `root/` with the prefix stripped, `read`,
 * `readMany` and `commit` map `path → root/path`, a path that is not a safe relative path is refused before it is mapped (so a view cannot reach a
 * sibling folder or a file of the project), the commit stays one inner commit (atomic across files) and keeps the compare-and-swap of `expectedHash`.
 * `readMany` exists iff the inner store has it. The root is a book or saga folder of the project (`books/book_001`): an empty root is refused, a
 * book is never the whole repository.
 */
export function rootedStore(store: BookStore, root: string): BookStore {
  const base = normalizeRoot(root);
  if (!base) throw new RootedStorePathError(String(root), "A book is a folder of the project: the root cannot be empty");
  const rootedContent = (file: BookFileContent): BookFileContent => ({ ...file, path: stripRoot(base, file.path) ?? file.path });
  const view: BookStore = {
    async list(): Promise<BookFileEntry[]> {
      const entries: BookFileEntry[] = [];
      for (const entry of await store.list()) {
        const relative = stripRoot(base, entry.path);
        if (relative !== null) entries.push({ ...entry, path: relative });
      }
      return entries;
    },
    async read(path: string): Promise<BookFileContent | null> {
      const file = await store.read(joinRoot(base, path));
      return file ? { ...file, path } : null;
    },
    async commit(changes: BookFileChange[], message: string): Promise<BookCommitResult> {
      const mapped = changes.map((change) => ({ ...change, path: joinRoot(base, change.path) }));
      try {
        return await store.commit(mapped, message);
      } catch (error) {
        throw unprefixed(base, error);
      }
    },
  };
  if (store.readMany) {
    const readMany = store.readMany.bind(store);
    view.readMany = async (paths: string[]): Promise<BookFileContent[]> => (await readMany(paths.map((path) => joinRoot(base, path)))).map(rootedContent);
  }
  return view;
}

export interface RootedChange {
  /** `""` or a folder (`books/book_001`). */
  root: string;
  change: BookFileChange;
}

/**
 * One commit over several roots: a new book with the `project.md` and the `saga.md` of its saga, in one atomic commit of the unrooted store. Two changes that
 * land on the same repository path are refused (which would win would be a guess). The conflict error names the repository path.
 */
export async function projectCommit(store: ProjectStore, changes: readonly RootedChange[], message: string): Promise<BookCommitResult> {
  const mapped = new Map<string, BookFileChange>();
  for (const { root, change } of changes) {
    const path = joinRoot(root, change.path);
    if (mapped.has(path)) throw new RootedStorePathError(path, "Two changes of one commit land on the same path");
    mapped.set(path, { ...change, path });
  }
  if (!mapped.size) return {};
  return store.commit([...mapped.values()], message);
}
