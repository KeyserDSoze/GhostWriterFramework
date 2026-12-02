import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";
import { KillableStore, bookWithRun, checkpointPaths, deferred, editorialAi, runOf, sessionOf, stateOf } from "./checkpoint-fakes.mjs";

// The autopilot saves the reply of every AI call of a step as it completes (D13): a step that is executed again after a failed save, a crash, a
// pause or a provider that was down takes the saved replies instead of calling the AI again; what a crash lost is said, never hidden (B58–B61).

const ONE_CHAPTER = { brief: { idea: "x", targetChapters: 1, scenesPerChapter: 1, wordsPerScene: 300 }, options: { readers: false, readersOnPlan: false } };
const SCENE = /^chapters\/[^/]+\/\d{3}-[^/]+\.md$/;
const isSceneFile = (path) => SCENE.test(path) && !path.endsWith("/chapter.md");

/** A store whose step commit that writes the scene fails `failures` times (not a conflict: the store itself), as a full disk or a git lock. */
class FailingSceneCommit extends MemoryBookStore {
  failures = 0;
  async commit(changes, message) {
    if (this.failures > 0 && changes.some((change) => isSceneFile(change.path) && change.content !== null) && changes.some((change) => change.path === "autopilot/state.json")) {
      this.failures -= 1;
      throw new Error("QuotaExceededError: the working copy is full");
    }
    return super.commit(changes, message);
  }
}

const count = (ai, prefix) => ai.calls.filter((call) => call.label.startsWith(prefix)).length;

/** The calls a run of one chapter makes when nothing goes wrong: what a run that had to save again must make too, not one more. */
async function baselineLabels() {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 1 }));
  const ai = createFakeAutopilotAi();
  const { session } = sessionOf(store, ai);
  await session.start(ONE_CHAPTER);
  await session.waitForIdle();
  return ai.calls.map((call) => call.label);
}

test("a step whose save fails after its replies is saved again without a new AI call: the writer and the summary are asked once (B58, B60)", async () => {
  const baseline = await baselineLabels();
  const store = new FailingSceneCommit(seedBookFiles({ chapters: 1 }));
  store.failures = 1;
  const ai = createFakeAutopilotAi();
  const { session, events } = sessionOf(store, ai);
  await session.start(ONE_CHAPTER);
  await session.waitForIdle();
  const state = stateOf(store);
  assert.equal(state.status, "completed", state.lastError?.message);
  assert.deepEqual(ai.calls.map((call) => call.label), baseline, "not one call more than a run whose saves all worked");
  assert.ok(events.some((event) => event.type === "insight" && event.code === "repliesReused"), "the author is told that saved replies were reused");
  assert.deepEqual(checkpointPaths(store), [], "the commit that completed the step removed its replies");
  assert.equal(state.stats.aiCalls, ai.calls.length, "every call counted once");
  const written = events.filter((event) => event.type === "task-finished" && event.activity.task === "write" && event.activity.sceneNumber === 1);
  assert.deepEqual(written.map((event) => event.activity.status), ["failed", "succeeded"]);
  assert.equal(written[0].activity.errorKind, "persistence");
  assert.equal(written[0].activity.saved, 2, "the failed save left the two replies saved");
  assert.equal(written[1].activity.replayed, 2);
  assert.ok(Math.abs(written.reduce((total, event) => total + (event.activity.cost ?? 0), 0) - (0.002 + 0.001)) < 1e-9, "the step's two calls are counted once across its two attempts");
});

