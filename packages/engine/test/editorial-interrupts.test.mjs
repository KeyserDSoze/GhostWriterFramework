import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";
import { bookWithRun, deferred, editorialAi, runOf, sessionOf, stateOf } from "./checkpoint-fakes.mjs";

// What stops a phase of an editorial run the autopilot drives (a pause «now», a server that stops, an interrupting intervention, a provider
// that fails): the phase is never committed with the stop recorded as a failed attempt, the costs stay known, and a provider failure is the
// autopilot's to retry (F-C1, A40).

test("a pause «now» while a reviewer answers commits nothing of the phase: no failed attempt, costs known, the reviewer asked again on resume (F-C1, A40)", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 2 }));
  const runId = await bookWithRun(store);
  const reached = deferred();
  let holding = true;
  const ai = editorialAi({
    hold: (request) => {
      if (!holding || request.label !== "editorial:provocateur:cliche-hunter") return null;
      reached.resolve();
      return new Promise(() => undefined);
    },
  });
  const { session, events } = sessionOf(store, ai);
  await session.start({ editorial: { runs: [runId] } });
  await reached.promise;
  session.pause("now");
  await session.waitForIdle();
  assert.equal(stateOf(store).status, "paused");
  const run = await runOf(store, runId);
  assert.equal(run.steps.some((step) => step.phase === "review"), false, "nothing of the review phase is recorded");
  assert.notEqual(run.usage.cost, null, "the costs of the run stay known");
  const cancelled = events.filter((event) => event.type === "task-finished" && event.activity.task === "editorial").at(-1);
  assert.equal(cancelled.activity.status, "cancelled");

  holding = false;
  await session.start({});
  await session.waitForIdle();
  const done = await runOf(store, runId);
  assert.equal(done.status, "approved", done.stop?.message);
  const review = done.steps.filter((step) => step.phase === "review");
  assert.deepEqual(review.map((step) => [step.participant, step.status, step.attempts]).sort(), [["cliche-hunter", "done", 1], ["devils-advocate", "done", 1]]);
  assert.notEqual(done.usage.cost, null);
});

test("two pauses «now» on the version of the round never end the run: it is still running and finishes on resume (A40)", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 2 }));
  const runId = await bookWithRun(store);
  let pauses = 2;
  let reached = deferred();
  const ai = editorialAi({
    hold: (request) => {
      if (pauses === 0 || request.label !== "editorial:synopsis:materialize") return null;
      reached.resolve();
      return new Promise(() => undefined);
    },
  });
  const { session } = sessionOf(store, ai);
  for (let pause = 0; pause < 2; pause += 1) {
    await session.start(pause === 0 ? { editorial: { runs: [runId] } } : {});
    await reached.promise;
    reached = deferred();
    pauses -= 1;
    session.pause("now");
    await session.waitForIdle();
    const run = await runOf(store, runId);
    assert.equal(engine.EDITORIAL_FINAL_STATUSES.includes(run.status), false, `after pause ${pause + 1} the run goes on (${run.status})`);
    assert.equal(run.steps.some((step) => step.phase === "materialize"), false, "the stop is not a failed attempt");
  }
  await session.start({});
  await session.waitForIdle();
  const run = await runOf(store, runId);
  assert.equal(run.status, "approved", run.stop?.message);
  assert.equal(run.steps.find((step) => step.phase === "materialize").attempts, 1);
});

test("a provider failure of a participant reaches the autopilot's retries and is never recorded as a failed attempt of the run (F-C1)", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 2 }));
  const runId = await bookWithRun(store);
  let failed = false;
  const ai = editorialAi({
    fail: (request) => {
      if (failed || request.label !== "editorial:director:decide") return null;
      failed = true;
      return new engine.AiProviderError("The provider is overloaded.", 503, true, { transient: true });
    },
  });
  const { session, events } = sessionOf(store, ai);
  await session.start({ editorial: { runs: [runId] } });
  await session.waitForIdle();
  assert.ok(events.some((event) => event.type === "insight" && event.code === "failureRetry" && /overloaded/.test(event.detail ?? "")), "the autopilot retried the step");
  const run = await runOf(store, runId);
  assert.equal(run.status, "approved", run.stop?.message);
  const decide = run.steps.find((step) => step.phase === "decide");
  assert.deepEqual([decide.status, decide.attempts], ["done", 1], "the failure is not an attempt of the run");
  assert.notEqual(run.usage.cost, null);
  assert.equal(stateOf(store).lastError, null);
});

test("a reply the client rejected enters the repair of the step with its reason, like a reply the step could not read", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 2 }));
  const runId = await bookWithRun(store);
  let rejected = false;
  const ai = editorialAi({
    fail: (request) => {
      if (rejected || request.label !== "editorial:director:decide") return null;
      rejected = true;
      return new engine.AiReplyRejectedError("the decision has no verdict");
    },
  });
  const { session } = sessionOf(store, ai);
  await session.start({ editorial: { runs: [runId] } });
  await session.waitForIdle();
  const run = await runOf(store, runId);
  assert.equal(run.status, "approved", run.stop?.message);
  const asked = ai.calls.filter((request) => request.label === "editorial:director:decide");
  assert.equal(asked.length, 2);
  assert.match(asked[1].user, /Your previous reply was rejected: the decision has no verdict/);
  assert.equal(run.steps.find((step) => step.phase === "decide").attempts, 2);
});
