import {
  BOOK_FILE,
  SAGA_FILE,
  findSagaBook,
  parseMarkdown,
  readBookSagaLink,
  readSagaManifest,
  sagaBookUid,
  sagaBooksInOrder,
  sagaMembershipProblems,
  type BookFileContent,
  type BookStore,
  type SagaBookEntry,
  type SagaManifest,
  type SagaMembershipProblem,
  type SagaMembershipProblemKind,
} from "narrarium-engine";
import type { BookEntry } from "@/types/settings";
import { bookEntries, cachedVolumes, isSagaEntry, sagaEntries, sagaOfBook } from "@/saga/sagaCatalog";
import { bookTitleOf } from "@/saga/sagaModel";
import type { SagaPorts } from "@/saga/sagaPorts";

/**
 * What the site reads of a saga: its project (`saga.md` and `book.md` of its working copy, as read, so that a write expects exactly that), the volumes
 * resolved through the library (a volume is `book:<uid>`; the book is the entry of the library whose `book.md` on this device has that uid), and where
 * the saga, its books and the library's cache disagree, with what can repair it. Nothing here writes.
 */

/** The working copy of a saga is not on this device: it is opened (or downloaded) like a book's. */
export class SagaWorkingCopyMissingError extends Error {
  constructor(readonly sagaId: string) {
    super("The saga's working copy is not on this device.");
    this.name = "SagaWorkingCopyMissingError";
  }
}

/** A saga as read from its working copy: what a write of it expects. Read it again after a write. */
export interface SagaProject {
  entry: BookEntry;
  store: BookStore;
  /** `saga.md` as read; `null` when the project has none. */
  file: BookFileContent | null;
  /** `null` when there is no `saga.md`. */
  manifest: SagaManifest | null;
  /** What cannot be read of `saga.md`, in English (the engine's words). */
  problems: string[];
  /** `book.md` of the saga's repository as read. */
  bookFile: BookFileContent | null;
}

export async function openSagaProject(ports: SagaPorts, entry: BookEntry): Promise<SagaProject> {
  const store = await ports.openStore(entry);
  if (!store) throw new SagaWorkingCopyMissingError(entry.id);
  const [file, bookFile] = await Promise.all([store.read(SAGA_FILE), store.read(BOOK_FILE)]);
  if (!file) return { entry, store, file: null, manifest: null, problems: [], bookFile };
  const reading = readSagaManifest(file.content);
  return { entry, store, file, manifest: reading.value, problems: reading.problems, bookFile };
}

/** A book of the library as this device has it. */
export interface SagaLibraryBook {
  entry: BookEntry;
  store: BookStore;
  /** `bk-…`, when its `book.md` has one. */
  uid?: string;
  /** The saga its `book.md` names (`saga:<uid>`), or the value it has when that is not a saga reference. */
  sagaRef?: string;
  title?: string;
  /** What cannot be read of its `book.md`, in English. */
  problems: string[];
}

/** The books of the library whose working copy is on this device, read; and those whose working copy is not. */
export async function readLibraryBooks(ports: SagaPorts, entries: readonly BookEntry[]): Promise<{ read: SagaLibraryBook[]; absent: BookEntry[] }> {
  const results = await Promise.all(entries.map(async (entry): Promise<SagaLibraryBook | BookEntry> => {
    const store = await ports.openStore(entry).catch(() => null);
    if (!store) return entry;
    const file = await store.read(BOOK_FILE).catch(() => null);
    if (!file) return { entry, store, problems: ["the book has no book.md"] };
    const reading = readBookSagaLink(file.content);
    const raw = parseMarkdown(file.content).frontmatter.saga;
    const sagaRef = reading.value.saga ?? (typeof raw === "string" && raw.trim() ? raw.trim() : undefined);
    const title = bookTitleOf(file.content);
    return { entry, store, problems: reading.problems, ...(reading.value.uid ? { uid: reading.value.uid } : {}), ...(sagaRef ? { sagaRef } : {}), ...(title ? { title } : {}) };
  }));
  return {
    read: results.filter((item): item is SagaLibraryBook => "store" in item),
    absent: results.filter((item): item is BookEntry => !("store" in item)),
  };
}

/** The manifests of the other sagas of the library that this device has, by the id of their entry. */
export async function readOtherSagas(ports: SagaPorts, sagaId: string): Promise<Array<{ entry: BookEntry; manifest: SagaManifest }>> {
  const others = sagaEntries(ports.books()).filter((entry) => entry.id !== sagaId);
  const read = await Promise.all(others.map(async (entry) => {
    const store = await ports.openStore(entry).catch(() => null);
    const file = store ? await store.read(SAGA_FILE).catch(() => null) : null;
    return file ? { entry, manifest: readSagaManifest(file.content).value } : null;
  }));
  return read.filter((item): item is { entry: BookEntry; manifest: SagaManifest } => item !== null);
}

