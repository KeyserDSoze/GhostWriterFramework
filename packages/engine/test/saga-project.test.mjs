import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";

// A saga inside the repository of its volumes (a project): every membership operation is ONE change set over the roots, so the two sides never disagree,
// and the scope of a volume resolved over two rooted views is the scope of the two-repository model.

const NOW = new Date("2026-12-14T10:00:00.000Z");
const SG = "sg-4k2m9q7x1a0b";
const B1 = "bk-1a2b3c4d5e6f";
const B2 = "bk-7g8h9i0j1k2l";
const SAGA_ROOT = "sagas/saga_001";

function projectStore(extra = {}) {
  let manifest = engine.newProjectManifest({ title: "Names", language: "it", uid: "pj-4k2m9q7x1a0b" });
  manifest = engine.addSagaToProject(manifest, { title: "Names", uid: SG }, NOW).manifest;
  manifest = engine.addBookToProject(manifest, { title: "Alessandro", uid: B1 }, NOW).manifest;
  manifest = engine.addBookToProject(manifest, { title: "Marta", uid: B2 }, NOW).manifest;
  const sagaManifest = engine.newSagaManifest({ title: "Names", language: "it", uid: SG });
  const book = (uid, title) => Object.fromEntries(Object.entries(seedBookFiles({ title })).map(([path, content]) => [path, path === "book.md" ? content.replace("canon: draft\n", `canon: draft\nuid: ${uid}\n`) : content]));
  const files = { "project.md": engine.serializeProjectManifest(manifest), [`${SAGA_ROOT}/saga.md`]: engine.serializeSagaManifest(sagaManifest), [`${SAGA_ROOT}/book.md`]: "---\ntype: book\nid: book\nkind: saga\ntitle: Names\n---\n", [`${SAGA_ROOT}/bible/decisions.md`]: "---\ntype: bible\nid: bible:decisions\ntitle: Decisions\ndecisions: []\n---\n", ...extra };
  for (const [uid, folder, title] of [[B1, "book_001", "Alessandro"], [B2, "book_002", "Marta"]]) for (const [path, content] of Object.entries(book(uid, title))) files[`books/${folder}/${path}`] = content;
  return new MemoryBookStore(files);
}

const sides = async (store, folder) => ({ root: `books/${folder}`, file: await store.read(`books/${folder}/book.md`) });
const sagaSide = async (store) => ({ root: SAGA_ROOT, file: await store.read(`${SAGA_ROOT}/saga.md`) });

test("adding a volume is one change set, one commit: the saga lists it and its book.md names the saga", async () => {
  const store = projectStore();
  const result = engine.projectAddVolume({ saga: await sagaSide(store), book: await sides(store, "book_001"), bookUid: B1, title: "Alessandro", now: NOW });
  assert.deepEqual(result.problems, []);
  assert.deepEqual(result.changes.map((change) => `${change.root}:${change.change.path}`).sort(), ["books/book_001:book.md", `${SAGA_ROOT}:saga.md`]);
  const commit = await engine.projectCommit(store, result.changes, "Saga: add Alessandro");
  assert.ok(commit.revision !== undefined || commit);
  const state = await engine.readProjectSagaState(store);
  assert.equal(state.project, true);
  assert.deepEqual(state.problems, []);
  assert.equal(state.sagas[0].manifest.books.length, 1);
  assert.equal(state.books.find((book) => book.uid === B1).sagaRef, `saga:${SG}`);
  assert.equal(state.books.find((book) => book.uid === B2).sagaRef, undefined);
});

