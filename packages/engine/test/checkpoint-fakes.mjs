import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, TestingAutopilotSession } from "../dist/testing/index.js";

// Fakes shared by the tests of the checkpoints, the resume and the interruptions of runs (`checkpoint-*.test.mjs`, `editorial-interrupts.test.mjs`).

export const clock = () => new Date("2026-12-01T09:00:00.000Z");
export const STATE = "autopilot/state.json";
export const stateOf = (store) => engine.parseAutopilotState(store.files.get(STATE));

/** A deferred promise a scripted call waits on. */
export function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

/** The reply of a fake editorial model to one tool. */
export function editorialReply(request) {
  const round = Number(/Round (\d+) of/.exec(request.user)?.[1] ?? "1");
  return {
    editorial_version: { unchanged: false, rationale: `Round ${round}.`, version: { chapters: [1, 2].map((number) => ({ number, title: `Chapter ${number}`, text: `Round ${round}: chapter ${number} turns.` })) } },
    editorial_ideas: { ideas: [{ title: `Idea of ${request.label}`, idea: "The keeper lies.", why: "Tension.", impact: "Chapter 2." }] },
    editorial_guardian: { preserve: [{ title: "The opening", why: "It works." }], contest: [], improvements: [] },
    editorial_weave: { connections: [], gaps: [] },
    // Every criterion of the rubric the reading's tool names (§3.1), each scored with a reason.
    editorial_reading: { score: 7, reaction: `Read by ${request.label}.`, emotions: [], confusion: [], continue: true, criteria: (request.json?.parameters?.properties?.criteria?.items?.properties?.criterion?.enum ?? []).map((criterion) => ({ criterion, score: 7, why: "As read." })) },
    editorial_decision: { verdict: "approve", score: 9, summary: `Round ${round} decided.`, decisions: [], instructions: [], preserve: [] },
    director_version_choice: { choice: "B", rationale: "B.", strengths: { A: [], B: [] }, weaknesses: { A: [], B: [] }, risks: [], evidence: [], decision_applicable: true },
  }[request.json?.name];
}

/**
 * A scripted model for editorial runs: it answers each tool of the run (`answer` may say another reply), records every request, waits on
 * `hold(request, n)` when it gives a promise (an abort of the request rejects it, as a real client does), and throws what `fail(request, n)`
 * gives. `active` and `maxActive` count the calls on their way at the same time.
 */
export function editorialAi(options = {}) {
  const calls = [];
  const fake = {
    calls,
    active: 0,
    maxActive: 0,
    labels: () => calls.map((request) => request.label),
    count: (label) => calls.filter((request) => request.label === label).length,
    async complete(request) {
      calls.push(request);
      const n = calls.length;
      fake.active += 1;
      fake.maxActive = Math.max(fake.maxActive, fake.active);
      try {
        const failure = options.fail?.(request, n);
        if (failure) throw failure;
        const held = options.hold?.(request, n);
        if (held) {
          await new Promise((resolve, reject) => {
            held.then(resolve, reject);
            if (request.signal?.aborted) reject(request.signal.reason);
            request.signal?.addEventListener("abort", () => reject(request.signal.reason), { once: true });
          });
        }
        request.signal?.throwIfAborted();
        const json = options.answer?.(request, n) ?? editorialReply(request);
        if (!json) throw new Error(`unexpected ${request.json?.name}`);
        return { text: "", json, usage: { inputTokens: 50, outputTokens: 20, cachedInputTokens: 0 }, usageKnown: true, cost: 0.002, costKnown: true, currency: "USD", model: "fake", provider: "fake" };
      } finally {
        fake.active -= 1;
      }
    },
  };
  return fake;
}

/** A book with a one-round editorial run of the Synopsis (materialize, review, decide). */
export async function bookWithRun(store, participants = {}, extra = {}) {
  const created = await engine.createEditorialRun({ store, now: clock }, {
    preset: "synopsis",
    scope: { kind: "book", ref: "book:self", label: "The Synopsis" },
    rounds: { count: 1, mode: "exact" },
    participants: { provocateurs: ["devils-advocate", "cliche-hunter"], guardians: [], readers: [], auditors: [], ...participants },
    ...extra,
  }, { createdBy: "autopilot" });
  assert.deepEqual(created.problems, []);
  return created.state.config.runId;
}

export function sessionOf(store, ai, extra = {}) {
  const session = new TestingAutopilotSession({ bookId: "book", store, ai, host: "browser", hostLabel: "test", hostId: "device-1", retryDelayMs: 0, now: clock, ...extra });
  const events = [];
  session.subscribe((event) => events.push(event));
  return { session, events };
}

export const runOf = async (store, runId) => (await engine.readEditorialRunFromStore(store, runId)).state;

/** The paths of the replies saved under `autopilot/checkpoints/` (or another folder). */
export const checkpointPaths = (store, prefix = "autopilot/checkpoints/") => [...store.files.keys()].filter((path) => path.startsWith(prefix));

/** A process that dies: the store refuses every write from the moment `kill()` is called, as a page that is closed or a server that stops. */
export class KillableStore extends MemoryBookStore {
  dead = false;
  kill() {
    this.dead = true;
  }
  revive() {
    this.dead = false;
  }
  async commit(changes, message) {
    if (this.dead) throw Object.assign(new Error("Killed: the process ended."), { killed: true });
    return super.commit(changes, message);
  }
}
