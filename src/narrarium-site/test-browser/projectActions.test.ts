import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryBookStore } from "narrarium-engine/testing";
import { readProjectManifest, readProjectSagaState, resolveProjectSagaScope, type BookStore } from "narrarium-engine";
import { loadBookTemplate } from "@/narrarium/bookTemplate";
import { ProjectPlanError, addBookToProject, addSagaToProject, createProject, healLibrary, openProject, type ProjectPorts } from "@/project/projectActions";
import { browserProjectPorts } from "@/project/projectPorts";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";
import { resetLocalWorkspace } from "./helpers/localFirst";

// The actions of a project are what the page AND the Copilot call: no component. Here they run over an in-memory repository, then once over the real working copy
// of a project on this device (IndexedDB), the way the app does.

const NOW = new Date("2026-12-14T10:00:00.000Z");

function fakePorts() {
  let counter = 0;
  const library: BookEntry[] = [];
  let store = new MemoryBookStore({});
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
  return { ports, library, store: () => store as BookStore };
}

describe("createProject", () => {
  it("a saga and two books on this device: one working copy, three entries that share it, the saga first", async () => {
    const { ports, library, store } = fakePorts();
    const created = await createProject(ports, { storage: "local-only", title: "La storia dei nomi", language: "it", saga: { title: "La storia dei nomi" }, books: [{ title: "Alessandro" }, { title: "Marta" }] });
    expect(created.entries.map((entry) => [entry.kind ?? "book", entry.name, entry.root])).toEqual([["saga", "La storia dei nomi", "sagas/saga_001"], ["book", "Alessandro", "books/book_001"], ["book", "Marta", "books/book_002"]]);
    expect(new Set(created.entries.map((entry) => entry.projectId))).toEqual(new Set([created.entries[0].id]));
    expect(created.projectId).toBe(created.entries[0].id);
    expect(new Set(created.entries.map((entry) => entry.localRepositoryId)).size).toBe(1);
    expect(created.entries.every((entry) => entry.storageMode === "local-only" && entry.projectTitle === "La storia dei nomi" && entry.bookUid)).toBe(true);
    expect(created.entries[1].sagaId).toBe(created.entries[0].id);
    expect(library).toEqual(created.entries);
    expect(created.created).toContain("project.md");
    expect((await readProjectSagaState(store())).problems).toEqual([]);
  });

  it("a single book is a project with one book; a title is required and nothing is written without one", async () => {
    const { ports, library } = fakePorts();
    const created = await createProject(ports, { storage: "local-only", title: "Solo", language: "en", books: [{ title: "Solo" }] });
    expect(created.entries).toHaveLength(1);
    expect(created.entries[0]).toMatchObject({ root: "books/book_001", projectId: created.entries[0].id });
    await expect(createProject(ports, { storage: "local-only", title: " ", language: "en", books: [{ title: "x" }] })).rejects.toBeInstanceOf(ProjectPlanError);
    expect(library).toHaveLength(1);
  });
});

describe("createProject when the library cannot be saved", () => {
  it("the project is made: it is returned with a warning, not thrown, so that a retry does not make it twice", async () => {
    const { ports, store } = fakePorts();
    ports.addBooks = async () => { throw new Error("disk full"); };
    const created = await createProject(ports, { storage: "local-only", title: "Solo", language: "en", books: [{ title: "Solo" }] });
    expect(created.warning).toBe("disk full");
    expect(created.entries).toHaveLength(1);
    expect(await store().read("project.md")).not.toBeNull();
  });
});

