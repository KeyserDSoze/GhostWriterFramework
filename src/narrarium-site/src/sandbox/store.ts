import { isBookConflictError, isSandboxError, sandboxBookStore, type BookFileContent, type BookFileEntry, type BookStore, type SandboxBookStore } from "narrarium-engine";
import { LocalWorkingCopyMissingError, createBrowserBookStore } from "@/autopilot/browserStore";
import type { BookEntry } from "@/types/settings";

/**
 * The alternatives of a book (the engine's Narrative Sandbox) as the web app reaches them: the engine owns them (their manifest, their overlay, the
 * store an engine feature works in, the diff, the promotion), the files are the book's local working copy. These modules only adapt: they give the
 * engine the stores of the working copy and say what went wrong as a kind the interface words.
 */

/** What went wrong with an act on an alternative, for the interface to say in words. */
export type SandboxActionError =
  | { kind: "conflict" }
  | { kind: "working-copy" }
  /** The engine refused the act (an empty title, an alternative set aside…): its own sentence, in the language it was asked. */
  | { kind: "refused"; code: string; message: string }
  | { kind: "failed"; detail: string };

export function sandboxActionError(error: unknown): SandboxActionError {
  if (isBookConflictError(error)) return { kind: "conflict" };
  if (error instanceof LocalWorkingCopyMissingError) return { kind: "working-copy" };
  if (isSandboxError(error)) return { kind: "refused", code: error.code, message: error.message };
  return { kind: "failed", detail: error instanceof Error ? error.message : String(error) };
}

/** The store of the book: its local working copy. */
export function bookStore(book: BookEntry, branch: string): BookStore {
  return createBrowserBookStore(book, branch);
}

/** The store of one alternative over the working copy: what it reads is the alternative's view of the book, what it writes goes into its overlay. */
export function alternativeStore(book: BookEntry, branch: string, sandboxId: string, language?: string): SandboxBookStore {
  return sandboxBookStore(createBrowserBookStore(book, branch), sandboxId, { ...(language ? { language } : {}), now: () => new Date() });
}

/**
 * The store of the book for a reading that asks for its list many times (every alternative's diff and usage list the book): the list is read once.
 * A commit through it reads the list again the next time.
 */
export function listedOnce(store: BookStore): BookStore {
  let listed: Promise<BookFileEntry[]> | null = null;
  return {
    list: () => (listed ??= store.list()),
    read: (path: string) => store.read(path),
    ...(store.readMany ? { readMany: (paths: string[]) => store.readMany!(paths) } : {}),
    commit: async (changes, message) => {
      try {
        return await store.commit(changes, message);
      } finally {
        listed = null;
      }
    },
  };
}

/** Several files of a store at once, by path (a file that is not there is not in the map). */
export async function readByPath(store: Pick<BookStore, "read" | "readMany">, paths: readonly string[]): Promise<Map<string, BookFileContent>> {
  const unique = [...new Set(paths)];
  if (!unique.length) return new Map();
  const files = store.readMany ? await store.readMany(unique) : (await Promise.all(unique.map((path) => store.read(path)))).filter((file): file is BookFileContent => file !== null);
  return new Map(files.map((file) => [file.path, file]));
}
