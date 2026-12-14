import {
  BOOK_FILE,
  BookConflictError,
  FrontmatterError,
  SAGA_FILE,
  SagaManifestError,
  bookSagaLinkChanges,
  findSagaBook,
  newSagaManifest,
  parseMarkdown,
  projectAddVolume,
  projectCommit,
  projectRemoveVolume,
  readBookSagaLink,
  readProjectManifest,
  readSagaManifest,
  removeBookFromSaga,
  renderMarkdown,
  reorderSagaBooks,
  sagaBookUid,
  sagaManifestChanges,
  serializeProjectManifest,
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
import { createProject } from "@/project/projectActions";
import { createLocalOnlyProjectRepository } from "@/repository/repositoryService";
import type { BookEntry } from "@/types/settings";
import { isSagaEntry } from "@/saga/sagaCatalog";
import { bookTitleOf, moveInReadingOrder, sagaBookFile, setPublicationPlace } from "@/saga/sagaModel";
import type { SagaPorts } from "@/saga/sagaPorts";
import { sameProject } from "@/project/projectCatalog";
import type { SagaIssue, SagaProject, SagaRepair } from "@/saga/sagaView";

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
  | { reason: "other-repository" }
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
 * A new saga kept on this device: a project that holds a saga (and no book yet): `project.md`, `README.md` and the saga's folder (`saga.md`, its `book.md` of kind
 * saga, the Bible), and its entry of kind saga in the library. It can be published to GitHub later, as a book is. A title is required (`ProjectPlanError`).
 * The same function the «New saga» form and the Copilot run; a project with books too is `createProject`.
 */
export async function createSagaProject(ports: SagaPorts, input: { title: string; language: string; description?: string }): Promise<{ entry: BookEntry; manifest: SagaManifest }> {
  const created = await createProject(
    {
      books: () => ports.books(),
      addBooks: async (entries) => { for (const entry of entries) await ports.addBook(entry); },
      updateBooks: (changes) => ports.updateBooks(changes),
      openProjectStore: (entry) => ports.openProjectStore(entry),
      createLocalRepository: async (owner, files) => { await createLocalOnlyProjectRepository({ book: owner, accountIdentity: localWorkspaceScope(), files }); },
      loadTemplate: async () => (await import("@/narrarium/bookTemplate")).loadBookTemplate(),
      now: () => ports.now(),
      newId: () => crypto.randomUUID(),
    },
    { storage: "local-only", title: input.title, language: input.language, description: input.description, saga: { title: input.title, description: input.description } },
  );
  const entry = created.entries[0];
  const store = await ports.openStore(entry);
  const file = store ? await store.read(SAGA_FILE) : null;
  return { entry, manifest: readSagaManifest(file?.content).value };
}

/**
 * The title and the description of the saga, in `saga.md` and in its `book.md`, and its title in `project.md` when the saga is in a project (one commit), and
 * its name in the library.
 */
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
  const message = `Saga: «${title}»`;
  const root = project.entry.root;
  const projectStore = root ? await ports.openProjectStore(project.entry) : null;
  const projectFile = projectStore ? await projectStore.read("project.md") : null;
  if (root && projectStore && projectFile) {
    // In a project the saga's title is also cached in project.md: all three files change in one commit.
    try {
      const reading = readProjectManifest(projectFile.content);
      const sagaChanges = [...sagaManifestChanges(project.file, { ...project.manifest, title, description }), ...bookChanges].map((change) => ({ root, change }));
      const changes = [...sagaChanges];
      if (reading.manifest && project.manifest.uid) {
        const sagas = reading.manifest.sagas.map((item) => (item.uid === project.manifest!.uid ? { ...item, title } : item));
        const next = serializeProjectManifest({ ...reading.manifest, sagas });
        if (next !== projectFile.content) changes.push({ root: "", change: { path: "project.md", content: next, expectedHash: projectFile.hash } });
      }
      if (changes.length) await projectCommit(projectStore, changes, message);
    } catch (error) {
      return writeFailure(error, title);
    }
  } else {
    const written = await writeManifest(project, { ...project.manifest, title, description }, message, title, bookChanges);
    if (written) return written;
  }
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
 * Adds a book of the same project to the saga, as its last volume in reading order: ONE commit that writes `saga.md` (the volume) and the book's `book.md`
 * (`saga:` back-link), so the two sides cannot disagree. Refused when the book is a saga, belongs to another saga, or lives in another repository (a saga's
 * volumes are the books of its project: a new book is made in the project, `addBookToProject`). Run again, it completes a link done by half.
 */
