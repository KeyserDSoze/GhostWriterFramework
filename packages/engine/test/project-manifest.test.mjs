import test from "node:test";
import assert from "node:assert/strict";
import {
  PROJECT_SCHEMA_VERSION, addBookToProject, addSagaToProject, allocateFolder, detectLayout, detectStoreLayout, entityRoots, isUid, newProjectManifest, newUid,
  projectProblems, readProjectManifest, removeFromProject, serializeProjectManifest, ProjectManifestError, UID_PREFIXES,
} from "../dist/index.js";
import { MemoryBookStore } from "../dist/testing/index.js";

const NOW = new Date("2026-12-14T10:00:00.000Z");

function sample() {
  let manifest = newProjectManifest({ title: "La storia dei nomi", language: "it", description: "Free text.", uid: "pj-4k2m9q7x1a0b" });
  manifest = addSagaToProject(manifest, { title: "La storia dei nomi", uid: "sg-4k2m9q7x1a0b" }, NOW).manifest;
  manifest = addBookToProject(manifest, { title: "Alessandro", uid: "bk-1a2b3c4d5e6f" }, NOW).manifest;
  manifest = addBookToProject(manifest, { title: "Marta", uid: "bk-7g8h9i0j1k2l" }, new Date("2026-12-20T10:00:00.000Z")).manifest;
  return manifest;
}

test("pj is a uid prefix", () => {
  assert.equal(UID_PREFIXES.project, "pj");
  assert.ok(isUid(newUid("project"), "project"));
  assert.ok(isUid("pj-4k2m9q7x1a0b"));
  assert.ok(!isUid("pj-4k2m9q7x1a0b", "book"));
});

test("the manifest round-trips through project.md with schema_version", () => {
  const manifest = sample();
  const text = serializeProjectManifest(manifest);
  assert.match(text, /^---\ntype: project\nid: project:pj-4k2m9q7x1a0b\nuid: pj-4k2m9q7x1a0b\nschema_version: 2\n/);
  const read = readProjectManifest(text);
  assert.deepEqual(read.problems, []);
  assert.deepEqual(read.manifest, manifest);
  assert.equal(serializeProjectManifest(read.manifest), text);
  assert.equal(read.manifest.schemaVersion, PROJECT_SCHEMA_VERSION);
});

test("removed and imported round-trip, and unknown keys are kept", () => {
  let manifest = sample();
  manifest = removeFromProject(manifest, "bk-7g8h9i0j1k2l", NOW, "merged into Alessandro").manifest;
  manifest = { ...manifest, imported: [{ uid: "bk-1a2b3c4d5e6f", from: "owner/repo", sha: "3f2a", at: NOW.toISOString(), how: "snapshot" }] };
  const text = serializeProjectManifest(manifest).replace("language: it", "language: it\nfuture_key: 42");
  const read = readProjectManifest(text);
  assert.deepEqual(read.problems, []);
  assert.equal(read.manifest.removed[0].folder, "book_002");
  assert.equal(read.manifest.imported[0].from, "owner/repo");
  assert.deepEqual(read.manifest.extra, { future_key: 42 });
  assert.match(serializeProjectManifest(read.manifest), /future_key: 42/);
});

test("a file that cannot be read whole gives no manifest and says why", () => {
  for (const [raw, expected] of [
    [null, /empty/],
    ["", /empty/],
    ["no frontmatter", /no frontmatter/],
    ["---\ntitle: [x\n---\n", /cannot be read/],
    ["---\ntype: saga\nuid: pj-4k2m9q7x1a0b\nschema_version: 2\n---\n", /type must be project/],
    ["---\ntype: project\nuid: nope\nschema_version: 2\n---\n", /project uid/],
    ["---\ntype: project\nuid: pj-4k2m9q7x1a0b\n---\n", /schema_version is missing/],
    ["---\ntype: project\nuid: pj-4k2m9q7x1a0b\nschema_version: 2\nbooks:\n  - { uid: bk-1a2b3c4d5e6f, folder: wrong }\n---\n", /not a book folder/],
    ["---\ntype: project\nuid: pj-4k2m9q7x1a0b\nschema_version: 2\nbooks: nope\n---\n", /must be a list/],
  ]) {
    const { manifest, problems } = readProjectManifest(raw);
    assert.equal(manifest, null, String(raw));
    assert.match(problems.join(";"), expected);
  }
});

test("a newer schema is read as unusable and never serialized", () => {
  const raw = "---\ntype: project\nuid: pj-4k2m9q7x1a0b\nschema_version: 3\n---\n";
  const { manifest, problems } = readProjectManifest(raw);
  assert.equal(manifest, null);
  assert.match(problems.join(";"), /newer version of Narrarium/);
  assert.throws(() => serializeProjectManifest({ ...sample(), schemaVersion: 3 }), ProjectManifestError);
  const layout = detectLayout((p) => (p === "project.md" ? raw : null), new Set(["project.md"]));
  assert.deepEqual([layout.schema, layout.reason, layout.schemaVersion], ["unsupported", "newer_schema", 3]);
});

test("duplicates and bad values are problems, and serialize refuses them", () => {
  const manifest = sample();
  const twice = { ...manifest, books: [manifest.books[0], { ...manifest.books[1], uid: manifest.books[0].uid }] };
  assert.throws(() => serializeProjectManifest(twice), (error) => error instanceof ProjectManifestError && /listed twice/.test(error.message));
});

