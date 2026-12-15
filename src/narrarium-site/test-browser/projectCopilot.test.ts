import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryBookStore } from "narrarium-engine/testing";
import { BookConflictError, readProjectManifest, readProjectSagaState, readSagaManifest, rootedStore, type BookStore } from "narrarium-engine";
import { loadBookTemplate } from "@/narrarium/bookTemplate";
import { createProject, type ProjectPorts } from "@/project/projectActions";
import { browserProjectPorts } from "@/project/projectPorts";
import { browserSagaPorts, type SagaPorts } from "@/saga/sagaPorts";
import { sagaPage, type SagaEnv } from "@/assistant/pages/saga";
import { runScopedTool } from "@/assistant/scopedTools";
import { executeProjectAction, confirmProjectAction, type ProjectAction } from "@/assistant/pages/projectConfirm";
import { isValidAssistantActionShape } from "@/assistant/actionValidation";
import { assistantActionToolId } from "@/assistant/toolPolicy";
import { createEmptyAssistantSession, useAssistantStore, type AssistantMessage } from "@/assistant/store";
import { destructiveKindOf, isVoiceAppliable } from "@/components/assistant/panel/voiceCommands";
import { classifyConfirmation } from "@/assistant/voice/commands";
import { scopeForRoute } from "@/assistant/scopes";
import { parseAppRoute } from "@/assistant/context";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type AppSettings, type BookEntry } from "@/types/settings";
import { resetLocalWorkspace } from "./helpers/localFirst";

// The Copilot manages the projects of the library with the SAME functions the pages run: each operation is a card (nothing is written before the author confirms), then the
// real project functions commit it. Here over an in-memory repository (the rules), then once over the real working copy on this device (IndexedDB) through the card's own confirm.

vi.mock("@/drive/useSettings", () => ({ saveSettingsNow: vi.fn(async () => true) }));

const NOW = new Date("2026-12-14T10:00:00.000Z");
const settingsOf = (language: "it" | "en", editPage = true): AppSettings => ({
  ...DEFAULT_SETTINGS,
  ui: { ...DEFAULT_SETTINGS.ui, language },
  ...(editPage ? {} : { copilotTools: { toolOverrides: { "edit-page": { enabled: false } } } }),
}) as unknown as AppSettings;

function fixture() {
  let counter = 0;
  const library: BookEntry[] = [];
  let store: BookStore = new MemoryBookStore({});
  const ports: ProjectPorts = {
    books: () => library,
    async addBooks(entries) { library.push(...entries); },
    async updateBooks(changes) {
      for (const change of changes) {
        const index = library.findIndex((entry) => entry.id === change.id);
        const next: Record<string, unknown> = { ...library[index] };
        for (const [key, value] of Object.entries(change.set)) { if (value === undefined) delete next[key]; else next[key] = value; }
        library[index] = next as unknown as BookEntry;
      }
    },
    async openProjectStore() { return store; },
    async createLocalRepository(_owner, files) { store = new MemoryBookStore(Object.fromEntries(files.map((file) => [file.path, file.content]))); },
    loadTemplate: loadBookTemplate,
    now: () => NOW,
    newId: () => `id-${++counter}`,
  };
  const sagaPorts: SagaPorts = {
    books: ports.books,
    updateBooks: ports.updateBooks,
    addBook: async (entry) => { library.push(entry); },
    openStore: async (entry) => rootedStore(store, entry.root ?? ""),
    openProjectStore: async () => store,
    now: () => NOW,
  };
  return { ports, sagaPorts, library, store: () => store, setStore: (next: BookStore) => { store = next; } };
}

type Fixture = ReturnType<typeof fixture>;
const tools = new Map(sagaPage.tools.map((tool) => [tool.id, tool]));

function envOf(f: Fixture, patch: Partial<SagaEnv> & { route?: string } = {}): SagaEnv {
  const { route, ...rest } = patch;
  return {
    settings: settingsOf("en"), italian: false, prompt: "x", accountScope: null,
    ports: f.sagaPorts, projectPorts: f.ports,
    ...(route ? { context: { route: parseAppRoute(route) } as never } : {}),
    ...rest,
  } as SagaEnv;
}

