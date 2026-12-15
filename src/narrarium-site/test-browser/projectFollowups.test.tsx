import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BOOK_FILE, SAGA_FILE, parseMarkdown, readSagaManifest } from "narrarium-engine";

const mocks = vi.hoisted(() => ({ save: vi.fn(async () => true) }));
vi.mock("@/drive/useSettings", () => ({ useSettings: () => ({ save: mocks.save }) }));

import i18n from "@/i18n";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import "@/i18n/project";
import "@/i18n/saga";
import { AddBookPage } from "@/pages/AddBookPage";
import { BooksPage } from "@/pages/BooksPage";
import { AddBookToProjectForm, AddSagaToProjectForm } from "@/components/project/ProjectAddForms";
import { SagaAddVolume } from "@/components/saga/SagaAddVolume";
import { NewSagaForm } from "@/components/saga/NewSagaForm";
import { RepositoryStatusDialog } from "@/components/repository/RepositoryStatusDialog";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { addBookToProject, addSagaToProject, browserProjectPorts, createProject } from "@/project/projectActions";
import { sharedProjectEntries } from "@/project/projectCatalog";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";
import { resetLocalWorkspace } from "./helpers/localFirst";

// The follow-ups of the audit: a removal that touches every book of a project says so, a book or a saga added to a project speaks the PROJECT's language (the
// interface language is only the language of the screen), and a form keeps what was typed when the operation did not succeed.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const library = () => useSettingsStore.getState().settings.books;
const read = async (entry: BookEntry, path: string) => (await createBrowserBookStore(entry, entry.activeBranch!).read(path))?.content ?? null;
const languageOf = async (entry: BookEntry) => parseMarkdown((await read(entry, BOOK_FILE)) ?? "").frontmatter.language;

/** A project of the language `it` with a saga and two books, kept on this device. */
async function italianProject() {
  const ports = browserProjectPorts({ save: mocks.save });
  const created = await createProject(ports, { storage: "local-only", title: "La storia dei nomi", language: "it", saga: { title: "La storia dei nomi" }, books: [{ title: "Alessandro" }, { title: "Marta" }] });
  return { ports, entries: created.entries.map((entry) => library().find((candidate) => candidate.id === entry.id)!) };
}

beforeAll(async () => { await loadAutopilotTranslations(); });
beforeEach(async () => {
  await resetLocalWorkspace();
  mocks.save.mockReset().mockResolvedValue(true);
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [] } });
  await act(async () => { await i18n.changeLanguage("en"); });
});
afterEach(async () => { cleanup(); await act(async () => { await i18n.changeLanguage("en"); }); });

describe.each(["en", "it"] as const)("removing what a project shares (%s)", (language) => {
  beforeEach(async () => { await act(async () => { await i18n.changeLanguage(language); }); });

  it("the removal of a project's card says it applies to ALL its books and sagas, and names them", async () => {
    await italianProject();
    render(<MemoryRouter><BooksPage /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: t("books.removeAria", { name: "La storia dei nomi" }) }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(t("books.removeProjectDescription", { name: "La storia dei nomi", names: "La storia dei nomi, Alessandro, Marta" }));
    for (const name of ["Alessandro", "Marta"]) expect(dialog).toHaveTextContent(name);
  });

  it("the removal of a working copy shared by several entries says it applies to all of them, and names them; a single entry has no such note", async () => {
    const { entries } = await italianProject();
    const settings = { ...DEFAULT_SETTINGS, books: library() };
    expect(sharedProjectEntries(library(), entries[1]).map((entry) => entry.name)).toEqual(["La storia dei nomi", "Alessandro", "Marta"]);
    render(<MemoryRouter><RepositoryStatusDialog open onOpenChange={() => undefined} book={entries[1]} branch={entries[1].activeBranch} settings={settings} /></MemoryRouter>);
    expect(await screen.findByText(t("repoStatus.removeShared", { names: "La storia dei nomi, Alessandro, Marta" }))).toBeInTheDocument();
    cleanup();
    const alone = library().filter((entry) => entry.id === entries[1].id).map((entry) => ({ ...entry, root: undefined, projectId: undefined }) as BookEntry);
    expect(sharedProjectEntries(alone, alone[0])).toEqual([]);
  });
});