test("a save that keeps failing pauses the run with a typed reason and keeps the replies; once the store works the step is saved with no new call (B60)", async () => {
  const baseline = await baselineLabels();
  const store = new FailingSceneCommit(seedBookFiles({ chapters: 1 }));
  store.failures = 2;
  const ai = createFakeAutopilotAi();
  const { session } = sessionOf(store, ai);
  await session.start(ONE_CHAPTER);
  await session.waitForIdle();
  const paused = stateOf(store);
  assert.equal(paused.status, "paused");
  assert.equal(paused.lastError?.errorKind, "persistence");
  assert.equal(paused.lastError?.code, "persistenceFailed");
  assert.equal(checkpointPaths(store).length, 2, "the writer's and the summary's replies are kept");
  await session.start({});
  await session.waitForIdle();
  const state = stateOf(store);
  assert.equal(state.status, "completed", state.lastError?.message);
  assert.deepEqual(ai.calls.map((call) => call.label), baseline, "not one call more");
  assert.equal(state.stats.aiCalls, ai.calls.length);
  assert.deepEqual(checkpointPaths(store), []);
});

test("a crash before a reply was saved: the resumed step asks it again and says it may have been billed twice; the saved one is reused (B61)", async () => {
  const baseline = await baselineLabels();
  const store = new MemoryBookStore(seedBookFiles({ chapters: 1 }));
  const reached = deferred();
  const base = createFakeAutopilotAi();
  // The process dies while the summary of the first scene is on its way: that call never answers, and the process writes nothing more.
  const dying = {
    calls: base.calls,
    async complete(request) {
      if (request.label === "autopilot:scene-summary:1.1") {
        reached.resolve();
        await new Promise(() => undefined);
      }
      return base.complete(request);
    },
  };
  const first = sessionOf(store, dying);
  await first.session.start(ONE_CHAPTER);
  await reached.promise;
  // Nothing more of that process: a new one starts on the same book, as a server that restarted does.
  const ai = createFakeAutopilotAi();
  const second = sessionOf(store, ai);
  await second.session.start({ afterRestart: true });
  await second.session.waitForIdle();
  const state = stateOf(store);
  assert.equal(state.status, "completed", state.lastError?.message);
  assert.deepEqual(ai.calls.map((call) => call.label), baseline.slice(baseline.indexOf("autopilot:scene-summary:1.1")), "the writer's saved reply is reused; the summary is asked again, and the run goes on");
  const write = second.events.find((event) => event.type === "task-finished" && event.activity.task === "write").activity;
  assert.equal(write.possibleDuplicates?.length, 1);
  assert.equal(write.possibleDuplicates[0].label, "autopilot:scene-summary:1.1");
  assert.match(write.possibleDuplicates[0].requestId, /^req_[0-9a-f]{16}$/);
  assert.equal(write.replayed, 1);
  assert.equal(state.stats.possibleDuplicateCalls, 1);
  assert.ok(second.events.some((event) => event.type === "insight" && event.code === "possibleDuplicateBilling"), "said in words, never as exactly-once");
});

test("the record of every AI call names its logical request, the same id its saved reply and its client attempts carry, so that a call asked again after a resume is found as the same request (D13)", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 1 }));
  const calls = new engine.MemoryAiCallStore();
  const base = createFakeAutopilotAi();
  const saved = [];
  // The AI says each request it is asked, as the client does: the id the runner gives it in the trace.
  const ai = { calls: base.calls, complete: (request) => (saved.push(request.trace?.requestId), base.complete(request)) };
  const { session } = sessionOf(store, ai, { calls });
  await session.start(ONE_CHAPTER);
  await session.waitForIdle();
  assert.equal(stateOf(store).status, "completed");
  const records = [];
  for (const header of (await calls.listTasks("book", { limit: 100 })).tasks) records.push(...((await calls.readTask("book", header.activityId))?.calls ?? []));
  assert.ok(records.length >= 5, `${records.length} calls recorded`);
  for (const record of records) {
    assert.match(record.requestId ?? "", /^req_[0-9a-f]{16}$/, `${record.label}: the record names its request`);
    assert.ok(saved.includes(record.requestId), `${record.label}: the same id the call carried to the client`);
    assert.ok(record.step, `${record.label}: and the step it belongs to`);
  }
});

