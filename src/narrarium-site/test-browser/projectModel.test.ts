import { describe, expect, it } from "vitest";
import { MemoryBookStore } from "narrarium-engine/testing";
import { BookConflictError, detectStoreLayout, entityRoots, projectCommit, readProjectManifest, readProjectSagaState, readSagaManifest, readBookSagaLink, resolveProjectSagaScope, type BookStore } from "narrarium-engine";
import { isSiteOwnedPath, loadBookTemplate, templateFiles, type BookTemplate } from "@/narrarium/bookTemplate";
import { bookFolderFiles, projectReadme } from "@/project/projectFiles";
import { planBookInProject, planNewProject, planPaths, planSagaInProject, projectHasTooling, type ProjectSnapshot } from "@/project/projectModel";
import { libraryItems, entriesOfProject, projectTitleOf } from "@/project/projectCatalog";
import { reconcileLibrary } from "@/project/projectLibrary";
import type { BookEntry } from "@/types/settings";

// The planners of a project are pure: they take what was read and return the files or the change set. No component, no IndexedDB, no network.

const NOW = new Date("2026-12-14T10:00:00.000Z");
const template: BookTemplate = await loadBookTemplate();
const filesOf = (plan: { files: Array<{ path: string; content: string }> }) => Object.fromEntries(plan.files.map((file) => [file.path, file.content]));
const storeOf = (plan: { files: Array<{ path: string; content: string }> }) => new MemoryBookStore(filesOf(plan));

async function snapshotOf(store: BookStore, sagaFolder?: string): Promise<ProjectSnapshot> {
  return { projectFile: await store.read("project.md"), paths: (await store.list()).map((entry) => entry.path), ...(sagaFolder ? { saga: await store.read(`sagas/${sagaFolder}/saga.md`) } : {}) };
}

