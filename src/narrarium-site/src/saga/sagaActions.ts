import { workingCopyOwnerId } from "@/repository/bookLocator";
import {
  BOOK_FILE,
  BookConflictError,
  FrontmatterError,
  SagaManifestError,
  addBookToSaga,
  bookSagaLinkChanges,
  findSagaBook,
  linkBookToSaga,
  newSagaManifest,
  newUid,
  parseMarkdown,
  readBookSagaLink,
  removeBookFromSaga,
  renderMarkdown,
  reorderSagaBooks,
  sagaBookUid,
  sagaManifestChanges,
  unlinkBookFromSaga,
  updateSagaBook,
  type BookFileChange,
  type SagaBookPatch,
  type SagaBookStatus,
  type SagaChronology,
  type SagaManifest,
  type SagaOperationResult,
  type SagaOrderField,
} from "narrarium-engine";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { createLocalOnlyBookRepository, ensureLocalBookStructure } from "@/repository/repositoryService";
import { currentRepositoryScopeIdentity } from "@/repository/repositoryOperationScope";
import type { BookEntry } from "@/types/settings";
import { isSagaEntry, sagaOfBook } from "@/saga/sagaCatalog";
import { bookTitleOf, moveInReadingOrder, sagaBookFile, sagaRepositoryFiles, setPublicationPlace } from "@/saga/sagaModel";
import type { SagaPorts } from "@/saga/sagaPorts";
import { readOtherSagas, type SagaIssue, type SagaProject, type SagaRepair } from "@/saga/sagaView";

export { browserSagaPorts, type SagaPorts } from "@/saga/sagaPorts";
export { SagaWorkingCopyMissingError, loadSagaView, openSagaProject, type SagaProject, type SagaView } from "@/saga/sagaView";

/**
 * What the site does to a saga. Every write goes through the engine's functions (`addBookToSaga`, `removeBookFromSaga`, `reorderSagaBooks`,
 * `updateSagaBook`, `linkBookToSaga`, `bookSagaLinkChanges`, `sagaManifestChanges`) and expects the files as they were read: a file that changed meanwhile
 * is never overwritten (`conflict`).
 *
 * A membership lives in two repositories (the saga's `saga.md`, the book's `book.md`) and in the library's cache (`BookEntry.sagaId`), which cannot be
 * written at once: the saga is written first, then the book, then the library, and an operation that stops half-way says which part is missing
 * (`half-done`). Every membership operation is idempotent: run again, it writes only the part that is missing, which is what «Repair» does (the saga's
 * page finds such a half with `sagaMembershipProblems`). Nothing here ever deletes a book's repository or any of its files.
 */

/** Why an operation wrote nothing. */
export type SagaRefusal =
  | { reason: "is-saga" }
  | { reason: "other-saga"; saga?: string }
  | { reason: "already" }
  | { reason: "book-not-here" }
  | { reason: "book-unreadable"; detail: string }
  | { reason: "manifest"; detail: string }
  | { reason: "no-manifest" }
  | { reason: "no-title" };

/**
 * What an operation did. `title` names the volume (or the saga) it was about. `conflict`: the saga's files changed after they were read, nothing was
 * written. `failed`: nothing was written. `half-done`: the saga was written and the book (`missing: "book"`, `notHere` when its working copy is not on
 * this device) or the library (`missing: "catalog"`) was not.
 */
export type SagaOutcome =
  | { status: "done"; title: string; order?: number; warning?: string }
  | { status: "refused"; title: string; refusal: SagaRefusal }
  | { status: "conflict"; title: string }
  | { status: "failed"; title: string; detail: string }
  | { status: "half-done"; title: string; missing: "book" | "catalog"; detail: string; order?: number; notHere?: boolean };

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const refused = (title: string, refusal: SagaRefusal): SagaOutcome => ({ status: "refused", title, refusal });
const halfDone = (title: string, missing: "book" | "catalog", detail: string, extra: { order?: number; notHere?: boolean } = {}): SagaOutcome => ({
  status: "half-done",
  title,
  missing,
  detail,
  ...(extra.order !== undefined ? { order: extra.order } : {}),
  ...(extra.notHere ? { notHere: true } : {}),
});