const call = (id: string, args: unknown, env: SagaEnv) => runScopedTool(tools, { tool: id, args }, env as never, () => "unknown");

async function propose(id: string, args: unknown, env: SagaEnv): Promise<ProjectAction> {
  const outcome = await call(id, args, env);
  if (outcome.kind !== "proposal") throw new Error(`expected a proposal from ${id}: ${JSON.stringify(outcome)}`);
  const action = outcome.message.action;
  if (action?.kind !== "confirm-project-action") throw new Error(`expected a project card, got ${String(action?.kind)}`);
  return action;
}

const deps = (f: Fixture, settings = settingsOf("en")) => ({ settings, projectPorts: f.ports, sagaPorts: f.sagaPorts, now: () => NOW });

async function namesProject(f: Fixture, language: "it" | "en" = "it") {
  const created = await createProject(f.ports, { storage: "local-only", title: "La storia dei nomi", language, saga: { title: "La storia dei nomi" }, books: [{ title: "Alessandro" }] });
  return { saga: created.entries[0], alessandro: created.entries[1] };
}

describe("a new saga with its first volume: ONE card, ONE creation", () => {
  it("«a saga La storia dei nomi with the first volume Alessandro» is one proposal that creates the project, the saga and the book together after the confirm, in the project's language", async () => {
    const f = fixture();
    const action = await propose("propose_create_saga", { title: "La storia dei nomi", language: "it", description: "Ogni libro racconta la nascita di un nome.", audience: "8-13 anni", books: ["Alessandro"] }, envOf(f, { italian: true, settings: settingsOf("it") }));
    expect(action.op).toMatchObject({ type: "create-project", title: "La storia dei nomi", language: "it", books: [{ title: "Alessandro" }], saga: { title: "La storia dei nomi" } });
    if (action.op.type === "create-project") expect(action.op.saga?.description).toContain("Pubblico: 8-13 anni");
    const card = action.preview.lines.join("\n");
    expect(card).toContain("sagas/saga_001");
    expect(card).toContain("Volume 1: «Alessandro» (books/book_001)");
    expect(card).toContain("Non costa nulla");
    expect(isValidAssistantActionShape(action)).toBe(true);
    expect(assistantActionToolId(action)).toBe("edit-page");
    // Nothing exists before the confirm.
    expect(f.library).toHaveLength(0);

    const outcome = await executeProjectAction(action, deps(f, settingsOf("it")));
    expect(outcome.status).toBe("done");
    expect(f.library.map((entry) => [entry.kind ?? "book", entry.name, entry.root])).toEqual([["saga", "La storia dei nomi", "sagas/saga_001"], ["book", "Alessandro", "books/book_001"]]);
    expect(new Set(f.library.map((entry) => entry.projectId)).size).toBe(1);
    expect(outcome.links?.map((link) => link.to)).toEqual([`/app/books/${f.library[0].id}/saga`, `/app/books/${f.library[1].id}`, `/app/projects/${f.library[0].id}`]);
    const manifest = readProjectManifest((await f.store().read("project.md"))!.content).manifest!;
    expect(manifest.language).toBe("it");
    expect(manifest.books.map((book) => book.title)).toEqual(["Alessandro"]);
    expect(readSagaManifest((await f.store().read("sagas/saga_001/saga.md"))!.content).value.books.map((book) => [book.title, book.readingOrder])).toEqual([["Alessandro", 1]]);
    expect((await f.store().read("books/book_001/book.md"))!.content).toMatch(/^language: it$/m);
    expect((await readProjectSagaState(f.store())).problems).toEqual([]);
    expect(outcome.text).toContain("La storia dei nomi");
  });

  it("a saga with volumes only planned writes them in the description and creates none, and says so on the card", async () => {
    const f = fixture();
    const action = await propose("propose_create_saga", { title: "Nomi", volumes: ["Alessandro", "Marta"] }, envOf(f));
    if (action.op.type !== "create-project") throw new Error("create-project expected");
    expect(action.op.books).toEqual([]);
    expect(action.op.saga?.description).toContain("1. Alessandro");
    expect(action.preview.lines.join("\n")).toContain("No volume yet");
    expect(action.preview.lines.join("\n")).toContain("Planned volumes");
  });

  it("propose_create_project makes a project of one book, or several, with no saga; a project of nothing is refused; a project with the same title is warned", async () => {
    const f = fixture();
    const one = await propose("propose_create_project", { title: "Alessandro", language: "it", books: ["Alessandro"] }, envOf(f));
    expect(one.op).toMatchObject({ type: "create-project", saga: null, books: [{ title: "Alessandro" }] });
    expect((await executeProjectAction(one, deps(f))).status).toBe("done");
    expect(f.library.map((entry) => entry.root)).toEqual(["books/book_001"]);
    const refused = await call("propose_create_project", { title: "Empty" }, envOf(f));
    expect(refused.kind).toBe("refused");
    const again = await propose("propose_create_project", { title: "Alessandro", books: ["Other"] }, envOf(f));
    expect(again.preview.warnings?.[0]).toContain("already");
  });

  it("refuses a field the tool does not have: a language for a book inside a project, a repository, a token", async () => {
    const f = fixture();
    const { alessandro } = await namesProject(f);
    for (const args of [{ title: "Marta", language: "en" }, { title: "Marta", repo: "o/r" }, { title: "Marta", token: "ghp_x" }]) {
      expect((await call("propose_add_book", args, envOf(f, { book: alessandro }))).kind, JSON.stringify(args)).toBe("refused");
    }
    expect((await call("propose_create_project", { title: "x", books: ["y"], repo: "o/r" }, envOf(f))).kind).toBe("refused");
  });

  it("is refused, and writes nothing, when the switch «Change This Page» is off, before and after the card", async () => {
    const f = fixture();
    const off = settingsOf("en", false);
    expect((await call("propose_create_saga", { title: "Nomi", books: ["A"] }, envOf(f, { settings: off }))).kind).toBe("refused");
    const action = await propose("propose_create_saga", { title: "Nomi", books: ["A"] }, envOf(f));
    expect(await executeProjectAction(action, deps(f, off))).toMatchObject({ status: "refused" });
    expect(f.library).toHaveLength(0);
  });
});