test("adding the second volume, reordering them and removing one each leave no membership problem", async () => {
  const store = projectStore();
  for (const [folder, uid, title] of [["book_001", B1, "Alessandro"], ["book_002", B2, "Marta"]]) {
    const added = engine.projectAddVolume({ saga: await sagaSide(store), book: await sides(store, folder), bookUid: uid, title, now: NOW });
    await engine.projectCommit(store, added.changes, `add ${title}`);
  }
  assert.deepEqual((await engine.readProjectSagaState(store)).problems, []);

  const moved = engine.projectReorderVolumes({ saga: await sagaSide(store), refs: [`book:${B2}`, `book:${B1}`], field: "reading_order" });
  assert.deepEqual(moved.changes.map((change) => change.change.path), ["saga.md"], "a reorder changes the saga only");
  await engine.projectCommit(store, moved.changes, "reorder");
  assert.deepEqual((await engine.readSagaManifest((await store.read(`${SAGA_ROOT}/saga.md`)).content).value.books.map((book) => book.ref)), [`book:${B2}`, `book:${B1}`]);

  const removed = engine.projectRemoveVolume({ saga: await sagaSide(store), book: await sides(store, "book_001"), ref: `book:${B1}`, now: NOW });
  assert.equal(removed.changes.length, 2, "the saga and the book change together");
  await engine.projectCommit(store, removed.changes, "remove");
  const state = await engine.readProjectSagaState(store);
  assert.deepEqual(state.problems, []);
  assert.equal(state.sagas[0].manifest.removed.length, 1);
  assert.equal(state.books.find((book) => book.uid === B1).sagaRef, undefined);
  assert.match((await store.read("books/book_001/book.md")).content, new RegExp(`uid: ${B1}`), "the book keeps its uid");
});

test("joining twice changes nothing; a book of another saga, with another uid or without a saga.md is refused with the reason", async () => {
  const store = projectStore();
  const first = engine.projectAddVolume({ saga: await sagaSide(store), book: await sides(store, "book_001"), bookUid: B1, title: "Alessandro", now: NOW });
  await engine.projectCommit(store, first.changes, "add");
  const again = engine.projectAddVolume({ saga: await sagaSide(store), book: await sides(store, "book_001"), bookUid: B1, title: "Alessandro", now: NOW });
  assert.deepEqual(again.changes, []);
  assert.deepEqual(again.problems, []);

  const wrongUid = engine.projectAddVolume({ saga: await sagaSide(store), book: await sides(store, "book_002"), bookUid: B1, title: "Marta", now: NOW });
  assert.match(wrongUid.problems.join(), /keeps its uid/);
  assert.deepEqual(wrongUid.changes, []);

  const other = projectStore();
  const elsewhere = await other.read("books/book_002/book.md");
  const linked = engine.linkBookToSaga(elsewhere.content, { sagaRef: "saga:sg-zzzzzzzzzzzz", bookUid: B2 });
  await other.commit([{ path: "books/book_002/book.md", content: linked.content, expectedHash: elsewhere.hash }], "link elsewhere");
  const refused = engine.projectAddVolume({ saga: await sagaSide(other), book: await sides(other, "book_002"), bookUid: B2, title: "Marta", now: NOW });
  assert.match(refused.problems.join(), /already belongs to saga:sg-zzzzzzzzzzzz/);

  const noSaga = engine.projectAddVolume({ saga: { root: SAGA_ROOT, file: null }, book: await sides(store, "book_001"), bookUid: B1, title: "x", now: NOW });
  assert.match(noSaga.problems.join(), /has no saga\.md/);
});

test("the half that is missing is written: a saga that lists a book whose book.md does not name it is completed, never duplicated", async () => {
  const store = projectStore();
  const saga = await sagaSide(store);
  const manifest = engine.addBookToSaga(engine.readSagaManifest(saga.file.content).value, { ref: `book:${B1}`, title: "Alessandro" }, NOW).manifest;
  await store.commit(engine.sagaManifestChanges(saga.file, manifest).map((change) => ({ ...change, path: `${SAGA_ROOT}/${change.path}` })), "half");
  assert.equal((await engine.readProjectSagaState(store)).problems[0].kind, "not_linked");
  const result = engine.projectAddVolume({ saga: await sagaSide(store), book: await sides(store, "book_001"), bookUid: B1, title: "Alessandro", now: NOW });
  assert.deepEqual(result.changes.map((change) => change.change.path), ["book.md"]);
  await engine.projectCommit(store, result.changes, "complete");
  assert.deepEqual((await engine.readProjectSagaState(store)).problems, []);
});

test("a stale file is never overwritten: the change expects the hash it read", async () => {
  const store = projectStore();
  const result = engine.projectAddVolume({ saga: await sagaSide(store), book: await sides(store, "book_001"), bookUid: B1, title: "Alessandro", now: NOW });
  const current = await store.read(`${SAGA_ROOT}/saga.md`);
  await store.commit([{ path: `${SAGA_ROOT}/saga.md`, content: `${current.content}\nchanged\n`, expectedHash: current.hash }], "someone else");
  await assert.rejects(engine.projectCommit(store, result.changes, "add"), engine.BookConflictError);
  assert.equal((await store.read("books/book_001/book.md")).content.includes("saga:"), false, "the commit is atomic: the book was not written either");
});

