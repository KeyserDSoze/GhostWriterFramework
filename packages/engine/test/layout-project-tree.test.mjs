import test from "node:test";
import assert from "node:assert/strict";
import { detectLayout, entityRoots } from "../dist/index.js";
import { projectTreeOf, sagaTree, templateTree } from "../dist/testing/index.js";

test("projectTreeOf lays a book into a project: tooling at the root, the book in books/book_001 with its uid, a readable project.md", () => {
  const tree = projectTreeOf(templateTree());
  const paths = Object.keys(tree.files);
  for (const tooling of ["README.md", ".github/workflows/deploy-reader-pages.yml", "reader/package.json", "scripts/build_manuscript.py", "project.md"]) assert.ok(paths.includes(tooling), tooling);
  for (const bookFile of ["book.md", "chapters/001-first/chapter.md", "scripts/001-first/001-opening.md", "manuscript.yaml"]) assert.ok(paths.includes(`books/book_001/${bookFile}`), bookFile);
  assert.ok(!paths.some((path) => /^(?:book\.md|chapters\/|characters\/)/.test(path)), "no book file stays at the root");
  assert.match(tree.files["books/book_001/book.md"], /^---\nuid: bk-1a2b3c4d5e6f\n/);
  const layout = detectLayout((path) => tree.files[path] ?? null, new Set(paths));
  assert.equal(layout.schema, 2);
  assert.deepEqual(entityRoots(layout).map((entity) => entity.root), ["books/book_001"]);
  assert.deepEqual(Object.keys(tree.binaries ?? {}).filter((path) => !path.startsWith("books/book_001/")), []);
});

test("projectTreeOf keeps the uid a book already has", () => {
  const tree = projectTreeOf({ name: "x", files: { "book.md": "---\nuid: bk-zzzzzzzzzzzz\ntitle: X\n---\n" } });
  assert.match(tree.files["books/book_001/book.md"], /uid: bk-zzzzzzzzzzzz/);
  assert.doesNotMatch(tree.files["books/book_001/book.md"], /bk-1a2b3c4d5e6f/);
  assert.ok(sagaTree().files["saga.md"]);
});
