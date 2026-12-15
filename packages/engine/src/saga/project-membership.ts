import { BOOK_FILE } from "../book/paths.js";
import type { BookFileContent, BookStore } from "../book/store.js";
import { detectStoreLayout, entityRoots } from "../layout/detect.js";
import { rootedStore, type RootedChange } from "../layout/rooted-store.js";
import { readBookSagaLink, bookSagaLinkChanges, sagaMembershipProblems, type SagaMembershipBook, type SagaMembershipProblem } from "./book-link.js";
import { SAGA_FILE, addBookToSaga, findSagaBook, readSagaManifest, removeBookFromSaga, reorderSagaBooks, sagaManifestChanges, type SagaManifest, type SagaOrderField } from "./manifest.js";
import { loadSagaScopeFiles, resolveSagaScope, type SagaScopeResolution } from "./scope.js";

/**
 * A saga inside the repository of its volumes (a project, schema 2). The membership is written on both sides (`saga.md` of the saga's folder, `book.md` of the
 * book's folder) and every operation returns ONE change set over the roots of the repository, for `projectCommit`: one atomic commit, so the two sides can
 * never disagree (`projectSagaProblems` is empty by construction). The rules of the manifest are the engine's (`addBookToSaga`, `removeBookFromSaga`,
 * `reorderSagaBooks`); nothing here reads or writes a file: the host passes the files as it read them and commits the changes.
 */

/** The saga's folder of a project (`sagas/saga_001`) and its `saga.md` as read (`null`: it has none). */
export interface ProjectSagaSide {
  root: string;
  file: BookFileContent | null;
}

/** The book's folder of a project (`books/book_001`) and its `book.md` as read. */
export interface ProjectBookSide {
  root: string;
  file: BookFileContent | null;
}

export interface ProjectMembershipResult {
  /** The change set, to be committed at once: `saga.md` of the saga's root and `book.md` of the book's root. Empty when nothing changes. */
  changes: RootedChange[];
  /** The saga as it is after the change; `null` when it could not be read. */
  manifest: SagaManifest | null;
  /** The book's uid (`bk-…`). */
  bookUid?: string;
  /** The book's place in the reading order, after the change. */
  order?: number;
  /** In English: why nothing was changed. */
  problems: string[];
}

function refused(problems: string[], manifest: SagaManifest | null = null): ProjectMembershipResult {
  return { changes: [], manifest, problems };
}

function readSaga(saga: ProjectSagaSide): { manifest: SagaManifest } | { problems: string[] } {
  if (!saga.file) return { problems: [`${saga.root} has no ${SAGA_FILE}`] };
  const reading = readSagaManifest(saga.file.content);
  if (reading.problems.length) return { problems: reading.problems };
  return { manifest: reading.value };
}

/**
 * A book of the project joins the saga as its last volume (or at `readingOrder`): `saga.md` lists it and `book.md` names the saga (and carries the uid the
 * project lists the book under). Refused when the book belongs to another saga, or has another uid than `bookUid`. A book that is a volume already changes
 * nothing, and the half that is missing is written (idempotent).
 */
export function projectAddVolume(input: { saga: ProjectSagaSide; book: ProjectBookSide; bookUid: string; title: string; now: Date; readingOrder?: number }): ProjectMembershipResult {
  const read = readSaga(input.saga);
  if ("problems" in read) return refused(read.problems);
  const manifest = read.manifest;
  const bookFile = input.book.file;
  if (!bookFile) return refused([`${input.book.root} has no ${BOOK_FILE}`], manifest);
  const link = readBookSagaLink(bookFile.content);
  if (link.problems.length) return refused(link.problems, manifest);
  if (link.value.uid && link.value.uid !== input.bookUid) return refused([`${BOOK_FILE} has the uid ${link.value.uid}, not ${input.bookUid}: a book keeps its uid`], manifest);
  if (link.value.saga && link.value.saga !== manifest.id) return refused([`the book already belongs to ${link.value.saga}: a book belongs to one saga at a time`], manifest);

  let next = manifest;
  if (!findSagaBook(manifest, input.bookUid)) {
    const added = addBookToSaga(manifest, { ref: `book:${input.bookUid}`, title: input.title, ...(input.readingOrder !== undefined ? { readingOrder: input.readingOrder } : {}) }, input.now);
    if (added.problems.length) return refused(added.problems, manifest);
    next = added.manifest;
  }
  const bookChanges = bookSagaLinkChanges(bookFile, { sagaRef: next.id, bookUid: input.bookUid });
  if ("problem" in bookChanges) return refused([bookChanges.problem], manifest);
  const changes: RootedChange[] = [
    ...sagaManifestChanges(input.saga.file, next).map((change) => ({ root: input.saga.root, change })),
    ...bookChanges.changes.map((change) => ({ root: input.book.root, change })),
  ];
  return { changes, manifest: next, bookUid: input.bookUid, order: findSagaBook(next, input.bookUid)?.readingOrder, problems: [] };
}

