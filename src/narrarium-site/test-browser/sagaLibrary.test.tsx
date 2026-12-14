import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BOOK_FILE, SAGA_FILE, parseMarkdown, readBookSagaLink, readSagaManifest } from "narrarium-engine";

const mocks = vi.hoisted(() => ({ save: vi.fn(async () => true), structure: null as unknown }));

vi.mock("@/drive/useSettings", () => ({ useSettings: () => ({ save: mocks.save }) }));
vi.mock("@/hooks/useBookStructure", async () => {
  const { useSettingsStore } = await import("@/store/settingsStore");
  return { useBookStructure: (id: string) => ({ book: useSettingsStore.getState().settings.books.find((entry) => entry.id === id), structure: mocks.structure, loading: false, error: undefined, reload: vi.fn() }) };
});
vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: "main", ready: true, ensuring: false, error: null }) }));
vi.mock("@/autopilot/usePlanningReadiness", () => ({ usePlanningReadiness: () => ({ readyForWriting: true, stage: "ready", populatedEntries: 1, expectedEntries: 1 }) }));

import i18n from "@/i18n";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { BooksPage } from "@/pages/BooksPage";
import { AddBookPage } from "@/pages/AddBookPage";
import { BookDashboardPage } from "@/pages/BookDashboardPage";
import { SagaVolumeBadge } from "@/components/saga/SagaVolumeBadge";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";
import { browserSagaPorts } from "@/saga/sagaPorts";
import { openSagaProject } from "@/saga/sagaView";
import { addExistingBookToSaga, createSagaProject } from "@/saga/sagaActions";
import { addSagaToProject, browserProjectPorts, createProject } from "@/project/projectActions";
import { newSagaManifest, addBookToSaga } from "narrarium-engine";
import { sagaRepositoryFiles } from "@/saga/sagaModel";
import { blockNetwork, createLocalOnlyBook, resetLocalWorkspace } from "./helpers/localFirst";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const ports = () => browserSagaPorts({ save: mocks.save });
const library = () => useSettingsStore.getState().settings.books;
const entryOf = (id: string) => library().find((entry) => entry.id === id)!;
const read = async (entry: BookEntry, path: string) => (await createBrowserBookStore(entry, entry.activeBranch!).read(path))?.content ?? null;
// The card of a book: the link to it that holds its title (the card of a saga links to its volumes too).
const cardOf = (book: BookEntry) => [...document.querySelectorAll<HTMLElement>(`a[href="/app/books/${book.id}"]`)].find((link) => link.querySelector("h3")) ?? null;

function Where() {
  const location = useLocation();
  return <span data-testid="where">{location.pathname}{location.search}</span>;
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

function addPage(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/app/books/add" element={<AddBookPage />} />
        <Route path="/app/books/:bookId/saga" element={<p>The saga page</p>} />
        <Route path="/app/books/:bookId" element={<p>The book page</p>} />
        <Route path="/app/projects/:projectId" element={<p>The project page</p>} />
      </Routes>
      <Where />
    </MemoryRouter>,
  );
}

beforeAll(async () => {
  await loadAutopilotTranslations();
});

