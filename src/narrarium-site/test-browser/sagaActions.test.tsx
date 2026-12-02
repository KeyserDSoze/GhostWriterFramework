import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BOOK_FILE, SAGA_FILE, parseMarkdown, readBookSagaLink, readSagaManifest, type BookStore } from "narrarium-engine";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";
import { browserSagaPorts, type SagaPorts } from "@/saga/sagaPorts";
import { loadSagaView, openSagaProject } from "@/saga/sagaView";
import { addExistingBookToSaga, createSagaProject, moveVolume, removeVolumeFromSaga, renameSaga, repairSagaIssue, updateVolume } from "@/saga/sagaActions";
import { createLocalOnlyBook, resetLocalWorkspace } from "./helpers/localFirst";

// A saga is a project stored like a book (its own working copy), whose saga.md lists its volumes; each volume is a book whose book.md names the saga. The two
// sides live in two repositories: these tests write them on this device, in IndexedDB, as the app does.

const save = vi.fn(async () => true);
const ports = (): SagaPorts => browserSagaPorts({ save });
const library = () => useSettingsStore.getState().settings.books;
const entryOf = (id: string) => library().find((entry) => entry.id === id)!;
const storeOf = (entry: BookEntry) => createBrowserBookStore(entry, entry.activeBranch!);
const read = async (entry: BookEntry, path: string) => (await storeOf(entry).read(path))?.content ?? null;
const manifestOf = async (saga: BookEntry) => readSagaManifest(await read(saga, SAGA_FILE)).value;
const linkOf = async (book: BookEntry) => readBookSagaLink(await read(book, BOOK_FILE)).value;

async function sagaWith(...titles: string[]): Promise<{ saga: BookEntry; books: BookEntry[] }> {
  const { entry: saga } = await createSagaProject(ports(), { title: "The Glass Chronicles", language: "en", description: "Three books of glass." });
  const books: BookEntry[] = [];
  for (const title of titles) books.push((await createLocalOnlyBook(title)).book);
  useSettingsStore.setState((state) => ({ settings: { ...state.settings, books: [...state.settings.books, ...books] } }));
  return { saga, books };
}

async function add(saga: BookEntry, book: BookEntry) {
  return addExistingBookToSaga(ports(), await openSagaProject(ports(), entryOf(saga.id)), entryOf(book.id));
}

/** The ports with the working copy of one book refusing the commit that links it to a saga: the second half of the link fails. */
function linkFails(base: SagaPorts, bookId: string): SagaPorts {
  return {
    ...base,
    async openStore(entry) {
      const store = await base.openStore(entry);
      if (!store || entry.id !== bookId) return store;
      const failing: BookStore = {
        ...store,
        async commit(changes, message) {
          if (changes.some((change) => change.path === BOOK_FILE && change.content !== null && readBookSagaLink(change.content).value.saga)) throw new Error("the disk is full");
          return store.commit(changes, message);
        },
      };
      return failing;
    },
  };
}

beforeEach(async () => {
  await resetLocalWorkspace();
  save.mockReset().mockResolvedValue(true);
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [] } });
});

describe("creating a saga", () => {
  it("writes saga.md, a book.md of kind saga and the Bible in a repository of its own, and adds an entry of kind saga to the library", async () => {
    const { entry, manifest } = await createSagaProject(ports(), { title: "  The Glass Chronicles ", language: "it", description: "Three books of glass." });
    expect(entry).toMatchObject({ kind: "saga", storageMode: "local-only", name: "The Glass Chronicles", owner: "", repo: "" });
    expect(entry.sagaId).toBeUndefined();
    expect(library()).toEqual([entry]);
    expect(save).toHaveBeenCalled();

    const sagaMd = readSagaManifest(await read(entry, SAGA_FILE));
    expect(sagaMd.problems).toEqual([]);
    expect(sagaMd.value).toMatchObject({ id: `saga:${manifest.uid}`, title: "The Glass Chronicles", language: "it", books: [], removed: [], description: "Three books of glass." });
    const bookMd = parseMarkdown((await read(entry, BOOK_FILE)) ?? "");
    expect(bookMd.frontmatter).toMatchObject({ type: "book", kind: "saga", title: "The Glass Chronicles", language: "it" });
    expect(bookMd.frontmatter.uid).toBeUndefined();
    expect(bookMd.body).toBe("Three books of glass.");
    expect(await read(entry, "bible/decisions.md")).toMatch(/type: bible/);
    // References are uids resolved through the library: no address, no credential is written.
    expect(`${await read(entry, SAGA_FILE)}${await read(entry, BOOK_FILE)}`).not.toMatch(/token|github_pat|ghp_|https?:/i);
  });

  it("refuses a saga without a title, and adds nothing to the library", async () => {
    await expect(createSagaProject(ports(), { title: "   ", language: "en" })).rejects.toThrow(/title/);
    expect(library()).toEqual([]);
  });
});

