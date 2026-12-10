import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { PILOT_CAPABILITIES } from "../dist/autopilot/pilot-types.js";
import { writingStageDriver } from "../dist/autopilot/pilot-writing.js";
import { MemoryBookStore, TestingAutopilotSession, createFakeAutopilotAi, pilotFixtureRoster, seedBookFiles } from "../dist/testing/index.js";

// WP2b-2 (docs-internal/autopilot-squads-spec.md §5.4, §11 e2e 6): the pilot's writing create with the FULL squad on the stub provider. A book with consolidated design and Scripts is
// swept by `writing-create` then `writing-validate`: each chapter is written by the editorial engine's `chapter-writing` run (the Ghostwriter scene by scene from the Scripts,
// then the Brainstormer, Provocateurs, Guardians, readers, auditors and the Director), promoted as the first final (working text, not consolidated), refreshed before the next
// chapter starts, and the validation approves, consolidates and freezes. With the capability off, the same plan runs the fallback.

const NOW = new Date("2026-12-09T10:00:00.000Z");
const ROSTER = pilotFixtureRoster("en");
const STATE = "autopilot/state.json";
const stateOf = (store) => engine.parseAutopilotState(store.files.get(STATE));
const uidOf = (number) => `ch-${String(number).repeat(12)}`;
const slugOf = (number) => `${String(number).padStart(3, "0")}-chapter-${number}`;
const scene = (number, key) => `${String(key).padStart(3, "0")}-s${key}`;

function ticking() {
  let tick = 0;
  return () => new Date(NOW.getTime() + 1000 * tick++);
}

function bookFiles(chapters, scenesPerChapter) {
  const files = { ...seedBookFiles(), "outline/book.md": engine.serializeOutlineBook({ title: "Glass", body: "A harbour built on glass." }) };
  for (let number = 1; number <= chapters; number += 1) {
    files[engine.outlineChapterPath(number)] = engine.serializeOutlineChapter({ number, title: `Chapter ${number}`, body: `What happens in chapter ${number}.`, frontmatter: { uid: uidOf(number) } });
    for (let key = 1; key <= scenesPerChapter; key += 1) {
      const name = scene(number, key);
      files[`scripts/${slugOf(number)}/${name}.md`] = `---\ntype: script\nid: script:${slugOf(number)}:${name}\nchapter: chapter:${slugOf(number)}\nparagraph: paragraph:${slugOf(number)}:${name}\nnumber: ${key}\ntitle: Scene ${key}\n---\n\n[action id=b-${number}-${key}] SCRIPT-${number}-${key} Mira crosses the quay.\n[must id=m-${number}-${key}] Mira keeps silent.\n`;
    }
  }
  return files;
}

/** The readers vote 9.5 on everything, the Director approves at 9.5, the summaries come back as markers. */
function aiOf(extra = {}) {
  return createFakeAutopilotAi({
    editorialDecision: () => ({ verdict: "approve", score: 9.5, summary: "It holds.", decisions: [], instructions: [], preserve: [] }),
    answer: (request) => {
      const name = request.json?.name;
      if (name === "editorial_reading") {
        const criteria = request.json.parameters?.properties?.criteria?.items?.properties?.criterion?.enum;
        return { score: 9.5, reaction: "I was held.", emotions: ["curiosity"], confusion: [], continue: true, ...(Array.isArray(criteria) ? { criteria: criteria.map((criterion) => ({ criterion, score: 9.5, why: "Yes." })) } : {}) };
      }
      if (name === "scene_summary") return { summary: "FRESH-SCENE-SUMMARY" };
      if (name === "chapter_summary") return { summary: `FRESH-CHAPTER-SUMMARY of ${/chapter (\d+)/i.exec(request.user)?.[1] ?? "?"}.` };
      return extra.answer?.(request);
    },
  });
}

function planOf(squad, change = {}) {
  const plan = engine.pilotPreset("auto-book", { roster: ROSTER, gating: "skip" });
  for (const stage of engine.PILOT_STAGES) {
    plan.stages[stage].on = stage.startsWith("writing");
    plan.stages[stage].squad = squad;
  }
  Object.assign(plan, { directorMayApprove: true, stopAfter: null, confirmEach: false, ...change });
  return plan;
}

async function sweep(store, plan, ai) {
  const prepared = await engine.preparePilotRuns(store, plan, { now: NOW });
  const host = new TestingAutopilotSession({ bookId: "book", store, ai, host: "browser", hostLabel: "test", retryDelayMs: 0, now: ticking() });
  await host.start({ options: prepared.options, editorial: { runs: prepared.runs, purpose: "campaign", selection: prepared.selection } });
  await host.waitForIdle();
  return { host, state: stateOf(store) };
}

const labelsOf = (ai) => ai.calls.map((call) => `${call.json?.name ?? "text"}|${call.label}`);
const consolidated = async (store) => (await engine.loadConsolidationLedger(store, "writing")).ledger.records.filter((record) => record.status === "consolidated");

