import { BookConflictError, isTextBookPath, rootedStore, type BookCommitResult, type BookFileChange, type BookFileContent, type BookFileEntry, type BookStore } from "narrarium-engine";
import { getLocalFile, getLocalRepository, listLocalFiles, mutateLocalTextFilesAndCommit, type LocalRepositoryMeta } from "@/repository/localRepository";
import { captureRepositoryOperationScope } from "@/repository/repositoryOperationScope";
import { bookRoot, workingCopyOwnerId } from "@/repository/bookLocator";
import type { BookEntry } from "@/types/settings";

export class LocalWorkingCopyMissingError extends Error {
  constructor() {
    super("Open the book once so Narrarium can prepare its local working copy, then retry.");
    this.name = "LocalWorkingCopyMissingError";
  }
}

/** The entry of a book that no project.md has placed yet (no `root`): a book is a folder of its project, so there is nothing to open until opening the book heals or refuses it. */
export class BookFolderMissingError extends Error {
  constructor() {
    super("Open the book once so Narrarium can find its folder in the project, then retry.");
    this.name = "BookFolderMissingError";
  }
}

/** Files read at the same time by `readMany`: enough to keep IndexedDB busy without opening thousands of transactions at once. */
const READ_MANY_IN_FLIGHT = 50;

async function repository(book: BookEntry, branch: string): Promise<LocalRepositoryMeta> {
  const scope = captureRepositoryOperationScope();
  const meta = await getLocalRepository(book.owner, book.repo, branch, scope);
  if (!meta || meta.bookId !== workingCopyOwnerId(book) || meta.cloneComplete !== true) throw new LocalWorkingCopyMissingError();
  return meta;
}

/**
 * The engine's `BookStore` over the book's local working copy (IndexedDB), seen from the book's folder: book-relative paths (the engine's rooted store over its folder of the project).
 * Every autopilot step becomes one atomic local commit, published with the usual repository sync.
 */
export function createBrowserBookStore(book: BookEntry, branch: string): BookStore {
  const root = bookRoot(book);
  if (!root) return folderMissingStore();
  return rootedStore(createRepositoryBookStore(book, branch), root);
}

/** The store of an entry no project.md has placed yet: every operation says so (a page shows it as it shows a working copy that is missing), nothing is read or written at the repository's root. */
function folderMissingStore(): BookStore {
  const refuse = async (): Promise<never> => { throw new BookFolderMissingError(); };
  return { list: refuse, read: refuse, readMany: refuse, commit: refuse };
}

/** The whole repository of the book's working copy as a store (root `""`): the project-level accessor, also what `createBrowserBookStore` is a view of. */
export function createRepositoryBookStore(book: BookEntry, branch: string): BookStore {
  return {
    async list(): Promise<BookFileEntry[]> {
      const meta = await repository(book, branch);
      const files = await listLocalFiles(meta.id);
      return files
        .filter((file) => file.kind === "text" && isTextBookPath(file.path))
        .map((file) => ({ path: file.path, hash: file.currentHash }));
    },
    async read(path: string): Promise<BookFileContent | null> {
      const meta = await repository(book, branch);
      const file = await getLocalFile(meta.id, path, captureRepositoryOperationScope());
      if (!file || file.kind !== "text" || file.text === undefined) return null;
      return { path, content: file.text, hash: file.currentHash };
    },
    async readMany(paths: string[]): Promise<BookFileContent[]> {
      const meta = await repository(book, branch);
      const scope = captureRepositoryOperationScope();
      const unique = [...new Set(paths)];
      const output: BookFileContent[] = [];
      for (let start = 0; start < unique.length; start += READ_MANY_IN_FLIGHT) {
        const batch = unique.slice(start, start + READ_MANY_IN_FLIGHT);
        const files = await Promise.all(batch.map((path) => getLocalFile(meta.id, path, scope)));
        batch.forEach((path, index) => {
          const file = files[index];
          if (file && file.kind === "text" && file.text !== undefined) output.push({ path, content: file.text, hash: file.currentHash });
        });
      }
      return output;
    },
    async commit(changes: BookFileChange[], message: string): Promise<BookCommitResult> {
      const meta = await repository(book, branch);
      try {
        const commit = await mutateLocalTextFilesAndCommit(meta.id, captureRepositoryOperationScope(), message, changes.map((change) => ({
          path: change.path,
          content: change.content,
          expectedCurrentHash: change.expectedHash,
        })));
        return commit ? { revision: commit.id } : {};
      } catch (error) {
        if (error instanceof Error && /changed since it was read/i.test(error.message)) throw new BookConflictError(error.message);
        throw error;
      }
    },
  };
}
