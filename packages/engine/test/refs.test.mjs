import test from "node:test";
import assert from "node:assert/strict";
import * as refs from "../dist/refs/index.js";
import { loadBookSnapshot } from "../dist/book/snapshot.js";
import { parseOutline } from "../dist/book/outline.js";
import { MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";

const chapter = (slug, number, uid) => `---\ntype: chapter\nid: chapter:${slug}\nnumber: ${number}\ntitle: Chapter ${number}\n${uid ? `uid: ${uid}\n` : ""}---\n\n# Chapter ${number}\n`;
const scene = (chapterSlug, slug, number, uid) => `---\ntype: paragraph\nid: paragraph:${chapterSlug}:${slug}\nchapter: chapter:${chapterSlug}\nnumber: ${number}\ntitle: Scene ${number}\n${uid ? `uid: ${uid}\n` : ""}---\n\nThe text of scene ${number}.\n`;

test("references parse, format and refuse what is not one", () => {
  const ref = refs.parseRef("book:bk-abc123def456/chapter:ch-k3v9q2a7m1x0/scene:sc-000000aaaaaa");
  assert.deepEqual(ref.scope, { kind: "book", id: "bk-abc123def456" });
  assert.equal(ref.segments.length, 2);
  assert.equal(refs.formatRef(ref), "book:bk-abc123def456/chapter:ch-k3v9q2a7m1x0/scene:sc-000000aaaaaa");
  assert.equal(refs.refTarget(ref).kind, "scene");
  assert.equal(refs.isCrossRepository(ref, { kind: "book", id: "bk-other0000000" }), true);
  assert.equal(refs.isCrossRepository(ref, { kind: "book", id: "bk-abc123def456" }), false);
  for (const bad of ["", "chapter", "nope:1", "chapter:../x", "chapter:a/b:c", "chapter:1/book:bk-x", "secret:a b", "x".repeat(700)]) {
    assert.equal(refs.readRef(bad).ref, undefined, bad);
    assert.ok(refs.readRef(bad).problem, bad);
  }
  assert.throws(() => refs.parseRef("chapter:../../etc"), refs.RefError);
  assert.equal(refs.sameRef("secret:the-wreck", " secret:the-wreck "), true);
});

test("uids are made with the prefix of their kind and recognised", () => {
  const uid = refs.newUid("chapter");
  assert.match(uid, /^ch-[0-9a-z]{12}$/);
  assert.equal(refs.isUid(uid, "chapter"), true);
  assert.equal(refs.isUid(uid, "scene"), false);
  assert.notEqual(refs.newUid("chapter"), uid);
  assert.deepEqual(refs.chapterKey("7"), { number: 7 });
  assert.deepEqual(refs.chapterKey(uid), { uid });
  assert.deepEqual(refs.chapterKey("007-the-wreck"), { slug: "007-the-wreck" });
  assert.deepEqual(refs.sceneKey("007-the-wreck#001-arrival"), { chapter: "007-the-wreck", scene: "001-arrival" });
  assert.equal(refs.chapterRef({ uid, number: 3 }), `chapter:${uid}`);
  assert.equal(refs.chapterRef({ number: 3 }), "chapter:3");
  assert.equal(refs.sceneRef({ chapter: "003-x", slug: "001-y" }), "scene:003-x#001-y");
});

test("a reference by uid survives a renumbering; a legacy reference by number does not follow it", async () => {
  const before = new MemoryBookStore({
    ...seedBookFiles({ chapters: 0 }),
    "chapters/003-the-storm/chapter.md": chapter("003-the-storm", 3, "ch-aaaaaaaaaaaa"),
    "chapters/003-the-storm/001-arrival.md": scene("003-the-storm", "001-arrival", 1, "sc-bbbbbbbbbbbb"),
  });
  const indexBefore = refs.buildUidIndex(await loadBookSnapshot(before));
  assert.equal(refs.resolveRef(indexBefore, "chapter:ch-aaaaaaaaaaaa").chapter.number, 3);
  assert.equal(refs.resolveRef(indexBefore, "chapter:3").status, "legacy");
  // The author renumbers the chapter (3 → 5) and renames the folder: the uid goes with the file.
  const after = new MemoryBookStore({
    ...seedBookFiles({ chapters: 0 }),
    "chapters/005-the-storm/chapter.md": chapter("005-the-storm", 5, "ch-aaaaaaaaaaaa"),
    "chapters/005-the-storm/001-arrival.md": scene("005-the-storm", "001-arrival", 1, "sc-bbbbbbbbbbbb"),
  });
  const indexAfter = refs.buildUidIndex(await loadBookSnapshot(after));
  const byUid = refs.resolveRef(indexAfter, "chapter:ch-aaaaaaaaaaaa/scene:sc-bbbbbbbbbbbb");
  assert.equal(byUid.status, "resolved");
  assert.equal(byUid.scene.path, "chapters/005-the-storm/001-arrival.md");
  assert.equal(byUid.chapter.number, 5);
  assert.equal(refs.resolveRef(indexAfter, "chapter:3").status, "missing");
  assert.equal(refs.resolveRef(indexAfter, "book:bk-zzzzzzzzzzzz/chapter:ch-aaaaaaaaaaaa").status, "external");
  assert.equal(refs.resolveRef(indexAfter, "secret:the-wreck", indexAfter.chapters && (await after.list()).reduce((map, file) => map.set(file.path, file.hash), new Map())).status, "missing");
});

test("assignUids gives uids to what lacks one, shares the uid of a chapter with its Synopsis entry, and keeps every other key", async () => {
  const store = new MemoryBookStore({
    ...seedBookFiles({ chapters: 2 }),
    "chapters/001-first/chapter.md": chapter("001-first", 1),
    "chapters/001-first/001-open.md": scene("001-first", "001-open", 1),
  });
  const snapshot = await loadBookSnapshot(store);
  const outline = await parseOutline(await store.readMany((await store.list()).map((file) => file.path).filter((path) => path.startsWith("outline/"))));
  const index = refs.buildUidIndex(snapshot, outline);
  assert.equal(index.chapterByNumber.get(1).outlinePath, "outline/chapters/001.md");
  let next = 0;
  const assignment = await refs.assignUids(store, index, { chapters: [1, 2], scenes: ["001-first#001-open"], book: true }, (kind) => `${kind === "chapter" ? "ch" : kind === "scene" ? "sc" : "bk"}-${String(++next).padStart(12, "0")}`);
  assert.deepEqual(assignment.problems, []);
  await store.commit(assignment.changes, "uids");
  const chapterFile = store.files.get("chapters/001-first/chapter.md");
  assert.match(chapterFile, /uid: ch-0000000000\d\d/);
  assert.match(chapterFile, /number: 1/);
  const entry = store.files.get("outline/chapters/001.md");
  assert.equal(/uid: (ch-\d+)/.exec(entry)[1], /uid: (ch-\d+)/.exec(chapterFile)[1]);
  assert.match(store.files.get("outline/chapters/002.md"), /uid: ch-/);
  assert.match(store.files.get("chapters/001-first/001-open.md"), /uid: sc-/);
  assert.match(store.files.get("book.md"), /uid: bk-/);
  assert.match(store.files.get("chapters/001-first/001-open.md"), /The text of scene 1\./);
  // Running it again changes nothing.
  const again = refs.buildUidIndex(await loadBookSnapshot(store), await parseOutline(await store.readMany((await store.list()).map((file) => file.path).filter((path) => path.startsWith("outline/")))));
  const second = await refs.assignUids(store, again, { chapters: [1, 2], scenes: ["001-first#001-open"], book: true });
  assert.deepEqual(second.changes, []);
});

test("two files that claim the same uid are reported, and only the first is indexed by it", async () => {
  const store = new MemoryBookStore({
    ...seedBookFiles({ chapters: 0 }),
    "chapters/001-a/chapter.md": chapter("001-a", 1, "ch-aaaaaaaaaaaa"),
    "chapters/002-b/chapter.md": chapter("002-b", 2, "ch-aaaaaaaaaaaa"),
  });
  const index = refs.buildUidIndex(await loadBookSnapshot(store));
  assert.equal(index.duplicates.length, 1);
  assert.deepEqual(index.duplicates[0].paths.sort(), ["chapters/001-a/chapter.md", "chapters/002-b/chapter.md"]);
});