async function withRoom(value, fn) {
  const before = PILOT_CAPABILITIES.writingCreateRoom;
  PILOT_CAPABILITIES.writingCreateRoom = value;
  try {
    return await fn();
  } finally {
    PILOT_CAPABILITIES.writingCreateRoom = before;
  }
}

test("the full squad writes the chapters: create(1,2) with the whole room, the first final in place before the next chapter, then validate(1,2): consolidated by the Director and frozen", async () => {
  await withRoom(true, async () => {
    const store = new MemoryBookStore(bookFiles(2, 3));
    const ai = aiOf();
    const { state } = await sweep(store, planOf("builtin-writing-complete"), ai);
    assert.equal(state.lastError, null, state.lastError?.message);
    const rows = state.editorial.selection.units.map((unit) => [unit.stage, unit.chapter, unit.status]);
    // Every enabled stage is done: the pilot is finished, not paused with proposals waiting in the Studio.
    assert.equal(state.status, "completed", state.message);
    assert.equal(state.editorial.selection.finished, true);
    assert.doesNotMatch(String(state.message), /Studio/);
    assert.match(String(state.message), /finished/);
    assert.deepEqual(rows, [["writing-create", 1, "created"], ["writing-create", 2, "created"], ["writing-validate", 1, "validated"], ["writing-validate", 2, "validated"]]);
    assert.deepEqual(state.editorial.selection.units.filter((unit) => unit.stage === "writing-create").map((unit) => unit.fill), ["filled", "filled"]);

    // The room's calls of the create of chapter 1: the Ghostwriter scene by scene, then the voices, the readers and the Director.
    const labels = labelsOf(ai);
    const sceneCalls = labels.map((label, index) => [label, index]).filter(([label]) => label.startsWith("ghostwriter_scene|editorial:chapter-writing:materialize:"));
    assert.deepEqual(sceneCalls.slice(0, 3).map(([label]) => label.split(":").pop()), ["001-s1", "002-s2", "003-s3"], "one call a scene, in the Scripts' order");
    assert.equal(labels.some((label) => label.startsWith("ghostwriter_scene|writing:ghostwriter:")), false, "the Ghostwriter's own request (the fallback) is not used");
    // The squad's auditors are the book's own (ids the book resolves): they really check the version in the writing sweep, never skipped.
    const auditorCalls = labels.filter((label) => label.includes("|editorial:auditor:"));
    assert.ok(auditorCalls.some((label) => label.endsWith("editorial:auditor:auditor:continuity-keeper")), `the Continuity auditor took part: ${auditorCalls.join(", ")}`);
    assert.ok(auditorCalls.some((label) => label.endsWith("editorial:auditor:auditor:ghostwriter-style")), "the Style auditor took part");
    const skippedAuditors = state.editorial.selection.units.flatMap((unit) => unit.notes ?? []).filter((note) => /auditor/i.test(String(note)));
    assert.deepEqual(skippedAuditors, [], "no audit step was skipped");
    const roomKinds = ["editorial_ideas", "editorial_guardian", "editorial_reading", "editorial_decision"];
    for (const kind of roomKinds) assert.ok(labels.some((label) => label.startsWith(`${kind}|`)), `the room called ${kind}`);
    const first = labels.findIndex((label) => label.startsWith("editorial_ideas|"));
    assert.ok(first > sceneCalls[2][1], "the voices review the version after the scenes were written");

    // The first final is in place, a working text, not consolidated, and carries the summary the scene call gave.
    for (const number of [1, 2]) {
      assert.match(store.files.get(`chapters/${slugOf(number)}/${scene(number, 1)}.md`), /Round|prose|[a-z]{4}/i);
      assert.match(store.files.get(`chapters/${slugOf(number)}/${scene(number, 1)}.md`), /^summary: Summary of /m);
    }

    // Chapter 2 is written after chapter 1 was filled and refreshed: its first scene's prompt carries chapter 1's refreshed summary.
    const refreshed = labels.findIndex((label) => label.startsWith("chapter_summary|"));
    const secondFirstScene = labels.findIndex((label, index) => index > sceneCalls[2][1] && label.endsWith(":materialize:001-s1"));
    assert.ok(refreshed >= 0 && refreshed < secondFirstScene, "the maintenance refresh of chapter 1 ran before chapter 2 started");
    assert.match(ai.calls[secondFirstScene].user, /FRESH-CHAPTER-SUMMARY of 1\./);

    // Nothing consolidated until the validation; then both chapters by the Director, via pilot:writing-validate, and frozen.
    const records = await consolidated(store);
    const chapterRecords = records.filter((record) => record.ref.startsWith("chapter:"));
    assert.equal(chapterRecords.length, 2);
    assert.ok(records.every((record) => record.by === "director" && record.via === "pilot:writing-validate"));
    for (const number of [1, 2]) assert.match(store.files.get(`chapters/${slugOf(number)}/chapter.md`), /^frozen:/m);
    const lastCreateScene = Math.max(...sceneCalls.map(([, index]) => index));
    const reviews = labels.map((label, index) => [label, index]).filter(([label]) => label === "editorial_version|editorial:chapter-writing:materialize");
    assert.equal(reviews.length, 2, "one review run a chapter, each with its single whole-version call (a review is never segmented)");
    assert.ok(reviews.every(([, index]) => index > lastCreateScene), "the validation runs after every create (validate: end)");
  });
});

