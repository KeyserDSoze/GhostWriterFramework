import type { BookStore } from "narrarium-engine";
import { createRepositoryBookStore } from "@/autopilot/browserStore";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import type { BookTemplate } from "@/narrarium/bookTemplate";
import type { ProjectFileSpec } from "@/project/projectFiles";
import { createLocalOnlyProjectRepository } from "@/repository/repositoryService";
import { browserSagaPorts, workingCopyBranch, type LibraryEntryPatch } from "@/saga/sagaPorts";
import { useSettingsStore } from "@/store/settingsStore";
import type { BookEntry } from "@/types/settings";

/**
 * What the project's operations need of the app: the library (`settings.books`) and a way to save it, the working copy of the project's repository on this
 * device (the whole repository as the engine's `BookStore`, root `""`: `null` when this device has none), a way to create a project that lives on this
 * device, the template of a book (a chunk of its own), the clock and the ids. The browser's are `browserProjectPorts`; a test, or the Copilot, may wrap them.
 */
export interface ProjectPorts {
  books(): readonly BookEntry[];
  /** Adds entries to the library and saves it once; a save that fails is thrown, and the entries stay for the next save (as for a new book). */
  addBooks(entries: readonly BookEntry[]): Promise<void>;
  /** Sets fields of entries of the library and saves it (`undefined` removes a field); a save that fails puts the fields back and throws. */
  updateBooks(changes: ReadonlyArray<{ id: string; set: LibraryEntryPatch }>): Promise<void>;
  /** The working copy of the project of this entry, as a whole-repository store; `null` when this device has none. */
  openProjectStore(entry: BookEntry): Promise<BookStore | null>;
  /** Creates the working copy of a new project that lives on this device, with exactly these files, under the owner entry. */
  createLocalRepository(owner: BookEntry, files: readonly ProjectFileSpec[]): Promise<void>;
  loadTemplate(): Promise<BookTemplate>;
  now(): Date;
  newId(): string;
}

export interface BrowserProjectPortsOptions {
  /** How the library is saved: the page's `useSettings().save`. Without it the operations that change the library refuse. */
  save?: () => Promise<unknown>;
  /** The branch already opened for an entry, by its id: used before anything else. */
  branches?: Readonly<Record<string, string | undefined>>;
  now?: () => Date;
}

/** The library of the settings store, the working copies of IndexedDB, the template chunk, and the clock and the ids of the browser. */
export function browserProjectPorts(options: BrowserProjectPortsOptions = {}): ProjectPorts {
  const sagaPorts = browserSagaPorts(options);
  return {
    books: () => sagaPorts.books(),
    async addBooks(entries) {
      if (!options.save) throw new Error("The library cannot be saved from here.");
      const { settings, patchSettings } = useSettingsStore.getState();
      const fresh = entries.filter((entry) => !settings.books.some((book) => book.id === entry.id));
      if (fresh.length) patchSettings({ books: [...settings.books, ...fresh] });
      await options.save();
    },
    updateBooks: (changes) => sagaPorts.updateBooks(changes),
    async openProjectStore(entry) {
      const branch = await workingCopyBranch(entry, options.branches?.[entry.id]);
      return branch ? createRepositoryBookStore(entry, branch) : null;
    },
    async createLocalRepository(owner, files) {
      await createLocalOnlyProjectRepository({ book: owner, accountIdentity: localWorkspaceScope(), files });
    },
    async loadTemplate() {
      const { loadBookTemplate } = await import("@/narrarium/bookTemplate");
      return loadBookTemplate();
    },
    now: sagaPorts.now,
    newId: () => crypto.randomUUID(),
  };
}