/** A volume of the saga, in reading order: its entry in the manifest and, when this device has it, the book of the library it is. */
export interface SagaVolume {
  entry: SagaBookEntry;
  uid: string;
  book?: BookEntry;
}

/**
 * What repairs a disagreement: link the book to the saga (`link`), unlink it (`unlink`), add it to the saga (`add`), or set or clear the saga in the
 * library's cache (`set-catalog`, `clear-catalog`). Each re-runs the half of an operation that is missing, never more.
 */
export type SagaRepair = "link" | "unlink" | "add" | "set-catalog" | "clear-catalog";

/** Where the saga, a book and the library disagree. */
export interface SagaIssue {
  /** Stable within a view. */
  key: string;
  kind: SagaMembershipProblemKind | "catalog_missing" | "catalog_stale";
  /** The engine's words for a membership problem. */
  problem?: SagaMembershipProblem;
  /** The book of the library it is about, when this device has it. */
  book?: BookEntry;
  /** The title to show for it. */
  title?: string;
  /** What repairs it here; none when only the author can decide (a book in two sagas, two books with one uid). */
  repairs: SagaRepair[];
}

export interface SagaView {
  project: SagaProject;
  /** In reading order. */
  volumes: SagaVolume[];
  issues: SagaIssue[];
  /** The books of the library on this device that can join the saga: not a saga, in no saga, and readable. */
  candidates: BookEntry[];
  /** The books of the library in no saga whose working copy is not on this device: they can join only where it is. */
  notHere: BookEntry[];
}

/** The saga, its volumes resolved through the library, what disagrees and what can be added: everything its page shows. */
export async function loadSagaView(ports: SagaPorts, entry: BookEntry): Promise<SagaView> {
  const project = await openSagaProject(ports, entry);
  const library = bookEntries(ports.books()).filter((book) => book.id !== entry.id);
  const [{ read, absent }, others] = await Promise.all([readLibraryBooks(ports, library), readOtherSagas(ports, entry.id)]);
  const manifest = project.manifest;
  const byUid = new Map<string, SagaLibraryBook>();
  for (const book of read) if (book.uid && !byUid.has(book.uid)) byUid.set(book.uid, book);
  const listedElsewhere = new Set(others.flatMap((other) => other.manifest.books.map((book) => sagaBookUid(book.ref)).filter((uid): uid is string => Boolean(uid))));
  // The library's cache decides only for a saga this device cannot read: for the others their files say it.
  const readable = new Set([entry.id, ...others.map((other) => other.entry.id)]);
  const cachedElsewhere = (book: BookEntry) => {
    const cached = sagaOfBook(ports.books(), book);
    return Boolean(cached && !readable.has(cached.id));
  };
  const notHere = absent.filter((book) => !sagaOfBook(ports.books(), book));
  const free = (book: SagaLibraryBook, listed: ReadonlySet<string>) =>
    !book.sagaRef && !book.problems.length && !cachedElsewhere(book.entry) && !(book.uid && (listed.has(book.uid) || listedElsewhere.has(book.uid)));
  if (!manifest) {
    return { project, volumes: [], issues: [], candidates: read.filter((book) => free(book, new Set())).map((book) => book.entry), notHere };
  }

  const sagaRef = manifest.id;
  const volumes = sagaBooksInOrder(manifest, "reading").map((volume): SagaVolume => {
    const uid = sagaBookUid(volume.ref) ?? volume.ref;
    const book = byUid.get(uid);
    return { entry: volume, uid, ...(book ? { book: book.entry } : {}) };
  });
  const listed = new Set(volumes.map((volume) => volume.uid));

  const issues: SagaIssue[] = [];
  const membershipBooks = read.filter((book) => book.uid).map((book) => ({ uid: book.uid as string, ...(book.sagaRef ? { sagaRef: book.sagaRef } : {}) }));
  const problems = sagaMembershipProblems([manifest, ...others.map((other) => other.manifest)], membershipBooks).filter((problem) => {
    if (problem.saga === sagaRef || problem.sagas?.includes(sagaRef)) return true;
    if (problem.kind === "duplicate_uid") return listed.has(problem.book);
    if (problem.kind === "invalid_link") return byUid.get(problem.book)?.entry.sagaId === entry.id;
    return false;
  });
  problems.forEach((problem, index) => {
    const book = byUid.get(problem.book);
    const volume = volumes.find((item) => item.uid === problem.book);
    const repairs: SagaRepair[] = !book || problem.saga !== sagaRef ? []
      : problem.kind === "not_linked" ? ["link"]
        : problem.kind === "not_listed" ? (problem.removedAt ? ["unlink"] : ["add", "unlink"])
          : [];
    issues.push({ key: `${problem.kind}:${problem.book}:${index}`, kind: problem.kind, problem, ...(book ? { book: book.entry } : {}), title: book?.title ?? book?.entry.name ?? volume?.entry.title, repairs });
  });
  // The library's cache, beside the two repositories: a book both sides agree on, and the library does not show in the saga; or the other way round.
  const troubled = new Set(issues.map((issue) => issue.problem?.book).filter(Boolean));
  for (const book of read) {
    if (!book.uid || troubled.has(book.uid)) continue;
    const member = listed.has(book.uid) && book.sagaRef === sagaRef;
    if (member && book.entry.sagaId !== entry.id) issues.push({ key: `catalog_missing:${book.entry.id}`, kind: "catalog_missing", book: book.entry, title: book.title ?? book.entry.name, repairs: ["set-catalog"] });
  }
  for (const book of read) {
    if (book.entry.sagaId !== entry.id) continue;
    const named = book.sagaRef === sagaRef;
    const isListed = Boolean(book.uid && listed.has(book.uid));
    if (!named && !isListed) issues.push({ key: `catalog_stale:${book.entry.id}`, kind: "catalog_stale", book: book.entry, title: book.title ?? book.entry.name, repairs: ["clear-catalog"] });
  }

  const candidates = read.filter((book) => free(book, listed)).map((book) => book.entry);
  return { project, volumes, issues, candidates, notHere };
}