describe("adding an existing book to a saga", () => {
  it("lists it in saga.md, writes the saga and a new uid in its book.md, and caches the saga in the library", async () => {
    const { saga, books: [book] } = await sagaWith("The First Pane");
    const before = parseMarkdown((await read(book, BOOK_FILE)) ?? "");
    expect(before.frontmatter.uid).toBeUndefined();

    expect(await add(saga, book)).toMatchObject({ status: "done", order: 1, title: "The First Pane" });

    const link = await linkOf(book);
    const manifest = await manifestOf(saga);
    expect(link.uid).toMatch(/^bk-/);
    expect(link.saga).toBe(manifest.id);
    expect(manifest.books).toEqual([expect.objectContaining({ ref: `book:${link.uid}`, title: "The First Pane", readingOrder: 1, status: "planned" })]);
    expect(entryOf(book.id).sagaId).toBe(saga.id);
    // Everything else of the book is as it was.
    const after = parseMarkdown((await read(book, BOOK_FILE)) ?? "");
    expect(after.body).toBe(before.body);
    expect(after.frontmatter).toMatchObject({ ...before.frontmatter, uid: link.uid, saga: manifest.id });
  });

  it("keeps the uid a book already has", async () => {
    const { saga, books: [book] } = await sagaWith("The First Pane");
    const store = storeOf(book);
    const file = (await store.read(BOOK_FILE))!;
    await store.commit([{ path: BOOK_FILE, content: file.content.replace("type: book", "type: book\nuid: bk-k3v9q2a7m1x0"), expectedHash: file.hash }], "uid");
    await add(saga, book);
    expect((await linkOf(book)).uid).toBe("bk-k3v9q2a7m1x0");
    expect((await manifestOf(saga)).books[0].ref).toBe("book:bk-k3v9q2a7m1x0");
  });

  it("refuses a book that already belongs to another saga, and writes nothing anywhere", async () => {
    const { saga, books: [book] } = await sagaWith("The First Pane");
    const { entry: other } = await createSagaProject(ports(), { title: "Another Saga", language: "en" });
    await add(other, book);
    const bookBefore = await read(book, BOOK_FILE);

    const outcome = await add(saga, book);

    expect(outcome).toMatchObject({ status: "refused", refusal: { reason: "other-saga", saga: "Another Saga" } });
    expect((await manifestOf(saga)).books).toEqual([]);
    expect(await read(book, BOOK_FILE)).toBe(bookBefore);
    expect(entryOf(book.id).sagaId).toBe(other.id);
  });

  it("refuses a saga as a volume", async () => {
    const { saga } = await sagaWith();
    const { entry: other } = await createSagaProject(ports(), { title: "Another Saga", language: "en" });
    expect(await add(saga, other)).toMatchObject({ status: "refused", refusal: { reason: "is-saga" } });
  });

  it("says exactly what is half-done when the book cannot be written, the saga's page finds it, and Repair completes it", async () => {
    const { saga, books: [book] } = await sagaWith("The First Pane");
    const failing = linkFails(ports(), book.id);

    const outcome = await addExistingBookToSaga(failing, await openSagaProject(failing, entryOf(saga.id)), entryOf(book.id));

    expect(outcome).toMatchObject({ status: "half-done", missing: "book", detail: expect.stringContaining("the disk is full"), title: "The First Pane", order: 1 });
    const uid = (await linkOf(book)).uid!;
    expect(uid).toMatch(/^bk-/);
    expect((await linkOf(book)).saga).toBeUndefined();
    expect((await manifestOf(saga)).books.map((entry) => entry.ref)).toEqual([`book:${uid}`]);
    expect(entryOf(book.id).sagaId).toBeUndefined();

    const view = await loadSagaView(ports(), entryOf(saga.id));
    const issue = view.issues.find((entry) => entry.kind === "not_linked");
    expect(issue).toMatchObject({ book: expect.objectContaining({ id: book.id }), repairs: ["link"] });
    expect(view.volumes[0]).toMatchObject({ uid, book: expect.objectContaining({ id: book.id }) });

    expect(await repairSagaIssue(ports(), view.project, issue!, "link")).toMatchObject({ status: "done" });
    expect((await linkOf(book)).saga).toBe((await manifestOf(saga)).id);
    expect(entryOf(book.id).sagaId).toBe(saga.id);
    expect((await loadSagaView(ports(), entryOf(saga.id))).issues).toEqual([]);
  });

  it("says when only the library could not be saved, and Repair saves it", async () => {
    const { saga, books: [book] } = await sagaWith("The First Pane");
    save.mockRejectedValueOnce(new Error("offline"));

    expect(await add(saga, book)).toMatchObject({ status: "half-done", missing: "catalog", detail: expect.stringContaining("offline") });
    expect(entryOf(book.id).sagaId).toBeUndefined();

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
  it("moves it to the saga's history, unlinks its book.md, clears the library, and keeps the book's repository and every file", async () => {
    const { saga, books: [book] } = await sagaWith("The First Pane");
    await add(saga, book);
    const uid = (await linkOf(book)).uid!;
    const filesBefore = (await storeOf(book).list()).map((file) => file.path).sort();
    const project = await openSagaProject(ports(), entryOf(saga.id));

    expect(await removeVolumeFromSaga(ports(), project, { ref: `book:${uid}`, book: entryOf(book.id) })).toMatchObject({ status: "done", title: "The First Pane" });

    const manifest = await manifestOf(saga);
    expect(manifest.books).toEqual([]);
    expect(manifest.removed).toEqual([expect.objectContaining({ ref: `book:${uid}`, title: "The First Pane" })]);
    expect(await linkOf(book)).toEqual({ uid });
    expect(entryOf(book.id).sagaId).toBeUndefined();
    expect(library().map((entry) => entry.id)).toContain(book.id);
    expect((await storeOf(book).list()).map((file) => file.path).sort()).toEqual(filesBefore);
  });

  it("when the book cannot be unlinked, the saga's page finds it and Repair finishes the removal", async () => {
    const { saga, books: [book] } = await sagaWith("The First Pane");
    await add(saga, book);
    const uid = (await linkOf(book)).uid!;
    const failing: SagaPorts = { ...ports(), openStore: async (entry) => (entry.id === book.id ? null : ports().openStore(entry)) };

    expect(await removeVolumeFromSaga(failing, await openSagaProject(failing, entryOf(saga.id)), { ref: `book:${uid}`, book: entryOf(book.id) })).toMatchObject({ status: "half-done", missing: "book", notHere: true });

    const view = await loadSagaView(ports(), entryOf(saga.id));
    const issue = view.issues.find((entry) => entry.kind === "not_listed")!;
    expect(issue.repairs).toEqual(["unlink"]);
    expect(await repairSagaIssue(ports(), view.project, issue, "unlink")).toMatchObject({ status: "done" });
    expect(await linkOf(book)).toEqual({ uid });
    expect(entryOf(book.id).sagaId).toBeUndefined();
  });
});

describe("renaming a saga", () => {
  it("writes the title and the description in saga.md and book.md in one commit, and renames the library entry", async () => {
    const { saga } = await sagaWith();
    expect(await renameSaga(ports(), await openSagaProject(ports(), entryOf(saga.id)), { title: "The Mirror Chronicles", description: "Now four books." })).toMatchObject({ status: "done" });
    expect(await manifestOf(saga)).toMatchObject({ title: "The Mirror Chronicles", description: "Now four books." });
    const bookMd = parseMarkdown((await read(saga, BOOK_FILE)) ?? "");
    expect(bookMd.frontmatter).toMatchObject({ kind: "saga", title: "The Mirror Chronicles" });
    expect(bookMd.body).toBe("Now four books.");
    expect(entryOf(saga.id).name).toBe("The Mirror Chronicles");
  });
});