function writeFailure(error: unknown, title: string): SagaOutcome {
  if (error instanceof BookConflictError) return { status: "conflict", title };
  if (error instanceof FrontmatterError || error instanceof SagaManifestError) return refused(title, { reason: "manifest", detail: error.message });
  return { status: "failed", title, detail: reasonOf(error) };
}

/** Writes the manifest (and the other files of the saga's repository given) in one commit, expecting what was read; `null` when it is written. */
async function writeManifest(project: SagaProject, next: SagaManifest, message: string, title: string, extra: BookFileChange[] = []): Promise<SagaOutcome | null> {
  try {
    const changes = [...sagaManifestChanges(project.file, next), ...extra];
    if (changes.length) await project.store.commit(changes, message);
    return null;
  } catch (error) {
    return writeFailure(error, title);
  }
}

async function applyToManifest(project: SagaProject, result: SagaOperationResult, message: string, title: string): Promise<SagaOutcome> {
  if (result.problems.length) return refused(title, { reason: "manifest", detail: result.problems.join("; ") });
  return (await writeManifest(project, result.manifest, message, title)) ?? { status: "done", title };
}

// ─── The saga itself ────────────────────────────────────────────────────────

/**
 * A new saga kept on this device, like a local book: its own repository (the scaffold of a local book, with a `book.md` of kind saga, `saga.md` and the
 * Bible), and its entry of kind saga in the library. It can be published to GitHub later, as a book is. A title is required (`SagaManifestError`).
 */
export async function createSagaProject(ports: SagaPorts, input: { title: string; language: string; description?: string }): Promise<{ entry: BookEntry; manifest: SagaManifest }> {
  const manifest = newSagaManifest({ title: input.title, language: input.language, description: input.description });
  const localRepositoryId = crypto.randomUUID();
  const entry: BookEntry = {
    id: crypto.randomUUID(),
    kind: "saga",
    storageMode: "local-only",
    localRepositoryId,
    owner: "",
    repo: "",
    name: manifest.title,
    tokenIndex: null,
    activeBranch: `local:${localRepositoryId}`,
    addedAt: ports.now().toISOString(),
  };
  await createLocalOnlyBookRepository({ book: entry, accountIdentity: localWorkspaceScope(), title: manifest.title, language: manifest.language, files: sagaRepositoryFiles(manifest) });
  await ports.addBook(entry);
  return { entry, manifest };
}

/** The title and the description of the saga, in `saga.md` and in its `book.md` (one commit), and its name in the library. */
export async function renameSaga(ports: SagaPorts, project: SagaProject, input: { title: string; description: string }): Promise<SagaOutcome> {
  const title = input.title.trim();
  const description = input.description.trim();
  if (!title) return refused(project.entry.name, { reason: "no-title" });
  if (!project.manifest) return refused(title, { reason: "no-manifest" });
  const bookChanges: BookFileChange[] = [];
  if (project.bookFile) {
    const document = parseMarkdown(project.bookFile.content);
    if (document.error) return refused(title, { reason: "book-unreadable", detail: document.error });
    const content = renderMarkdown({ ...document.frontmatter, title }, description);
    if (content !== project.bookFile.content) bookChanges.push({ path: BOOK_FILE, content, expectedHash: project.bookFile.hash });
  } else {
    bookChanges.push({ path: BOOK_FILE, content: sagaBookFile({ title, language: project.manifest.language, description }), expectedHash: null });
  }
  const written = await writeManifest(project, { ...project.manifest, title, description }, `Saga: «${title}»`, title, bookChanges);
  if (written) return written;
  if (project.entry.name !== title) {
    try {
      await ports.updateBooks([{ id: project.entry.id, set: { name: title } }]);
    } catch (error) {
      return { status: "done", title, warning: reasonOf(error) };
    }
  }
  return { status: "done", title };
}