describe("addBookToProject and addSagaToProject", () => {
  let fixture: ReturnType<typeof fakePorts>;
  beforeEach(() => { fixture = fakePorts(); });

  it("a new book in a project with a saga: one commit, its entry in the library with the saga's cache, nothing else written", async () => {
    const { ports, library, store } = fixture;
    const { entries } = await createProject(ports, { storage: "local-only", title: "Names", language: "it", saga: { title: "Names" }, books: [{ title: "Alessandro" }] });
    const sagaEntry = entries[0];
    const commit = vi.spyOn(store(), "commit");
    const outcome = await addBookToProject(ports, entries[1], { title: "Marta", sagaUid: sagaEntry.bookUid });
    expect(outcome.status).toBe("done");
    if (outcome.status !== "done") return;
    expect(commit).toHaveBeenCalledTimes(1);
    expect(outcome.paths).toContain("project.md");
    expect(outcome.paths).toContain("sagas/saga_001/saga.md");
    expect(outcome.paths).toContain("books/book_002/book.md");
    expect(outcome.entries).toMatchObject([{ name: "Marta", root: "books/book_002", projectId: sagaEntry.projectId, sagaId: sagaEntry.id, projectTitle: "Names", storageMode: "local-only" }]);
    expect(library).toHaveLength(3);
    expect((await readProjectSagaState(store())).problems).toEqual([]);
    const scope = await resolveProjectSagaScope(store(), { sagaRoot: "sagas/saga_001", bookRoot: "books/book_002" });
    expect(scope.member).toBe(true);
    expect(readProjectManifest((await store().read("project.md"))!.content).manifest!.books.map((book) => book.folder)).toEqual(["book_001", "book_002"]);
  });

  it("a standalone book in a project, from any entry of it: no saga is touched", async () => {
    const { ports, store } = fixture;
    const { entries } = await createProject(ports, { storage: "local-only", title: "A", language: "en", books: [{ title: "A" }] });
    const outcome = await addBookToProject(ports, entries[0], { title: "B" });
    expect(outcome.status).toBe("done");
    if (outcome.status === "done") expect(outcome.entries[0].sagaId).toBeUndefined();
    expect((await store().read("books/book_002/book.md"))!.content).not.toMatch(/saga:/);
  });

  it("the first book of a project that holds only a saga brings the tooling", async () => {
    const { ports, store } = fixture;
    const { entries } = await createProject(ports, { storage: "local-only", title: "Names", language: "it", saga: { title: "Names" } });
    expect(await store().read("reader/.env")).toBeNull();
    const outcome = await addBookToProject(ports, entries[0], { title: "Alessandro", sagaUid: entries[0].bookUid });
    expect(outcome.status).toBe("done");
    expect(await store().read("reader/.env")).not.toBeNull();
    expect((await store().read("books/book_001/book.md"))!.content).toMatch(/^saga: saga:sg-/m);
  });

  it("a saga in a project that has none", async () => {
    const { ports, library, store } = fixture;
    const { entries } = await createProject(ports, { storage: "local-only", title: "A", language: "en", books: [{ title: "A" }] });
    const outcome = await addSagaToProject(ports, entries[0], { title: "The cycle" });
    expect(outcome.status).toBe("done");
    expect(library.map((entry) => entry.kind ?? "book")).toEqual(["book", "saga"]);
    expect(await store().read("sagas/saga_001/saga.md")).not.toBeNull();
  });

  it("refuses without writing: no title, a working copy that is not here, a repository that is not a project; a changed file is a conflict", async () => {
    const { ports, library, store } = fixture;
    const { entries } = await createProject(ports, { storage: "local-only", title: "A", language: "en", books: [{ title: "A" }] });
    expect(await addBookToProject(ports, entries[0], { title: " " })).toEqual({ status: "refused", reason: "no-title" });
    expect(await addBookToProject({ ...ports, openProjectStore: async () => null }, entries[0], { title: "B" })).toEqual({ status: "refused", reason: "working-copy-missing" });
    const plain = { ...ports, openProjectStore: async () => new MemoryBookStore({ "book.md": "---\ntitle: X\n---\n" }) as BookStore };
    expect(await addBookToProject(plain, entries[0], { title: "B" })).toMatchObject({ status: "refused", reason: "not-a-project" });
    const racing: ProjectPorts = { ...ports, async openProjectStore() {
      const current = store();
      return { ...current, list: () => current.list(), read: (path) => current.read(path), async commit(changes, message) {
        const project = (await current.read("project.md"))!;
        await current.commit([{ path: "project.md", content: `${project.content}\n`, expectedHash: project.hash }], "someone else");
        return current.commit(changes, message);
      } } as BookStore;
    } };
    expect(await addBookToProject(racing, entries[0], { title: "B" })).toEqual({ status: "conflict" });
    expect(library).toHaveLength(1);
    expect(await store().read("books/book_002/book.md")).toBeNull();
  });

  it("a commit that landed and a library that could not be saved says so: the entry comes back at the next opening (healLibrary)", async () => {
    const { ports, library } = fixture;
    const { entries } = await createProject(ports, { storage: "local-only", title: "A", language: "en", books: [{ title: "A" }] });
    const failing: ProjectPorts = { ...ports, addBooks: async () => { throw new Error("offline"); } };
    const outcome = await addBookToProject(failing, entries[0], { title: "B" });
    expect(outcome).toMatchObject({ status: "done", warning: "offline" });
    expect(library).toHaveLength(1);
    const healing = await healLibrary(ports, entries[0]);
    expect(healing.missing.map((item) => item.item.title)).toEqual(["B"]);
    expect(healing.added).toHaveLength(1);
    expect(library.map((entry) => entry.name)).toEqual(["A", "B"]);
    expect(library[1]).toMatchObject({ root: "books/book_002", projectId: entries[0].projectId, storageMode: "local-only" });
    expect((await healLibrary(ports, entries[0])).added).toEqual([]);
  });

  it("healLibrary corrects a renamed folder and a missing title cache, keeps the id, and never removes an entry", async () => {
    const { ports, library } = fixture;
    const { entries } = await createProject(ports, { storage: "local-only", title: "A", language: "en", books: [{ title: "A" }] });
    library[0] = { ...library[0], root: "books/book_042", projectTitle: undefined } as BookEntry;
    library.push({ ...library[0], id: "stray", root: "books/book_900", bookUid: "bk-zzzzzzzzzzzz" } as BookEntry);
    const healing = await healLibrary(ports, entries[0]);
    expect(healing.corrected).toBe(1);
    expect(library[0]).toMatchObject({ id: entries[0].id, root: "books/book_001", projectTitle: "A" });
    expect(healing.orphans.map((entry) => entry.id)).toEqual(["stray"]);
    expect(library.map((entry) => entry.id)).toEqual([entries[0].id, "stray"]);
  });

  it("openProject says the working copy is not here", async () => {
    const { ports } = fixture;
    const { entries } = await createProject(ports, { storage: "local-only", title: "A", language: "en", books: [{ title: "A" }] });
    await expect(openProject({ ...ports, openProjectStore: async () => null }, entries[0])).rejects.toMatchObject({ name: "ProjectWorkingCopyMissingError" });
  });
});