const REVIEWERS = ["devils-advocate", "cliche-hunter", "twist-engineer", "subversive", "poet"];
const SENTINELS = ["continuity-keeper", "ledger-keeper"];
const reviewLabels = [...REVIEWERS.map((slug) => `editorial:provocateur:${slug}`), ...SENTINELS.map((slug) => `editorial:sentinel:${slug}`)];

test("an exhausted chain of one participant pauses the run (never failed) with its reason; the resume asks only that participant (B57, D12)", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 2 }));
  const runId = await bookWithRun(store, { provocateurs: REVIEWERS.slice(0, 3), sentinels: SENTINELS });
  let down = true;
  const exhausted = () => Object.assign(new engine.AiProviderError("Every integration of the route failed.", 503, true, { transient: true }), { name: "AiChainExhaustedError", attempts: [], requestId: "req_0000000000000000" });
  const ai = editorialAi({ fail: (request) => (down && request.label === "editorial:sentinel:ledger-keeper" ? exhausted() : null) });
  const { session, events } = sessionOf(store, ai);
  await session.start({ editorial: { runs: [runId] } });
  await session.waitForIdle();
  const paused = stateOf(store);
  assert.equal(paused.status, "paused", "a recoverable pause");
  assert.equal(paused.lastError?.code, "aiExhausted");
  assert.equal(events.some((event) => event.type === "insight" && event.code === "failureRetry"), false, "no quick retry of the whole step after the client's chain");
  assert.equal((await runOf(store, runId)).status, "awaiting_agent", "the run says what it waits for");
  assert.equal(checkpointPaths(store).length, 4, "the replies of the four others are saved");

  down = false;
  await session.start({});
  await session.waitForIdle();
  const run = await runOf(store, runId);
  assert.equal(run.status, "approved", run.stop?.message);
  for (const label of ["editorial:provocateur:devils-advocate", "editorial:provocateur:cliche-hunter", "editorial:provocateur:twist-engineer", "editorial:sentinel:continuity-keeper"]) assert.equal(ai.count(label), 1, `${label} asked once`);
  assert.equal(ai.count("editorial:sentinel:ledger-keeper"), 2, "only the participant that failed is asked again");
  assert.equal(ai.count("editorial:synopsis:materialize"), 1);
  assert.deepEqual(run.steps.filter((step) => step.phase === "review").map((step) => step.attempts), [1, 1, 1, 1, 1]);
  assert.deepEqual(checkpointPaths(store), []);
});

