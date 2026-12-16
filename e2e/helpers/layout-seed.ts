import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

// What the specs seed: a project (the only layout the app reads). `project.md` at the root and the book under `books/book_001/`, its library entry carrying `root`
// and `bookUid`. A spec seeds a book through `seed(…)` (or `mockNetwork`/`seed` of repository-copy.ts) with the book's own files: the engine's testing helper
// `projectTreeOf` lays them into the project (the book's files under `books/book_001/`, the repository tooling at the root, a `project.md`).

/** The folder of the book in the seeded project. */
export const BOOK_ROOT = "books/book_001";

const nativeImport = new Function("specifier", "return import(specifier)") as (specifier: string) => Promise<any>;
const engine = (path: string) => nativeImport(pathToFileURL(resolve(__dirname, "../../packages/engine/dist", path)).href);

/** A book-relative path as the repository holds it. */
export const repositoryPath = (path: string): string => `${BOOK_ROOT}/${path}`;

export interface LaidOutBook {
  /** The repository's files. */
  files: Record<string, string>;
  /** `books/book_001`. */
  root: string;
  /** The uid the book got. */
  bookUid: string;
}

/** The files of a book (book-relative paths) laid into a project (a pure move plus `project.md` and the uid of `book.md`). */
export async function layoutFiles(files: Record<string, string>): Promise<LaidOutBook> {
  const { projectTreeOf, FIXTURE_BOOK_UID } = await engine("testing/index.js");
  const tree = projectTreeOf({ name: "seeded", files }, { bookUid: FIXTURE_BOOK_UID });
  return { files: tree.files, root: BOOK_ROOT, bookUid: FIXTURE_BOOK_UID };
}

/** The library entries of settings with the root and uid of the laid-out books. */
export function settingsWithRoots<T extends { books?: unknown }>(settings: T, laid: ReadonlyMap<string, LaidOutBook>): T {
  const books = (settings.books as Array<Record<string, unknown>> | undefined) ?? [];
  return { ...settings, books: books.map((entry) => {
    const book = laid.get(entry.id as string);
    return book ? { ...entry, root: book.root, bookUid: book.bookUid } : entry;
  }) };
}