/** `saga.md` for a project of kind saga that has none, from what its `book.md` says (title, language, description). */
export async function writeSagaManifest(project: SagaProject): Promise<SagaOutcome> {
  const document = parseMarkdown(project.bookFile?.content ?? "");
  const language = typeof document.frontmatter.language === "string" ? document.frontmatter.language : "en";
  const title = bookTitleOf(project.bookFile?.content) ?? project.entry.name;
  if (project.file) return refused(title, { reason: "already" });
  let manifest: SagaManifest;
  try {
    manifest = newSagaManifest({ title, language, description: document.error ? "" : document.body });
  } catch (error) {
    return refused(title, { reason: "manifest", detail: reasonOf(error) });
  }
  return (await writeManifest(project, manifest, `Saga: «${title}»`, title)) ?? { status: "done", title };
}

// ─── The volumes ────────────────────────────────────────────────────────────

/**
 * Brings to this device the working copy of a book that was just created on GitHub (what opening it would do), so that it can join a saga: a saga
 * names a book by the uid of its `book.md`, which is read and written in the working copy.
 */
export async function bringWorkingCopy(book: BookEntry, input: { token: string; branch: string }): Promise<void> {
  await ensureLocalBookStructure({ bookId: workingCopyOwnerId(book), book, token: input.token, accountIdentity: currentRepositoryScopeIdentity(), branch: input.branch });
}

/**
 * Adds a book of the library to the saga, as its last volume in reading order. Refused when the book is a saga, belongs to another saga (its `book.md`,
 * another saga of this device that lists it, or the library for a saga this device cannot read), or is not on this device. Then, in this order: the
 * book gets a uid when it has none (alone, so that the saga only ever names a book by a uid the book carries), the saga lists it, the book's `book.md`
 * names the saga, the library caches it. Each step that is already done is skipped: run again, it completes a link done by half.
 */
export async function addExistingBookToSaga(ports: SagaPorts, project: SagaProject, book: BookEntry): Promise<SagaOutcome> {
  const saga = project.entry;
  const current = ports.books().find((entry) => entry.id === book.id) ?? book;
  let title = current.name;
  if (isSagaEntry(current)) return refused(title, { reason: "is-saga" });
  const manifest = project.manifest;
  if (!manifest || !project.file) return refused(title, { reason: "no-manifest" });
  const sagaRef = manifest.id;
  const store = await ports.openStore(current);
  if (!store) return refused(title, { reason: "book-not-here" });
  const file = await store.read(BOOK_FILE);
  if (!file) return refused(title, { reason: "book-unreadable", detail: "the book has no book.md" });
  const reading = readBookSagaLink(file.content);
  if (reading.problems.length) return refused(title, { reason: "book-unreadable", detail: reading.problems.join("; ") });
  title = bookTitleOf(file.content) ?? title;

  // One saga at a time: what the book's own file says, what the other sagas of this device list, and the library for a saga this device cannot read.
  const others = await readOtherSagas(ports, saga.id);
  if (reading.value.saga && reading.value.saga !== sagaRef) {
    const named = others.find((other) => other.manifest.id === reading.value.saga)?.entry.name;
    return refused(title, { reason: "other-saga", ...(named ? { saga: named } : {}) });
  }
  const known = reading.value.uid;
  const lister = known ? others.find((other) => findSagaBook(other.manifest, known)) : undefined;
  if (lister) return refused(title, { reason: "other-saga", saga: lister.entry.name });
  const cached = sagaOfBook(ports.books(), current);
  if (cached && cached.id !== saga.id && !others.some((other) => other.entry.id === cached.id)) return refused(title, { reason: "other-saga", saga: cached.name });
  if (known && findSagaBook(manifest, known) && reading.value.saga === sagaRef && current.sagaId === saga.id) return refused(title, { reason: "already" });

  // The book's identity first, when it has none: linked and unlinked again by the engine, its book.md gains the uid and keeps everything else as written.
  let uid = known;
  if (!uid) {
    uid = newUid("book");
    const linked = linkBookToSaga(file.content, { sagaRef, bookUid: uid });
    if ("problem" in linked) return refused(title, { reason: "book-unreadable", detail: linked.problem });
    try {
      await store.commit([{ path: BOOK_FILE, content: unlinkBookFromSaga(linked.content).content, expectedHash: file.hash }], `Give «${title}» a stable identity (uid)`);
    } catch (error) {
      return { status: "failed", title, detail: reasonOf(error) };
    }
  }

  // 1. The saga.
  let next = manifest;
  if (!findSagaBook(manifest, uid)) {
    const added = addBookToSaga(manifest, { ref: `book:${uid}`, title }, ports.now());
    if (added.problems.length) return refused(title, { reason: "manifest", detail: added.problems.join("; ") });
    const written = await writeManifest(project, added.manifest, `Saga: add «${title}»`, title);
    if (written) return written;
    next = added.manifest;
  }
  const order = findSagaBook(next, uid)?.readingOrder;

  // 2. The book.
  try {
    const link = bookSagaLinkChanges(await store.read(BOOK_FILE), { sagaRef, bookUid: uid });
    if ("problem" in link) return halfDone(title, "book", link.problem, { order });
    if (link.changes.length) await store.commit(link.changes, `«${title}» is a volume of the saga «${next.title}»`);
  } catch (error) {
    return halfDone(title, "book", reasonOf(error), { order });
  }

  // 3. The library.
  if (current.sagaId !== saga.id) {
    try {
      await ports.updateBooks([{ id: current.id, set: { sagaId: saga.id } }]);
    } catch (error) {
      return halfDone(title, "catalog", reasonOf(error), { order });
    }
  }
  return { status: "done", title, ...(order !== undefined ? { order } : {}) };
}