/**
 * A volume leaves the saga: its entry moves to the history of the removed volumes and its `book.md` stops naming the saga (the uid stays). The book and its
 * folder are never touched otherwise. `book` is optional for a volume whose folder is not at hand: the saga alone changes (the engine's membership check then
 * names the book that still points at the saga).
 */
export function projectRemoveVolume(input: { saga: ProjectSagaSide; book?: ProjectBookSide | null; ref: string; now: Date; reason?: string }): ProjectMembershipResult {
  const read = readSaga(input.saga);
  if ("problems" in read) return refused(read.problems);
  const manifest = read.manifest;
  const listed = findSagaBook(manifest, input.ref);
  let next = manifest;
  if (listed) {
    const removed = removeBookFromSaga(manifest, listed.ref, input.now, input.reason);
    if (removed.problems.length) return refused(removed.problems, manifest);
    next = removed.manifest;
  }
  const changes: RootedChange[] = sagaManifestChanges(input.saga.file, next).map((change) => ({ root: input.saga.root, change }));
  if (input.book?.file) {
    const link = readBookSagaLink(input.book.file.content);
    if (link.problems.length) return refused(link.problems, manifest);
    if (link.value.saga === manifest.id) {
      const unlink = bookSagaLinkChanges(input.book.file, null);
      if ("problem" in unlink) return refused([unlink.problem], manifest);
      changes.push(...unlink.changes.map((change) => ({ root: input.book!.root, change })));
    }
  }
  return { changes, manifest: next, ...(listed ? { bookUid: listed.ref.replace(/^book:/, "") } : {}), problems: [] };
}

/** One order of the saga set again from the references in their new order: a change of `saga.md` alone (the volumes' own files do not change). */
export function projectReorderVolumes(input: { saga: ProjectSagaSide; refs: readonly string[]; field: SagaOrderField }): ProjectMembershipResult {
  const read = readSaga(input.saga);
  if ("problems" in read) return refused(read.problems);
  const result = reorderSagaBooks(read.manifest, input.refs, input.field);
  if (result.problems.length) return refused(result.problems, read.manifest);
  return { changes: sagaManifestChanges(input.saga.file, result.manifest).map((change) => ({ root: input.saga.root, change })), manifest: result.manifest, problems: [] };
}

/** What the sagas and the books of a project say of each other, read through the roots of one store. */
export interface ProjectSagaState {
  /** `false`: the repository is not a project (no `project.md`) or its `project.md` cannot be used. */
  project: boolean;
  sagas: Array<{ root: string; uid?: string; manifest: SagaManifest }>;
  books: Array<SagaMembershipBook & { root: string }>;
  problems: SagaMembershipProblem[];
}

/**
 * The membership of a project as its files say it: every saga's manifest and every book's uid and saga, and where they disagree (`sagaMembershipProblems`).
 * The operations above never leave a disagreement, so a project written only through them has none.
 */
export async function readProjectSagaState(store: BookStore): Promise<ProjectSagaState> {
  const layout = await detectStoreLayout(store);
  if (layout.schema !== 2) return { project: false, sagas: [], books: [], problems: [] };
  const sagas: ProjectSagaState["sagas"] = [];
  const books: ProjectSagaState["books"] = [];
  for (const entity of entityRoots(layout)) {
    const view = rootedStore(store, entity.root);
    if (entity.kind === "saga") {
      const file = await view.read(SAGA_FILE);
      if (file) sagas.push({ root: entity.root, ...(entity.uid ? { uid: entity.uid } : {}), manifest: readSagaManifest(file.content).value });
    } else {
      const file = await view.read(BOOK_FILE);
      if (!file) continue;
      const link = readBookSagaLink(file.content).value;
      const uid = link.uid ?? entity.uid;
      if (uid) books.push({ uid, root: entity.root, ...(link.saga ? { sagaRef: link.saga } : {}) });
    }
  }
  return { project: true, sagas, books, problems: sagaMembershipProblems(sagas.map((saga) => saga.manifest), books) };
}

/**
 * What a volume inherits from its saga when both live in one repository: the two rooted views of the store are the two repositories of the old model, so the
 * provenance, the conflicts and the spoiler rules are exactly `resolveSagaScope`'s.
 */
export async function resolveProjectSagaScope(store: BookStore, input: { sagaRoot: string; bookRoot: string; bookUid?: string | null }): Promise<SagaScopeResolution> {
  const sagaView = rootedStore(store, input.sagaRoot);
  const bookView = rootedStore(store, input.bookRoot);
  const sagaFile = await sagaView.read(SAGA_FILE);
  if (!sagaFile) return resolveSagaScope({ saga: null, book: { uid: input.bookUid ?? null, files: await loadSagaScopeFiles(bookView) } });
  const manifest = readSagaManifest(sagaFile.content).value;
  const bookFiles = await loadSagaScopeFiles(bookView);
  const uid = input.bookUid ?? readBookSagaLink(bookFiles.get(BOOK_FILE)).value.uid ?? null;
  return resolveSagaScope({ saga: { manifest, files: await loadSagaScopeFiles(sagaView) }, book: { uid, files: bookFiles } });
}