describe("a book, a saga and a volume in a project that exists", () => {
  let f: Fixture;
  beforeEach(() => { f = fixture(); });

  it("on the saga's page «add a second volume» is a card that, once confirmed, adds the book in the saga and the project in ONE commit, in the project's language", async () => {
    const { saga } = await namesProject(f, "it");
    const commit = vi.spyOn(f.store(), "commit");
    const action = await propose("propose_add_book", { title: "Marta" }, envOf(f, { book: saga, italian: false }));
    expect(action.op).toEqual({ type: "add-book", projectId: saga.projectId, title: "Marta", sagaId: saga.id });
    expect(action.preview.lines.join("\n")).toContain("Folder: books/book_002");
    expect(action.preview.lines.join("\n")).toContain("Language: it (the project's)");
    expect(commit).not.toHaveBeenCalled();
    const outcome = await executeProjectAction(action, deps(f));
    expect(outcome.status).toBe("done");
    expect(commit).toHaveBeenCalledTimes(1);
    expect(f.library[f.library.length - 1]).toMatchObject({ name: "Marta", root: "books/book_002", sagaId: saga.id, projectId: saga.projectId });
    expect((await f.store().read("books/book_002/book.md"))!.content).toMatch(/^language: it$/m);
    expect(readSagaManifest((await f.store().read("sagas/saga_001/saga.md"))!.content).value.books.map((book) => book.title)).toEqual(["Alessandro", "Marta"]);
    expect((await readProjectSagaState(f.store())).problems).toEqual([]);
  });

  it("on the project's page a book with no saga is a standalone book; with the saga named it is a volume; a book with the same title is refused", async () => {
    const { saga } = await namesProject(f);
    const alone = await propose("propose_add_book", { title: "Diario" }, envOf(f, { route: `/app/projects/${saga.projectId}` }));
    expect(alone.op).toEqual({ type: "add-book", projectId: saga.projectId, title: "Diario" });
    expect((await executeProjectAction(alone, deps(f))).status).toBe("done");
    expect((await f.store().read("books/book_002/book.md"))!.content).not.toMatch(/^saga:/m);
    const volume = await propose("propose_add_book", { title: "Marta", saga: "La storia dei nomi" }, envOf(f, { route: `/app/projects/${saga.projectId}` }));
    expect(volume.op).toMatchObject({ sagaId: saga.id });
    const duplicate = await call("propose_add_book", { title: "alessandro" }, envOf(f, { route: `/app/projects/${saga.projectId}` }));
    expect(duplicate.kind).toBe("refused");
  });

  it("from a book of the project (a book page) the project is the book's; elsewhere the project must be named, and a name that fits two is asked about", async () => {
    const { alessandro, saga } = await namesProject(f);
    const fromBook = await propose("propose_add_book", { title: "Diario" }, envOf(f, { book: alessandro }));
    expect(fromBook.op).toMatchObject({ projectId: saga.projectId });
    const elsewhere = await call("propose_add_book", { title: "Diario" }, envOf(f));
    expect(elsewhere.kind === "proposal").toBe(true);
    await createProject(f.ports, { storage: "local-only", title: "Altro", language: "en", books: [{ title: "Solo" }] });
    const unclear = await call("propose_add_book", { title: "Diario" }, envOf(f));
    expect(unclear.kind).toBe("refused");
    expect(unclear.kind === "refused" && unclear.text).toContain("Say which project");
    const named = await call("propose_add_book", { title: "Diario", project: "Altro" }, envOf(f));
    expect(named.kind).toBe("proposal");
  });

  it("adds a saga to a project, and then a standalone book becomes its volume; a book that is a volume already cannot join another saga", async () => {
    const created = await createProject(f.ports, { storage: "local-only", title: "Nomi", language: "en", books: [{ title: "Alessandro" }, { title: "Marta" }] });
    const [alessandro] = created.entries;
    const addSaga = await propose("propose_add_saga", { title: "Names cycle", description: "A cycle." }, envOf(f, { book: alessandro }));
    expect((await executeProjectAction(addSaga, deps(f))).status).toBe("done");
    const saga = f.library.find((entry) => entry.kind === "saga")!;
    expect(saga.root).toBe("sagas/saga_001");
    const join = await propose("propose_add_volume", { book: "Marta", saga: "Names cycle" }, envOf(f, { book: alessandro }));
    expect(join.op).toMatchObject({ type: "add-volume", sagaId: saga.id });
    const outcome = await executeProjectAction(join, deps(f));
    expect(outcome.status).toBe("done");
    expect(f.library.find((entry) => entry.name === "Marta")?.sagaId).toBe(saga.id);
    expect(readSagaManifest((await f.store().read("sagas/saga_001/saga.md"))!.content).value.books.map((book) => book.title)).toEqual(["Marta"]);
    expect((await f.store().read("books/book_002/book.md"))!.content).toMatch(/^saga: saga:sg-/m);
    expect((await readProjectSagaState(f.store())).problems).toEqual([]);
    // Marta is a volume now: it is not offered again.
    const again = await call("propose_add_volume", { book: "Marta", saga: "Names cycle" }, envOf(f, { book: alessandro }));
    expect(again.kind).toBe("refused");
  });

  it("takes a volume out of a saga: the book, its folder and its files stay, the saga remembers it; the card is a destructive one for the voice", async () => {
    const { saga } = await namesProject(f);
    const add = await propose("propose_add_book", { title: "Marta" }, envOf(f, { book: saga }));
    await executeProjectAction(add, deps(f));
    const action = await propose("propose_remove_volume", { volume: "2" }, envOf(f, { book: saga }));
    expect(action.op).toMatchObject({ type: "remove-volume", sagaId: saga.id, title: "Marta" });
    expect(action.preview.lines.join("\n")).toContain("The book and every file of it stay");
    const message: AssistantMessage = { id: "m", role: "assistant", text: "x", action };
    expect(destructiveKindOf(message)).toBe("remove");
    expect(isVoiceAppliable(message)).toBe(true);
    expect(destructiveKindOf({ ...message, action: { ...action, outcome: { status: "done", text: "ok", at: NOW.toISOString() } } })).toBeNull();
    const before = (await f.store().list()).map((entry) => entry.path).sort();
    const outcome = await executeProjectAction(action, deps(f));
    expect(outcome.status).toBe("done");
    const after = (await f.store().list()).map((entry) => entry.path).sort();
    expect(after).toEqual(before);
    expect(readSagaManifest((await f.store().read("sagas/saga_001/saga.md"))!.content).value.books.map((book) => book.title)).toEqual(["Alessandro"]);
    expect((await f.store().read("books/book_002/book.md"))!.content).not.toMatch(/^saga:/m);
    expect(readProjectManifest((await f.store().read("project.md"))!.content).manifest!.books.map((book) => book.title)).toEqual(["Alessandro", "Marta"]);
    expect(f.library.find((entry) => entry.name === "Marta")?.sagaId).toBeUndefined();
    expect((await readProjectSagaState(f.store())).problems).toEqual([]);
    // A volume that is not in the saga is refused with the list of the ones that are.
    const unknown = await call("propose_remove_volume", { volume: "Zeno" }, envOf(f, { book: saga }));
    expect(unknown.kind === "refused" && unknown.text).toContain("1. Alessandro");
  });

  it("renames a volume in its book.md, the project's list, the saga's list and the library, in one commit; renames a saga too; the folder never moves", async () => {
    const { saga, alessandro } = await namesProject(f);
    const commit = vi.spyOn(f.store(), "commit");
    const action = await propose("propose_rename", { target: "Alessandro", title: "Alessandro Magno" }, envOf(f, { book: saga }));
    expect(action.op).toEqual({ type: "rename", entryId: alessandro.id, title: "Alessandro Magno" });
    expect((await executeProjectAction(action, deps(f))).status).toBe("done");
    expect(commit).toHaveBeenCalledTimes(1);
    expect(f.library.find((entry) => entry.id === alessandro.id)).toMatchObject({ name: "Alessandro Magno", root: "books/book_001" });
    expect((await f.store().read("books/book_001/book.md"))!.content).toMatch(/^title: Alessandro Magno$/m);
    expect(readProjectManifest((await f.store().read("project.md"))!.content).manifest!.books[0]).toMatchObject({ title: "Alessandro Magno", folder: "book_001" });
    expect(readSagaManifest((await f.store().read("sagas/saga_001/saga.md"))!.content).value.books[0].title).toBe("Alessandro Magno");

    const sagaRename = await propose("propose_rename", { target: "this", title: "I nomi" }, envOf(f, { book: saga }));
    expect((await executeProjectAction(sagaRename, deps(f))).status).toBe("done");
    expect(f.library.find((entry) => entry.id === saga.id)?.name).toBe("I nomi");
    expect(readSagaManifest((await f.store().read("sagas/saga_001/saga.md"))!.content).value.title).toBe("I nomi");
    expect(readProjectManifest((await f.store().read("project.md"))!.content).manifest!.sagas[0]).toMatchObject({ title: "I nomi", folder: "saga_001" });
    // The same name again is refused, not proposed.
    expect((await call("propose_rename", { target: "I nomi", title: "I nomi" }, envOf(f))).kind).toBe("refused");
  });
});

