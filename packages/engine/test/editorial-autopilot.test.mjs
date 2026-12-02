import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, TestingAutopilotSession, seedBookFiles } from "../dist/testing/index.js";

// The autopilot drives editorial runs: it decides what is worked on and when (one phase of the run a step, under its lease, pause and
// budget), the editorial engine decides how the agents collaborate. Nothing active is overwritten.

const clock = () => new Date("2026-12-01T09:00:00.000Z");
const STATE = "autopilot/state.json";
const stateOf = (store) => engine.parseAutopilotState(store.files.get(STATE));

function editorialAi() {
  const calls = [];
  return {
    calls,
    async complete(request) {
      calls.push(request);
      const round = Number(/Round (\d+) of/.exec(request.user)?.[1] ?? "1");
      const json = {
        editorial_version: { unchanged: false, rationale: `Round ${round}.`, version: { chapters: [1, 2].map((number) => ({ number, title: `Chapter ${number}`, text: `Round ${round}: chapter ${number} turns.` })) } },
        editorial_ideas: { ideas: [{ title: "A twist", idea: "The keeper lies.", why: "Tension.", impact: "Chapter 2." }] },
        editorial_decision: { verdict: round >= 2 ? "approve" : "revise", score: round >= 2 ? 9 : 6, summary: `Round ${round} decided.`, decisions: [], instructions: round >= 2 ? [] : ["Sharpen chapter 2."], preserve: [] },
      }[request.json?.name];
      if (!json) throw new Error(`unexpected ${request.json?.name}`);
      return { text: "", json, usage: { inputTokens: 50, outputTokens: 20, cachedInputTokens: 0 }, usageKnown: true, cost: 0.002, costKnown: true, currency: "USD" };
    },
  };
}

async function bookWithRun(store) {
  const created = await engine.createEditorialRun({ store, now: clock }, {
    preset: "synopsis",
    scope: { kind: "book", ref: "book:self", label: "The Synopsis" },
    rounds: { count: 3, mode: "up-to" },
    participants: { provocateurs: ["devils-advocate"], guardians: [], readers: [], auditors: [] },
  }, { createdBy: "autopilot" });
  assert.deepEqual(created.problems, []);
  return created.state.config.runId;
}

test("the autopilot drives an editorial run phase by phase and stops for the author when it is over; the Synopsis is never written", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 2 }));
  const runId = await bookWithRun(store);
  const outline = Object.fromEntries([...store.files].filter(([path]) => path.startsWith("outline/")));
  const ai = editorialAi();
  const session = new TestingAutopilotSession({ bookId: "book", store, ai, host: "browser", hostLabel: "test", retryDelayMs: 0, now: clock });
  const events = [];
  session.subscribe((event) => events.push(event));
  await session.start({ editorial: { runs: [runId] } });
  await session.waitForIdle();
  const state = stateOf(store);
  assert.equal(state.status, "paused", state.lastError?.message);
  assert.equal(events.filter((event) => event.type === "run-ended").at(-1).code, "editorialReady");
  assert.deepEqual(state.editorial.runs, []);
  assert.equal(state.editorial.done[0].runId, runId);
  assert.equal(state.editorial.done[0].status, "approved");
  const run = (await engine.readEditorialRunFromStore(store, runId)).state;
  assert.equal(run.status, "approved");
  assert.equal(run.rounds.length, 2, "up-to: it stopped at the approval of round 2");
  assert.equal(state.stats.aiCalls, ai.calls.length, "every call of the run is the autopilot's, counted once");
  assert.deepEqual(Object.fromEntries([...store.files].filter(([path]) => path.startsWith("outline/"))), outline);
  // The steps of the autopilot carried out the phases: materialize, review, decide (twice).
  assert.equal(events.filter((event) => event.type === "task-started" && event.activity?.task === "editorial").length >= 6, true);
});

