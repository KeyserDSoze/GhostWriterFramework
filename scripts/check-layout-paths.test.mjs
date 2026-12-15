import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { CLASSIFY_PATH, classificationNames, compare, countOccurrences, inScope, pathPattern, readBaseline, scan, serializeBaseline, stripComments } from "./check-layout-paths.mjs";

const names = classificationNames(readFileSync(new URL(`../${CLASSIFY_PATH}`, import.meta.url), "utf8"));
const pattern = pathPattern(names);
const count = (text) => countOccurrences(text, pattern);

test("the classification table is read from the engine: folders and files", () => {
  assert.ok(names.folders.includes("chapters") && names.folders.includes("outline") && names.folders.includes("memory"));
  assert.ok(names.files.includes("book.md") && names.files.includes("plot.md"));
  assert.throws(() => classificationNames("export const X = 1;"), /BOOK_LEVEL_FILES was not found/);
});

test("a literal that starts with a book path is counted, whatever the quote", () => {
  assert.equal(count(`const a = "chapters/001/chapter.md"; const b = 'outline/book.md'; const c = \`memory/\${x}.md\`;`), 3);
  assert.equal(count(`read("book.md"); read('plot.md');`), 2);
  assert.equal(count(`join(root, "autopilot/state.json", "editorial/runs")`), 2);
});

test("what is not a book path is not counted: a bare folder word, a path that merely contains one, a longer file name", () => {
  assert.equal(count(`const kind = "state"; const x = "notes"; const y = "history";`), 0);
  assert.equal(count(`const a = "src/chapters/x"; const b = "mybook.md"; const c = "book.mdx"; const d = "/chapters/x";`), 0);
  assert.equal(count(`import x from "./characters/index";`), 0);
});

// Deliberate change of the scanner: a comment that names a book path in backticks was counted as a literal (about half of the old baseline), which hid the real ones.
test("comments are not code: a path named in a comment is not counted, a path in a string is, even next to a // inside a string", () => {
  assert.equal(count(stripComments("// reads `book.md` and \"chapters/x\"\nconst a = 1;")), 0);
  assert.equal(count(stripComments("/** The `outline/` folder,\n * and `plot.md`. */\nconst a = \"plot.md\";")), 1);
  assert.equal(count(stripComments("const url = \"https://x.test/a\"; const p = \"chapters/1\"; // `book.md`")), 1);
  assert.equal(count(stripComments("const t = `memory/${x}.md`; /* `plot.md` */ read('book.md');")), 2);
  assert.equal(stripComments("a /* x\ny */ b").split("\n").length, 2, "the line numbers stay");
});

test("the scope: the site, the engine outside layout/ and testing/, the server; tests, declarations and texts are out", () => {
  assert.ok(inScope("src/narrarium-site/src/github/githubClient.ts"));
  assert.ok(inScope("packages/engine/src/book/paths.ts"));
  assert.ok(inScope("packages/server/src/books.ts"));
  assert.ok(!inScope("packages/engine/src/layout/classify.ts"));
  assert.ok(!inScope("packages/engine/src/testing/layoutMatrix.ts"));
  assert.ok(!inScope("packages/engine/src/book/paths.test.ts"));
  assert.ok(!inScope("src/narrarium-site/src/i18n/locales/x.ts"));
  assert.ok(!inScope("src/narrarium-site/src/foo.css"));
  assert.ok(!inScope("packages/core/src/repo.ts"));
});

test("scan counts per file and leaves out the files with none", () => {
  const files = { "packages/server/src/a.ts": `x("chapters/1"); y("book.md")`, "packages/server/src/b.ts": `nothing`, "packages/server/src/a.test.ts": `"chapters/1"` };
  assert.deepEqual(scan(Object.keys(files), (path) => files[path], pattern), { "packages/server/src/a.ts": 2 });
});

test("the ratchet: more literals or a new file fail, fewer or equal pass", () => {
  const baseline = { "a.ts": 3, "b.ts": 2 };
  assert.deepEqual(compare(baseline, { "a.ts": 3, "b.ts": 2 }), { increased: [], decreased: [] });
  assert.deepEqual(compare(baseline, { "a.ts": 4, "b.ts": 2 }).increased, [{ path: "a.ts", allowed: 3, count: 4, isNew: false }]);
  assert.deepEqual(compare(baseline, { "a.ts": 3, "b.ts": 2, "c.ts": 1 }).increased, [{ path: "c.ts", allowed: 0, count: 1, isNew: true }]);
  const lower = compare(baseline, { "a.ts": 1 });
  assert.deepEqual(lower.increased, []);
  assert.deepEqual(lower.decreased, [{ path: "a.ts", allowed: 3, count: 1 }, { path: "b.ts", allowed: 2, count: 0 }]);
});

test("the baseline serialises with its total and reads back", () => {
  const json = JSON.parse(serializeBaseline({ "a.ts": 3, "b.ts": 2 }));
  assert.equal(json.total, 5);
  assert.deepEqual(json.files, { "a.ts": 3, "b.ts": 2 });
});

test("the committed baseline is readable and every file of it is in scope", () => {
  const baseline = readBaseline();
  assert.ok(Object.keys(baseline).length > 0);
  for (const path of Object.keys(baseline)) assert.ok(inScope(path), `${path} is in the baseline but out of the scope of the check`);
});