describe("what the confirmation refuses", () => {
  it("a file that changed after the card is a conflict (nothing written); a book gone from the library, a working copy that is not here and a forged card write nothing", async () => {
    const f = fixture();
    const { saga } = await namesProject(f);
    const action = await propose("propose_add_book", { title: "Marta" }, envOf(f, { book: saga }));

    const racing: ProjectPorts = { ...f.ports, async openProjectStore() {
      const current = f.store();
      return { ...current, list: () => current.list(), read: (path: string) => current.read(path), async commit() { throw new BookConflictError("project.md", "changed"); } } as unknown as BookStore;
    } };
    const conflict = await executeProjectAction(action, { ...deps(f), projectPorts: racing });
    expect(conflict.status).toBe("refused");
    expect(conflict.text).toContain("Ask me again");
    expect(f.library).toHaveLength(2);

    const away = await executeProjectAction(action, { ...deps(f), projectPorts: { ...f.ports, openProjectStore: async () => null } });
    expect(away).toMatchObject({ status: "refused" });
    expect(away.text).toContain("not on this device");

    const stale: ProjectAction = { ...action, op: { type: "add-book", projectId: "gone", title: "Marta" } };
    expect((await executeProjectAction(stale, deps(f))).text).toContain("not in the library any more");

    const forged = { ...action, op: { type: "delete-book", entryId: saga.id } } as unknown as ProjectAction;
    expect((await executeProjectAction(forged, deps(f))).status).toBe("refused");
    expect(await f.store().read("books/book_002/book.md")).toBeNull();
    expect(f.library).toHaveLength(2);
  });

  it("a failure is said in the language of the card, and the library that cannot be saved is a warning, not a lost book", async () => {
    const f = fixture();
    const { saga } = await namesProject(f, "it");
    const action = await propose("propose_add_book", { title: "Marta" }, envOf(f, { book: saga, italian: true }));
    const failing = await executeProjectAction(action, { ...deps(f), projectPorts: { ...f.ports, openProjectStore: async () => { throw new Error("disco pieno"); } } });
    expect(failing.status).toBe("failed");
    expect(failing.text).toBe("Non è stato fatto: disco pieno");
    const offline = await executeProjectAction(action, { ...deps(f), projectPorts: { ...f.ports, addBooks: async () => { throw new Error("offline"); } } });
    expect(offline.status).toBe("done");
    expect(offline.text).toContain("La libreria non si è potuta salvare");
    expect(await f.store().read("books/book_002/book.md")).not.toBeNull();
  });
});