test("the same plan with the capability off runs the fallback: the Ghostwriter alone writes, the room reviews only in the validation", async () => {
  await withRoom(false, async () => {
    const store = new MemoryBookStore(bookFiles(1, 2));
    const ai = aiOf();
    const { state } = await sweep(store, planOf("builtin-writing-complete"), ai);
    assert.equal(state.lastError, null, state.lastError?.message);
    const labels = labelsOf(ai);
    assert.ok(labels.some((label) => label.startsWith("ghostwriter_scene|writing:ghostwriter:001-chapter-1:001-s1")), "the Ghostwriter's own request");
    assert.equal(labels.some((label) => label.startsWith("ghostwriter_scene|editorial:chapter-writing:materialize:")), false, "no segmented materialize");
    const firstScene = labels.findIndex((label) => label.startsWith("ghostwriter_scene|"));
    const firstVoice = labels.findIndex((label) => label.startsWith("editorial_reading|"));
    assert.ok(firstVoice > firstScene, "the voices come only in the validation, after the chapter was written");
    assert.equal(state.editorial.selection.units.find((unit) => unit.stage === "writing-create").fill, "filled");
  });
});

async function roomRun(store, plan, ai) {
  const ctx = { store, plan, resolved: await engine.resolvePilotLineup(store, plan, "writing-create", "en"), language: "en", now: () => NOW, ai: (request) => ai.complete(request) };
  const { units } = await writingStageDriver.plan(ctx, "writing-create");
  assert.equal(writingStageDriver.isDirect(units[0]), false, "with the capability on the create is a run");
  const request = await writingStageDriver.create(ctx, units[0]);
  assert.equal(request.preset, "chapter-writing");
  assert.equal(request.mode, "create");
  assert.equal(request.apply, "ask");
  assert.ok(request.participants.provocateurs.length > 0 && request.participants.guardians.length > 0 && request.participants.readers.length > 0, "the whole create lineup is on the run");
  const created = await engine.createEditorialRun({ store, now: () => NOW }, request, { createdBy: "autopilot" });
  assert.deepEqual(created.problems, []);
  const state = await engine.driveEditorialRun({ store, ai: (call) => ai.complete(call), now: () => NOW }, created.state.config.runId);
  return { ctx, unit: units[0], run: { runId: state.config.runId, status: state.status } };
}

test("the room's proposal is put in place only while the chapter is empty: written meanwhile, it stays a proposal and the author's text is untouched", async () => {
  await withRoom(true, async () => {
    const plan = planOf("builtin-writing-complete");
    const filled = new MemoryBookStore(bookFiles(1, 2));
    const made = await roomRun(filled, plan, aiOf());
    assert.ok(["approved", "completed_proposed"].includes(made.run.status), made.run.status);
    assert.equal(filled.files.has(`chapters/${slugOf(1)}/chapter.md`), false, "nothing is written over the book until the fill");
    assert.equal((await writingStageDriver.afterCreate(made.ctx, made.unit, made.run)).status, "filled");
    assert.ok(filled.files.has(`chapters/${slugOf(1)}/${scene(1, 1)}.md`));

    const moved = new MemoryBookStore(bookFiles(1, 2));
    const other = await roomRun(moved, plan, aiOf());
    await moved.commit([
      { path: `chapters/${slugOf(1)}/chapter.md`, content: `---\ntype: chapter\nid: chapter:${slugOf(1)}\nnumber: 1\ntitle: Chapter 1\n---\n\n# Chapter 1\n`, expectedHash: null },
      { path: `chapters/${slugOf(1)}/${scene(1, 1)}.md`, content: `---\ntype: paragraph\nid: paragraph:${slugOf(1)}:${scene(1, 1)}\nchapter: chapter:${slugOf(1)}\nnumber: 1\ntitle: Scene 1\n---\n\nThe author wrote this.\n`, expectedHash: null },
    ], "the author writes");
    const outcome = await writingStageDriver.afterCreate(other.ctx, other.unit, other.run);
    assert.equal(outcome.status, "proposal");
    assert.match(moved.files.get(`chapters/${slugOf(1)}/${scene(1, 1)}.md`), /The author wrote this/);
  });
});

test("a run that made no proposal is refused with why", async () => {
  await withRoom(true, async () => {
    const store = new MemoryBookStore(bookFiles(1, 2));
    const plan = planOf("builtin-writing-complete");
    const ctx = { store, plan, resolved: await engine.resolvePilotLineup(store, plan, "writing-create", "en"), language: "en", now: () => NOW };
    const { units } = await writingStageDriver.plan(ctx, "writing-create");
    const none = await writingStageDriver.afterCreate(ctx, units[0], { runId: "run-none", status: "completed_proposed" });
    assert.equal(none.status, "refused");
    assert.match(none.reason, /no version of the prose/);
  });
});
