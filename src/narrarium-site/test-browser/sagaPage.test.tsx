import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BOOK_FILE, SAGA_FILE, addBookToSaga, newSagaManifest, readBookSagaLink, readSagaManifest, sagaManifestChanges } from "narrarium-engine";

const mocks = vi.hoisted(() => ({ save: vi.fn(async () => true), reload: vi.fn(), structure: null as unknown }));

vi.mock("@/drive/useSettings", () => ({ useSettings: () => ({ save: mocks.save }) }));
// The saga's working copy is on this device: the page reads it on the branch the structure loader opened.
vi.mock("@/hooks/useBookStructure", async () => {
  const { useSettingsStore } = await import("@/store/settingsStore");
  return { useBookStructure: (id: string) => ({ book: useSettingsStore.getState().settings.books.find((entry) => entry.id === id), structure: mocks.structure, loading: false, error: undefined, reload: mocks.reload }) };
});

import i18n from "@/i18n";
import { SagaPage } from "@/pages/SagaPage";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";
import { browserSagaPorts } from "@/saga/sagaPorts";
import { openSagaProject } from "@/saga/sagaView";
import { addExistingBookToSaga, createSagaProject, updateVolume } from "@/saga/sagaActions";
import { chooseOption, polyfillRadix } from "./helpers/radix";
import { addSagaToProject, browserProjectPorts, createProject } from "@/project/projectActions";
import { createLocalOnlyBook, resetLocalWorkspace } from "./helpers/localFirst";
import { sagaRepositoryFiles } from "@/saga/sagaModel";
import { accessibilityProblems } from "./helpers/a11y";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const ports = () => browserSagaPorts({ save: mocks.save });
const library = () => useSettingsStore.getState().settings.books;
const entryOf = (id: string) => library().find((entry) => entry.id === id)!;
const storeOf = (entry: BookEntry) => createBrowserBookStore(entry, entry.activeBranch!);
const read = async (entry: BookEntry, path: string) => (await storeOf(entry).read(path))?.content ?? null;
const manifestOf = async (saga: BookEntry) => readSagaManifest(await read(saga, SAGA_FILE)).value;
const linkOf = async (book: BookEntry) => readBookSagaLink(await read(book, BOOK_FILE)).value;

function Where() {
  return <span data-testid="where">{useLocation().pathname}{useLocation().search}</span>;
}

function open(saga: BookEntry) {
  mocks.structure = { title: saga.name, language: "en", chapters: [], loadedBranch: saga.activeBranch, defaultBranch: saga.activeBranch };
  render(
    <MemoryRouter initialEntries={[`/app/books/${saga.id}/saga`]}>
      <Routes>
        <Route path="/app/books/:bookId/saga" element={<SagaPage />} />
        <Route path="*" element={<p>Elsewhere</p>} />
      </Routes>
      <Where />
    </MemoryRouter>,
  );
}

/** A project with books that are in no saga, and a saga that lists none yet. */
async function sagaWith(...titles: string[]): Promise<{ saga: BookEntry; books: BookEntry[] }> {
  if (!titles.length) return { saga: (await createSagaProject(ports(), { title: "The Glass Chronicles", language: "en", description: "Three books of glass." })).entry, books: [] };
  const projectPorts = browserProjectPorts({ save: mocks.save });
  const created = await createProject(projectPorts, { storage: "local-only", title: "The Glass Chronicles", language: "en", books: titles.map((title) => ({ title })) });
  const outcome = await addSagaToProject(projectPorts, created.entries[0], { title: "The Glass Chronicles", description: "Three books of glass." });
  if (outcome.status !== "done") throw new Error(JSON.stringify(outcome));
  return { saga: entryOf(outcome.entries[0].id), books: created.entries.map((entry) => entryOf(entry.id)) };
}

async function add(saga: BookEntry, book: BookEntry) {
  return addExistingBookToSaga(ports(), await openSagaProject(ports(), entryOf(saga.id)), entryOf(book.id));
}

const volumes = async () => within(await screen.findByRole("list", { name: t("saga.page.volumes.title") })).getAllByRole("listitem");
const status = () => screen.getByTestId("saga-status");

beforeAll(() => polyfillRadix());

beforeEach(async () => {
  await resetLocalWorkspace();
  mocks.save.mockReset().mockResolvedValue(true);
  mocks.reload.mockReset();
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [] } });
  await i18n.changeLanguage("en");
});