test("the replies of a phase run three at a time and are saved as each completes, out of order; after a crash the resumed run asks only the missing ones (B58, B59)", async () => {
  const store = new KillableStore(seedBookFiles({ chapters: 2 }));
  const runId = await bookWithRun(store, { provocateurs: REVIEWERS, sentinels: SENTINELS });
  const delays = { "devils-advocate": 40, "cliche-hunter": 5, "twist-engineer": 20, subversive: 1, poet: 30, "continuity-keeper": 10, "ledger-keeper": 15 };
  const never = new Promise(() => undefined);
  // The process dies once five replies of the review are saved: it writes nothing more, and its calls on their way never answer.
  let processDead = false;
  let saved = 0;
  store.beforeCommit = (changes) => {
    if (store.dead) throw new Error("Killed");
    saved += changes.filter((change) => change.path.startsWith("autopilot/checkpoints/") && change.content !== null && /:(provocateur|sentinel):/.test(engine.readReplyCheckpoint(change.content)?.label ?? "")).length;
    if (saved >= 5) {
      processDead = true;
      store.kill();
    }
  };
  const slug = (request) => request.label.split(":").at(-1);
  const first = editorialAi({ hold: (request) => (delays[slug(request)] ? new Promise((resolve) => setTimeout(() => { if (!processDead) resolve(); }, delays[slug(request)])) : null) });
  const dying = sessionOf(store, { complete: (request) => (processDead ? never : first.complete(request)) });
  await dying.session.start({ editorial: { runs: [runId] } });
  for (let waited = 0; !store.dead && waited < 400; waited += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(store.dead, true, "five replies of the review were saved one by one");
  assert.equal(first.maxActive, 3, "three calls at a time (limits.concurrency), as documented");
  const kept = checkpointPaths(store).map((path) => engine.readReplyCheckpoint(store.files.get(path))).filter((entry) => /:(provocateur|sentinel):/.test(entry.label));
  assert.ok(kept.length >= 5, `${kept.length} replies of the review saved before the crash`);

  store.revive();
  store.beforeCommit = undefined;
  // The calls take a moment, as real ones do.
  const ai = editorialAi({ hold: () => new Promise((resolve) => setTimeout(resolve, 20)) });
  const resumed = sessionOf(store, ai);
  await resumed.session.start({ afterRestart: true });
  await resumed.session.waitForIdle();
  const run = await runOf(store, runId);
  assert.equal(run.status, "approved", run.stop?.message);
  const asked = ai.labels().filter((label) => /:(provocateur|sentinel):/.test(label)).sort();
  assert.deepEqual(asked, reviewLabels.filter((label) => !kept.some((entry) => entry.label === label)).sort(), "only the reviewers whose reply was not saved");
  assert.equal(ai.count("editorial:synopsis:materialize"), 0);
  const step = resumed.events.find((event) => event.type === "task-finished" && event.activity.task === "editorial" && (event.activity.replayed ?? 0) > 0).activity;
  assert.equal(step.replayed, kept.length);
  assert.equal(step.possibleDuplicates?.length, asked.length, "the calls on their way at the crash may have been billed twice");
  assert.deepEqual(run.steps.filter((entry) => entry.phase === "review").map((entry) => entry.attempts), [1, 1, 1, 1, 1, 1, 1]);
  assert.deepEqual(checkpointPaths(store), []);
});

test("a pause «now» while a reviewer answers keeps the replies that arrived; the resume asks only the stopped reviewer and says it may be billed twice (A40)", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 2 }));
  const runId = await bookWithRun(store);
  const reached = deferred();
  let holding = true;
  const ai = editorialAi({ hold: (request) => (holding && request.label === "editorial:provocateur:cliche-hunter" ? (reached.resolve(), new Promise(() => undefined)) : null) });
  const { session, events } = sessionOf(store, ai);
  await session.start({ editorial: { runs: [runId] } });
  await reached.promise;
  for (let waited = 0; ai.count("editorial:provocateur:devils-advocate") === 0 && waited < 100; waited += 1) await new Promise((resolve) => setTimeout(resolve, 2));
  session.pause("now");
  await session.waitForIdle();
  const cancelled = events.filter((event) => event.type === "task-finished" && event.activity.task === "editorial").at(-1).activity;
  assert.equal(cancelled.status, "cancelled");
  assert.deepEqual(cancelled.abandoned?.map((call) => call.label), ["editorial:provocateur:cliche-hunter"], "the call on its way when the run stopped is named");
  assert.equal(checkpointPaths(store).length, 1, "the reply that arrived before the pause is saved");
  assert.equal((await runOf(store, runId)).steps.some((step) => step.phase === "review"), false, "nothing of the phase is committed");

  holding = false;
  await session.start({});
  await session.waitForIdle();
  assert.equal((await runOf(store, runId)).status, "approved");
  assert.equal(ai.count("editorial:provocateur:devils-advocate"), 1, "the saved reply is reused");
  assert.equal(ai.count("editorial:provocateur:cliche-hunter"), 2);
  const resumed = events.filter((event) => event.type === "task-finished" && event.activity.task === "editorial" && event.activity.status === "succeeded" && event.activity.replayed);
  assert.deepEqual(resumed[0].activity.possibleDuplicates?.map((call) => call.label), ["editorial:provocateur:cliche-hunter"]);
  assert.deepEqual(checkpointPaths(store), []);
});

