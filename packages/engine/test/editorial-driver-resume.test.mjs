import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";
import { KillableStore, bookWithRun, checkpointPaths, deferred, editorialAi, runOf } from "./checkpoint-fakes.mjs";

// The standalone driver (sandbox alternatives, MCP, the personal server without a session) when a participant cannot be reached: the run waits
// for it with what the others did, and is never failed because an agent was unreachable (D12, B57).

const NOW = () => new Date("2026-12-01T10:00:00.000Z");

test("a participant the AI cannot reach leaves the run waiting for it with the replies of the others; driving it again asks only that participant (B57, D12)", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 2 }));
  const runId = await bookWithRun(store, { sentinels: ["continuity-keeper"] });
  let down = true;
  const ai = editorialAi({
    fail: (request) => (down && request.label === "editorial:provocateur:cliche-hunter" ? new engine.AiProviderError("The provider is unavailable.", 503, true, { transient: true }) : null),
  });
  const waiting = await engine.driveEditorialRun({ store, ai: (request) => ai.complete(request), now: NOW }, runId);
  assert.equal(waiting.status, "awaiting_agent");
  assert.equal(waiting.stop?.code, "agent_unavailable");
  assert.match(waiting.stop?.message ?? "", /cliche-hunter|unavailable/);
  const saved = await runOf(store, runId);
  assert.equal(saved.status, "awaiting_agent", "the wait is committed");
  assert.deepEqual(saved.steps.filter((step) => step.phase === "review").map((step) => [step.participant, step.status]).sort(), [["continuity-keeper", "done"], ["devils-advocate", "done"]], "what the others said is kept; the unreachable one is no failed attempt");
  assert.notEqual(saved.usage.cost, null);
  assert.equal(ai.count("editorial:provocateur:cliche-hunter"), 1, "asked once: the engine does not run it again by itself");

  down = false;
  const done = await engine.driveEditorialRun({ store, ai: (request) => ai.complete(request), now: NOW }, runId);
  assert.equal(done.status, "approved", done.stop?.message);
  assert.equal(ai.count("editorial:provocateur:cliche-hunter"), 2);
  assert.equal(ai.count("editorial:provocateur:devils-advocate"), 1);
  assert.equal(ai.count("editorial:sentinel:continuity-keeper"), 1);
  assert.equal(ai.count("editorial:synopsis:materialize"), 1);
});

test("a run that waits for an agent is resumed like a paused one, and its reason goes", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 2 }));
  const runId = await bookWithRun(store);
  const ai = editorialAi({ fail: (request) => (request.label === "editorial:director:decide" ? Object.assign(new engine.AiProviderError("Every integration failed.", 503, true, { transient: true }), { retriesExhausted: true }) : null) });
  const waiting = await engine.driveEditorialRun({ store, ai: (request) => ai.complete(request), now: NOW }, runId);
  assert.equal(waiting.status, "awaiting_agent");
  assert.ok(!engine.EDITORIAL_FINAL_STATUSES.includes(waiting.status), "never a final status");
  const resumed = await engine.resumeEditorialRun(store, runId, NOW());
  assert.equal(resumed.status, "queued");
  assert.equal(resumed.stop, undefined);
});

const REVIEWERS = ["devils-advocate", "cliche-hunter", "twist-engineer", "subversive", "poet"];
const SENTINELS = ["continuity-keeper", "ledger-keeper"];