afterEach(async () => {
  cleanup();
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe.each(["en", "it"] as const)("the page of a saga (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("shows its title, its description, the three orders apart, and the volumes in reading order with their details", async () => {
    const { saga, books: [first, second] } = await sagaWith("The First Pane", "The Second Pane");
    await add(saga, first);
    await add(saga, second);
    const refs = (await manifestOf(saga)).books.map((entry) => entry.ref);
    await updateVolume(await openSagaProject(ports(), entryOf(saga.id)), refs[1], { status: "writing", role: "The turn", publicationPlace: 1, chronology: { relation: "prequel", position: 0.5, label: "Before the flood" } });

    open(entryOf(saga.id));

    expect(await screen.findByRole("heading", { level: 1, name: "The Glass Chronicles" })).toBeInTheDocument();
    expect(screen.getByText("Three books of glass.")).toBeInTheDocument();
    expect(screen.getByText(t("saga.page.orders.body"))).toBeInTheDocument();
    const items = await volumes();
    expect(items).toHaveLength(2);
    expect(within(items[0]).getByRole("link", { name: "The First Pane" })).toHaveAttribute("href", `/app/books/${first.id}`);
    expect(within(items[0]).getByText(t("saga.page.volumes.place", { order: 1 }))).toBeInTheDocument();
    expect(within(items[0]).getByText(t("saga.page.volumes.notPublished"))).toBeInTheDocument();
    expect(within(items[0]).getByText(t("saga.status.planned"))).toBeInTheDocument();
    expect(within(items[1]).getByRole("link", { name: "The Second Pane" })).toHaveAttribute("href", `/app/books/${second.id}`);
    expect(within(items[1]).getByText(t("saga.page.volumes.publicationValue", { order: 1 }))).toBeInTheDocument();
    expect(within(items[1]).getByText(t("saga.status.writing"))).toBeInTheDocument();
    expect(within(items[1]).getByText("The turn")).toBeInTheDocument();
    expect(within(items[1]).getByText(new RegExp(t("saga.relation.prequel")))).toHaveTextContent("Before the flood");
    expect(within(items[0]).getByRole("button", { name: t("saga.page.volumes.moveUp", { title: "The First Pane" }) })).toBeDisabled();
    expect(within(items[1]).getByRole("button", { name: t("saga.page.volumes.moveDown", { title: "The Second Pane" }) })).toBeDisabled();
    // What a screen reader and a keyboard need of this screen: every action and field named, no dangling reference, no skipped heading (A75).
    expect(accessibilityProblems()).toEqual([]);
  });

  it("adds a book of the saga's project: the saga, the book and the library say it, in one commit", async () => {
    const { saga, books: [book, other] } = await sagaWith("The First Pane", "A Lone Novel");
    open(entryOf(saga.id));
    expect(await screen.findByText(t("saga.page.volumes.empty"))).toBeInTheDocument();

    chooseOption(screen.getByRole("combobox", { name: t("saga.page.add.label") }), "The First Pane");
    fireEvent.click(screen.getByRole("button", { name: t("saga.page.add.submit") }));

    await waitFor(() => expect(status()).toHaveTextContent(t("saga.page.result.added", { book: "The First Pane", order: 1 })));
    const link = await linkOf(book);
    expect(link.uid).toBe(book.bookUid);
    expect(link.saga).toBe((await manifestOf(saga)).id);
    expect((await manifestOf(saga)).books.map((entry) => entry.ref)).toEqual([`book:${link.uid}`]);
    expect(entryOf(book.id).sagaId).toBe(saga.id);
    expect(entryOf(other.id).sagaId).toBeUndefined();
    await waitFor(async () => expect(await volumes()).toHaveLength(1));
  });

  it("creates a new book in the saga's project right on the page: no navigation, its folder, its line in project.md and its link in one commit", async () => {
    const { saga } = await sagaWith();
    open(entryOf(saga.id));
    expect(await screen.findByText(t("saga.page.volumes.empty"))).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(t("saga.page.add.newTitle")), { target: { value: "Alessandro" } });
    fireEvent.click(screen.getByRole("button", { name: t("saga.page.add.createSubmit") }));

    await waitFor(() => expect(status()).toHaveTextContent(t("saga.page.result.bookCreated", { book: "Alessandro" })));
    const book = library().find((entry) => entry.name === "Alessandro")!;
    expect(book).toMatchObject({ root: "books/book_001", projectId: saga.projectId, sagaId: saga.id });
    expect((await manifestOf(saga)).books.map((entry) => [entry.title, entry.readingOrder])).toEqual([["Alessandro", 1]]);
    expect(await linkOf(book)).toEqual({ uid: book.bookUid, saga: (await manifestOf(saga)).id });
    expect(screen.getByTestId("where")).toHaveTextContent(`/app/books/${saga.id}/saga`);
    await waitFor(async () => expect(await volumes()).toHaveLength(1));
  });

  it("says a saga of its own repository (the old layout) takes no volumes any more, and offers no form", async () => {
    const copy = await createLocalOnlyBook("Old", sagaRepositoryFiles(newSagaManifest({ title: "Old", language: "en" })));
    const old: BookEntry = { ...copy.book, kind: "saga" };
    useSettingsStore.setState((state) => ({ settings: { ...state.settings, books: [old] } }));
    open(old);
    expect(await screen.findByText(t("saga.page.add.legacy"))).toBeInTheDocument();
    expect(screen.queryByLabelText(t("saga.page.add.newTitle"))).toBeNull();
  });

  it("moves a volume with the arrows: only the reading order changes", async () => {
    const { saga, books: [first, second] } = await sagaWith("One", "Two");
    await add(saga, first);
    await add(saga, second);
    const refs = (await manifestOf(saga)).books.map((entry) => entry.ref);
    await updateVolume(await openSagaProject(ports(), entryOf(saga.id)), refs[0], { publicationPlace: 1 });
    open(entryOf(saga.id));

    fireEvent.click(await screen.findByRole("button", { name: t("saga.page.volumes.moveDown", { title: "One" }) }));

    await waitFor(() => expect(status()).toHaveTextContent(t("saga.page.result.moved")));
    const manifest = await manifestOf(saga);
    expect(manifest.books.map((entry) => [entry.title, entry.readingOrder, entry.publicationOrder])).toEqual([["Two", 1, undefined], ["One", 2, 1]]);
    await waitFor(async () => expect(within((await volumes())[0]).getByText("Two")).toBeInTheDocument());
  });

  it("asks before removing a volume, then keeps the book and its files and moves the volume to the saga's history", async () => {
    const { saga, books: [book] } = await sagaWith("The First Pane");
    await add(saga, book);
    const uid = (await linkOf(book)).uid!;
    const files = (await storeOf(book).list()).map((file) => file.path).sort();
    open(entryOf(saga.id));

    fireEvent.click(await screen.findByRole("button", { name: t("saga.page.volumes.removeLabel", { title: "The First Pane" }) }));
    const dialog = await screen.findByRole("dialog", { name: t("saga.page.remover.title", { title: "The First Pane" }) });
    expect(within(dialog).getByText(t("saga.page.remover.body"))).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: t("saga.page.remover.confirm") }));

    await waitFor(() => expect(status()).toHaveTextContent(t("saga.page.result.removed", { book: "The First Pane" })));
    const manifest = await manifestOf(saga);
    expect(manifest.books).toEqual([]);
    expect(manifest.removed.map((entry) => entry.ref)).toEqual([`book:${uid}`]);
    expect(await linkOf(book)).toEqual({ uid });
    expect(entryOf(book.id).sagaId).toBeUndefined();
    expect((await storeOf(book).list()).map((file) => file.path).sort()).toEqual(files);
    expect(library().map((entry) => entry.id)).toContain(book.id);
  });

  it("shows a link done by half, and Repair completes it", async () => {
    const { saga, books: [book] } = await sagaWith("The First Pane");
    // The saga's side was written, the book's was not: as after a failure between the two commits.
    const sagaStore = storeOf(saga);
    const file = (await sagaStore.read(SAGA_FILE))!;
    const added = addBookToSaga(readSagaManifest(file.content).value, { ref: `book:${book.bookUid}`, title: "The First Pane" }, new Date());
    await sagaStore.commit(sagaManifestChanges(file, added.manifest), "half");
    open(entryOf(saga.id));

    const issues = await screen.findByRole("region", { name: t("saga.page.issues.title") });
    expect(within(issues).getByText(/The First Pane/)).toBeInTheDocument();
    fireEvent.click(within(issues).getByRole("button", { name: t("saga.page.issues.repair") }));

    await waitFor(() => expect(status()).toHaveTextContent(t("saga.page.result.repaired", { book: "The First Pane" })));
    expect(await linkOf(book)).toEqual({ uid: book.bookUid, saga: (await manifestOf(saga)).id });
    expect(entryOf(book.id).sagaId).toBe(saga.id);
    await waitFor(() => expect(screen.queryByRole("region", { name: t("saga.page.issues.title") })).not.toBeInTheDocument());
  });

  it("shows a volume whose book is not on this device with the title the saga keeps, and a note", async () => {
    const { saga } = await sagaWith();
    const file = (await storeOf(saga).read(SAGA_FILE))!;
    const added = addBookToSaga(readSagaManifest(file.content).value, { ref: "book:bk-elsewhere0001", title: "Written Elsewhere" }, new Date());
    await storeOf(saga).commit(sagaManifestChanges(file, added.manifest), "elsewhere");
    open(entryOf(saga.id));

    const [item] = await volumes();
    expect(within(item).getByText("Written Elsewhere")).toBeInTheDocument();
    expect(within(item).queryByRole("link")).toBeNull();
    expect(within(item).getByText(t("saga.page.volumes.notHere"))).toBeInTheDocument();
  });
});

