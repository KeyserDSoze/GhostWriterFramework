import test, { after } from "node:test";
import assert from "node:assert/strict";
import { RootedStorePathError, joinRoot, normalizeRoot, projectCommit, rootedStore, stripRoot, BookConflictError } from "../dist/index.js";
import { rootedStoreConformanceCases } from "../dist/testing/index.js";
import { browserLikeFactory, cleanup, createFileStoreFactory, memoryFactory } from "./helpers/layout-stores.mjs";

const created = [];
after(() => cleanup(created));

const factories = { "memory store": memoryFactory, "file store": createFileStoreFactory(created), "browser-like store": browserLikeFactory };
for (const [label, factory] of Object.entries(factories)) {
  for (const testCase of rootedStoreConformanceCases(factory)) test(`rootedStore conformance (${label}): ${testCase.name}`, testCase.run);
}

test("normalizeRoot, joinRoot and stripRoot", () => {
  assert.equal(normalizeRoot(""), "");
  assert.equal(normalizeRoot("books/book_001"), "books/book_001");
  assert.throws(() => normalizeRoot("books/"), RootedStorePathError);
  assert.throws(() => normalizeRoot(".."), RootedStorePathError);
  assert.equal(joinRoot("books/book_001", "chapters/a.md"), "books/book_001/chapters/a.md");
  assert.equal(joinRoot("", "a.md"), "a.md");
  assert.throws(() => joinRoot("books/book_001", "../x"), RootedStorePathError);
  assert.equal(stripRoot("books/book_001", "books/book_001/a.md"), "a.md");
  assert.equal(stripRoot("books/book_001", "books/book_0011/a.md"), null);
  assert.equal(stripRoot("books/book_001", "books/book_001"), null);
  assert.equal(stripRoot("", "a.md"), "a.md");
});

test("a conflict through a rooted view names the relative path", async () => {
  const { store } = await memoryFactory({ "books/book_001/book.md": "x" });
  const view = rootedStore(store, "books/book_001");
  await assert.rejects(view.commit([{ path: "book.md", content: "y", expectedHash: "0".repeat(64) }], "m"), (error) => error instanceof BookConflictError && error.path === "book.md" && !error.message.includes("books/"));
});

test("projectCommit: one atomic commit over several roots", async () => {
  const { store, files } = await memoryFactory({ "project.md": "p0", "sagas/saga_001/saga.md": "s0" });
  await projectCommit(
    store,
    [
      { root: "books/book_002", change: { path: "book.md", content: "new book" } },
      { root: "", change: { path: "project.md", content: "p1", expectedHash: undefined } },
      { root: "sagas/saga_001", change: { path: "saga.md", content: "s1" } },
    ],
    "Add a book",
  );
  assert.equal(store.commits.length, 1);
  assert.deepEqual(await files(), { "books/book_002/book.md": "new book", "project.md": "p1", "sagas/saga_001/saga.md": "s1" });
});

test("projectCommit: a stale hash in one root applies nothing, and names the repository path", async () => {
  const { store, files } = await memoryFactory({ "project.md": "p0" });
  await assert.rejects(
    projectCommit(store, [{ root: "books/book_001", change: { path: "book.md", content: "b" } }, { root: "", change: { path: "project.md", content: "p1", expectedHash: "0".repeat(64) } }], "m"),
    (error) => error instanceof BookConflictError && error.path === "project.md",
  );
  assert.deepEqual(await files(), { "project.md": "p0" });
});

test("projectCommit refuses an escape, a duplicated path, and does not commit nothing", async () => {
  const { store } = await memoryFactory({});
  await assert.rejects(projectCommit(store, [{ root: "../x", change: { path: "a.md", content: "a" } }], "m"), RootedStorePathError);
  await assert.rejects(projectCommit(store, [{ root: "books/book_001", change: { path: "../../project.md", content: "a" } }], "m"), RootedStorePathError);
  await assert.rejects(projectCommit(store, [{ root: "books/book_001", change: { path: "a.md", content: "a" } }, { root: "", change: { path: "books/book_001/a.md", content: "b" } }], "m"), RootedStorePathError);
  assert.deepEqual(await projectCommit(store, [], "m"), {});
  assert.equal(store.commits.length, 0);
});
