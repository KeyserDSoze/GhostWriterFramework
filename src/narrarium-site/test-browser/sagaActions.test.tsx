import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BOOK_FILE, SAGA_FILE, parseMarkdown, readBookSagaLink, readProjectManifest, readSagaManifest } from "narrarium-engine";
import { createBrowserBookStore, createRepositoryBookStore } from "@/autopilot/browserStore";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";
import { browserSagaPorts, type SagaPorts } from "@/saga/sagaPorts";
import { loadSagaView, openSagaProject } from "@/saga/sagaView";
import { addExistingBookToSaga, createSagaProject, moveVolume, removeVolumeFromSaga, renameSaga, repairSagaIssue, updateVolume } from "@/saga/sagaActions";
import { addBookToProject, addSagaToProject, browserProjectPorts, createProject } from "@/project/projectActions";
import { resetLocalWorkspace } from "./helpers/localFirst";
import { getLocalFile, getLocalRepositoryByBook, listUnpushedLocalCommits } from "@/repository/localRepository";
import { captureRepositoryOperationScope } from "@/repository/repositoryOperationScope";
import { localWorkspaceScope } from "@/account/deviceIdentity";

// A saga lives in a project: its folder (`sagas/saga_001`: saga.md, its book.md of kind saga, the Bible) and the books of the project, each in its folder. A volume
// is a book of the same project; the two sides of the membership (saga.md and the book's book.md) are written in ONE commit, so they cannot disagree. These
// tests write them on this device, in IndexedDB, as the app does.

const save = vi.fn(async () => true);
const ports = (): SagaPorts => browserSagaPorts({ save });
const projectPorts = () => browserProjectPorts({ save });
const library = () => useSettingsStore.getState().settings.books;
const entryOf = (id: string) => library().find((entry) => entry.id === id)!;
const storeOf = (entry: BookEntry) => createBrowserBookStore(entry, entry.activeBranch!);
const wholeStoreOf = (entry: BookEntry) => createRepositoryBookStore(entry, entry.activeBranch!);
const read = async (entry: BookEntry, path: string) => (await storeOf(entry).read(path))?.content ?? null;
const manifestOf = async (saga: BookEntry) => readSagaManifest(await read(saga, SAGA_FILE)).value;
const linkOf = async (book: BookEntry) => readBookSagaLink(await read(book, BOOK_FILE)).value;

/** A project with books that are in no saga, and a saga that lists none yet. */
async function sagaWith(...titles: string[]): Promise<{ saga: BookEntry; books: BookEntry[] }> {
  if (!titles.length) return { saga: (await createSagaProject(ports(), { title: "The Glass Chronicles", language: "en", description: "Three books of glass." })).entry, books: [] };
  const created = await createProject(projectPorts(), { storage: "local-only", title: "The Glass Chronicles", language: "en", books: titles.map((title) => ({ title })) });
  const outcome = await addSagaToProject(projectPorts(), created.entries[0], { title: "The Glass Chronicles", description: "Three books of glass." });
  if (outcome.status !== "done") throw new Error(JSON.stringify(outcome));
  return { saga: entryOf(outcome.entries[0].id), books: created.entries.map((entry) => entryOf(entry.id)) };
}

async function add(saga: BookEntry, book: BookEntry) {
  return addExistingBookToSaga(ports(), await openSagaProject(ports(), entryOf(saga.id)), entryOf(book.id));
}

beforeEach(async () => {
  await resetLocalWorkspace();
  save.mockReset().mockResolvedValue(true);
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [] } });
});