describe("editing a saga and its volumes", () => {
  it("renames the saga in saga.md, book.md and the library", async () => {
    const { saga } = await sagaWith();
    open(entryOf(saga.id));
    fireEvent.click(await screen.findByRole("button", { name: t("saga.page.edit") }));
    fireEvent.change(screen.getByLabelText(t("saga.page.details.name")), { target: { value: "The Mirror Chronicles" } });
    fireEvent.change(screen.getByLabelText(t("saga.page.details.description")), { target: { value: "Now four books." } });
    fireEvent.click(screen.getByRole("button", { name: t("saga.page.details.save") }));

    await waitFor(() => expect(status()).toHaveTextContent(t("saga.page.result.renamed")));
    expect(await manifestOf(saga)).toMatchObject({ title: "The Mirror Chronicles", description: "Now four books." });
    expect(await read(saga, BOOK_FILE)).toMatch(/title: The Mirror Chronicles/);
    expect(entryOf(saga.id).name).toBe("The Mirror Chronicles");
    expect(await screen.findByRole("heading", { level: 1, name: "The Mirror Chronicles" })).toBeInTheDocument();
  });

  it("edits the status, the publication order and the story time of a volume in a dialog", async () => {
    const { saga, books: [book] } = await sagaWith("The First Pane");
    await add(saga, book);
    open(entryOf(saga.id));

    fireEvent.click(await screen.findByRole("button", { name: t("saga.page.volumes.editLabel", { title: "The First Pane" }) }));
    const dialog = await screen.findByRole("dialog", { name: t("saga.page.editor.title", { title: "The First Pane" }) });
    chooseOption(within(dialog).getByRole("combobox", { name: t("saga.page.editor.status") }), t("saga.status.written"));
    chooseOption(within(dialog).getByRole("combobox", { name: t("saga.page.editor.relation") }), t("saga.relation.sequel"));
    fireEvent.change(within(dialog).getByLabelText(t("saga.page.editor.publication")), { target: { value: "1" } });
    fireEvent.change(within(dialog).getByLabelText(t("saga.page.editor.position")), { target: { value: "2.5" } });
    fireEvent.change(within(dialog).getByLabelText(t("saga.page.editor.label")), { target: { value: "Year 12" } });
    fireEvent.change(within(dialog).getByLabelText(t("saga.page.editor.role")), { target: { value: "The ending" } });
    fireEvent.click(within(dialog).getByRole("button", { name: t("saga.page.editor.save") }));

    await waitFor(() => expect(status()).toHaveTextContent(t("saga.page.result.updated", { book: "The First Pane" })));
    expect((await manifestOf(saga)).books[0]).toMatchObject({ status: "written", publicationOrder: 1, role: "The ending", chronology: { relation: "sequel", position: 2.5, label: "Year 12" } });
  });

  it("refuses a publication order that is not a whole number, and writes nothing", async () => {
    const { saga, books: [book] } = await sagaWith("The First Pane");
    await add(saga, book);
    const before = await read(saga, SAGA_FILE);
    open(entryOf(saga.id));
    fireEvent.click(await screen.findByRole("button", { name: t("saga.page.volumes.editLabel", { title: "The First Pane" }) }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(t("saga.page.editor.publication")), { target: { value: "1.5" } });
    fireEvent.click(within(dialog).getByRole("button", { name: t("saga.page.editor.save") }));
    expect(await within(dialog).findByText(t("saga.page.editor.invalidPublication"))).toBeInTheDocument();
    expect(await read(saga, SAGA_FILE)).toBe(before);
  });
});

describe("a project that is not a saga", () => {
  it("says so, and leads to the saga the book belongs to", async () => {
    const { saga, books: [book] } = await sagaWith("The First Pane");
    await add(saga, book);
    open(entryOf(book.id));
    expect(await screen.findByText(t("saga.page.notSaga"))).toBeInTheDocument();
    expect(screen.getByRole("link", { name: t("saga.page.openItsSaga", { saga: "The Glass Chronicles" }) })).toHaveAttribute("href", `/app/books/${saga.id}/saga`);
  });
});
