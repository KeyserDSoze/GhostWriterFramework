import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, TestingAutopilotSession, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// An editorial run (the Studio's review of the Synopsis, a design, a rewrite proposal) writes its proposals in the book as it goes. A book that is published must not keep them only
// on the device that ran it: the author opens the book on another device and the proposals are not there. The engine publishes them through the host's hooks: after every step when
// the book is published after every step, and, when it is published after every chapter (a browser's default, and an editorial run closes no chapter), when the run ends.

const clock = () => new Date("2026-12-01T09:00:00.000Z");
const STATE = "autopilot/state.json";
const stateOf = (store) => engine.parseAutopilotState(store.files.get(STATE));

function editorialAi() {
  return {
    async complete(request) {
      const round = Number(/Round (\d+) of/.exec(request.user)?.[1] ?? "1");
      const json = {
        editorial_version: { unchanged: false, rationale: `Round ${round}.`, version: { chapters: [1, 2].map((number) => ({ number, title: `Chapter ${number}`, text: `Round ${round}: chapter ${number} turns.` })) } },
        editorial_ideas: { ideas: [{ title: "A twist", idea: "The keeper lies.", why: "Tension.", impact: "Chapter 2." }] },
        editorial_decision: { verdict: "approve", score: 9, summary: `Round ${round} decided.`, decisions: [], instructions: [], preserve: [] },
      }[request.json?.name];
      if (!json) throw new Error(`unexpected ${request.json?.name}`);
      return { text: "", json, usage: { inputTokens: 50, outputTokens: 20, cachedInputTokens: 0 }, usageKnown: true, cost: 0.002, costKnown: true, currency: "USD" };
    },
  };
}

async function bookWithRun() {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 2 }));
  const created = await engine.createEditorialRun({ store, now: clock }, {
    preset: "synopsis",
    scope: { kind: "book", ref: "book:self", label: "The Synopsis" },
    rounds: { count: 1, mode: "exact" },
    participants: { provocateurs: ["devils-advocate"], guardians: [], readers: [], auditors: [] },
  }, { createdBy: "autopilot" });
  assert.deepEqual(created.problems, []);
  return { store, runId: created.state.config.runId };
}

/** A host that says what the engine asked of it, and what the book held when it asked. */
function host(store, { failing = [] } = {}) {
  const calls = [];
  const note = (name) => async () => {
    calls.push({ name, status: stateOf(store).status, proposals: [...store.files.keys()].filter((path) => path.startsWith("editorial/")).length });
    if (failing.includes(name)) throw new Error(`${name} is offline`);
  };
  return { calls, hooks: { afterCommit: note("step"), afterChapter: note("chapter"), afterRun: note("run") } };
}

async function run(store, runId, { hooks, options } = {}) {
  const session = new TestingAutopilotSession({ bookId: "book", store, ai: editorialAi(), host: "browser", hostLabel: "test", retryDelayMs: 0, now: clock, ...(hooks ? { hooks } : {}) });
  const events = [];
  session.subscribe((event) => events.push(event));
  await session.start({ editorial: { runs: [runId] }, ...(options ? { options } : {}) });
  await session.waitForIdle();
  return { events, state: stateOf(store) };
}

test("a book published after every chapter (the browser's default) is published when an editorial run ends, once, with the proposals and the final state in it", async () => {
  const { store, runId } = await bookWithRun();
  const { calls, hooks } = host(store);
  const { state, events } = await run(store, runId, { hooks });
  assert.equal(state.status, "paused", state.lastError?.message);
  assert.deepEqual(calls.map((call) => call.name), ["run"]);
  assert.equal(calls[0].status, "paused", "the book is published as the run leaves it, not before its state is saved");
  assert.ok(calls[0].proposals > 0, "the proposals of the run are in the book when it is published");
  const types = events.map((event) => event.type);
  assert.ok(types.lastIndexOf("run-ended") > -1, "the run still ends");
});

test("a book published after every step is published after each step, and the end of the run has nothing left to publish", async () => {
  const { store, runId } = await bookWithRun();
  const { calls, hooks } = host(store);
  await run(store, runId, { hooks, options: { publishEvery: "step" } });
  const names = calls.map((call) => call.name);
  assert.ok(names.filter((name) => name === "step").length >= 3, names.join(","));
  assert.ok(!names.includes("run"), "every step was published already");
  assert.ok(!names.includes("chapter"));
});