describe("a book or a saga added to a project speaks the project's language", () => {
  it("addBookToProject without a language inherits the project's, and the project's wins over the language of the interface", async () => {
    await i18n.changeLanguage("en");
    const { ports, entries } = await italianProject();
    const outcome = await addBookToProject(ports, entries[1], { title: "Giulia" });
    expect(outcome.status).toBe("done");
    expect(await languageOf(library().find((entry) => entry.name === "Giulia")!)).toBe("it");
  });

  it("the page that adds a book to an existing project writes the project's language while the interface is in English", async () => {
    const { entries } = await italianProject();
    expect(i18n.language.startsWith("en")).toBe(true);
    useSettingsStore.setState((state) => ({ settings: { ...state.settings, ui: { ...state.settings.ui, language: "en" } } }));
    render(
      <MemoryRouter initialEntries={[`/app/books/add?project=${entries[0].projectId}`]}>
        <Routes><Route path="/app/books/add" element={<AddBookPage />} /><Route path="*" element={<p>Elsewhere</p>} /></Routes>
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByPlaceholderText(t("addBook.bookTitlePlaceholder")), { target: { value: "Giulia" } });
    fireEvent.click(screen.getByRole("button", { name: t("project.add.submit") }));
    await screen.findByText(t("project.add.added", { book: "Giulia", project: "La storia dei nomi" }));
    expect(await languageOf(library().find((entry) => entry.name === "Giulia")!)).toBe("it");
  });

  it("a saga added to an existing project has the project's language, and the form does not ask for another", async () => {
    const created = await createProject(browserProjectPorts({ save: mocks.save }), { storage: "local-only", title: "Nomi", language: "it", books: [{ title: "Alessandro" }] });
    const owner = library().find((entry) => entry.id === created.entries[0].id)!;
    useSettingsStore.setState((state) => ({ settings: { ...state.settings, ui: { ...state.settings.ui, language: "en" } } }));
    render(
      <MemoryRouter initialEntries={[`/app/books/add?kind=saga&project=${owner.projectId}`]}>
        <Routes><Route path="/app/books/add" element={<NewSagaForm />} /><Route path="*" element={<p>Elsewhere</p>} /></Routes>
      </MemoryRouter>,
    );
    expect(screen.queryByLabelText(t("saga.create.language"))).toBeNull();
    fireEvent.change(screen.getByLabelText(t("saga.create.name")), { target: { value: "Nomi" } });
    fireEvent.click(screen.getByRole("button", { name: t("saga.create.submit") }));
    await waitFor(() => expect(library().some((entry) => entry.kind === "saga")).toBe(true));
    const saga = library().find((entry) => entry.kind === "saga")!;
    expect(readSagaManifest(await read(saga, SAGA_FILE)).value.language).toBe("it");
    expect(await languageOf(saga)).toBe("it");
  });

  it("a saga added through addSagaToProject without a language has the project's", async () => {
    const { ports, entries } = await italianProject();
    const outcome = await addSagaToProject(ports, entries[1], { title: "Una seconda" });
    expect(outcome.status).toBe("done");
    expect(await languageOf(library().find((entry) => entry.name === "Una seconda")!)).toBe("it");
  });

  it("a NEW project takes the language chosen in the form", async () => {
    const created = await createProject(browserProjectPorts({ save: mocks.save }), { storage: "local-only", title: "Nomi", language: "it", books: [{ title: "Alessandro" }] });
    expect(await languageOf(library().find((entry) => entry.id === created.entries[0].id)!)).toBe("it");
  });
});

describe("a form keeps what was typed when the operation did not succeed", () => {
  it("add a book to the project: the title stays on a failure and clears on a success", async () => {
    const results = [false, true];
    const onSubmit = vi.fn(async () => results.shift() as boolean);
    render(<AddBookToProjectForm sagas={[]} busy={false} onSubmit={onSubmit} />);
    const title = screen.getByLabelText(t("project.page.addBook.name")) as HTMLInputElement;
    fireEvent.change(title, { target: { value: "Marta" } });
    fireEvent.click(screen.getByRole("button", { name: t("project.page.addBook.submit") }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(title.value).toBe("Marta");
    fireEvent.click(screen.getByRole("button", { name: t("project.page.addBook.submit") }));
    await waitFor(() => expect(title.value).toBe(""));
  });

  it("add a saga to the project: the title stays on a failure and clears on a success", async () => {
    const results = [false, true];
    const onSubmit = vi.fn(async () => results.shift() as boolean);
    render(<AddSagaToProjectForm busy={false} onSubmit={onSubmit} />);
    const title = screen.getByLabelText(t("project.page.addSaga.name")) as HTMLInputElement;
    fireEvent.change(title, { target: { value: "Una saga" } });
    fireEvent.click(screen.getByRole("button", { name: t("project.page.addSaga.submit") }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(title.value).toBe("Una saga");
    fireEvent.click(screen.getByRole("button", { name: t("project.page.addSaga.submit") }));
    await waitFor(() => expect(title.value).toBe(""));
  });

  it("create a volume from the saga page: the title stays on a failure and clears on a success", async () => {
    const results = [false, true];
    const onCreate = vi.fn(async () => results.shift() as boolean);
    render(<SagaAddVolume inProject candidates={[]} busy={false} onAdd={() => undefined} onCreate={onCreate} />);
    const title = screen.getByLabelText(t("saga.page.add.newTitle")) as HTMLInputElement;
    fireEvent.change(title, { target: { value: "Alessandro" } });
    fireEvent.click(screen.getByRole("button", { name: t("saga.page.add.createSubmit") }));
    await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(1));
    expect(title.value).toBe("Alessandro");
    fireEvent.click(screen.getByRole("button", { name: t("saga.page.add.createSubmit") }));
    await waitFor(() => expect(title.value).toBe(""));
  });
});