test("readProjectSagaState of a schema-1 repository says it is not a project", async () => {
  const state = await engine.readProjectSagaState(new MemoryBookStore(seedBookFiles({ title: "Plain" })));
  assert.deepEqual(state, { project: false, sagas: [], books: [], problems: [] });
});

test("the scope of a volume over two rooted views of one repository is the scope over two repositories: provenance, inheritance, the duplicate that is a conflict", async () => {
  const sagaFiles = {
    "characters/mira.md": "---\ntype: character\nid: character:mira\nname: Mira Vale\nsummary: The glassmaker's daughter.\n---\n\nMira.\n",
    "locations/harbor.md": "---\ntype: location\nid: location:harbor\nname: Glass Harbor\n---\n",
    "bible/decisions.md": "---\ntype: bible\nid: bible:decisions\ntitle: Decisions\ndecisions:\n  - id: d-001\n    decision: Mira never leaves.\n    by: author\n    status: locked\n    avoid: [\"Mira leaves the harbor\"]\n---\n",
  };
  const bookFiles = {
    "locations/harbor.md": "---\ntype: location\nid: location:harbor\nname: The harbor\n---\n",
    "bible/decisions.md": "---\ntype: bible\nid: bible:decisions\ntitle: Decisions\ndecisions:\n  - id: d-100\n    decision: Mira leaves the harbor in chapter 3.\n    by: author\n    status: locked\n---\n",
  };
  const store = projectStore();
  const sagaManifest = engine.addBookToSaga(engine.readSagaManifest((await store.read(`${SAGA_ROOT}/saga.md`)).content).value, { ref: `book:${B1}`, title: "Alessandro" }, NOW).manifest;
  const changes = [{ path: `${SAGA_ROOT}/saga.md`, content: engine.serializeSagaManifest(sagaManifest) }];
  for (const [path, content] of Object.entries(sagaFiles)) changes.push({ path: `${SAGA_ROOT}/${path}`, content });
  for (const [path, content] of Object.entries(bookFiles)) changes.push({ path: `books/book_001/${path}`, content });
  await store.commit(await Promise.all(changes.map(async (change) => ({ ...change, expectedHash: (await store.read(change.path))?.hash ?? null }))), "fixtures");
  const link = engine.projectAddVolume({ saga: await sagaSide(store), book: await sides(store, "book_001"), bookUid: B1, title: "Alessandro", now: NOW });
  await engine.projectCommit(store, link.changes, "join");

  const inProject = await engine.resolveProjectSagaScope(store, { sagaRoot: SAGA_ROOT, bookRoot: "books/book_001" });
  const separate = engine.resolveSagaScope({
    saga: { manifest: engine.readSagaManifest((await store.read(`${SAGA_ROOT}/saga.md`)).content).value, files: await engine.loadSagaScopeFiles(engine.rootedStore(store, SAGA_ROOT)) },
    book: { uid: B1, files: await engine.loadSagaScopeFiles(engine.rootedStore(store, "books/book_001")) },
  });
  assert.deepEqual(inProject, separate);
  assert.equal(inProject.member, true);
  assert.equal(inProject.saga, `saga:${SG}`);
  assert.ok(inProject.canon.some((item) => item.ref === `saga:${SG}/character:mira` && item.scope === "saga" && item.provenance.repository === `saga:${SG}`));
  assert.ok(inProject.conflicts.some((conflict) => conflict.kind === "duplicate_entity"), "the harbor of the book duplicates the saga's");
  assert.ok(inProject.conflicts.some((conflict) => conflict.kind === "lock_conflict"), "the two locked decisions cannot both hold");
});

test("a volume of a saga the book does not belong to resolves to nothing (legacy), as before", async () => {
  const store = projectStore();
  const scope = await engine.resolveProjectSagaScope(store, { sagaRoot: SAGA_ROOT, bookRoot: "books/book_002" });
  assert.equal(scope.member, false);
  assert.deepEqual(scope.canon.filter((item) => item.scope === "saga"), []);
});
