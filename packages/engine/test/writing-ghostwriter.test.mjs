import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";

// B24, F-W5: one order to choose the Ghostwriter of a scene, everywhere — the author's pick for the request, the scene (final, then working draft), the
// chapter (final, then working draft), the chapter's entry of the Synopsis, the book, the profile `default`, the first profile. A level that names a slug
// that is not a file name, or a profile the book does not have, is skipped and said.

const profile = (slug, temperature = 0.7) => `---\ntype: ghostwriter\nid: ghostwriter:${slug}\nname: ${slug}\ntemperature: ${temperature}\n---\n\nThe voice of ${slug}.\n`;

test("the order of the levels is core's, with the Synopsis entry before the book and the fallbacks after it", () => {
  assert.deepEqual(engine.GHOSTWRITER_LEVELS, ["request", "scene", "scene-draft", "chapter", "chapter-draft", "synopsis", "book", "default", "first"]);
  const all = { request: "r", scene: "s", sceneDraft: "sd", chapter: "c", chapterDraft: "cd", synopsis: "syn", book: "b" };
  const available = ["r", "s", "sd", "c", "cd", "syn", "b", "default", "aaa"];
  const order = [["request", "r"], ["scene", "s"], ["sceneDraft", "sd"], ["chapter", "c"], ["chapterDraft", "cd"], ["synopsis", "syn"], ["book", "b"]];
  for (let index = 0; index < order.length; index += 1) {
    const choices = Object.fromEntries(order.slice(index).map(([key]) => [key, all[key]]));
    const selection = engine.selectGhostwriter(choices, available);
    assert.equal(selection.slug, order[index][1], `${order[index][0]} wins over the levels after it`);
  }
  assert.deepEqual(engine.selectGhostwriter({}, available), { slug: "default", level: "default", skipped: [] });
  assert.deepEqual(engine.selectGhostwriter({}, ["zeta", "alpha"]), { slug: "alpha", level: "first", skipped: [] });
  assert.deepEqual(engine.selectGhostwriter({ book: "x" }, []), { slug: null, level: null, skipped: [{ level: "book", slug: "x", reason: "missing" }] });
});

test("a slug that is not a file name, or a profile the book does not have, is skipped and said: the writing goes on", () => {
  const selection = engine.selectGhostwriter({ request: "../etc", scene: "ghost", chapter: "noir" }, ["noir", "default"]);
  assert.equal(selection.slug, "noir");
  assert.equal(selection.level, "chapter");
  assert.deepEqual(selection.skipped, [{ level: "request", slug: "../etc", reason: "invalid" }, { level: "scene", slug: "ghost", reason: "missing" }]);
});

test("resolved from the book: scene, scene draft, chapter, chapter draft, the entry of the Synopsis, the book — with the profile it names", async () => {
  const files = {
    ...seedBookFiles({ chapters: 2 }),
    "ghostwriters/noir.md": profile("noir", 0.4),
    "ghostwriters/lyric.md": profile("lyric"),
    "ghostwriters/plain.md": profile("plain"),
    "ghostwriters/draftish.md": profile("draftish"),
    "ghostwriters/planner.md": profile("planner"),
    "chapters/001-one/chapter.md": "---\ntype: chapter\nid: chapter:001-one\nnumber: 1\ntitle: One\nghostwriter: plain\n---\n\n# One\n",
    "chapters/001-one/001-a.md": "---\ntype: paragraph\nid: paragraph:001-one:001-a\nchapter: chapter:001-one\nnumber: 1\ntitle: A\nghostwriter: noir\n---\n\nText.\n",
    "chapters/001-one/002-b.md": "---\ntype: paragraph\nid: paragraph:001-one:002-b\nchapter: chapter:001-one\nnumber: 2\ntitle: B\n---\n\nText.\n",
    "drafts/001-one/002-b.md": "---\ntype: paragraph-draft\nid: draft:paragraph:001-one:002-b\nchapter: chapter:001-one\nnumber: 2\ntitle: B\nghostwriter: lyric\n---\n\nNotes.\n",
    "drafts/002-two/chapter.md": "---\ntype: chapter-draft\nid: draft:chapter:002-two\nchapter: chapter:002-two\nnumber: 2\ntitle: Two\nghostwriter: draftish\n---\n\nIdeas.\n",
    "drafts/002-two/001-c.md": "---\ntype: paragraph-draft\nid: draft:paragraph:002-two:001-c\nchapter: chapter:002-two\nnumber: 1\ntitle: C\n---\n\nRough.\n",
  };
  files["outline/chapters/002.md"] = files["outline/chapters/002.md"].replace("origin: author\n", "origin: author\nghostwriter: planner\n");
  const store = new MemoryBookStore(files);
  const scene = await engine.resolveGhostwriter(store, { chapter: "001-one", scene: "001-a" });
  assert.deepEqual([scene.slug, scene.level, scene.profile.temperature, scene.path], ["noir", "scene", 0.4, "ghostwriters/noir.md"]);
  assert.equal(scene.hash, await engine.sha256Hex(files["ghostwriters/noir.md"]));
  assert.deepEqual([(await engine.resolveGhostwriter(store, { chapter: "001-one", scene: "002-b" })).level], ["scene-draft"]);
  assert.deepEqual([(await engine.resolveGhostwriter(store, { chapter: "001-one", scene: "002-b", request: "plain" })).slug], ["plain"]);
  assert.deepEqual([(await engine.resolveGhostwriter(store, { chapter: "001-one" })).slug], ["plain"]);
  const draftOnly = await engine.resolveGhostwriter(store, { chapter: "002-two", scene: "001-c" });
  assert.deepEqual([draftOnly.slug, draftOnly.level], ["draftish", "chapter-draft"]);
  store.write("drafts/002-two/chapter.md", files["drafts/002-two/chapter.md"].replace("ghostwriter: draftish\n", ""));
  const planned = await engine.resolveGhostwriter(store, { chapter: "002-two", scene: "001-c" });
  assert.deepEqual([planned.slug, planned.level], ["planner", "synopsis"], "the Synopsis entry names the chapter's Ghostwriter");
  store.write("outline/chapters/002.md", files["outline/chapters/002.md"].replace("ghostwriter: planner\n", ""));
  const book = await engine.resolveGhostwriter(store, { chapter: "002-two", scene: "001-c" });
  assert.deepEqual([book.slug, book.level], ["default", "book"], "the book's (book.md names default)");
});