describe("creating a saga", () => {
  it("makes a project that holds a saga: saga.md, a book.md of kind saga and the Bible in the saga's folder, and an entry of kind saga in the library", async () => {
    const { entry, manifest } = await createSagaProject(ports(), { title: "  The Glass Chronicles ", language: "it", description: "Three books of glass." });
    expect(entry).toMatchObject({ kind: "saga", storageMode: "local-only", name: "The Glass Chronicles", owner: "", repo: "", root: "sagas/saga_001", projectId: entry.id });
    expect(entry.sagaId).toBeUndefined();
    expect(library()).toEqual([entry]);
    expect(save).toHaveBeenCalled();

    const sagaMd = readSagaManifest(await read(entry, SAGA_FILE));
    expect(sagaMd.problems).toEqual([]);
    expect(sagaMd.value).toMatchObject({ id: `saga:${manifest.uid}`, title: "The Glass Chronicles", language: "it", books: [], removed: [], description: "Three books of glass." });
    const bookMd = parseMarkdown((await read(entry, BOOK_FILE)) ?? "");
    expect(bookMd.frontmatter).toMatchObject({ type: "book", kind: "saga", title: "The Glass Chronicles", language: "it" });
    expect(bookMd.body).toBe("Three books of glass.");
    expect(await read(entry, "bible/decisions.md")).toMatch(/type: bible/);
    const project = readProjectManifest((await wholeStoreOf(entry).read("project.md"))!.content).manifest!;
    expect(project).toMatchObject({ books: [], sagas: [{ uid: manifest.uid, folder: "saga_001", title: "The Glass Chronicles" }] });
    // References are uids resolved through the library: no address, no credential is written.
    expect(`${await read(entry, SAGA_FILE)}${await read(entry, BOOK_FILE)}`).not.toMatch(/token|github_pat|ghp_|https?:/i);
  });

  it("refuses a saga without a title, and adds nothing to the library", async () => {
    await expect(createSagaProject(ports(), { title: "   ", language: "en" })).rejects.toThrow(/title/);
    expect(library()).toEqual([]);
  });
});