/** A saga as its card in the library shows it: its volumes in reading order, each with the book of the library it is when this device has it. */
export interface SagaShelf {
  title: string;
  description: string;
  volumes: Array<{ ref: string; title: string; readingOrder: number; book?: BookEntry }>;
}

/**
 * The volumes of a saga for its card in the library. The books the library says are in the saga are read first (its cache), and the others only when a
 * volume is still unresolved, to find which book each volume is by its uid: the card is a view, the saga's page checks everything. `null` when this
 * device has no copy of the saga, or no `saga.md`.
 */
export async function sagaShelf(ports: SagaPorts, saga: BookEntry): Promise<SagaShelf | null> {
  const store = await ports.openStore(saga);
  const file = store ? await store.read(SAGA_FILE) : null;
  if (!file) return null;
  const manifest = readSagaManifest(file.content).value;
  const ordered = sagaBooksInOrder(manifest, "reading");
  const library = ports.books();
  const members = cachedVolumes(library, saga.id);
  const read = (await readLibraryBooks(ports, members)).read;
  const found = (uid: string | undefined) => (uid ? read.find((item) => item.uid === uid)?.entry : undefined);
  if (ordered.some((volume) => !found(sagaBookUid(volume.ref)))) {
    const rest = bookEntries(library).filter((book) => book.id !== saga.id && !members.includes(book) && !sagaOfBook(library, book));
    read.push(...(await readLibraryBooks(ports, rest)).read);
  }
  return {
    title: manifest.title,
    description: manifest.description,
    volumes: ordered.map((volume) => {
      const book = found(sagaBookUid(volume.ref));
      return { ref: volume.ref, title: volume.title, readingOrder: volume.readingOrder, ...(book ? { book } : {}) };
    }),
  };
}

/** The place of a book in the reading order of its saga, when both are on this device and agree; `null` otherwise. */
export async function volumeOrderOf(ports: SagaPorts, saga: BookEntry, book: BookEntry): Promise<number | null> {
  if (!isSagaEntry(saga)) return null;
  const [sagaStore, bookStore] = await Promise.all([ports.openStore(saga), ports.openStore(book)]);
  if (!sagaStore || !bookStore) return null;
  const [sagaFile, bookFile] = await Promise.all([sagaStore.read(SAGA_FILE), bookStore.read(BOOK_FILE)]);
  if (!sagaFile || !bookFile) return null;
  const manifest = readSagaManifest(sagaFile.content).value;
  const link = readBookSagaLink(bookFile.content).value;
  if (!link.uid || link.saga !== manifest.id) return null;
  return findSagaBook(manifest, link.uid)?.readingOrder ?? null;
}