/**
 * Takes a volume out of the saga: the saga moves it to the history of its removed volumes, the book's `book.md` stops naming the saga (its uid stays),
 * the library stops showing it in the saga. The book's repository and every file of it stay. Run again, it completes a removal done by half.
 */
export async function removeVolumeFromSaga(ports: SagaPorts, project: SagaProject, volume: { ref: string; book?: BookEntry; title?: string }): Promise<SagaOutcome> {
  const manifest = project.manifest;
  const uid = sagaBookUid(volume.ref);
  const listed = uid && manifest ? findSagaBook(manifest, uid) : undefined;
  const title = volume.title ?? listed?.title ?? volume.book?.name ?? volume.ref;
  if (!manifest || !project.file) return refused(title, { reason: "no-manifest" });
  if (!uid) return { status: "failed", title, detail: `«${volume.ref}» is not a book reference` };

  // 1. The saga.
  if (listed) {
    const removed = removeBookFromSaga(manifest, listed.ref, ports.now());
    if (removed.problems.length) return refused(title, { reason: "manifest", detail: removed.problems.join("; ") });
    const written = await writeManifest(project, removed.manifest, `Saga: remove «${title}» (its repository is kept)`, title);
    if (written) return written;
  }

  // 2. The book.
  const book = volume.book ? ports.books().find((entry) => entry.id === volume.book?.id) ?? volume.book : undefined;
  if (!book) return listed ? halfDone(title, "book", "", { notHere: true }) : { status: "done", title };
  const store = await ports.openStore(book);
  if (!store) {
    // The book cannot be reached from here; the library follows the saga, which no longer lists it.
    if (book.sagaId === project.entry.id) await ports.updateBooks([{ id: book.id, set: { sagaId: undefined } }]).catch(() => undefined);
    return halfDone(title, "book", "", { notHere: true });
  }
  try {
    const file = await store.read(BOOK_FILE);
    if (file && readBookSagaLink(file.content).value.saga === manifest.id) {
      const unlink = bookSagaLinkChanges(file, null);
      if ("problem" in unlink) return halfDone(title, "book", unlink.problem);
      if (unlink.changes.length) await store.commit(unlink.changes, `«${title}» is no longer a volume of the saga «${manifest.title}»`);
    }
  } catch (error) {
    return halfDone(title, "book", reasonOf(error));
  }

  // 3. The library.
  if (book.sagaId === project.entry.id) {
    try {
      await ports.updateBooks([{ id: book.id, set: { sagaId: undefined } }]);
    } catch (error) {
      return halfDone(title, "catalog", reasonOf(error));
    }
  }
  return { status: "done", title };
}

