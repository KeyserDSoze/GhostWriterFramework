import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, TestingAutopilotSession, seedBookFiles } from "../dist/testing/index.js";

const clock = () => new Date("2026-12-01T09:00:00.000Z");
const STATE = "autopilot/state.json";
const runId = (n) => `run-${String(n).padStart(12, "0")}`;

function stateWith(editorial, patch = {}) {
  return { ...engine.createAutopilotState(clock(), { idea: "x" }), status: "running", ...patch, editorial };
}

test("the unit of a scope: chapter, scene (by its slot) or book, whatever the label says", () => {
  assert.deepEqual(engine.editorialUnitOfScope(runId(1), { kind: "chapter", ref: "chapter:ch-abc", chapter: 27, label: "Chapter 27: The harbour" }, "chapter-design"), { runId: runId(1), kind: "chapter", chapter: 27, preset: "chapter-design", label: "Chapter 27: The harbour" });
  assert.deepEqual(engine.editorialUnitOfScope(runId(2), { kind: "chapter", ref: "chapter:007-the-wreck", label: "" }), { runId: runId(2), kind: "chapter", chapter: 7 });
  assert.deepEqual(engine.editorialUnitOfScope(runId(3), { kind: "scene", ref: "scene:012-the-wreck#003-arrival", chapter: 12, label: "Chapter 12, Arrival" }), { runId: runId(3), kind: "scene", chapter: 12, scene: "3", label: "Chapter 12, Arrival" });
  assert.deepEqual(engine.editorialUnitOfScope(runId(4), { kind: "book", ref: "book:self", label: "The book" }), { runId: runId(4), kind: "book", label: "The book" });
});

test("the record of an ended run keeps its chapter and scene, and a saved state reads them back softly", () => {
  const read = engine.normalizeAutopilotEditorial({
    runs: [runId(3)],
    done: [{ runId: runId(1), status: "approved", at: "2026-12-01T09:00:00.000Z", scope: "Chapter 1: A", chapter: 1 }, { runId: runId(2), status: "needs_human", at: "2026-12-01T09:00:00.000Z", chapter: -4, scene: "2" }],
    queue: [{ runId: runId(3), kind: "chapter", chapter: 3 }, { runId: "nope", kind: "chapter" }, { runId: runId(4), kind: "weird" }],
    current: { runId: runId(3), phase: "decide", round: 3, rounds: 3 },
    startedAt: "2026-12-01T09:00:00.000Z",
    cursor: 0,
  });
  assert.equal(read.done[0].chapter, 1);
  assert.equal(read.done[1].chapter, undefined);
  assert.equal(read.done[1].scene, "2");
  assert.deepEqual(read.queue, [{ runId: runId(3), kind: "chapter", chapter: 3 }]);
  assert.deepEqual(read.current, { runId: runId(3), phase: "decide", round: 3, rounds: 3 });
  assert.equal(engine.normalizeAutopilotEditorial({ runs: [runId(5)], current: { runId: runId(6), phase: "decide" } }).current, undefined, "a phase of a run that is not in the queue is left out");
});

test("the summary of an editorial queue: the current unit with its round and phase, and the runs ended of all of them", () => {
  const done = [1, 2, 3].map((n) => ({ runId: runId(n), status: n === 3 ? "needs_human" : "approved", at: "2026-12-01T09:00:00.000Z", chapter: n }));
  const state = stateWith({
    runs: [runId(4), runId(5), runId(6)],
    done,
    queue: [4, 5, 6].map((n) => ({ runId: runId(n), kind: "chapter", chapter: n, preset: "chapter-design", label: `Chapter ${n}: T` })),
    current: { runId: runId(4), phase: "decide", round: 3, rounds: 3 },
    purpose: "run",
    startedAt: "2026-12-01T09:00:00.000Z",
    cursor: 9,
  });
  const summary = engine.summarizeAutopilotState(state);
  assert.deepEqual(summary.progress.unit, { kind: "editorial", done: 3, total: 6, approved: 2 });
  assert.deepEqual(summary.current, { kind: "chapter", chapter: 4, label: "Chapter 4: T", editorial: { runId: runId(4), preset: "chapter-design", phase: "decide", round: 3, rounds: 3 } });
});

test("a scene run is a scene unit; a run the state cannot place is the book", () => {
  const scene = stateWith({ runs: [runId(1)], done: [], queue: [{ runId: runId(1), kind: "scene", chapter: 12, scene: "3" }], purpose: "run", startedAt: "2026-12-01T09:00:00.000Z", cursor: 0 });
  assert.deepEqual(engine.summarizeAutopilotState(scene).current, { kind: "scene", chapter: 12, scene: "3", editorial: { runId: runId(1) } });
  const unknown = stateWith({ runs: [runId(1)], done: [], purpose: "run", startedAt: "2026-12-01T09:00:00.000Z", cursor: 0 });
  assert.equal(engine.summarizeAutopilotState(unknown).current.kind, "book");
});