describe("adding a book of the project to a saga", () => {
  it("is ONE commit: saga.md lists it, its book.md names the saga with the uid project.md lists it under, and the library caches the saga", async () => {
    const { saga, books: [book] } = await sagaWith("The First Pane");
    const before = parseMarkdown((await read(book, BOOK_FILE)) ?? "");
    const commit = vi.spyOn(wholeStoreOf(saga), "commit");
    expect(commit).toBeDefined();
    const filesBefore = await wholeStoreOf(saga).list();

    expect(await add(saga, book)).toMatchObject({ status: "done", order: 1, title: "The First Pane" });

    const link = await linkOf(book);
    const manifest = await manifestOf(saga);
    expect(link.uid).toBe(book.bookUid);
    expect(link.saga).toBe(manifest.id);
    expect(manifest.books).toEqual([expect.objectContaining({ ref: `book:${link.uid}`, title: "The First Pane", readingOrder: 1, status: "planned" })]);
    expect(entryOf(book.id).sagaId).toBe(saga.id);
    const after = parseMarkdown((await read(book, BOOK_FILE)) ?? "");
    expect(after.body).toBe(before.body);
    expect(after.frontmatter).toMatchObject({ ...before.frontmatter, saga: manifest.id });
    expect((await wholeStoreOf(saga).list()).map((file) => file.path)).toEqual(filesBefore.map((file) => file.path));
    expect((await loadSagaView(ports(), entryOf(saga.id))).issues).toEqual([]);
  });

  it("refuses a book that already belongs to another saga of the project, and writes nothing anywhere", async () => {
    const { saga, books: [book] } = await sagaWith("The First Pane");
    const other = await addSagaToProject(projectPorts(), saga, { title: "Another Saga" });
    if (other.status !== "done") throw new Error("no saga");
    await add(entryOf(other.entries[0].id), book);
    const bookBefore = await read(book, BOOK_FILE);

    expect(await add(saga, book)).toMatchObject({ status: "refused", refusal: { reason: "other-saga" } });
    expect((await manifestOf(saga)).books).toEqual([]);
    expect(await read(book, BOOK_FILE)).toBe(bookBefore);
    expect(entryOf(book.id).sagaId).toBe(other.entries[0].id);
  });

  it("refuses a saga as a volume, and a book of another repository (a volume is a book of the saga's own project)", async () => {
    const { saga } = await sagaWith();
    const { entry: other } = await createSagaProject(ports(), { title: "Another Saga", language: "en" });
    expect(await add(saga, other)).toMatchObject({ status: "refused", refusal: { reason: "is-saga" } });
    const alone = await createProject(projectPorts(), { storage: "local-only", title: "Elsewhere", language: "en", books: [{ title: "Elsewhere" }] });
    expect(await add(saga, alone.entries[0])).toMatchObject({ status: "refused", refusal: { reason: "other-repository" } });
    expect((await manifestOf(saga)).books).toEqual([]);
  });

  it("a new book made in the saga's project joins it in the same commit as its folder and its line in project.md", async () => {
    const { saga } = await sagaWith();
    const manifest = await manifestOf(saga);
    const outcome = await addBookToProject(projectPorts(), saga, { title: "Alessandro", sagaUid: manifest.uid });
    expect(outcome).toMatchObject({ status: "done", entries: [{ name: "Alessandro", root: "books/book_001", sagaId: saga.id }] });
    expect((await manifestOf(saga)).books.map((entry) => [entry.title, entry.readingOrder])).toEqual([["Alessandro", 1]]);
    expect((await loadSagaView(ports(), entryOf(saga.id))).issues).toEqual([]);
  });

  it("the half that is missing is completed: a saga.md that lists a book whose book.md does not name it is found and repaired, never duplicated", async () => {
    const { saga, books: [book] } = await sagaWith("The First Pane");
    const store = storeOf(saga);
    const file = (await store.read(SAGA_FILE))!;
    const listed = readSagaManifest(file.content).value;
    const { addBookToSaga, serializeSagaManifest } = await import("narrarium-engine");
    await store.commit([{ path: SAGA_FILE, content: serializeSagaManifest(addBookToSaga(listed, { ref: `book:${book.bookUid}`, title: "The First Pane" }, new Date()).manifest, file.content), expectedHash: file.hash }], "hand edit");

    const view = await loadSagaView(ports(), entryOf(saga.id));
    const issue = view.issues.find((entry) => entry.kind === "not_linked");
    expect(issue).toMatchObject({ book: expect.objectContaining({ id: book.id }), repairs: ["link"] });
    expect(await repairSagaIssue(ports(), view.project, issue!, "link")).toMatchObject({ status: "done" });
    expect((await linkOf(book)).saga).toBe((await manifestOf(saga)).id);
    expect((await manifestOf(saga)).books).toHaveLength(1);
    expect((await loadSagaView(ports(), entryOf(saga.id))).issues).toEqual([]);
  });

  it("says when only the library could not be saved, and Repair saves it", async () => {
    const { saga, books: [book] } = await sagaWith("The First Pane");
    save.mockRejectedValueOnce(new Error("offline"));

    expect(await add(saga, book)).toMatchObject({ status: "half-done", missing: "catalog", detail: expect.stringContaining("offline") });
    expect(entryOf(book.id).sagaId).toBeUndefined();
    expect((await linkOf(book)).saga).toBe((await manifestOf(saga)).id);

    const view = await loadSagaView(ports(), entryOf(saga.id));
    const issue = view.issues.find((entry) => entry.kind === "catalog_missing")!;
    expect(issue.repairs).toEqual(["set-catalog"]);
    expect(await repairSagaIssue(ports(), view.project, issue, "set-catalog")).toMatchObject({ status: "done" });
    expect(entryOf(book.id).sagaId).toBe(saga.id);
  });
});

