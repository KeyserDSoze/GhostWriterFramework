import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";

// The policies of the autopilot for what already exists (§10): separate for the Synopsis and for the prose, with overrides by chapter. They decide
// which editorial runs are made for existing content, in which mode, and what happens to their result — never the generation of what is missing.

const chapterFile = (slug, number) => `---\ntype: chapter\nid: chapter:${slug}\nnumber: ${number}\ntitle: Chapter ${number}\n---\n\n# Chapter ${number}\n`;
const sceneFile = (slug, number) => `---\ntype: paragraph\nid: paragraph:${slug}:001-a\nchapter: chapter:${slug}\nnumber: 1\ntitle: Scene\n---\n\nThe prose of chapter ${number}.\n`;

async function book() {
  const store = new MemoryBookStore({
    ...seedBookFiles({ chapters: 3 }),
    "chapters/001-one/chapter.md": chapterFile("001-one", 1),
    "chapters/001-one/001-a.md": sceneFile("001-one", 1),
    "chapters/002-two/chapter.md": chapterFile("002-two", 2),
    "chapters/002-two/001-a.md": sceneFile("002-two", 2),
  });
  const snapshot = await engine.loadBookSnapshot(store);
  const outline = await engine.loadOutline(store, snapshot);
  return { store, snapshot, outline };
}

test("the policies are read softly and default to the safe one for a revision: drafts the author chooses", () => {
  assert.deepEqual(engine.normalizeExistingContentPolicy(undefined), { synopsis: "draft", prose: "draft" });
  assert.deepEqual(engine.normalizeExistingContentPolicy({ synopsis: "keep", prose: "replace", chapters: { 2: { prose: "delegate" }, x: { prose: "keep" }, 3: { prose: "nonsense" } } }), { synopsis: "keep", prose: "replace", chapters: { 2: { prose: "delegate" } } });
  assert.equal(engine.existingApplyPolicy("keep"), "never");
  assert.equal(engine.existingApplyPolicy("draft"), "ask");
  assert.equal(engine.existingApplyPolicy("draft-director"), "ask");
  assert.equal(engine.existingApplyPolicy("delegate"), "delegate");
  assert.equal(engine.existingApplyPolicy("replace"), "replace");
  const options = engine.normalizeOptions({ existing: { synopsis: "delegate", prose: "keep" } });
  assert.deepEqual(options.existing, { synopsis: "delegate", prose: "keep" });
  assert.deepEqual(engine.normalizeOptions({}, options).existing, { synopsis: "delegate", prose: "keep" }, "a start that says nothing keeps the author's policy");
});

test("keep: nothing that exists is rewritten and no writer is called for it (A19)", async () => {
  const { snapshot, outline } = await book();
  const runs = engine.existingContentRuns({ snapshot, outline, policy: { synopsis: "keep", prose: "keep" }, targets: { synopsis: true, prose: [1, 2] }, language: "en" });
  assert.deepEqual(runs, []);
});

test("drafts: every existing entry and every written chapter asked gets a run that makes an alternative in drafts, waiting for the author (A12, A16)", async () => {
  const { snapshot, outline } = await book();
  const runs = engine.existingContentRuns({ snapshot, outline, policy: { synopsis: "draft", prose: "draft" }, targets: { synopsis: true, prose: [1, 2, 3] }, language: "en" });
  const design = runs.filter((run) => run.preset === "chapter-design");
  const prose = runs.filter((run) => run.preset === "chapter-writing");
  assert.deepEqual(design.map((run) => run.scope.chapter), [1, 2, 3]);
  assert.ok(design.every((run) => run.mode === "refine" && run.apply === "ask"));
  assert.deepEqual(prose.map((run) => run.scope.chapter), [1, 2], "chapter 3 has no prose: its writing is the autopilot's ordinary work, not a revision");
  assert.ok(prose.every((run) => run.mode === "rewrite" && run.apply === "ask"));
});

test("a chapter's override wins over the book's policy; delegate and replace carry their apply policy (A18, A20)", async () => {
  const { snapshot, outline } = await book();
  const runs = engine.existingContentRuns({ snapshot, outline, policy: { synopsis: "keep", prose: "replace", chapters: { 2: { prose: "delegate", synopsis: "draft-director" } } }, targets: { synopsis: true, prose: [1, 2] }, language: "en" });
  assert.deepEqual(runs.map((run) => [run.preset, run.scope.chapter, run.apply]), [["chapter-design", 2, "ask"], ["chapter-writing", 1, "replace"], ["chapter-writing", 2, "delegate"]]);
});