test("cancelling an editorial run from the Studio while the autopilot carries it out stops the calls on their way at once; nothing of them is saved after it (B63, A40)", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 2 }));
  const runId = await bookWithRun(store);
  const reached = deferred();
  let aborted = false;
  const ai = editorialAi({
    hold: (request) => {
      if (request.label !== "editorial:provocateur:cliche-hunter") return null;
      request.signal?.addEventListener("abort", () => { aborted = true; }, { once: true });
      reached.resolve();
      return new Promise(() => undefined);
    },
  });
  const { session, events } = sessionOf(store, ai);
  await session.start({ editorial: { runs: [runId] } });
  await reached.promise;
  const cancelled = await session.cancelEditorialRun(runId);
  assert.equal(cancelled.status, "cancelled");
  await session.waitForIdle();
  assert.equal(aborted, true, "the call on its way was aborted, not left to run and be billed");
  const run = await runOf(store, runId);
  assert.equal(run.status, "cancelled");
  assert.equal(run.steps.some((step) => step.phase === "review"), false, "no late reply applied");
  assert.deepEqual(checkpointPaths(store), [], "the step that saw the cancellation removed what was saved");
  const state = stateOf(store);
  assert.equal(state.editorial.done.at(-1).status, "cancelled");
  assert.equal(events.filter((event) => event.type === "run-ended").at(-1).code, "editorialReady");
  assert.equal(await session.cancelEditorialRun("run-000000000000"), null, "a run the book does not have");
});

test("a runner that lost the book writes nothing of a reply that arrives late; the runner that took it over reuses what was saved before (B63)", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 2 }));
  const runId = await bookWithRun(store);
  const reached = deferred();
  const late = deferred();
  // The first runner's call of the second reviewer answers late, whatever happens to its run: as a provider that does not hear the abort.
  const first = editorialAi({ hold: (request) => (request.label === "editorial:provocateur:cliche-hunter" ? (reached.resolve(), late.promise) : null) });
  const slow = { complete: async (request) => first.complete({ ...request, signal: undefined }) };
  const a = sessionOf(store, slow);
  await a.session.start({ editorial: { runs: [runId] } });
  await reached.promise;
  for (let waited = 0; checkpointPaths(store).length === 0 && waited < 100; waited += 1) await new Promise((resolve) => setTimeout(resolve, 2));
  assert.equal(checkpointPaths(store).length, 1, "the first reviewer's reply was saved by the first runner");
  // Another device takes the book over (the first one is silent); its own call of the second reviewer is on its way when the late reply arrives.
  const bReached = deferred();
  const bRelease = deferred();
  const ai = editorialAi({ hold: (request) => (request.label === "editorial:provocateur:cliche-hunter" ? (bReached.resolve(), bRelease.promise) : null) });
  const b = sessionOf(store, ai, { hostId: "device-2", hostLabel: "other" });
  await b.session.start({ force: true });
  await bReached.promise;
  const commits = store.commits.length;
  late.resolve();
  await a.session.waitForIdle();
  assert.equal(store.commits.length, commits, "the first runner wrote nothing after it lost the book: no late reply, no failure, no end");
  assert.ok(a.events.some((event) => event.type === "run-ended" && event.code === "takenOver"));
  bRelease.resolve();
  await b.session.waitForIdle();
  const run = await runOf(store, runId);
  assert.equal(run.status, "approved");
  assert.equal(ai.count("editorial:provocateur:devils-advocate"), 0, "the reply the first runner saved is reused");
  assert.equal(ai.count("editorial:provocateur:cliche-hunter"), 1);
  assert.deepEqual(run.steps.filter((step) => step.phase === "review").map((step) => step.attempts), [1, 1]);
  assert.deepEqual(checkpointPaths(store), []);
});