/** One order set again from the references in their new order (the engine's `reorderSagaBooks`): the other orders do not move. */
export async function reorderVolumes(project: SagaProject, refs: readonly string[], field: SagaOrderField): Promise<SagaOutcome> {
  if (!project.manifest) return refused(project.entry.name, { reason: "no-manifest" });
  return applyToManifest(project, reorderSagaBooks(project.manifest, refs, field), `Saga: set the ${field === "reading_order" ? "reading" : "publication"} order`, project.manifest.title);
}

/** A volume one place earlier (`-1`) or later (`1`) in the reading order; the publication order and the story time do not move. */
export async function moveVolume(project: SagaProject, ref: string, direction: -1 | 1): Promise<SagaOutcome> {
  if (!project.manifest) return refused(project.entry.name, { reason: "no-manifest" });
  const title = findSagaBook(project.manifest, ref)?.title ?? ref;
  return applyToManifest(project, moveInReadingOrder(project.manifest, ref, direction), `Saga: move «${title}» in the reading order`, title);
}

/** What changes of a volume: `null` takes a field away; `publicationPlace` is its place among the volumes that are out (`null`: not out yet). */
export interface VolumePatch {
  status?: SagaBookStatus;
  role?: string | null;
  chronology?: SagaChronology | null;
  publicationPlace?: number | null;
}

/** The status, the role, the story time and the publication order of a volume. */
export async function updateVolume(project: SagaProject, ref: string, patch: VolumePatch): Promise<SagaOutcome> {
  if (!project.manifest) return refused(project.entry.name, { reason: "no-manifest" });
  const title = findSagaBook(project.manifest, ref)?.title ?? ref;
  const fields: SagaBookPatch = {
    ...(patch.status !== undefined ? { status: patch.status } : {}),
    ...(patch.role !== undefined ? { role: patch.role } : {}),
    ...(patch.chronology !== undefined ? { chronology: patch.chronology } : {}),
  };
  let result = updateSagaBook(project.manifest, ref, fields);
  if (!result.problems.length && patch.publicationPlace !== undefined) result = setPublicationPlace(result.manifest, ref, patch.publicationPlace);
  return applyToManifest(project, result, `Saga: update «${title}»`, title);
}

// ─── Repairs ────────────────────────────────────────────────────────────────

/** Re-runs the half of a membership that is missing (see `SagaIssue.repairs`). */
export async function repairSagaIssue(ports: SagaPorts, project: SagaProject, issue: SagaIssue, repair: SagaRepair): Promise<SagaOutcome> {
  const title = issue.title ?? issue.book?.name ?? issue.problem?.book ?? project.entry.name;
  if (!issue.book) return { status: "failed", title, detail: "the book is not on this device" };
  switch (repair) {
    case "link":
    case "add":
      return addExistingBookToSaga(ports, project, issue.book);
    case "unlink": {
      const uid = issue.problem?.book;
      if (!uid) return { status: "failed", title, detail: "the book has no uid" };
      return removeVolumeFromSaga(ports, project, { ref: `book:${uid}`, book: issue.book, title });
    }
    case "set-catalog":
    case "clear-catalog":
      try {
        await ports.updateBooks([{ id: issue.book.id, set: { sagaId: repair === "set-catalog" ? project.entry.id : undefined } }]);
        return { status: "done", title };
      } catch (error) {
        return halfDone(title, "catalog", reasonOf(error));
      }
  }
}