test("allocateFolder: max of manifest, removed and directories + 1, never reused, three digits", () => {
  const manifest = sample();
  assert.equal(allocateFolder(manifest, "book"), "book_003");
  assert.equal(allocateFolder(manifest, "saga"), "saga_002");
  assert.equal(allocateFolder(manifest, "book", ["book_007"]), "book_008");
  const removed = removeFromProject(manifest, "bk-7g8h9i0j1k2l", NOW).manifest;
  assert.equal(allocateFolder(removed, "book"), "book_003");
  assert.equal(allocateFolder({ books: [], sagas: [], removed: [] }, "book"), "book_001");
  assert.equal(allocateFolder({ books: [{ folder: "book_999" }], sagas: [], removed: [] }, "book"), "book_1000");
});

test("addBookToProject: refuses a duplicate uid, a bad uid, an empty title; adds a new uid otherwise", () => {
  const manifest = sample();
  assert.equal(addBookToProject(manifest, { title: "X", uid: "bk-1a2b3c4d5e6f" }, NOW).item, null);
  assert.match(addBookToProject(manifest, { title: "X", uid: "sg-4k2m9q7x1a0b" }, NOW).problems.join(), /not a book uid/);
  assert.match(addBookToProject(manifest, { title: " " }, NOW).problems.join(), /no title/);
  const added = addBookToProject(manifest, { title: "Nuovo" }, NOW);
  assert.deepEqual(added.problems, []);
  assert.equal(added.item.folder, "book_003");
  assert.ok(isUid(added.item.uid, "book"));
  assert.equal(added.manifest.books.length, 3);
  assert.equal(manifest.books.length, 2);
});

test("removeFromProject keeps the folder in removed and refuses an unknown uid", () => {
  const manifest = sample();
  const result = removeFromProject(manifest, "bk-1a2b3c4d5e6f", NOW, "why");
  assert.deepEqual(result.manifest.books.map((item) => item.folder), ["book_002"]);
  assert.deepEqual(result.manifest.removed.map((entry) => [entry.kind, entry.folder, entry.reason]), [["book", "book_001", "why"]]);
  assert.match(removeFromProject(manifest, "bk-zzzzzzzzzzzz", NOW).problems.join(), /not in the project/);
});

test("projectProblems: missing folder, stale title, unlisted folder, saga lists an unknown book, reserved canon", () => {
  const manifest = sample();
  const tree = new Set(["project.md", "books/book_001/book.md", "books/book_009/book.md", "sagas/saga_001/book.md", "canon/world.md"]);
  const problems = projectProblems(manifest, tree, new Map([["bk-1a2b3c4d5e6f", "Alessandro Magno"]]), new Map([["sg-4k2m9q7x1a0b", ["bk-1a2b3c4d5e6f", "bk-nnnnnnnnnnnn"]]]));
  assert.deepEqual(problems.map((problem) => problem.code).sort(), ["canon_reserved", "folder_missing", "folder_unlisted", "saga_lists_unknown_book", "title_stale"]);
  assert.deepEqual(projectProblems(manifest, new Set(["books/book_001/book.md", "books/book_002/book.md", "sagas/saga_001/book.md"])), []);
});

test("detectLayout: schema 1 book, saga, empty, unknown; schema 2; unreadable", () => {
  const files = (record) => [(p) => record[p] ?? null, new Set(Object.keys(record))];
  assert.deepEqual(detectLayout(...files({ "book.md": "---\ntitle: x\n---\n", "chapters/a.md": "" })), { schema: 1, kind: "book" });
  assert.deepEqual(detectLayout(...files({ "book.md": "---\nkind: saga\n---\n" })), { schema: 1, kind: "saga" });
  assert.deepEqual(detectLayout(...files({ "saga.md": "x" })), { schema: 1, kind: "saga" });
  assert.deepEqual(detectLayout(...files({})), { schema: 1, kind: "empty" });
  assert.deepEqual(detectLayout(...files({ "readme.txt": "x" })), { schema: 1, kind: "unknown" });
  const manifest = sample();
  const two = detectLayout(...files({ "project.md": serializeProjectManifest(manifest) }));
  assert.equal(two.schema, 2);
  assert.deepEqual(two.manifest, manifest);
  const broken = detectLayout(...files({ "project.md": "garbage" }));
  assert.deepEqual([broken.schema, broken.reason], ["unsupported", "unreadable"]);
});

test("entityRoots: schema 1 is the degenerate project; schema 2 lists sagas then books", async () => {
  assert.deepEqual(entityRoots({ schema: 1, kind: "book" }), [{ kind: "book", root: "" }]);
  assert.deepEqual(entityRoots({ schema: 1, kind: "saga" }), [{ kind: "saga", root: "" }]);
  assert.deepEqual(entityRoots({ schema: 1, kind: "empty" }), []);
  const manifest = sample();
  const roots = entityRoots({ schema: 2, manifest, problems: [] });
  assert.deepEqual(roots.map((root) => [root.kind, root.root, root.uid]), [["saga", "sagas/saga_001", "sg-4k2m9q7x1a0b"], ["book", "books/book_001", "bk-1a2b3c4d5e6f"], ["book", "books/book_002", "bk-7g8h9i0j1k2l"]]);
  assert.deepEqual(entityRoots({ schema: "unsupported", reason: "unreadable", problems: [] }), []);
  const store = new MemoryBookStore({ "project.md": serializeProjectManifest(manifest) });
  assert.equal((await detectStoreLayout(store)).schema, 2);
  assert.deepEqual(await detectStoreLayout(new MemoryBookStore({ "book.md": "---\ntitle: x\n---\n" })), { schema: 1, kind: "book" });
});