test("the classic loop says its chapter and scene from the step that runs, and counts the chapters approved", () => {
  const state = { ...engine.createAutopilotState(clock(), { idea: "x" }), status: "running", phase: "write", plan: { approved: true, rounds: 0, revisionNotes: [], readerReactions: [], readersDone: false, chapters: [
    { number: 1, title: "A", summary: "", status: "done", scenes: [{ number: 1, title: "s", summary: "", status: "written" }] },
    { number: 2, title: "B", summary: "", status: "writing", scenes: [{ number: 1, title: "s", summary: "", status: "written" }, { number: 2, title: "t", summary: "", status: "planned" }] },
  ] } };
  const withStep = engine.summarizeAutopilotState(state, { activity: { task: "write", chapterNumber: 2, sceneNumber: 2, status: "running" } });
  assert.deepEqual(withStep.current, { kind: "scene", chapter: 2, scene: "2", task: "write" });
  assert.deepEqual(withStep.progress.unit, { kind: "chapters", done: 1, total: 2, scenes: 3, scenesWritten: 2 });
  assert.deepEqual(engine.summarizeAutopilotState(state).current, { kind: "chapter", chapter: 2 }, "with no step, the chapter the plan is at");
  assert.equal(engine.summarizeAutopilotState({ ...state, phase: "completed", status: "completed" }).current, undefined);
});

test("a run that is driven records the unit of each run at the start, the phase it is in, and the chapter of what ended", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 2 }));
  const created = await engine.createEditorialRun({ store, now: clock }, {
    preset: "synopsis",
    scope: { kind: "book", ref: "book:self", label: "The Synopsis" },
    rounds: { count: 3, mode: "up-to" },
    participants: { provocateurs: ["devils-advocate"], guardians: [], readers: [], auditors: [] },
  }, { createdBy: "autopilot" });
  const id = created.state.config.runId;
  const ai = {
    async complete(request) {
      const round = Number(/Round (\d+) of/.exec(request.user)?.[1] ?? "1");
      const json = {
        editorial_version: { unchanged: false, rationale: `Round ${round}.`, version: { chapters: [1, 2].map((number) => ({ number, title: `Chapter ${number}`, text: `Round ${round}.` })) } },
        editorial_ideas: { ideas: [{ title: "A twist", idea: "The keeper lies.", why: "Tension.", impact: "Chapter 2." }] },
        editorial_decision: { verdict: round >= 2 ? "approve" : "revise", score: 9, summary: "d", decisions: [], instructions: [], preserve: [] },
      }[request.json?.name];
      return { text: "", json, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0 }, usageKnown: true, cost: 0, costKnown: true, currency: "USD" };
    },
  };
  const session = new TestingAutopilotSession({ bookId: "book", store, ai, host: "browser", hostLabel: "test", retryDelayMs: 0, now: clock });
  const summaries = [];
  const order = [];
  session.subscribe((event) => {
    if (event.type === "state") { summaries.push(event.state); if (event.state.current?.editorial?.phase) order.push("phase"); }
    if (event.type === "task-finished" && event.activity.task === "editorial") order.push("finished");
  });
  await session.start({ editorial: { runs: [id] } });
  await session.waitForIdle();
  const during = summaries.find((summary) => summary.current?.editorial?.phase);
  assert.ok(during, "a summary said the phase");
  assert.equal(order[0], "phase", "the phase is said while the step works, before it ends");
  assert.equal(during.current.kind, "book");
  assert.equal(during.current.editorial.rounds, 3);
  const state = engine.parseAutopilotState(store.files.get(STATE));
  assert.deepEqual(state.editorial.queue.map((unit) => [unit.runId, unit.kind]), [[id, "book"]]);
  assert.equal(state.editorial.current, undefined, "no phase once the run is over");
  assert.deepEqual(engine.summarizeAutopilotState(state).progress.unit, { kind: "editorial", done: 1, total: 1, approved: 1 });
});

test("the step of an editorial run is named by its chapter and scene, so the band and the title can say where it is", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 2 }));
  const created = await engine.createEditorialRun({ store, now: clock }, {
    preset: "chapter-design",
    scope: { kind: "chapter", ref: "chapter:ch-1", chapter: 2, label: "Chapter 2: Two" },
    participants: { provocateurs: [], guardians: [], readers: [], auditors: [] },
  }, { createdBy: "autopilot" });
  assert.deepEqual(created.problems, []);
  const id = created.state.config.runId;
  const ai = { async complete() { throw new Error("stop here"); } };
  const session = new TestingAutopilotSession({ bookId: "book", store, ai, host: "browser", hostLabel: "test", retryDelayMs: 0, now: clock });
  const started = [];
  session.subscribe((event) => { if (event.type === "task-started" && event.activity.task === "editorial") started.push(event.activity); });
  await session.start({ editorial: { runs: [id] } });
  await session.waitForIdle();
  assert.equal(started[0].title, "The editorial room works on chapter 2");
  assert.equal(started[0].chapterNumber, 2);
});