test("the Synopsis worked on again over written chapters says which chapters a change would leave to rewrite, in the book's language; the prose is never touched by it (A13)", async () => {
  const { snapshot, outline } = await book();
  const runs = engine.existingContentRuns({ snapshot, outline, policy: { synopsis: "draft", prose: "keep" }, targets: { synopsis: true }, language: "en" });
  assert.deepEqual(runs.map((run) => [run.preset, run.scope.chapter]), [["chapter-design", 1], ["chapter-design", 2], ["chapter-design", 3]], "only the entries: no run touches the prose");
  assert.match(runs[0].objective, /Chapter 1 is already written: changes to its entry stay alternatives in the drafts beside the active Synopsis, and adopting one leaves that chapter's prose to rewrite \(in the drafts, never overwritten\)\./);
  assert.match(runs[1].objective, /Chapter 2 is already written/);
  assert.doesNotMatch(runs[2].objective, /already written/, "chapter 3 has no prose: a change of its entry leaves nothing to rewrite");
  const italian = engine.existingContentRuns({ snapshot, outline, policy: { synopsis: "draft", prose: "keep" }, targets: { synopsis: true }, language: "it" });
  assert.match(italian[0].objective, /Il capitolo 1 è già scritto: le modifiche alla sua voce restano alternative nelle bozze accanto alla Sinossi attiva, e adottarne una lascia da riscrivere la prosa di quel capitolo \(nelle bozze, mai sovrascritta\)\./);
  // The same text reaches the runs the plan prepares, to be committed and driven by the autopilot.
  const { store } = await book();
  const prepared = await engine.prepareExistingContentRuns(store, { policy: { synopsis: "draft", prose: "keep" }, targets: { synopsis: true }, language: "en" }, { now: new Date("2026-12-02T10:00:00.000Z"), createdBy: "author" });
  assert.deepEqual(prepared.problems, []);
  assert.match(prepared.runs[0].request.objective, /Chapter 1 is already written/);
});

test("frozen chapters are never revised by a policy: they are reported, the author decides (frozen protection)", async () => {
  const { store } = await book();
  const frozen = engine.freezeChapterChanges(await engine.loadBookSnapshot(store), "001-one", "author", "2026-12-01T00:00:00.000Z");
  await store.commit(frozen, "freeze");
  const snapshot = await engine.loadBookSnapshot(store);
  const outline = await engine.loadOutline(store, snapshot);
  const plan = engine.existingContentPlan({ snapshot, outline, policy: { synopsis: "keep", prose: "replace" }, targets: { prose: [1, 2] }, language: "en" });
  assert.deepEqual(plan.runs.map((run) => run.scope.chapter), [2]);
  assert.deepEqual(plan.held, [{ chapter: 1, reason: "frozen" }]);
});

test("the whole plan for what exists is prepared in one commit, with what each run does, the frozen chapters held and the calls it may make (§10.1)", async () => {
  const { store } = await book();
  await store.commit(engine.freezeChapterChanges(await engine.loadBookSnapshot(store), "002-two", "author", "2026-12-01T10:00:00.000Z"), "freeze");
  const before = new Set(store.files.keys());
  const prepared = await engine.prepareExistingContentRuns(store, { policy: { synopsis: "draft", prose: "replace" }, targets: { synopsis: false, prose: [1, 2] }, language: "en", request: { rounds: { count: 2, mode: "exact" }, participants: { provocateurs: [], sentinels: [], readers: [], auditors: [], weaver: false } } }, { now: new Date("2026-12-01T10:00:00.000Z"), createdBy: "author" });
  assert.deepEqual(prepared.problems, []);
  assert.deepEqual(prepared.plan.held, [{ chapter: 2, reason: "frozen" }], "a frozen chapter is held, never revised by a policy");
  assert.equal(prepared.runs.length, 1);
  const [run] = prepared.runs;
  assert.equal(run.request.scope.chapter, 1);
  assert.equal(run.request.apply, "replace");
  assert.ok(run.estimate.max >= run.estimate.min && run.estimate.min > 0);
  assert.equal(prepared.estimate.max, run.estimate.max);
  assert.ok(prepared.invasive, "replace is an invasive choice: the host asks the author to confirm it");
  assert.deepEqual([...store.files.keys()].filter((path) => !before.has(path)), [], "preparing writes nothing");
  await store.commit(prepared.changes, "plan");
  const state = engine.readEditorialRun(store.files.get(`editorial/runs/${run.runId}/run.json`));
  assert.equal(state.config.apply, "replace");
});