describe("a new project", () => {
  it("the template carries the tooling and none of the files the site writes itself", () => {
    expect(Object.keys(template.files).some((path) => path === "project.md" || path === "README.md" || path === "books/book_001/book.md")).toBe(false);
  });

  it("with one book: project.md of schema 2, the book in books/book_001 with its uid, the tooling once at the root, no book at the root", async () => {
    const plan = planNewProject(template, { title: "Alessandro", language: "it", books: [{ title: "Alessandro" }] }, NOW);
    expect(plan.problems).toEqual([]);
    const files = filesOf(plan);
    const manifest = readProjectManifest(files["project.md"]).manifest!;
    expect(manifest.schemaVersion).toBe(2);
    expect(manifest.books).toHaveLength(1);
    expect(manifest.sagas).toHaveLength(0);
    expect(manifest.books[0]).toMatchObject({ folder: "book_001", title: "Alessandro", uid: plan.entities[0].uid });
    expect(files["books/book_001/book.md"]).toMatch(new RegExp(`^uid: ${manifest.books[0].uid}$`, "m"));
    expect(files["books/book_001/book.md"]).toMatch(/^language: it$/m);
    expect(files["book.md"]).toBeUndefined();
    expect(files["books/book_001/README.md"]).toBeUndefined();
    expect(files["books/book_001/manuscript.yaml"]).toBeDefined();
    expect(files["manuscript.yaml"]).toBeUndefined();
    for (const path of ["README.md", "package.json", "opencode.jsonc", ".github/workflows/deploy-reader-pages.yml", "reader/.env", "scripts/run-manuscript.mjs", "books/book_001/chapters/.gitkeep"].filter((path) => !path.endsWith(".gitkeep"))) expect(files[path], path).toBeDefined();
    expect(files["reader/.env"]).toMatch(/^NARRARIUM_BOOK_ROOT=\.\.\/books\/book_001$/m);
    expect(files["README.md"]).toMatch(/^# Alessandro/);
    expect(JSON.parse(files["package.json"]).name).toBe("alessandro");
    expect(projectHasTooling(Object.keys(files))).toBe(true);
    const layout = await detectStoreLayout(storeOf(plan));
    expect(layout.schema).toBe(2);
    expect(entityRoots(layout).map((root) => root.root)).toEqual(["books/book_001"]);
  });

  it("with a saga and two books: the saga's folder, the volumes in reading order, every back-link, and no membership problem", async () => {
    const plan = planNewProject(template, { title: "La storia dei nomi", language: "it", saga: { title: "La storia dei nomi", description: "Una saga." }, books: [{ title: "Alessandro" }, { title: "Marta" }] }, NOW);
    expect(plan.problems).toEqual([]);
    expect(plan.entities.map((entity) => `${entity.kind}:${entity.root}`)).toEqual(["saga:sagas/saga_001", "book:books/book_001", "book:books/book_002"]);
    const files = filesOf(plan);
    for (const path of ["sagas/saga_001/saga.md", "sagas/saga_001/book.md", "sagas/saga_001/bible/decisions.md", "books/book_001/book.md", "books/book_002/book.md"]) expect(files[path], path).toBeDefined();
    const saga = readSagaManifest(files["sagas/saga_001/saga.md"]).value;
    expect(saga.books.map((book) => [book.title, book.readingOrder])).toEqual([["Alessandro", 1], ["Marta", 2]]);
    expect(saga.description).toBe("Una saga.");
    for (const book of plan.entities.filter((entity) => entity.kind === "book")) {
      const link = readBookSagaLink(files[`${book.root}/book.md`]).value;
      expect(link).toEqual({ uid: book.uid, saga: saga.id });
    }
    const state = await readProjectSagaState(storeOf(plan));
    expect(state.project).toBe(true);
    expect(state.problems).toEqual([]);
    expect(state.sagas).toHaveLength(1);
    expect(state.books).toHaveLength(2);
    const scope = await resolveProjectSagaScope(storeOf(plan), { sagaRoot: "sagas/saga_001", bookRoot: "books/book_001" });
    expect(scope.member).toBe(true);
    expect(scope.conflicts).toEqual([]);
  });

  it("with a saga and no book: a container with no tooling and no template needed", () => {
    const plan = planNewProject(null, { title: "La storia dei nomi", language: "it", saga: { title: "La storia dei nomi" } }, NOW);
    expect(plan.problems).toEqual([]);
    expect(Object.keys(filesOf(plan)).sort()).toEqual(["README.md", "project.md", "sagas/saga_001/bible/decisions.md", "sagas/saga_001/book.md", "sagas/saga_001/saga.md"]);
    const manifest = readProjectManifest(filesOf(plan)["project.md"]).manifest!;
    expect(manifest.books).toEqual([]);
    expect(manifest.sagas).toHaveLength(1);
    expect(projectHasTooling(Object.keys(filesOf(plan)))).toBe(false);
  });

  it("refuses a project with no title, or with a book and no template, and writes no file", () => {
    expect(planNewProject(null, { title: " ", language: "en", saga: { title: "x" } }, NOW)).toMatchObject({ files: [], entities: [] });
    expect(planNewProject(null, { title: " ", language: "en" }, NOW).problems.join()).toMatch(/no title/);
    const noTemplate = planNewProject(null, { title: "X", language: "en", books: [{ title: "Y" }] }, NOW);
    expect(noTemplate.problems.join()).toMatch(/template/);
    expect(noTemplate.files).toEqual([]);
  });

  it("the outline of the size a book starts from is written into its folder", () => {
    const plan = planNewProject(template, { title: "T", language: "en", books: [{ title: "T", startFiles: [{ path: "outline/book.md", content: "brief" }] }] }, NOW);
    expect(filesOf(plan)["books/book_001/outline/book.md"]).toBe("brief");
  });

  it("the scaffold of a book lacks only the book's manuscript.yaml of the template's own book, which a book made with the template gets", () => {
    const own = bookFolderFiles(null, { title: "Probe", language: "en", uid: "bk-aaaaaaaaaaaa" });
    const ownPaths = new Set(own.map((file) => file.path));
    const templateBook = templateFiles(template, "Probe").filter((file) => file.path.startsWith("books/book_001/")).map((file) => file.path.slice("books/book_001/".length)).filter((path) => !isSiteOwnedPath(path));
    expect(templateBook.filter((path) => !ownPaths.has(path))).toEqual(["manuscript.yaml"]);
    const withTemplate = bookFolderFiles(template, { title: "Probe", language: "en", uid: "bk-aaaaaaaaaaaa" });
    expect(withTemplate.map((file) => file.path)).toEqual([...ownPaths, "manuscript.yaml"].sort());
    expect(withTemplate.find((file) => file.path === "manuscript.yaml")!.content).toMatch(/output_dir: build/);
  });

  it("the README says what is where", () => {
    expect(projectReadme("Names", ["book_001"])).toContain("`books/book_001/` is a book");
    expect(projectReadme("Names", [])).toContain("`books/` will hold the books");
  });
});

describe("a book in a project that exists", () => {
  it("is one change set: its folder, its line in project.md, and nothing at the root of a project that has its tooling", async () => {
    const created = planNewProject(template, { title: "Alessandro", language: "it", books: [{ title: "Alessandro" }] }, NOW);
    const store = storeOf(created);
    const plan = planBookInProject(await snapshotOf(store), { title: "Marta" }, NOW);
    expect(plan.problems).toEqual([]);
    expect(plan.entities).toMatchObject([{ kind: "book", folder: "book_002", root: "books/book_002", title: "Marta" }]);
    const paths = planPaths(plan);
    expect(paths).toContain("project.md");
    expect(paths).toContain("books/book_002/book.md");
    expect(paths.every((path) => path === "project.md" || path.startsWith("books/book_002/"))).toBe(true);
    expect(plan.changes.find((change) => change.change.path === "project.md")!.change.expectedHash).toBe((await store.read("project.md"))!.hash);
    expect(plan.changes.filter((change) => change.root === "books/book_002").every((change) => change.change.expectedHash === null)).toBe(true);
    await projectCommit(store, plan.changes, plan.message);
    const manifest = readProjectManifest((await store.read("project.md"))!.content).manifest!;
    expect(manifest.books.map((book) => book.folder)).toEqual(["book_001", "book_002"]);
    expect(plan.manifest!.books[1].uid).toBe(manifest.books[1].uid);
    expect(entityRoots(await detectStoreLayout(store)).map((root) => root.root)).toEqual(["books/book_001", "books/book_002"]);
  });

  it("never reuses a folder: one that exists on disk, or was removed, is skipped", async () => {
    const store = storeOf(planNewProject(template, { title: "A", language: "en", books: [{ title: "A" }] }, NOW));
    await store.commit([{ path: "books/book_005/book.md", content: "stray", expectedHash: null }], "stray folder");
    const plan = planBookInProject(await snapshotOf(store), { title: "B" }, NOW);
    expect(plan.entities[0].folder).toBe("book_006");
  });

  it("joins a saga in the same change set: the volume, the link and the project's line together, and no membership problem afterwards", async () => {
    const created = planNewProject(template, { title: "Names", language: "it", saga: { title: "Names" }, books: [{ title: "Alessandro" }] }, NOW);
    const store = storeOf(created);
    const sagaUid = created.entities.find((entity) => entity.kind === "saga")!.uid;
    const plan = planBookInProject(await snapshotOf(store, "saga_001"), { title: "Marta", sagaUid }, NOW);
    expect(plan.problems).toEqual([]);
    expect(planPaths(plan).sort()).toEqual(expect.arrayContaining(["project.md", "sagas/saga_001/saga.md", "books/book_002/book.md"]));
    expect(plan.entities[0].sagaRef).toBe(`saga:${sagaUid}`);
    await projectCommit(store, plan.changes, plan.message);
    const state = await readProjectSagaState(store);
    expect(state.problems).toEqual([]);
    expect(state.sagas[0].manifest.books.map((book) => [book.title, book.readingOrder])).toEqual([["Alessandro", 1], ["Marta", 2]]);
    expect(state.books.every((book) => book.sagaRef === `saga:${sagaUid}`)).toBe(true);
  });

  it("a stale file is never overwritten: the commit fails whole when project.md changed after it was read", async () => {
    const store = storeOf(planNewProject(template, { title: "A", language: "en", books: [{ title: "A" }] }, NOW));
    const plan = planBookInProject(await snapshotOf(store), { title: "B" }, NOW);
    const current = (await store.read("project.md"))!;
    await store.commit([{ path: "project.md", content: `${current.content}\n`, expectedHash: current.hash }], "someone else");
    await expect(projectCommit(store, plan.changes, plan.message)).rejects.toBeInstanceOf(BookConflictError);
    expect(await store.read("books/book_002/book.md")).toBeNull();
  });

  it("the first book of a project that holds only a saga brings the tooling; without the template it says so", async () => {
    const store = storeOf(planNewProject(null, { title: "Names", language: "it", saga: { title: "Names" } }, NOW));
    const snapshot = await snapshotOf(store, "saga_001");
    const sagaUid = readProjectManifest(snapshot.projectFile!.content).manifest!.sagas[0].uid;
    const without = planBookInProject(snapshot, { title: "Alessandro", sagaUid }, NOW);
    expect(without.problems).toEqual([]);
    expect(without.toolingMissing).toBe(true);
    expect(planPaths(without).some((path) => path.startsWith("reader/"))).toBe(false);
    const withTemplate = planBookInProject(snapshot, { title: "Alessandro", sagaUid, template }, NOW);
    expect(withTemplate.toolingMissing).toBe(false);
    const paths = planPaths(withTemplate);
    expect(paths).toContain("reader/.env");
    expect(paths).toContain(".github/workflows/deploy-reader-pages.yml");
    expect(paths).toContain("books/book_001/book.md");
    await projectCommit(store, withTemplate.changes, withTemplate.message);
    expect(projectHasTooling((await store.list()).map((entry) => entry.path))).toBe(true);
    expect((await readProjectSagaState(store)).problems).toEqual([]);
  });

  it("refuses with the reason and no change: not a project, a saga the project does not list, a saga.md missing", async () => {
    const plain = new MemoryBookStore({ "book.md": "---\ntitle: X\n---\n" });
    const notProject = planBookInProject(await snapshotOf(plain), { title: "B" }, NOW);
    expect(notProject.changes).toEqual([]);
    expect(notProject.problems.join()).toMatch(/no project\.md/);
    const store = storeOf(planNewProject(template, { title: "A", language: "en", books: [{ title: "A" }] }, NOW));
    expect(planBookInProject(await snapshotOf(store), { title: "B", sagaUid: "sg-aaaaaaaaaaaa" }, NOW).problems.join()).toMatch(/does not list the saga/);
    expect(planBookInProject(await snapshotOf(store), { title: " " }, NOW).problems.join()).toMatch(/no title/);
  });
});

describe("a saga in a project that exists", () => {
  it("is its folder and its line in project.md, in one change set", async () => {
    const store = storeOf(planNewProject(template, { title: "A", language: "en", books: [{ title: "A" }] }, NOW));
    const plan = planSagaInProject(await snapshotOf(store), { title: "The cycle", description: "d" }, NOW);
    expect(plan.problems).toEqual([]);
    expect(planPaths(plan).sort()).toEqual(["project.md", "sagas/saga_001/bible/decisions.md", "sagas/saga_001/book.md", "sagas/saga_001/saga.md"]);
    await projectCommit(store, plan.changes, plan.message);
    const manifest = readProjectManifest((await store.read("project.md"))!.content).manifest!;
    expect(manifest.sagas).toMatchObject([{ folder: "saga_001", title: "The cycle" }]);
    expect(readSagaManifest((await store.read("sagas/saga_001/saga.md"))!.content).value.uid).toBe(manifest.sagas[0].uid);
  });
});

const entry = (over: Partial<BookEntry> & { id: string }): BookEntry => ({ owner: "o", repo: "r", name: over.id, tokenIndex: null, addedAt: "2026-12-01T00:00:00.000Z", ...over });

describe("the library of projects", () => {
  const manifest = readProjectManifest(filesOf(planNewProject(template, { title: "Names", language: "it", saga: { title: "Names" }, books: [{ title: "A" }, { title: "B" }] }, NOW))["project.md"]).manifest!;
  const [sagaItem, bookA, bookB] = [manifest.sagas[0], manifest.books[0], manifest.books[1]];

  it("groups a project with several books or a saga, and shows a single-book project as the book", () => {
    const books: BookEntry[] = [
      entry({ id: "plain" }),
      entry({ id: "solo", projectId: "solo", root: "books/book_001", name: "Solo" }),
      entry({ id: "p1", projectId: "p1", root: "books/book_001", name: "A", projectTitle: "Names" }),
      entry({ id: "p2", projectId: "p1", root: "books/book_002", name: "B", projectTitle: "Names" }),
      entry({ id: "s1", kind: "saga", projectId: "p1", root: "sagas/saga_001", name: "Names" }),
      entry({ id: "legacySaga", kind: "saga", name: "Old saga" }),
      entry({ id: "sagaOnly", kind: "saga", projectId: "sagaOnly", root: "sagas/saga_001", name: "Only a saga" }),
    ];
    const items = libraryItems(books);
    expect(items.map((item) => (item.kind === "project" ? `project:${item.project.projectId}` : `${item.kind}:${item.entry.id}`))).toEqual(["book:plain", "book:solo", "project:p1", "saga:legacySaga", "project:sagaOnly"]);
    const project = items.find((item) => item.kind === "project" && item.project.projectId === "p1");
    expect(project && project.kind === "project" && project.project.books.map((book) => book.id)).toEqual(["p1", "p2"]);
    expect(project && project.kind === "project" && project.project.sagas.map((saga) => saga.id)).toEqual(["s1"]);
    expect(project && project.kind === "project" && project.project.title).toBe("Names");
    expect(entriesOfProject(books, "p1").map((item) => item.id)).toEqual(["p1", "p2", "s1"]);
    expect(projectTitleOf([entry({ id: "x", name: "First" })])).toBe("First");
  });

  it("reconcileLibrary lists what the library lacks, corrects a renamed folder and a missing uid, and only reports an entry the project does not list", () => {
    const entries = [
      entry({ id: "s", kind: "saga", projectId: "s", root: sagaItem.folder ? `sagas/${sagaItem.folder}` : "", bookUid: sagaItem.uid, projectTitle: "Names" }),
      entry({ id: "a", projectId: "s", root: "books/book_099", bookUid: bookA.uid, projectTitle: "Old title" }),
      entry({ id: "b", projectId: "s", root: `books/${bookB.folder}` }),
      entry({ id: "ghost", projectId: "s", root: "books/book_777", bookUid: "bk-zzzzzzzzzzzz" }),
    ];
    const result = reconcileLibrary(manifest, entries);
    expect(result.missing).toEqual([]);
    expect(result.fixes).toEqual([
      { id: "a", set: { root: "books/book_001", projectTitle: "Names" } },
      { id: "b", set: { bookUid: bookB.uid, projectTitle: "Names" } },
    ]);
    expect(result.orphans.map((orphan) => orphan.id)).toEqual(["ghost"]);
    const lacking = reconcileLibrary(manifest, [entries[0]]);
    expect(lacking.missing.map((item) => `${item.kind}:${item.root}`)).toEqual(["book:books/book_001", "book:books/book_002"]);
    expect(lacking.fixes).toEqual([]);
  });

  it("reconcileLibrary never gives an entry the uid of another book: an entry whose uid the project does not list is an orphan, also when its folder holds another book; one uid is one entry", () => {
    const stale = entry({ id: "stale", projectId: "s", root: `books/${bookA.folder}`, bookUid: "bk-oldoldoldold" });
    const real = entry({ id: "real", projectId: "s", root: `books/${bookB.folder}`, bookUid: bookB.uid });
    const twin = entry({ id: "twin", projectId: "s", root: `books/${bookB.folder}`, bookUid: bookB.uid });
    const result = reconcileLibrary(manifest, [stale, real, twin]);
    expect(result.orphans.map((orphan) => orphan.id)).toEqual(["stale", "twin"]);
    expect(result.fixes.map((fix) => fix.id)).toEqual(["real"]);
    expect(result.fixes[0].set.bookUid).toBeUndefined();
    expect(result.missing.filter((item) => item.kind === "book").map((item) => item.item.uid)).toEqual([bookA.uid]);
  });
});
