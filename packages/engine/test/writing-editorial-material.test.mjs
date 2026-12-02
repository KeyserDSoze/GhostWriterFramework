import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// Wave 2, §7: a prose run of the editorial engine reads the author's WORKING DRAFT and the Script of each scene (through the Scripting's safe brief, with
// whether it is consolidated), so that a chapter worked from a draft or a Script gets a coherent version; a chapter written only as drafts starts from its
// draft; a book without drafts or Scripts works as before. The simulated readers never see the draft or the Script.

const NOW = new Date("2026-12-02T10:00:00.000Z");
const scene = (chapter, slot, number, title, body, uid) => `---\ntype: paragraph\nid: paragraph:${chapter}:${slot}\nchapter: chapter:${chapter}\nnumber: ${number}\ntitle: ${title}\n${uid ? `uid: ${uid}\n` : ""}---\n\n${body}\n`;
const draft = (chapter, slot, number, title, body) => `---\ntype: paragraph-draft\nid: draft:paragraph:${chapter}:${slot}\nchapter: chapter:${chapter}\nnumber: ${number}\ntitle: ${title}\ncanon: draft\n---\n\n${body}\n`;
const SCRIPT = "---\ntype: script\n---\n\n@pov{character:mira}\n[action] SCRIPT-EVENT-1 Mira cuts the rope.\n{secret ref=secret:the-rope mode=protect\n  [truth] ROPE-TRUTH-77 the keeper cut it first.\n}\n";

function book() {
  return new MemoryBookStore({
    ...seedBookFiles({ chapters: 3 }),
    "secrets/the-rope.md": "---\ntype: secret\nid: secret:the-rope\ntitle: The rope\nreveal_in: 9\n---\n\nThe keeper.\n",
    "chapters/002-the-rope/chapter.md": "---\ntype: chapter\nid: chapter:002-the-rope\nnumber: 2\ntitle: The Rope\n---\n\n# The Rope\n",
    "chapters/002-the-rope/001-cut.md": scene("002-the-rope", "001-cut", 1, "Cut", "FINAL-TEXT-1 The rope hung loose.", "sc-cut00000001"),
    "chapters/002-the-rope/002-fall.md": scene("002-the-rope", "002-fall", 2, "Fall", "FINAL-TEXT-2 The bell fell.", "sc-fall0000001"),
    "drafts/002-the-rope/001-cut.md": draft("002-the-rope", "001-cut", 1, "Cut", "DRAFT-MARKER-1 she cuts it herself, then lies about it"),
    "scripts/002-the-rope/001-cut.md": SCRIPT,
    "drafts/003-the-tide/chapter.md": "---\ntype: chapter-draft\nnumber: 3\ntitle: The Tide\n---\n\nDRAFT-NOTES-3 the tide decides.\n",
    "drafts/003-the-tide/001-low.md": draft("003-the-tide", "001-low", 1, "Low", "DRAFT-MARKER-3 low tide, the boat is stuck"),
  });
}

const state = (preset, chapter, scope = {}) => ({ config: { runId: "run-material-1", preset, mode: "rewrite", scope: { kind: "chapter", ref: `chapter:${chapter}`, chapter, label: `Chapter ${chapter}`, ...scope }, participants: {}, language: "en" } });

test("a prose run reads the author's working draft and the Script of each scene, safely; the readers never do (§7)", async () => {
  const store = book();
  await engine.consolidateUnits(store, { level: "scripting", units: [{ level: "scripting", ref: "scene:sc-cut00000001", label: "Cut", fingerprint: "scriptcut0001", empty: false, path: "scripts/002-the-rope/001-cut.md", dependencies: [] }], now: NOW });
  const material = await engine.loadEditorialMaterial(store, state("chapter-writing", 2));
  assert.match(material.scopeText, /THE AUTHOR'S WORKING DRAFT OF THIS CHAPTER/);
  assert.match(material.scopeText, /DRAFT-MARKER-1 she cuts it herself/);
  assert.match(material.scopeText, /THE SCRIPT OF EACH SCENE/);
  assert.match(material.scopeText, /SCRIPT-EVENT-1 Mira cuts the rope\./);
  assert.match(material.scopeText, /Scene 1 «Cut» — CONSOLIDATED/);
  assert.doesNotMatch(material.scopeText, /ROPE-TRUTH-77/, "the Script's truth the scene may not know stays in the book");
  assert.doesNotMatch(material.readerStory, /DRAFT-MARKER-1|SCRIPT-EVENT-1/, "a simulated reader reads the version, never the draft or the Script");
  assert.deepEqual(material.base.scenes.map((entry) => entry.text), ["FINAL-TEXT-1 The rope hung loose.", "FINAL-TEXT-2 The bell fell."], "the version to improve is still the consolidated text");
  // A run on one scene reads that scene's draft only.
  const one = await engine.loadEditorialMaterial(store, state("chapter-writing", 2, { kind: "scene", ref: "chapter:2/scene:002-the-rope#002-fall" }));
  assert.doesNotMatch(one.scopeText, /DRAFT-MARKER-1|SCRIPT-EVENT-1/);
});

test("a chapter written only as drafts starts from its draft: the run's version is made on it, and its proposal is keyed by the draft's scenes (B23)", async () => {
  const store = book();
  const material = await engine.loadEditorialMaterial(store, state("chapter-writing", 3));
  assert.equal(material.base?.kind, "prose");
  assert.deepEqual(material.base.scenes.map((entry) => [entry.key, entry.text]), [["001-low", "DRAFT-MARKER-3 low tide, the boat is stuck"]]);
  assert.match(material.scopeText, /DRAFT-NOTES-3 the tide decides\./);
  const ai = createFakeAutopilotAi();
  const created = await engine.createEditorialRun({ store, now: () => NOW }, { preset: "chapter-writing", mode: "rewrite", rounds: { count: 1, mode: "exact" }, scope: { kind: "chapter", ref: "chapter:3", chapter: 3, label: "Chapter 3" } }, { createdBy: "author" });
  const ended = await engine.driveEditorialRun({ store, ai: (request) => ai.complete(request), now: () => NOW }, created.state.config.runId);
  assert.equal(ended.status, "completed_proposed", ended.stop?.message);
  const materializer = ai.calls.find((request) => request.label.startsWith("editorial:chapter-writing:materialize"));
  assert.ok(materializer, ai.calls.map((request) => request.label).join(", "));
  assert.match(materializer.user, /THE CURRENT VERSION \(base\)[\s\S]*DRAFT-MARKER-3/, "the materializer improves the author's draft");
  assert.equal(store.files.get("drafts/003-the-tide/001-low.md"), draft("003-the-tide", "001-low", 1, "Low", "DRAFT-MARKER-3 low tide, the boat is stuck"), "the draft is untouched");
});

test("a book without drafts or Scripts: nothing more in the run's material; a design run never reads the drafts", async () => {
  const store = book();
  for (const path of [...store.files.keys()]) if (path.startsWith("drafts/") || path.startsWith("scripts/")) store.write(path, null);
  const material = await engine.loadEditorialMaterial(store, state("chapter-writing", 2));
  assert.doesNotMatch(material.scopeText, /WORKING DRAFT|THE SCRIPT OF/);
  const design = await engine.loadEditorialMaterial(book(), state("synopsis", 2, { kind: "book", ref: "book:self" }));
  assert.doesNotMatch(design.scopeText, /DRAFT-MARKER|SCRIPT-EVENT/);
});