test("a step that could not be published is published again when the run ends, and the failures are told without stopping the run", async () => {
  const { store, runId } = await bookWithRun();
  const { calls, hooks } = host(store, { failing: ["step"] });
  const { state, events } = await run(store, runId, { hooks, options: { publishEvery: "step" } });
  assert.equal(state.status, "paused", state.lastError?.message);
  assert.deepEqual(calls.map((call) => call.name).slice(-1), ["run"], "the last word is a try of its own");
  assert.ok(events.some((event) => event.type === "sync" && event.code === "syncFailed"), "each failed publication is told");
});

test("a book that is not published is not published by an editorial run either", async () => {
  const { store, runId } = await bookWithRun();
  const { calls, hooks } = host(store);
  const { state } = await run(store, runId, { hooks, options: { publishEvery: "off" } });
  assert.equal(state.status, "paused");
  assert.deepEqual(calls, []);
});

test("a publication at the end of the run that fails is told, and the run ends all the same", async () => {
  const { store, runId } = await bookWithRun();
  const { calls, hooks } = host(store, { failing: ["run"] });
  const { state, events } = await run(store, runId, { hooks });
  assert.equal(state.status, "paused");
  assert.deepEqual(calls.map((call) => call.name), ["run"]);
  const failure = events.find((event) => event.type === "sync" && event.code === "publishFailed");
  assert.ok(failure, "the failure is told");
  assert.match(failure.detail, /offline/);
  assert.equal(events.at(-1).type, "run-ended");
});

test("a host without the hook, and a run that is not an editorial one, behave as they always did", async () => {
  const { store, runId } = await bookWithRun();
  const { state } = await run(store, runId, { hooks: { afterChapter: async () => undefined } });
  assert.equal(state.status, "paused", "no afterRun: nothing is asked and nothing fails");
  const ordinary = new MemoryBookStore(seedBookFiles({ chapters: 1 }));
  const { calls, hooks } = host(ordinary);
  const session = new TestingAutopilotSession({ bookId: "book", store: ordinary, ai: createFakeAutopilotAi({ chapters: 1, scenes: 1, reviewVerdict: () => "approve" }), host: "browser", hostLabel: "test", retryDelayMs: 0, now: clock, hooks });
  await session.start({ brief: { idea: "x", targetChapters: 1, scenesPerChapter: 1, wordsPerScene: 300 }, options: { readers: false, readersOnPlan: false, specialists: false } });
  await session.waitForIdle();
  assert.ok(!calls.some((call) => call.name === "run"), "the end of an ordinary run does not publish by this hook");
  assert.ok(calls.some((call) => call.name === "chapter"), "a chapter closes and is published as before");
});

test("what the Director decides when the author asks it to resolve the proposals is published like the work of the run, and a failed publication is told in the result", async () => {
  const { store, runId } = await bookWithRun();
  await run(store, runId, {});
  const director = {
    async complete(request) {
      if (request.json?.name === "director_version_choice") return { text: "", json: { choice: /VERSION A:[\s\S]*?Round 1[\s\S]*?VERSION B:/.test(request.user) ? "A" : "B", rationale: "The proposal.", strengths: { A: [], B: [] }, weaknesses: { A: [], B: [] }, risks: [], evidence: [], decision_applicable: true }, usage: { inputTokens: 5, outputTokens: 5, cachedInputTokens: 0 }, usageKnown: true, cost: 0, costKnown: true, currency: "USD" };
      throw new Error(`unexpected ${request.json?.name}`);
    },
  };
  for (const failing of [false, true]) {
    const copy = new MemoryBookStore(Object.fromEntries(store.files));
    const { calls, hooks } = host(copy, { failing: failing ? ["run"] : [] });
    const session = new TestingAutopilotSession({ bookId: "book", store: copy, ai: director, host: "browser", hostLabel: "test", retryDelayMs: 0, now: clock, hooks });
    const result = await session.resolveProposals({ by: "director", adoptMode: "preapproved" });
    assert.ok(result.drafts.some((draft) => draft.outcome !== "left"), JSON.stringify(result.drafts));
    assert.deepEqual(calls.map((call) => call.name), ["run"], "published once, after the choices were saved");
    assert.equal(result.publication.published, !failing);
    if (failing) assert.match(result.publication.error, /offline/);
  }
  const quiet = new TestingAutopilotSession({ bookId: "book", store: new MemoryBookStore(Object.fromEntries(store.files)), ai: director, host: "browser", hostLabel: "test", retryDelayMs: 0, now: clock });
  assert.equal((await quiet.resolveProposals({ by: "director" })).publication, undefined, "a host with no way to publish says nothing of it");
});
