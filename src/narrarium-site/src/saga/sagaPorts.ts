import type { BookStore } from "narrarium-engine";
import { createBrowserBookStore, createRepositoryBookStore } from "@/autopilot/browserStore";
import { resolveAuthoritativeBranch } from "@/github/branchRules";
import { workingCopyOwnerId } from "@/repository/bookLocator";
import { getLocalRepository, listLocalRepositoriesByBook } from "@/repository/localRepository";
import { captureRepositoryOperationScope } from "@/repository/repositoryOperationScope";
import { useAuthStore } from "@/store/authStore";
import { useBooksStore } from "@/store/booksStore";
import { useSettingsStore } from "@/store/settingsStore";
import { bookStorageMode, type BookEntry } from "@/types/settings";

/** The fields of a library entry the saga and project operations set (`undefined` removes a field). */
export type LibraryEntryPatch = { [K in "sagaId" | "name" | "root" | "bookUid" | "projectTitle" | "projectId"]?: BookEntry[K] | undefined };

/**
 * What the saga's operations need of the app: the library (`settings.books`) and a way to save it, the working copy of a project on this device (the
 * engine's `BookStore`, `null` when it is not here), and the clock. The browser's are `browserSagaPorts`; a test may wrap them.
 */
export interface SagaPorts {
  /** The library as it is now. */
  books(): readonly BookEntry[];
  /** Sets fields of entries of the library and saves it (`undefined` removes a field). When the save fails the fields are put back and the error is thrown. */
  updateBooks(changes: ReadonlyArray<{ id: string; set: LibraryEntryPatch }>): Promise<void>;
  /** Adds an entry to the library and saves it; a save that fails is thrown, and the entry stays for the next save (as for a new book). */
  addBook(entry: BookEntry): Promise<void>;
  /** The store of the working copy of a project on this device, seen from the entry's folder (the saga's or the book's); `null` when this device has none. */
  openStore(entry: BookEntry): Promise<BookStore | null>;
  /** The same working copy as a whole-repository store (root `""`): what a change across the folders of a project is committed to; `null` when this device has none. */
  openProjectStore(entry: BookEntry): Promise<BookStore | null>;
  now(): Date;
}

export interface BrowserSagaPortsOptions {
  /** How the library is saved: the page's `useSettings().save`. Without it the operations that change the library refuse. */
  save?: () => Promise<unknown>;
  /** The branch already opened for a project (its loaded structure), by its id: used before anything else. */
  branches?: Readonly<Record<string, string | undefined>>;
  now?: () => Date;
}

const same = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();

/**
 * The branch of the working copy of a project on this device: the one the app already resolved for it (its active branch, the working branch of this
 * session, the branch its structure was loaded on, the personal branch), when that copy is here and complete; otherwise the most recently used complete
 * copy of it, as a page does when GitHub cannot be reached. `null`: this device has no copy of it (a book kept on another device, a GitHub book never
 * opened here).
 */
export async function workingCopyBranch(entry: BookEntry, preferred?: string): Promise<string | null> {
  const scope = captureRepositoryOperationScope();
  const books = useBooksStore.getState();
  const resolved = preferred ?? (bookStorageMode(entry) === "local-only"
    ? entry.activeBranch ?? (entry.localRepositoryId ? `local:${entry.localRepositoryId}` : undefined)
    : resolveAuthoritativeBranch({
      activeBranch: entry.activeBranch,
      workingBranch: books.workingBranches[entry.id],
      loadedBranch: books.structures[entry.id]?.loadedBranch,
      defaultBranch: books.structures[entry.id]?.defaultBranch,
      userEmail: useAuthStore.getState().user?.email,
    }).branch);
  if (resolved) {
    const meta = await getLocalRepository(entry.owner, entry.repo, resolved, scope);
    if (meta && meta.bookId === workingCopyOwnerId(entry) && meta.cloneComplete === true) return resolved;
  }
  const copies = await listLocalRepositoriesByBook(workingCopyOwnerId(entry), scope.accountIdentity);
  return copies.find((meta) => meta.cloneComplete === true && same(meta.owner, entry.owner) && same(meta.repo, entry.repo))?.branch ?? null;
}

/** The library of the settings store, the working copies of IndexedDB and the clock of the browser. */
export function browserSagaPorts(options: BrowserSagaPortsOptions = {}): SagaPorts {
  const save = async () => {
    if (!options.save) throw new Error("The library cannot be saved from here.");
    await options.save();
  };
  return {
    books: () => useSettingsStore.getState().settings.books,
    async updateBooks(changes) {
      if (!changes.length) return;
      const previous = new Map<string, BookEntry>();
      const apply = (books: readonly BookEntry[], next: (entry: BookEntry) => BookEntry) => books.map((entry) => (changes.some((change) => change.id === entry.id) ? next(entry) : entry));
      const { settings, patchSettings } = useSettingsStore.getState();
      patchSettings({
        books: apply(settings.books, (entry) => {
          previous.set(entry.id, entry);
          const updated = { ...entry } as unknown as Record<string, unknown>;
          for (const change of changes.filter((item) => item.id === entry.id)) {
            for (const [key, value] of Object.entries(change.set)) {
              if (value === undefined) delete updated[key];
              else updated[key] = value;
            }
          }
          return updated as unknown as BookEntry;
        }),
      });
      try {
        await save();
      } catch (error) {
        // Only the fields this change set are put back: anything else that changed meanwhile stays.
        const current = useSettingsStore.getState().settings.books;
        useSettingsStore.getState().patchSettings({
          books: apply(current, (entry) => {
            const before = previous.get(entry.id) as unknown as Record<string, unknown> | undefined;
            if (!before) return entry;
            const restored = { ...entry } as unknown as Record<string, unknown>;
            for (const change of changes.filter((item) => item.id === entry.id)) {
              for (const key of Object.keys(change.set)) {
                if (before[key] === undefined) delete restored[key];
                else restored[key] = before[key];
              }
            }
            return restored as unknown as BookEntry;
          }),
        });
        throw error;
      }
    },
    async addBook(entry) {
      const { settings, patchSettings } = useSettingsStore.getState();
      if (!settings.books.some((book) => book.id === entry.id)) patchSettings({ books: [...settings.books, entry] });
      await save();
    },
    async openStore(entry) {
      const branch = await workingCopyBranch(entry, options.branches?.[entry.id]);
      return branch ? createBrowserBookStore(entry, branch) : null;
    },
    async openProjectStore(entry) {
      const branch = await workingCopyBranch(entry, options.branches?.[entry.id]);
      return branch ? createRepositoryBookStore(entry, branch) : null;
    },
    now: options.now ?? (() => new Date()),
  };
}