describe("reading the projects", () => {
  it("read_projects and read_sagas tell the same names, ids, folders, language and reading order as the library", async () => {
    const f = fixture();
    const { saga, alessandro } = await namesProject(f, "it");
    await executeProjectAction(await propose("propose_add_book", { title: "Marta" }, envOf(f, { book: saga })), deps(f));
    await executeProjectAction(await propose("propose_add_book", { title: "Diario", project: "La storia dei nomi" }, envOf(f, { route: `/app/projects/${saga.projectId}` })), deps(f));
    const projects = await call("read_projects", {}, envOf(f));
    if (projects.kind !== "data") throw new Error("data expected");
    expect(projects.text).toContain(`«La storia dei nomi» (project id ${saga.projectId}, language it)`);
    expect(projects.text).toContain(`Saga «La storia dei nomi» (saga id ${saga.id}, sagas/saga_001): 2 volume(s)`);
    expect(projects.text).toMatch(/1\. Alessandro \(book id id-\d+, books\/book_001;[^)]*\)[\s\S]*2\. Marta/);
    expect(projects.text).toContain(`book id ${alessandro.id}`);
    expect(projects.text).toMatch(/Books in no saga: «Diario» \(book id id-\d+, books\/book_003\)/);
    const sagas = await call("read_sagas", {}, envOf(f));
    if (sagas.kind !== "data") throw new Error("data expected");
    expect(sagas.text).toContain("Alessandro");
    expect(sagas.text).toContain("Marta");
    const one = await call("read_sagas", { saga: "storia" }, envOf(f));
    expect(one).toMatchObject({ kind: "data", action: { kind: "navigate", to: `/app/books/${saga.id}/saga` } });
    expect((await call("read_projects", { project: "Marta" }, envOf(f))).kind).toBe("data");
    expect((await call("read_projects", { project: "nessuno" }, envOf(f))).kind).toBe("refused");
    // An empty library is said, not an error.
    const empty = await call("read_projects", {}, envOf(fixture()));
    expect(empty).toMatchObject({ kind: "data" });
  });
});

