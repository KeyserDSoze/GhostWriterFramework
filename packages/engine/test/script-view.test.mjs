import test from "node:test";
import assert from "node:assert/strict";
import * as script from "../dist/script/index.js";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// B08: everything the Scripting area shows of a chapter in one reading — the entry and its state in Design, every scene in order with its Script and its
// problems, its consolidation, what became of its prose, the proposals and the evaluations — and the units and states of the Scripting over the whole book.

const NOW = new Date("2026-12-02T10:00:00.000Z");
const CHAPTER = "001-the-harbour";
const entry = `---\ntype: outline-chapter\nid: outline-chapter:001\nnumber: 1\ntitle: The Harbour\nuid: ch-harbour0001\norigin: author\n---\n\nMira returns to the harbour.\n`;
const scene = (slug, number, uid) => `---\ntype: paragraph\nid: paragraph:${CHAPTER}:${slug}\nchapter: chapter:${CHAPTER}\nnumber: ${number}\ntitle: Scene ${number}\nuid: ${uid}\n---\n\nProse of scene ${number}.\n`;
const scriptOf = (slug, number, uid, body) => `---\ntype: script\nid: script:${CHAPTER}:${slug}\nchapter: chapter:${CHAPTER}\nparagraph: paragraph:${CHAPTER}:${slug}\nnumber: ${number}\ntitle: Scene ${number}\nscene_uid: ${uid}\n---\n\n${body}\n`;

function book() {
  return new MemoryBookStore({
    ...seedBookFiles(),
    "outline/chapters/001.md": entry,
    "outline/chapters/002.md": "---\ntype: outline-chapter\nid: outline-chapter:002\nnumber: 2\ntitle: The Council\nuid: ch-council0001\norigin: author\n---\n\nThe council questions Mira.\n",
    [`chapters/${CHAPTER}/chapter.md`]: `---\ntype: chapter\nid: chapter:${CHAPTER}\nnumber: 1\ntitle: The Harbour\nuid: ch-harbour0001\n---\n`,
    [`chapters/${CHAPTER}/002-the-stairs.md`]: scene("002-the-stairs", 2, "sc-stairs00001"),
    [`chapters/${CHAPTER}/001-the-door.md`]: scene("001-the-door", 1, "sc-door000001"),
    [`scripts/${CHAPTER}/001-the-door.md`]: scriptOf("001-the-door", 1, "sc-door000001", "[action] Mira opens the door.\n@unknown_thing{x}"),
  });
}

test("the view of a chapter: scenes in order with their Scripts and problems, the proposals with where they stand, the evaluations", async () => {
  const store = book();
  const ai = createFakeAutopilotAi();
  const generated = await script.generateSceneScripts({ store, ai: (request) => ai.complete(request), now: () => NOW }, { chapters: [1], mode: "missing" });
  assert.equal(generated.chapters[0].status, "proposed");
  const created = await engine.createEditorialRun({ store, now: () => NOW }, { preset: "scene-scripting", mode: "evaluate", scope: { kind: "scene", ref: `scene:${CHAPTER}#001-the-door`, chapter: 1, label: "Scene 1" }, rounds: { count: 1, mode: "exact" }, participants: { provocateurs: [], guardians: [], readers: ["standard-general"], auditors: [] } }, { createdBy: "author" });
  await engine.driveEditorialRun({ store, ai: (request) => ai.complete(request), now: () => NOW }, created.state.config.runId);

  const view = await script.loadScriptingChapterView(store, { slug: CHAPTER });
  assert.equal(view.chapter.number, 1);
  assert.equal(view.ref, "chapter:ch-harbour0001");
  assert.equal(view.design.phase, "working");
  assert.deepEqual(view.scenes.map((entry) => [entry.slot, Boolean(entry.script), entry.prose]), [["001-the-door", true, "written"], ["002-the-stairs", false, "written"]]);
  assert.deepEqual(view.scenes[0].problems, { errors: 0, warnings: 1 });
  assert.equal(view.candidates.length, 1);
  assert.equal(view.candidates[0].state, "pending");
  assert.equal(view.scenes[1].state.phase, "decision", "a proposal of the scene waits for the author");
  assert.equal(view.evaluations.length, 1);
  assert.equal(view.evaluations[0].scene, "001-the-door");
  assert.equal(view.evaluations[0].readers[0].criteria.length, 9);
  assert.ok(view.evaluations[0].director.summary);
  // The Script changes after the proposal was made on it: the proposal is stale (shown, never used without a new comparison).
  await store.commit([{ path: `scripts/${CHAPTER}/002-the-stairs.md`, content: scriptOf("002-the-stairs", 2, "sc-stairs00001", "[action] Written by hand."), expectedHash: null }], "By hand");
  const after = await script.loadScriptingChapterView(store, { number: 1 });
  assert.equal(after.candidates[0].state, "stale");
});

test("a Script reopened after its prose was consolidated says that the prose may be stale; the units and states of the whole book", async () => {
  const store = book();
  const units = await script.scriptingConsolidationUnits(store);
  assert.deepEqual(units.map((unit) => unit.ref), ["chapter:ch-harbour0001", "scene:sc-door000001", "scene:sc-stairs00001", "chapter:ch-council0001"]);
  await engine.consolidateUnits(store, { level: "scripting", units: units.filter((unit) => unit.ref === "scene:sc-door000001"), now: NOW });
  await engine.reopenUnits(store, { level: "scripting", refs: ["scene:sc-door000001"], now: NOW });
  const view = await script.loadScriptingChapterView(store, { number: 1 });
  assert.equal(view.scenes[0].state.phase, "reopened");
  assert.equal(view.scenes[0].prose, "stale");
  const states = await script.scriptingUnitStates(store);
  assert.equal(states.find((state) => state.ref === "scene:sc-door000001").phase, "reopened");
  assert.equal(states.find((state) => state.ref === "chapter:ch-council0001").phase, "todo");
});
