import test from "node:test";
import assert from "node:assert/strict";
import * as core from "narrarium";
import * as engine from "../dist/index.js";

// `packages/core/src/project.ts` repeats the minimum of the engine's project manifest (the engine depends on core, so core cannot import it). This test pins the two copies together:
// the same constants, the same reading of the same `project.md`, and a file written by one is read the same by the other.

const UID = { pj: "pj-aaaaaaaaaaaa", b1: "bk-bbbbbbbbbbbb", b2: "bk-cccccccccccc", s1: "sg-dddddddddddd" };
const file = (front, body = "") => `---\n${front}\n---\n${body ? `\n${body}\n` : ""}`;
const HEAD = `type: project\nid: project:${UID.pj}\nuid: ${UID.pj}\nschema_version: 2\ntitle: Names\nlanguage: it`;

const CORPUS = {
  empty: "",
  "no frontmatter": "# Names\n",
  "one book": file(`${HEAD}\nbooks:\n  - uid: ${UID.b1}\n    folder: book_001\n    title: One\n    added_at: 2026-12-14T10:00:00.000Z\nsagas: []`, "About the project."),
  "two books and a saga": file(`${HEAD}\nbooks:\n  - uid: ${UID.b1}\n    folder: book_001\n    title: One\n  - uid: ${UID.b2}\n    folder: book_002\n    title: Two\nsagas:\n  - uid: ${UID.s1}\n    folder: saga_001\n    title: Saga`),
  "no lists": file(HEAD),
  "uid only in id": file(`type: project\nid: project:${UID.pj}\nschema_version: 2\ntitle: T`),
  "no language": file(`type: project\nuid: ${UID.pj}\nschema_version: 2\ntitle: T`),
  "unknown keys kept": file(`${HEAD}\nuniverse: yes\nmood: calm`),
  "removed entry": file(`${HEAD}\nremoved:\n  - kind: book\n    uid: ${UID.b2}\n    folder: book_002\n    title: Gone\n    removed_at: 2026-12-14T10:00:00.000Z\n    reason: merged`),
  "bad removed entry": file(`${HEAD}\nremoved:\n  - kind: chapter\n    uid: x\n    folder: y`),
  "schema 1": file(HEAD.replace("schema_version: 2", "schema_version: 1")),
  "schema 3": file(HEAD.replace("schema_version: 2", "schema_version: 3")),
  "schema text": file(HEAD.replace("schema_version: 2", "schema_version: two")),
  "wrong type": file(HEAD.replace("type: project", "type: book")),
  "bad project uid": file(HEAD.replace(`uid: ${UID.pj}`, "uid: bk-aaaaaaaaaaaa")),
  "bad book uid": file(`${HEAD}\nbooks:\n  - uid: sg-bbbbbbbbbbbb\n    folder: book_001\n    title: One`),
  "bad book folder": file(`${HEAD}\nbooks:\n  - uid: ${UID.b1}\n    folder: Book1\n    title: One`),
  "saga folder for a book": file(`${HEAD}\nbooks:\n  - uid: ${UID.b1}\n    folder: saga_001\n    title: One`),
  "books not a list": file(`${HEAD}\nbooks: nope`),
  "book not a mapping": file(`${HEAD}\nbooks:\n  - just text`),
  "broken yaml": "---\ntitle: [unclosed\n---\n",
  "crlf": file(`${HEAD}\nbooks:\n  - uid: ${UID.b1}\n    folder: book_001\n    title: One`, "Body").replace(/\n/g, "\r\n"),
  "folder 4 digits": file(`${HEAD}\nbooks:\n  - uid: ${UID.b1}\n    folder: book_1000\n    title: One`),
};

const essence = (manifest) => manifest && {
  uid: manifest.uid,
  schemaVersion: manifest.schemaVersion,
  title: manifest.title,
  language: manifest.language,
  books: manifest.books.map((item) => [item.uid, item.folder, item.title, item.addedAt || ""]),
  sagas: manifest.sagas.map((item) => [item.uid, item.folder, item.title, item.addedAt || ""]),
  removed: manifest.removed.map((item) => [item.kind, item.uid, item.folder, item.title, item.removedAt || "", item.reason || ""]),
  extra: Object.keys(manifest.extra ?? {}).sort(),
  description: manifest.description,
};

test("the constants of the two copies are the same", () => {
  for (const name of ["PROJECT_FILE", "PROJECT_SCHEMA_VERSION", "BOOKS_DIRECTORY", "SAGAS_DIRECTORY"]) assert.equal(core[name], engine[name], name);
  assert.equal(core.BOOK_FOLDER_PATTERN.source, engine.BOOK_FOLDER_PATTERN.source);
  assert.equal(core.SAGA_FOLDER_PATTERN.source, engine.SAGA_FOLDER_PATTERN.source);
});

for (const [name, text] of Object.entries(CORPUS)) {
  test(`both copies read «${name}» the same way`, () => {
    const mine = core.parseProjectManifest(text);
    const theirs = engine.readProjectManifest(text);
    assert.equal(mine.manifest === null, theirs.manifest === null, `usable: core ${JSON.stringify(mine.problems)} / engine ${JSON.stringify(theirs.problems)}`);
    assert.deepEqual(essence(mine.manifest), essence(theirs.manifest));
    assert.equal(mine.newerSchema, engine.isNewerProjectSchema(text));
    const layout = engine.detectLayout((path) => (path === "project.md" ? text : null), new Set(["project.md"]));
    const schema = layout.schema === "unsupported" ? layout.reason : layout.schema;
    assert.equal(schema, mine.manifest ? 2 : mine.newerSchema !== null ? "newer_schema" : "unreadable");
  });
}

test("a manifest written by one copy is read the same by the other, and both write the same file", () => {
  for (const [name, text] of Object.entries(CORPUS)) {
    const mine = core.parseProjectManifest(text).manifest;
    const theirs = engine.readProjectManifest(text).manifest;
    if (!mine || !theirs) continue;
    const writtenByCore = core.serializeProjectManifest(mine);
    const writtenByEngine = engine.serializeProjectManifest(theirs);
    // The two renderers differ in one cosmetic way (core writes an empty list as `sagas: []`, the engine leaves it out): the same manifest when read.
    const bare = (written) => written.replace(/^(books|sagas): \[\]\n/gm, "");
    assert.equal(bare(writtenByCore), bare(writtenByEngine), `the same file for «${name}»`);
    assert.deepEqual(essence(engine.readProjectManifest(writtenByCore).manifest), essence(theirs), name);
    assert.deepEqual(essence(core.parseProjectManifest(writtenByEngine).manifest), essence(mine), name);
  }
});

test("both copies allocate the same folder for a new book and a new saga", () => {
  const text = CORPUS["two books and a saga"];
  const mine = core.parseProjectManifest(text).manifest;
  const theirs = engine.readProjectManifest(text).manifest;
  for (const kind of ["book", "saga"]) {
    assert.equal(core.allocateProjectFolder(mine, kind), engine.allocateFolder(theirs, kind));
    assert.equal(core.allocateProjectFolder(mine, kind, ["book_003", "saga_002"]), engine.allocateFolder(theirs, kind, ["book_003", "saga_002"]));
  }
});