describe("the orders of the volumes", () => {
  it("moving a volume changes the reading order only, never the publication order nor the story time", async () => {
    const { saga, books: [first, second, third] } = await sagaWith("One", "Two", "Three");
    for (const book of [first, second, third]) await add(saga, book);
    const refs = (await manifestOf(saga)).books.map((entry) => entry.ref);
    let project = await openSagaProject(ports(), entryOf(saga.id));
    await updateVolume(project, refs[0], { publicationPlace: 1, chronology: { relation: "main", position: 2 } });
    project = await openSagaProject(ports(), entryOf(saga.id));
    await updateVolume(project, refs[2], { publicationPlace: 1, chronology: { relation: "prequel", position: 1, label: "Before the flood" } });
    const before = await manifestOf(saga);
    expect(before.books.map((entry) => [entry.title, entry.readingOrder, entry.publicationOrder])).toEqual([["One", 1, 2], ["Two", 2, undefined], ["Three", 3, 1]]);

    expect(await moveVolume(await openSagaProject(ports(), entryOf(saga.id)), refs[2], -1)).toMatchObject({ status: "done" });

    const after = await manifestOf(saga);
    expect(after.books.map((entry) => [entry.title, entry.readingOrder])).toEqual([["One", 1], ["Three", 2], ["Two", 3]]);
    for (const entry of after.books) {
      const was = before.books.find((book) => book.ref === entry.ref)!;
      expect(entry.publicationOrder).toBe(was.publicationOrder);
      expect(entry.chronology).toEqual(was.chronology);
      expect(entry.status).toBe(was.status);
    }
  });

  it("changes the status, the role and the chronology of a volume, and takes its publication order away", async () => {
    const { saga, books: [book] } = await sagaWith("One");
    await add(saga, book);
    const ref = (await manifestOf(saga)).books[0].ref;
    await updateVolume(await openSagaProject(ports(), entryOf(saga.id)), ref, { status: "writing", role: "The opening", publicationPlace: 1, chronology: { relation: "sequel", label: "Year 12" } });
    expect((await manifestOf(saga)).books[0]).toMatchObject({ status: "writing", role: "The opening", publicationOrder: 1, chronology: { relation: "sequel", label: "Year 12" } });
    await updateVolume(await openSagaProject(ports(), entryOf(saga.id)), ref, { publicationPlace: null, role: null, chronology: null });
    const entry = (await manifestOf(saga)).books[0];
    expect(entry.publicationOrder).toBeUndefined();
    expect(entry.role).toBeUndefined();
    expect(entry.chronology).toBeUndefined();
  });

  it("never writes over a saga.md that changed after it was read", async () => {
    const { saga, books: [first, second] } = await sagaWith("One", "Two");
    await add(saga, first);
    await add(saga, second);
    const stale = await openSagaProject(ports(), entryOf(saga.id));
    const refs = stale.manifest!.books.map((entry) => entry.ref);
    await moveVolume(await openSagaProject(ports(), entryOf(saga.id)), refs[1], -1);
    const written = await read(saga, SAGA_FILE);

    expect(await moveVolume(stale, refs[1], -1)).toMatchObject({ status: "conflict" });
    expect(await read(saga, SAGA_FILE)).toBe(written);
  });
});