beforeEach(async () => {
  await resetLocalWorkspace();
  mocks.save.mockReset().mockResolvedValue(true);
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [] } });
  await i18n.changeLanguage("en");
});

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe.each(["en", "it"] as const)("the library with sagas (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("has a button for a new book and one for a new saga", () => {
    render(<MemoryRouter><BooksPage /></MemoryRouter>);
    expect(screen.getByRole("link", { name: t("saga.library.newBook") })).toHaveAttribute("href", "/app/books/add");
    expect(screen.getByRole("link", { name: t("saga.library.newSaga") })).toHaveAttribute("href", "/app/books/add?kind=saga");
  });

  it("groups a project with a saga as ONE card that lists its saga and its books, and shows a project of a single book as the book", async () => {
    const { saga, books: [first, second] } = await sagaWith("One", "Two");
    await add(saga, second);
    await add(saga, first);
    const lone = await createProject(browserProjectPorts({ save: mocks.save }), { storage: "local-only", title: "A Lone Novel", language: "en", books: [{ title: "A Lone Novel" }] });
    render(<MemoryRouter><BooksPage /></MemoryRouter>);

    const project = await screen.findByRole("link", { name: t("project.library.open", { project: "The Glass Chronicles" }) });
    expect(project).toHaveAttribute("href", `/app/projects/${saga.projectId}`);
    const books = await screen.findByRole("list", { name: t("project.library.booksOf", { project: "The Glass Chronicles" }) });
    expect(within(books).getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")])).toEqual([["One", `/app/books/${first.id}`], ["Two", `/app/books/${second.id}`]]);
    const sagas = screen.getByRole("list", { name: t("project.library.sagasOf", { project: "The Glass Chronicles" }) });
    expect(within(sagas).getByRole("link")).toHaveAttribute("href", `/app/books/${saga.id}/saga`);
    expect(screen.getByRole("link", { name: t("project.library.addBookLabel", { project: "The Glass Chronicles" }) })).toHaveAttribute("href", `/app/books/add?project=${saga.projectId}`);
    expect(screen.getByRole("heading", { name: t("project.library.projects") })).toBeInTheDocument();
    // The project of a single book has no level of its own: it is the book, as before.
    expect(screen.queryByRole("link", { name: t("project.library.open", { project: "A Lone Novel" }) })).toBeNull();
    expect(within(cardOf(lone.entries[0])).getByText("A Lone Novel")).toBeInTheDocument();
    // Neither the saga nor the books of a project are cards of books.
    expect(cardOf(saga)).toBeNull();
    expect(cardOf(first)).toBeNull();
  });

  it("still shows a saga of the old layout (a repository of its own) with its volumes in reading order, read only", async () => {
    const manifest = addBookToSaga(addBookToSaga(newSagaManifest({ title: "Old Saga", language: "en" }), { ref: "book:bk-111111111111", title: "Two" }, new Date()).manifest, { ref: "book:bk-222222222222", title: "One", readingOrder: 2 }, new Date()).manifest;
    const sagaCopy = await createLocalOnlyBook("Old Saga", sagaRepositoryFiles(manifest));
    const saga: BookEntry = { ...sagaCopy.book, kind: "saga" };
    const withUid = async (title: string, uid: string) => (await createLocalOnlyBook(title, [{ path: BOOK_FILE, content: `---\ntype: book\nid: book\ntitle: ${title}\nuid: ${uid}\nsaga: ${manifest.id}\n---\n` }])).book;
    const two = { ...(await withUid("Two", "bk-111111111111")), sagaId: saga.id };
    const one = { ...(await withUid("One", "bk-222222222222")), sagaId: saga.id };
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [saga, two, one] } });
    render(<MemoryRouter><BooksPage /></MemoryRouter>);

    expect(await screen.findByRole("link", { name: "Old Saga" })).toHaveAttribute("href", `/app/books/${saga.id}/saga`);
    const list = await screen.findByRole("list", { name: t("saga.library.volumes", { saga: "Old Saga" }) });
    await waitFor(() => expect(within(list).getAllByRole("link").map((link) => link.textContent)).toEqual(["Two", "One"]));
  });

  it("keeps a library without sagas as it was: the cards of the books, no sections, no saga", async () => {
    const network = blockNetwork();
    const { book } = await createLocalOnlyBook("A Lone Novel");
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [book] } });
    render(<MemoryRouter><BooksPage /></MemoryRouter>);
    expect(within(cardOf(book)).getByText("A Lone Novel")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: t("saga.library.sagas") })).toBeNull();
    expect(screen.queryByRole("heading", { name: t("saga.library.books") })).toBeNull();
    expect(screen.queryByText(new RegExp(t("saga.kind")))).toBeNull();
    expect(network.requests).toEqual([]);
  });

  it("creates a saga from the page that adds a book, kept on this device, and opens it", async () => {
    addPage("/app/books/add?kind=saga");
    expect(screen.getByRole("heading", { level: 1, name: t("saga.create.title") })).toBeInTheDocument();
    expect(screen.getByText(t("saga.create.storage"))).toBeInTheDocument();
    const submit = screen.getByRole("button", { name: t("saga.create.submit") });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText(t("saga.create.name")), { target: { value: "The Glass Chronicles" } });
    fireEvent.change(screen.getByLabelText(t("saga.create.description")), { target: { value: "Three books of glass." } });
    fireEvent.click(submit);

    await waitFor(() => expect(screen.getByTestId("where").textContent).toMatch(/^\/app\/books\/[0-9a-f-]{36}\/saga$/));
    const saga = library().find((entry) => entry.kind === "saga")!;
    expect(saga).toMatchObject({ name: "The Glass Chronicles", storageMode: "local-only", root: "sagas/saga_001", projectId: saga.id });
    expect(screen.getByTestId("where")).toHaveTextContent(`/app/books/${saga.id}/saga`);
    expect(readSagaManifest(await read(saga, SAGA_FILE)).value).toMatchObject({ title: "The Glass Chronicles", language, description: "Three books of glass." });
    expect(parseMarkdown((await read(saga, BOOK_FILE)) ?? "").frontmatter).toMatchObject({ type: "book", kind: "saga", title: "The Glass Chronicles" });
  });

  it("adds a new book to the saga's project from the page that adds a book: its folder, its line in project.md and its link to the saga, in one commit", async () => {
    const { saga } = await sagaWith();
    addPage(`/app/books/add?project=${saga.projectId}&saga=${saga.id}`);
    expect(screen.getByRole("radio", { name: t("project.add.destination.existing") })).toBeChecked();
    fireEvent.change(screen.getByPlaceholderText(t("addBook.bookTitlePlaceholder")), { target: { value: "The Third Pane" } });
    fireEvent.click(screen.getByRole("button", { name: t("project.add.submit") }));

    expect(await screen.findByText(t("project.add.added", { book: "The Third Pane", project: "The Glass Chronicles" }))).toBeInTheDocument();
    const book = library().find((entry) => entry.name === "The Third Pane")!;
    expect(book).toMatchObject({ root: "books/book_001", projectId: saga.projectId, sagaId: saga.id });
    expect(screen.getByRole("link", { name: t("project.add.openBook") })).toHaveAttribute("href", `/app/books/${book.id}`);
    const link = readBookSagaLink(await read(book, BOOK_FILE)).value;
    const manifest = readSagaManifest(await read(saga, SAGA_FILE)).value;
    expect(link.saga).toBe(manifest.id);
    expect(manifest.books).toEqual([expect.objectContaining({ ref: `book:${link.uid}`, title: "The Third Pane", readingOrder: 1 })]);
  });

  it("says it when the project's working copy is not on this device, and writes nothing", async () => {
    // The project is in the library (it travels with the account), and its working copy is on another device.
    const entries: BookEntry[] = [
      { id: "saga-elsewhere", kind: "saga", projectId: "saga-elsewhere", root: "sagas/saga_001", storageMode: "local-only", localRepositoryId: "gone", owner: "", repo: "", name: "Kept Elsewhere", tokenIndex: null, addedAt: "2026-01-01T00:00:00.000Z" },
    ];
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: entries } });
    addPage("/app/books/add?project=saga-elsewhere");
    fireEvent.change(screen.getByPlaceholderText(t("addBook.bookTitlePlaceholder")), { target: { value: "The Third Pane" } });
    fireEvent.click(screen.getByRole("button", { name: t("project.add.submit") }));

    expect(await screen.findByText(t("project.add.notHere"))).toBeInTheDocument();
    expect(library()).toHaveLength(1);
  });

  it("says, on the dashboard of a volume, which volume of which saga it is", async () => {
    const { saga, books: [first, second] } = await sagaWith("One", "Two");
    await add(saga, first);
    await add(saga, second);
    render(<MemoryRouter><SagaVolumeBadge book={entryOf(second.id)} /></MemoryRouter>);
    expect(await screen.findByRole("link", { name: t("saga.dashboard.volumeOf", { order: 2, saga: "The Glass Chronicles" }) })).toHaveAttribute("href", `/app/books/${saga.id}/saga`);
  });
});

describe("the dashboard of a book", () => {
  function dashboard(book: BookEntry) {
    mocks.structure = { title: book.name, language: "en", chapters: [], ghostwriters: [], loadedBranch: book.activeBranch, defaultBranch: book.activeBranch };
    render(
      <MemoryRouter initialEntries={[`/app/books/${book.id}/dashboard`]}>
        <Routes><Route path="/app/books/:bookId/dashboard" element={<BookDashboardPage />} /></Routes>
      </MemoryRouter>,
    );
  }

  it("shows the badge of its saga when it belongs to one", async () => {
    const { saga, books: [book] } = await sagaWith("One");
    await add(saga, book);
    dashboard(entryOf(book.id));
    expect(await screen.findByRole("link", { name: t("saga.dashboard.volumeOf", { order: 1, saga: "The Glass Chronicles" }) })).toHaveAttribute("href", `/app/books/${saga.id}/saga`);
  });

  it("is unchanged for a book outside any saga", async () => {
    const { book } = await createLocalOnlyBook("A Lone Novel");
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [book] } });
    dashboard(book);
    expect(await screen.findByText(t("dashboard.readiness"))).toBeInTheDocument();
    expect(document.querySelector('a[href$="/saga"]')).toBeNull();
  });
});