test("an editorial start names runs the book has, refused as the author's request otherwise; a key the engine does not know changes nothing; a later start takes the record of finished runs away", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 2 }));
  const session = new TestingAutopilotSession({ bookId: "book", store, ai: editorialAi(), host: "browser", hostLabel: "test", retryDelayMs: 0, now: clock });
  const refused = (error) => error instanceof engine.AutopilotStartError && error.code === "invalid_request";
  await assert.rejects(session.start({ editorial: { runs: ["run-000000000000"] } }), (error) => refused(error) && /no editorial run/.test(error.message));
  await assert.rejects(session.start({ editorial: { runs: ["nope"] } }), (error) => refused(error) && /editorial.runs/.test(error.message));
  const runId = await bookWithRun(store);
  // The flows the editorial runs replaced are no part of a start: a key of theirs is not read, and the editorial run is the run.
  await session.start({ editorial: { runs: [runId] }, design: true, merge: { version: "x", chapters: [1] } });
  await session.waitForIdle();
  const state = stateOf(store);
  assert.ok(state.editorial);
  assert.equal(state.design, undefined);
  assert.equal(state.merge, undefined);
  assert.equal(engine.normalizeAutopilotState(JSON.parse(store.files.get(STATE))).editorial.done.length, 1);
});

test("a start on a book without a description begins with an overview the room proposes, and the author's files stay as they are (A09)", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0 }));
  const before = { book: store.files.get("book.md"), outline: store.files.get("outline/book.md") };
  const ai = {
    calls: [],
    async complete(request) {
      this.calls.push(request);
      const json = {
        editorial_version: { unchanged: false, rationale: "A first overview, from nothing.", version: { description: "A harbour town of glassmakers waits for a father who drowned.", logline: "A daughter reads the tide.", premise: "The tide tells the truth.", themes: ["inheritance"], messages_primary: ["Truth costs."], experience: "Unease, then relief.", conflicts: ["Daughter against the town."], development: "From silence to confession.", assumptions: ["Literary mystery."], questions: ["Is the father alive?"] } },
        editorial_ideas: { ideas: [{ title: "Mirror town", idea: "The windows show another town.", why: "Uncanny.", impact: "Whole book." }] },
        editorial_guardian: { preserve: [], contest: [], improvements: [] },
        editorial_weave: { connections: [], gaps: [] },
        editorial_reading: { score: 7, reaction: "Curious.", criteria: (request.json?.parameters?.properties?.criteria?.items?.properties?.criterion?.enum ?? []).map((criterion) => ({ criterion, score: 7, why: "As read." })) },
        editorial_decision: { verdict: "approve", score: 8.5, summary: "A good start for the author to choose.", decisions: [], instructions: [], preserve: [] },
      }[request.json?.name];
      if (!json) throw new Error(`unexpected ${request.json?.name}`);
      return { text: "", json, usage: { inputTokens: 10, outputTokens: 10, cachedInputTokens: 0 }, usageKnown: true, cost: 0.001, costKnown: true, currency: "USD" };
    },
  };
  const session = new TestingAutopilotSession({ bookId: "book", store, ai, host: "browser", hostLabel: "test", retryDelayMs: 0, now: clock });
  const events = [];
  session.subscribe((event) => events.push(event));
  await session.start({ options: { readersOnPlan: false } });
  await session.waitForIdle();
  const state = stateOf(store);
  assert.equal(state.lastError, null, state.lastError?.message);
  assert.equal(events.filter((event) => event.type === "run-ended").at(-1).code, "editorialReady");
  assert.equal(state.editorial.purpose, "overview");
  const runId = state.editorial.done[0].runId;
  const run = (await engine.readEditorialRunFromStore(store, runId)).state;
  assert.equal(run.config.preset, "book-overview");
  assert.equal(run.status, "approved");
  assert.ok(run.proposed);
  assert.equal(store.files.get("book.md"), before.book, "book.md untouched");
  assert.equal(store.files.get("outline/book.md"), before.outline, "the description is a proposal, not written");
  assert.equal(state.plan, null, "no planning begins without a description the author adopted");
});