describe("the scope of the project's page, and the voice", () => {
  it("the project's page has its own scope and pack; a destructive card needs an explicit second confirmation by voice", () => {
    expect(scopeForRoute(parseAppRoute("/app/projects/p1"))).toMatchObject({ id: "project", pack: "saga" });
    expect(classifyConfirmation("sì", "remove")).toBe("bare");
    expect(classifyConfirmation("confermo", "remove")).toBe("confirm");
    expect(classifyConfirmation("sì, toglilo", "remove")).toBe("confirm");
    expect(classifyConfirmation("yes, take it out", "remove")).toBe("confirm");
    expect(classifyConfirmation("no", "remove")).toBe("no");
    expect(classifyConfirmation("sì elimina tutto", "remove")).toBe("other");
  });
});

describe("through the card's own confirm over the real working copy of a project (IndexedDB)", () => {
  beforeEach(async () => {
    await resetLocalWorkspace();
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [] } });
  });
  afterEach(() => vi.clearAllMocks());

  it("one card creates a saga with its first volume; a second card adds a volume; the message carries the outcome; two confirms at once run once", async () => {
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, ui: { ...DEFAULT_SETTINGS.ui, language: "it" }, books: [] } as never });
    const env = { settings: useSettingsStore.getState().settings, italian: true, prompt: "x", accountScope: null } as SagaEnv;
    const create = await propose("propose_create_saga", { title: "La storia dei nomi", language: "it", books: ["Alessandro"] }, env);
    const message: AssistantMessage & { action: ProjectAction } = { id: "card-1", role: "assistant", text: "Proposta", action: create };
    useAssistantStore.setState({ currentSession: { ...createEmptyAssistantSession("Narrarium"), messages: [message] } });
    const [one, two] = await Promise.all([confirmProjectAction(message), confirmProjectAction(message)]);
    expect(one.status).toBe("done");
    expect(two).toBe(one);
    const books = useSettingsStore.getState().settings.books;
    expect(books.map((entry) => [entry.kind ?? "book", entry.name, entry.root])).toEqual([["saga", "La storia dei nomi", "sagas/saga_001"], ["book", "Alessandro", "books/book_001"]]);
    const stored = useAssistantStore.getState().currentSession!.messages[0];
    expect(stored.action).toMatchObject({ kind: "confirm-project-action", outcome: { status: "done" } });
    expect(stored.text).toContain("La storia dei nomi");
    // Confirmed again: the same outcome, nothing more is created.
    expect(await confirmProjectAction({ ...message, action: stored.action as ProjectAction })).toMatchObject({ status: "done" });
    expect(useSettingsStore.getState().settings.books).toHaveLength(2);

    const saga = books[0];
    const addEnv = { ...env, book: saga, ports: browserSagaPorts(), projectPorts: browserProjectPorts() } as SagaEnv;
    const add = await propose("propose_add_book", { title: "Marta" }, addEnv);
    const addMessage: AssistantMessage & { action: ProjectAction } = { id: "card-2", role: "assistant", text: "Proposta", action: add };
    useAssistantStore.setState({ currentSession: { ...createEmptyAssistantSession("Narrarium"), messages: [addMessage] } });
    expect((await confirmProjectAction(addMessage)).status).toBe("done");
    expect(useSettingsStore.getState().settings.books.map((entry) => entry.name)).toEqual(["La storia dei nomi", "Alessandro", "Marta"]);
    const { createBrowserBookStore } = await import("@/autopilot/browserStore");
    const marta = useSettingsStore.getState().settings.books[2];
    expect((await createBrowserBookStore(marta, marta.activeBranch!).read("book.md"))!.content).toMatch(/^language: it$/m);
  });
});