export async function addExistingBookToSaga(ports: SagaPorts, project: SagaProject, book: BookEntry): Promise<SagaOutcome> {
  const saga = project.entry;
  const current = ports.books().find((entry) => entry.id === book.id) ?? book;
  let title = current.name;
  if (isSagaEntry(current)) return refused(title, { reason: "is-saga" });
  const manifest = project.manifest;
  if (!manifest || !project.file) return refused(title, { reason: "no-manifest" });
  if (!sameProject(saga, current)) return refused(title, { reason: "other-repository" });
  const [store, bookStore] = await Promise.all([ports.openProjectStore(saga), ports.openStore(current)]);
  if (!store || !bookStore) return refused(title, { reason: "book-not-here" });
  const file = await bookStore.read(BOOK_FILE);
  if (!file) return refused(title, { reason: "book-unreadable", detail: "the book has no book.md" });
  const reading = readBookSagaLink(file.content);
  if (reading.problems.length) return refused(title, { reason: "book-unreadable", detail: reading.problems.join("; ") });
  title = bookTitleOf(file.content) ?? title;
  const uid = reading.value.uid ?? current.bookUid;
  if (!uid) return refused(title, { reason: "book-unreadable", detail: "the book has no uid" });
  if (reading.value.saga && reading.value.saga !== manifest.id) return refused(title, { reason: "other-saga" });
  if (findSagaBook(manifest, uid) && reading.value.saga === manifest.id && current.sagaId === saga.id) return refused(title, { reason: "already" });

  const result = projectAddVolume({ saga: { root: saga.root as string, file: project.file }, book: { root: current.root as string, file }, bookUid: uid, title, now: ports.now() });
  if (result.problems.length) return refused(title, { reason: "manifest", detail: result.problems.join("; ") });
  try {
    if (result.changes.length) await projectCommit(store, result.changes, `Saga: add «${title}»`);
  } catch (error) {
    return writeFailure(error, title);
  }
  // The library's cache of the membership (derived from the files): a failure is a warning, the repair or the next opening sets it.
  if (current.sagaId !== saga.id) {
    try {
      await ports.updateBooks([{ id: current.id, set: { sagaId: saga.id } }]);
    } catch (error) {
      return halfDone(title, "catalog", reasonOf(error), { order: result.order });
    }
  }
  return { status: "done", title, ...(result.order !== undefined ? { order: result.order } : {}) };
}

/**
 * Takes a volume out of the saga. A book of the saga's own project: ONE commit writes `saga.md` (the volume moves to the history of the removed ones) and the
 * book's `book.md` (it stops naming the saga; its uid stays). The book and every file of it stay. A volume that lives in another repository (a saga of the old
 * layout, schema 1) is taken out by `removeVolumeFromLinkedSaga`, which writes its three places one after the other.
 */
export async function removeVolumeFromSaga(ports: SagaPorts, project: SagaProject, volume: { ref: string; book?: BookEntry; title?: string }): Promise<SagaOutcome> {
  const manifest = project.manifest;
  const uid = sagaBookUid(volume.ref);
  const listed = uid && manifest ? findSagaBook(manifest, uid) : undefined;
  const title = volume.title ?? listed?.title ?? volume.book?.name ?? volume.ref;
  if (!manifest || !project.file) return refused(title, { reason: "no-manifest" });
  if (!uid) return { status: "failed", title, detail: `«${volume.ref}» is not a book reference` };
  const saga = project.entry;
  const book = volume.book ? ports.books().find((entry) => entry.id === volume.book?.id) ?? volume.book : undefined;
  if (!saga.root || (book && !sameProject(saga, book))) return removeVolumeFromLinkedSaga(ports, project, volume);

  const store = await ports.openProjectStore(saga);
  if (!store) return { status: "failed", title, detail: "the saga's working copy is not on this device" };
  const bookStore = book ? await ports.openStore(book) : null;
  const bookFile = bookStore ? await bookStore.read(BOOK_FILE) : null;
  const result = projectRemoveVolume({ saga: { root: saga.root, file: project.file }, book: book && book.root ? { root: book.root, file: bookFile } : null, ref: volume.ref, now: ports.now() });
  if (result.problems.length) return refused(title, { reason: "manifest", detail: result.problems.join("; ") });
  try {
    if (result.changes.length) await projectCommit(store, result.changes, `Saga: remove «${title}» (its folder is kept)`);
  } catch (error) {
    return writeFailure(error, title);
  }
  if (book && book.sagaId === saga.id) {
    try {
      await ports.updateBooks([{ id: book.id, set: { sagaId: undefined } }]);
    } catch (error) {
      return halfDone(title, "catalog", reasonOf(error));
    }
  }
  return { status: "done", title };
}

/**
 * The removal of a volume of a saga of the old layout: the saga and the book are two repositories, written one after the other (the saga, the book, the
 * library), and an operation that stops half-way says which part is missing. Schema 1 only: it goes with the cross-repository saga.
 */
async function removeVolumeFromLinkedSaga(ports: SagaPorts, project: SagaProject, volume: { ref: string; book?: BookEntry; title?: string }): Promise<SagaOutcome> {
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
