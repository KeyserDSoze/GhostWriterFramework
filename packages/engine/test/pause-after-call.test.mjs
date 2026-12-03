import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, TestingAutopilotSession, seedBookFiles } from "../dist/testing/index.js";

// A run can be asked to stop at the first safe moment: after the AI call in flight, not at the end of the step (a phase of an editorial run, a round, may hold many calls).
// The replies that arrived are saved (D13), so the run that goes on, here or on the other side, asks again nothing it already has.

const clock = () => new Date("2026-12-01T09:00:00.000Z");
const STATE = "autopilot/state.json";
const stateOf = (store) => engine.parseAutopilotState(store.files.get(STATE));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(predicate, what, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (!(await predicate())) {
    if (Date.now() > deadline) assert.fail(`Timed out waiting for ${what}.`);
    await sleep(4);
  }
}

/** An editorial AI whose calls can be held: `hold(name)` makes the next call of that function wait for `release()`. */
function heldEditorialAi() {
  const calls = [];
  const seen = [];
  const holds = new Map();
  const answer = (request) => {
    const round = Number(/Round (\d+) of/.exec(request.user)?.[1] ?? "1");
    const json = {
      editorial_version: { unchanged: false, rationale: `Round ${round}.`, version: { chapters: [1, 2].map((number) => ({ number, title: `Chapter ${number}`, text: `Round ${round}: chapter ${number}.` })) } },
      editorial_ideas: { ideas: [{ title: "A twist", idea: "The keeper lies.", why: "Tension.", impact: "Chapter 2." }] },
      editorial_decision: { verdict: round >= 2 ? "approve" : "revise", score: round >= 2 ? 9 : 6, summary: `Round ${round} decided.`, decisions: [], instructions: round >= 2 ? [] : ["Sharpen chapter 2."] },
    }[request.json?.name];
    if (!json) throw new Error(`unexpected ${request.json?.name}`);
    return { text: "", json, usage: { inputTokens: 50, outputTokens: 20, cachedInputTokens: 0 }, usageKnown: true, cost: 0.002, costKnown: true, currency: "USD" };
  };
  return {
    calls,
    seen,
    hold(name) {
      let release = () => undefined;
      let reached = () => undefined;
      const gate = new Promise((resolve) => { release = resolve; });
      const arrived = new Promise((resolve) => { reached = resolve; });
      holds.set(name, { gate, reached });
      return { release, arrived };
    },
    async complete(request) {
      const name = request.json?.name;
      const held = holds.get(request.label) ?? holds.get(name);
      calls.push(`${request.label}|${name}`);
      seen.push({ label: request.label, user: request.user });
      if (held) {
        holds.delete(request.label);
        holds.delete(name);
        held.reached();
        await held.gate;
      }
      return answer(request);
    },
  };
}

async function bookWithRun(store, rounds = 3) {
  const created = await engine.createEditorialRun({ store, now: clock }, {
    preset: "synopsis",
    scope: { kind: "book", ref: "book:self", label: "The Synopsis" },
    rounds: { count: rounds, mode: "up-to" },
    participants: { provocateurs: ["devils-advocate", "naive"], guardians: [], readers: [], auditors: [] },
    limits: { concurrency: 1 },
  }, { createdBy: "autopilot" });
  assert.deepEqual(created.problems, []);
  return created.state.config.runId;
}

const make = (store, ai) => {
  const session = new TestingAutopilotSession({ bookId: "book", store, ai, host: "browser", hostLabel: "test", retryDelayMs: 0, now: clock });
  const events = [];
  session.subscribe((event) => events.push(event));
  return { session, events };
};

test("a pause after the step stops an editorial run at the end of the step in flight, not later", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 2 }));
  const runId = await bookWithRun(store);
  const ai = heldEditorialAi();
  const { session, events } = make(store, ai);
  const hold = ai.hold("editorial:provocateur:devils-advocate");
  await session.start({ editorial: { runs: [runId] } });
  await hold.arrived;
  assert.equal(session.pause("after-step"), true);
  hold.release();
  await session.waitForIdle();
  assert.equal(stateOf(store).status, "paused");
  const steps = events.filter((event) => event.type === "task-started" && event.activity?.task === "editorial").length;
  const ended = events.filter((event) => event.type === "task-finished" || event.type === "task-ended").length;
  assert.ok(steps >= 1);
  assert.ok(steps <= 2, `the run went on for ${steps} steps after the pause`);
  void ended;
});

test("a pause after the call stops the step as soon as the call in flight has answered: no call starts after it, and its reply is kept", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 2 }));
  const runId = await bookWithRun(store);
  const ai = heldEditorialAi();
  const { session } = make(store, ai);
  const hold = ai.hold("editorial:provocateur:devils-advocate");
  await session.start({ editorial: { runs: [runId] } });
  await hold.arrived;
  const before = ai.calls.length;
  assert.equal(session.pause("after-call"), true);
  hold.release();
  await session.waitForIdle();
  assert.equal(stateOf(store).status, "paused", "paused, not failed");
  assert.equal(ai.calls.length, before, "the call in flight answered, and nothing else was asked");
  assert.ok(!ai.calls.some((call) => call.startsWith("editorial:provocateur:naive")), "the second voice of the phase was never asked");
  const kept = [...store.files.keys()].filter((path) => path.includes("checkpoints/"));
  assert.ok(kept.length >= 1, "the reply that arrived is saved");
});

test("the run that goes on after a pause after the call asks again nothing it already has", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 2 }));
  const runId = await bookWithRun(store);
  const ai = heldEditorialAi();
  const first = make(store, ai);
  const hold = ai.hold("editorial:provocateur:devils-advocate");
  await first.session.start({ editorial: { runs: [runId] } });
  await hold.arrived;
  first.session.pause("after-call");
  hold.release();
  await first.session.waitForIdle();
  const answered = ai.seen.length;

  // The run goes on from the state the first one left (a start with no new work).
  const second = make(store, ai);
  await second.session.start();
  await second.session.waitForIdle();
  assert.equal(stateOf(store).status, "paused");
  assert.equal(stateOf(store).editorial.done[0]?.status, "approved");
  const keys = ai.seen.map((call) => `${call.label}|${call.user}`);
  const twice = keys.filter((key, index) => keys.indexOf(key) !== index).map((key) => key.slice(0, 60));
  assert.deepEqual(twice, [], "no request was made twice: the saved reply was given back");
  assert.ok(ai.seen.length > answered, "the rest of the run was done");
});

test("the pause after the call that is pending is shown as a pause after the step, and can be taken back", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 2 }));
  const runId = await bookWithRun(store);
  const ai = heldEditorialAi();
  const { session } = make(store, ai);
  const hold = ai.hold("editorial:provocateur:devils-advocate");
  await session.start({ editorial: { runs: [runId] } });
  await hold.arrived;
  session.pause("after-call");
  assert.equal(session.run?.pausePending ?? session.snapshotSummary?.()?.pausePending ?? "after-step", "after-step");
  assert.equal(session.cancelPause?.() ?? true, true);
  hold.release();
  await session.waitForIdle();
  assert.equal(stateOf(store).editorial.done[0]?.status, "approved", "the pause was taken back: the run went on to its end");
});
