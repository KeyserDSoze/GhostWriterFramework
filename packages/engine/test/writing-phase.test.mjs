import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import * as script from "../dist/script/index.js";
import { MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";

// B34 (the Writing part), §9: the Writing phase of the selective autopilot makes each chapter's prose from what it has — its consolidated text, its working
// drafts, its Scripts — and a Script is upstream like a Synopsis entry: a Script that is not consolidated, or one with a proposal waiting for the author,
// holds its chapter's prose unless the author allows working from it; a chapter with nothing to write from is not ready.

const NOW = new Date("2026-12-02T10:00:00.000Z");
const final = (chapter, slot, number) => `---\ntype: paragraph\nid: paragraph:${chapter}:${slot}\nchapter: chapter:${chapter}\nnumber: ${number}\ntitle: Scene ${number}\n---\n\nThe text of ${slot}.\n`;
const chapterFile = (slug, number) => `---\ntype: chapter\nid: chapter:${slug}\nnumber: ${number}\ntitle: Chapter ${number}\n---\n\n# Chapter ${number}\n`;
const draft = (chapter, slot, number) => `---\ntype: paragraph-draft\nchapter: chapter:${chapter}\nnumber: ${number}\ntitle: Scene ${number}\ncanon: draft\n---\n\nnotes of ${slot}\n`;
const scriptFile = (text) => `---\ntype: script\n---\n\n[action] ${text}\n`;

function book() {
  return new MemoryBookStore({
    ...seedBookFiles({ chapters: 5 }),
    "chapters/001-one/chapter.md": chapterFile("001-one", 1),
    "chapters/001-one/001-a.md": final("001-one", "001-a", 1),
    "scripts/001-one/001-a.md": scriptFile("Mira opens the door."),
    "drafts/002-two/001-b.md": draft("002-two", "001-b", 1),
    "scripts/003-three/001-c.md": scriptFile("The bell rings."),
    "chapters/004-four/chapter.md": chapterFile("004-four", 4),
    "chapters/004-four/001-d.md": final("004-four", "001-d", 1),
  });
}

test("each chapter's prose is made from what it has; an approved Script lets it go, a Script not approved holds it unless the author allows it (§9)", async () => {
  const store = book();
  await engine.consolidateUnits(store, { level: "scripting", units: [{ level: "scripting", ref: "scene:001-one#001-a", label: "a", fingerprint: "scripta000001", empty: false, path: "scripts/001-one/001-a.md", dependencies: [] }], now: NOW });
  const ready = new Map((await engine.writingPhaseReadiness(store)).map((entry) => [entry.number, entry]));
  assert.deepEqual([ready.get(1).from, ready.get(1).ready], ["final", true], "written, its Script approved");
  assert.deepEqual([ready.get(2).from, ready.get(2).ready], ["draft", true], "written only as drafts: its first consolidated text from them");
  assert.deepEqual([ready.get(3).from, ready.get(3).ready, ready.get(3).hold, ready.get(3).unapprovedScripts], ["script", false, "script-unapproved", ["001-c"]], "only a Script, not approved: the prose waits for it");
  assert.deepEqual([ready.get(4).from, ready.get(4).ready], ["final", true], "written, no Script: a book without Scripts works");
  const allowed = new Map((await engine.writingPhaseReadiness(store, { scripts: "any" })).map((entry) => [entry.number, entry]));
  assert.equal(allowed.get(3).ready, true, "the author allows working from Scripts not approved");
  const asked = await engine.writingPhaseReadiness(store, { chapters: [5] });
  assert.deepEqual(asked, [{ number: 5, from: null, unapprovedScripts: [], pendingScripts: [], ready: false, hold: "nothing" }], "a chapter planned only: nothing to write from");
  assert.equal(store.files.has("autopilot/state.json"), false);
});

test("a proposal of a chapter's Scripts that waits for the author holds its prose, even when the author allows Scripts not approved", async () => {
  const store = book();
  const proposal = await script.writeScriptCandidate({ read: (path) => store.read(path), chapter: { slug: "004-four", number: 4, title: "Chapter 4" }, scenes: [{ slug: "001-d", number: 1, title: "Scene 1", body: "[action] The door opens." }], origin: "editorial", now: NOW });
  await store.commit(proposal.changes, "a proposal of the Scripts");
  const [four] = await engine.writingPhaseReadiness(store, { chapters: [4], scripts: "any" });
  assert.deepEqual([four.ready, four.hold, four.pendingScripts], [false, "script-pending", [proposal.id]]);
});
