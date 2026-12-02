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

function addPage(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/app/books/add" element={<AddBookPage />} />
        <Route path="/app/books/:bookId/saga" element={<p>The saga page</p>} />
        <Route path="/app/books/:bookId" element={<p>The book page</p>} />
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

  it("shows a saga as a card that opens its page, with its volumes in reading order, and says which saga a book is in", async () => {
    const { saga, books: [first, second, lone] } = await sagaWith("One", "Two", "A Lone Novel");
    await add(saga, second);
    await add(saga, first);
    render(<MemoryRouter><BooksPage /></MemoryRouter>);

    expect(await screen.findByRole("link", { name: "The Glass Chronicles" })).toHaveAttribute("href", `/app/books/${saga.id}/saga`);
    const list = await screen.findByRole("list", { name: t("saga.library.volumes", { saga: "The Glass Chronicles" }) });
    await waitFor(() => expect(within(list).getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")])).toEqual([["Two", `/app/books/${second.id}`], ["One", `/app/books/${first.id}`]]));
    expect(screen.getByRole("heading", { name: t("saga.library.sagas") })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: t("saga.library.books") })).toBeInTheDocument();
    for (const book of [first, second]) expect(within(cardOf(book)).getByText(t("saga.library.inSaga", { saga: "The Glass Chronicles" }))).toBeInTheDocument();
    expect(within(cardOf(lone)).queryByText(t("saga.library.inSaga", { saga: "The Glass Chronicles" }))).toBeNull();
    // A saga is not one of the books: it has no card of a book.
    expect(cardOf(saga)).toBeNull();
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
    expect(saga).toMatchObject({ name: "The Glass Chronicles", storageMode: "local-only" });
    expect(screen.getByTestId("where")).toHaveTextContent(`/app/books/${saga.id}/saga`);
    expect(readSagaManifest(await read(saga, SAGA_FILE)).value).toMatchObject({ title: "The Glass Chronicles", language, description: "Three books of glass." });
    expect(parseMarkdown((await read(saga, BOOK_FILE)) ?? "").frontmatter).toMatchObject({ type: "book", kind: "saga", title: "The Glass Chronicles" });
  });

  it("creates a new book in a saga: the book is created, then linked to the saga", async () => {
    const { saga } = await sagaWith();
    addPage(`/app/books/add?saga=${saga.id}`);
    expect(screen.getByText(t("saga.join.notice", { saga: "The Glass Chronicles" }))).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText(t("addBook.bookTitlePlaceholder")), { target: { value: "The Third Pane" } });
    fireEvent.click(screen.getByRole("button", { name: /Create local book|Crea libro locale/ }));

    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent(`/app/books/${saga.id}/saga`));
    const book = library().find((entry) => entry.name === "The Third Pane")!;
    expect(book.sagaId).toBe(saga.id);
    const link = readBookSagaLink(await read(book, BOOK_FILE)).value;
    const manifest = readSagaManifest(await read(saga, SAGA_FILE)).value;
    expect(link.saga).toBe(manifest.id);
    expect(manifest.books).toEqual([expect.objectContaining({ ref: `book:${link.uid}`, title: "The Third Pane", readingOrder: 1 })]);
  });

  it("says it when a new book cannot join its saga, links to both, and does not offer to create the book again", async () => {
    // The saga is in the library (it travels with the account), and its working copy is on another device.
    const saga: BookEntry = { id: "saga-elsewhere", kind: "saga", storageMode: "local-only", owner: "", repo: "", name: "Kept Elsewhere", tokenIndex: null, addedAt: "2026-01-01T00:00:00.000Z" };
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [saga] } });
    addPage(`/app/books/add?saga=${saga.id}`);
    fireEvent.change(screen.getByPlaceholderText(t("addBook.bookTitlePlaceholder")), { target: { value: "The Third Pane" } });
    fireEvent.click(screen.getByRole("button", { name: /Create local book|Crea libro locale/ }));

    expect(await screen.findByText(t("saga.join.failed", { book: "The Third Pane", saga: "Kept Elsewhere", reason: t("saga.join.sagaNotHere") }))).toBeInTheDocument();
    const book = library().find((entry) => entry.name === "The Third Pane")!;
    expect(book.sagaId).toBeUndefined();
    expect(screen.getByRole("link", { name: t("saga.join.openBook") })).toHaveAttribute("href", `/app/books/${book.id}`);
    expect(screen.getByRole("link", { name: t("saga.join.openSaga") })).toHaveAttribute("href", `/app/books/${saga.id}/saga`);
    expect(screen.queryByRole("button", { name: /Create local book|Crea libro locale/ })).toBeNull();
    expect(screen.getByTestId("where")).toHaveTextContent("/app/books/add");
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