describe("over the real working copy of a project on this device (IndexedDB)", () => {
  beforeEach(async () => {
    await resetLocalWorkspace();
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [] } });
  });

  it("creates a project with a saga and two books, opens each entry at its folder, adds a third book and a saga's volume in one commit each", async () => {
    const save = vi.fn(async () => true);
    const ports = browserProjectPorts({ save });
    const created = await createProject(ports, { storage: "local-only", title: "La storia dei nomi", language: "it", saga: { title: "La storia dei nomi" }, books: [{ title: "Alessandro" }, { title: "Marta" }] });
    expect(save).toHaveBeenCalledTimes(1);
    expect(useSettingsStore.getState().settings.books.map((entry) => entry.name)).toEqual(["La storia dei nomi", "Alessandro", "Marta"]);

    const { createBrowserBookStore } = await import("@/autopilot/browserStore");
    const [saga, alessandro, marta] = created.entries;
    const branch = alessandro.activeBranch!;
    expect((await createBrowserBookStore(alessandro, branch).read("book.md"))!.content).toMatch(/title: Alessandro/);
    expect((await createBrowserBookStore(marta, branch).read("book.md"))!.content).toMatch(/title: Marta/);
    expect((await createBrowserBookStore(saga, branch).read("saga.md"))!.content).toMatch(/^type: saga$/m);
    expect(await createBrowserBookStore(alessandro, branch).read("project.md")).toBeNull();

    const outcome = await addBookToProject(ports, marta, { title: "Giulia", sagaUid: saga.bookUid });
    expect(outcome.status).toBe("done");
    const giulia = useSettingsStore.getState().settings.books.find((entry) => entry.name === "Giulia")!;
    expect(giulia.root).toBe("books/book_003");
    expect((await createBrowserBookStore(giulia, branch).read("book.md"))!.content).toMatch(/title: Giulia/);
    const project = await openProject(ports, giulia);
    expect(project.manifest!.books.map((book) => book.title)).toEqual(["Alessandro", "Marta", "Giulia"]);
    expect((await readProjectSagaState(project.store)).problems).toEqual([]);
  });
});

describe("healLibrary adds what the library lacks with the saga cache", () => {
  it("a book the library lacks comes back in its saga (sagaId), with the saga's own entry", async () => {
    const { ports, library } = fakePorts();
    await createProject(ports, { storage: "local-only", title: "Names", language: "en", saga: { title: "Names" }, books: [{ title: "Alessandro" }, { title: "Marta" }] });
    const saga = library[0];
    library.splice(1, 2);
    const healing = await healLibrary(ports, saga);
    expect(healing.added.map((entry) => entry.name)).toEqual(["Alessandro", "Marta"]);
    expect(healing.added.every((entry) => entry.sagaId === saga.id && entry.projectId === saga.projectId)).toBe(true);
  });
});

describe("the first book of a saga-only project over the real working copy (IndexedDB)", () => {
  beforeEach(async () => {
    await resetLocalWorkspace();
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [] } });
  });

  it("brings the tooling (code and dot files included) into the working copy, as new files that a sync would publish", async () => {
    const ports = browserProjectPorts({ save: vi.fn(async () => true) });
    const created = await createProject(ports, { storage: "local-only", title: "Names", language: "en", saga: { title: "Names" } });
    const outcome = await addBookToProject(ports, created.entries[0], { title: "Alessandro", sagaUid: created.entries[0].bookUid });
    expect(outcome.status).toBe("done");
    const { listLocalFiles, getLocalRepository } = await import("@/repository/localRepository");
    const { captureRepositoryOperationScope } = await import("@/repository/repositoryOperationScope");
    const meta = await getLocalRepository("", "", created.entries[0].activeBranch!, captureRepositoryOperationScope());
    const paths = (await listLocalFiles(meta!.id)).map((file) => file.path);
    expect(paths).toContain("package.json");
    expect(paths.some((path) => path.startsWith("reader/"))).toBe(true);
    expect(paths).toContain("books/book_001/book.md");
    expect(paths.some((path) => /^books\/book_001\/manuscript\.yaml$/.test(path))).toBe(true);
  });
});