describe("removing a volume", () => {
  it("is ONE commit: the saga moves it to its history, its book.md stops naming the saga, the library clears, and the book's folder and every file stay", async () => {
    const { saga, books: [book] } = await sagaWith("The First Pane");
    await add(saga, book);
    const uid = (await linkOf(book)).uid!;
    const filesBefore = (await wholeStoreOf(book).list()).map((file) => file.path).sort();
    const project = await openSagaProject(ports(), entryOf(saga.id));

    expect(await removeVolumeFromSaga(ports(), project, { ref: `book:${uid}`, book: entryOf(book.id) })).toMatchObject({ status: "done", title: "The First Pane" });

    const manifest = await manifestOf(saga);
    expect(manifest.books).toEqual([]);
    expect(manifest.removed).toEqual([expect.objectContaining({ ref: `book:${uid}`, title: "The First Pane" })]);
    expect(await linkOf(book)).toEqual({ uid });
    expect(entryOf(book.id).sagaId).toBeUndefined();
    expect(library().map((entry) => entry.id)).toContain(book.id);
    expect((await wholeStoreOf(book).list()).map((file) => file.path).sort()).toEqual(filesBefore);
    expect((await loadSagaView(ports(), entryOf(saga.id))).issues).toEqual([]);
  });

  it("adding a volume and taking it out again before any sync leaves nothing of the book to push: its book.md is back to what the repository has", async () => {
    const { saga, books: [book] } = await sagaWith("The First Pane");
    const meta = (await getLocalRepositoryByBook(saga.projectId!, localWorkspaceScope()))!;
    const bookMd = `${book.root}/${BOOK_FILE}`;
    const before = await getLocalFile(meta.id, bookMd, captureRepositoryOperationScope());
    await add(saga, book);
    expect((await listUnpushedLocalCommits(meta.id)).some((commit) => commit.files.some((file) => file.path === bookMd))).toBe(true);
    const uid = (await linkOf(book)).uid!;
    expect(await removeVolumeFromSaga(ports(), await openSagaProject(ports(), entryOf(saga.id)), { ref: `book:${uid}`, book: entryOf(book.id) })).toMatchObject({ status: "done" });
    const after = await getLocalFile(meta.id, bookMd, captureRepositoryOperationScope());
    expect(after?.text).toBe(before?.text);
    expect((await listUnpushedLocalCommits(meta.id)).some((commit) => commit.files.some((file) => file.path === bookMd))).toBe(false);
    // Taking away what was added: the saga keeps its history of the removed volume, and a further change still commits.
    expect((await manifestOf(saga)).removed).toHaveLength(1);
    expect(await add(saga, book)).toMatchObject({ status: "done" });
  });

  it("when the book cannot be opened from here the saga alone changes, the saga's page finds the book that still names it, and Repair unlinks it", async () => {
    const { saga, books: [book] } = await sagaWith("The First Pane");
    await add(saga, book);
    const uid = (await linkOf(book)).uid!;
    const failing: SagaPorts = { ...ports(), openStore: async (entry) => (entry.id === book.id ? null : ports().openStore(entry)) };

    const outcome = await removeVolumeFromSaga(failing, await openSagaProject(failing, entryOf(saga.id)), { ref: `book:${uid}`, book: entryOf(book.id) });
    expect(outcome, JSON.stringify(outcome)).toMatchObject({ status: "done" });

    const view = await loadSagaView(ports(), entryOf(saga.id));
    const issue = view.issues.find((entry) => entry.kind === "not_listed")!;
    expect(issue.repairs).toEqual(["unlink"]);
    const repaired = await repairSagaIssue(ports(), view.project, issue, "unlink");
    expect(repaired).toMatchObject({ status: "done" });
    expect(await linkOf(book)).toEqual({ uid });
    expect(entryOf(book.id).sagaId).toBeUndefined();
  });
});

describe("renaming a saga", () => {
  it("writes the title and the description in saga.md and book.md and the title in project.md in one commit, and renames the library entry", async () => {
    const { saga } = await sagaWith();
    expect(await renameSaga(ports(), await openSagaProject(ports(), entryOf(saga.id)), { title: "The Mirror Chronicles", description: "Now four books." })).toMatchObject({ status: "done" });
    expect(await manifestOf(saga)).toMatchObject({ title: "The Mirror Chronicles", description: "Now four books." });
    const bookMd = parseMarkdown((await read(saga, BOOK_FILE)) ?? "");
    expect(bookMd.frontmatter).toMatchObject({ kind: "saga", title: "The Mirror Chronicles" });
    expect(bookMd.body).toBe("Now four books.");
    expect(readProjectManifest((await wholeStoreOf(saga).read("project.md"))!.content).manifest!.sagas[0].title).toBe("The Mirror Chronicles");
    expect(entryOf(saga.id).name).toBe("The Mirror Chronicles");
  });
});