test("the replies of a phase that complete out of order are each saved as they complete; after a crash the next drive asks only the ones that were not saved (B58, B59)", async () => {
  const store = new KillableStore(seedBookFiles({ chapters: 2 }));
  const runId = await bookWithRun(store, { provocateurs: REVIEWERS, sentinels: SENTINELS });
  // They answer in an order of their own (the second first, the first last…), three at a time.
  const delays = { "devils-advocate": 40, "cliche-hunter": 5, "twist-engineer": 20, subversive: 1, poet: 30, "continuity-keeper": 10, "ledger-keeper": 15 };
  const first = editorialAi({ hold: (request) => { const slug = request.label.split(":").at(-1); return delays[slug] ? new Promise((resolve) => setTimeout(resolve, delays[slug])) : null; } });
  let saved = 0;
  store.beforeCommit = (changes) => {
    const replies = changes.filter((change) => change.path.includes("/checkpoints/") && change.content !== null && /:(provocateur|sentinel):/.test(engine.readReplyCheckpoint(change.content)?.label ?? "")).length;
    // The process dies when the sixth reply of the review is about to be saved: that write and every later one never happen.
    if (replies && saved + replies >= 6) {
      store.kill();
      throw new Error("Killed: the process ended.");
    }
    saved += replies;
  };
  await assert.rejects(engine.driveEditorialRun({ store, ai: (request) => first.complete(request), now: NOW, checkpointRetryDelayMs: 0 }, runId), /Killed|could not be saved/);
  assert.equal(first.maxActive, 3, "three at a time (limits.concurrency)");
  const kept = checkpointPaths(store, `editorial/runs/${runId}/checkpoints/`);
  assert.equal(kept.length, saved, "every reply that was saved is in the book");
  assert.ok(kept.length >= 3 && kept.length <= 5, `${kept.length} replies saved before the crash`);
  const savedLabels = kept.map((path) => engine.readReplyCheckpoint(store.files.get(path)).label).sort();
  const run = await runOf(store, runId);
  assert.equal(run.steps.some((step) => step.phase === "review"), false, "the phase itself was not committed");

  store.revive();
  store.beforeCommit = undefined;
  const second = editorialAi();
  const done = await engine.driveEditorialRun({ store, ai: (request) => second.complete(request), now: NOW }, runId);
  assert.equal(done.status, "approved", done.stop?.message);
  const asked = second.labels().filter((label) => /:(provocateur|sentinel):/.test(label)).sort();
  const all = [...REVIEWERS.map((slug) => `editorial:provocateur:${slug}`), ...SENTINELS.map((slug) => `editorial:sentinel:${slug}`)].sort();
  assert.deepEqual(asked, all.filter((label) => !savedLabels.includes(label)), "only the reviewers whose reply was not saved are asked again");
  assert.equal(second.count("editorial:synopsis:materialize"), 0, "the committed phase is not asked again");
  assert.deepEqual(done.steps.filter((step) => step.phase === "review").map((step) => step.attempts), [1, 1, 1, 1, 1, 1, 1]);
  assert.equal(checkpointPaths(store, `editorial/runs/${runId}/`).filter((path) => path.includes("/checkpoints/")).length, 0, "the phase commit removed the saved replies");
  // One file per reply, created once (and removed once, by the commit that recorded its step).
  const touched = new Map();
  for (const commit of store.commits) for (const path of commit.paths.filter((entry) => entry.includes("/checkpoints/"))) touched.set(path, (touched.get(path) ?? 0) + 1);
  assert.ok([...touched.values()].every((count) => count === 2), "created once and removed once");
  assert.equal(done.usage.calls, 1 + savedLabels.length + second.calls.length, "a saved reply counts once; the ones lost in the crash were paid again");
});

test("a driver with an owner takes the run's lease: another driver does not drive it while the lease is fresh, and nothing of a driver that lost it is written (B63)", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 2 }));
  const runId = await bookWithRun(store);
  let later = false;
  const clock = () => new Date(later ? "2026-12-01T10:30:00.000Z" : "2026-12-01T10:00:00.000Z");
  const reached = deferred();
  const release = deferred();
  const ai = editorialAi({ hold: (request) => (request.label === "editorial:provocateur:cliche-hunter" ? (reached.resolve(), release.promise) : null) });
  const tab = engine.driveEditorialRun({ store, ai: (request) => ai.complete(request), now: clock, owner: "tab-1" }, runId);
  await reached.promise;
  const leased = await runOf(store, runId);
  assert.equal(leased.lease?.owner, "tab-1");
  await assert.rejects(engine.driveEditorialRun({ store, ai: (request) => ai.complete(request), now: clock, owner: "tab-2" }, runId), (error) => error instanceof engine.EditorialRunBusyError && error.owner === "tab-1");
  // The first tab goes silent for longer than the lease lasts: the second takes the run and finishes it.
  later = true;
  const other = editorialAi();
  const finished = await engine.driveEditorialRun({ store, ai: (request) => other.complete(request), now: clock, owner: "tab-2" }, runId);
  assert.equal(finished.status, "approved", finished.stop?.message);
  assert.equal(finished.lease, undefined, "given back when the run stops");
  const before = JSON.stringify([...store.files].filter(([path]) => path.startsWith(`editorial/runs/${runId}/`)));
  release.resolve();
  await tab.catch(() => undefined);
  assert.equal(JSON.stringify([...store.files].filter(([path]) => path.startsWith(`editorial/runs/${runId}/`))), before, "the old driver wrote nothing after it lost the run");
});

test("a run created with an idempotency key is created once: the same request again finds it (MCP)", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 2 }));
  const request = { preset: "synopsis", scope: { kind: "book", ref: "book:self", label: "The Synopsis" }, rounds: { count: 1, mode: "exact" } };
  const first = await engine.createEditorialRun({ store, now: NOW }, request, { createdBy: "mcp", idempotencyKey: "client-42:call-7" });
  const commits = store.commits.length;
  const again = await engine.createEditorialRun({ store, now: NOW }, request, { createdBy: "mcp", idempotencyKey: "client-42:call-7" });
  assert.equal(again.state.config.runId, first.state.config.runId);
  assert.equal(again.existing, true);
  assert.equal(store.commits.length, commits, "nothing written the second time");
  const other = await engine.createEditorialRun({ store, now: NOW }, request, { createdBy: "mcp", idempotencyKey: "client-42:call-8" });
  assert.notEqual(other.state.config.runId, first.state.config.runId);
  assert.equal(engine.isEditorialRunId(first.state.config.runId), true);
});
