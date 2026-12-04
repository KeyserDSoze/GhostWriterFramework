import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { recording } from "./transport-fakes.mjs";

// The one policy of the AI Router: a model is retried as the global policy says, the next model of the route gets the same policy, the loop starts the route again, the timeouts are
// global, a reply cut by the output limit is typed and never retried, and nothing bounds the whole call in time.

const { AiOutputTruncatedError, aiLoopPauseMs, createFetchAi, isAiChainExhausted, normalizeAiLoopPolicy } = engine;

const ASK = { capability: "autopilot", label: "t", system: "S", user: "U" };
const model = (name) => ({ id: name, name, capabilities: ["default"] });
const integration = (id, extra = {}) => ({ id, name: id.toUpperCase(), provider: "openai", endpoint: `https://${id}.example.test/v1`, apiKey: `sk-${id}-SECRET-0123456789`, chatModels: [model(`${id}-model`)], ...extra });
const route = (ids) => ({ primary: { integrationId: ids[0], model: `${ids[0]}-model` }, fallbacks: ids.slice(1).map((id) => ({ integrationId: id, model: `${id}-model` })) });
const config = (ids = ["a", "b"], extra = {}) => ({ aiIntegrations: ids.map((id) => integration(id)), taskRouting: { autopilot: route(ids) }, ...extra });
const hostOf = (entry) => new URL(entry.url).hostname.split(".")[0];
const ok = (text = "fine") => Response.json({ choices: [{ message: { content: text }, finish_reason: "stop" }] });
const failing = (status) => new Response(JSON.stringify({ error: { message: `provider said ${status}` } }), { status, headers: { "content-type": "application/json" } });
const cut = () => Response.json({ choices: [{ message: { content: "half" }, finish_reason: "length" }], usage: { prompt_tokens: 10, completion_tokens: 20 } });

/** A clock that counts the waits without waiting; `onSleep(ms, index)` may abort or advance. */
function fakeClock(onSleep) {
  const waits = [];
  let now = 0;
  return {
    waits,
    now: () => now,
    random: () => 0.5,
    sleep: async (ms, signal) => {
      signal?.throwIfAborted();
      waits.push(ms);
      now += ms;
      await onSleep?.(ms, waits.length);
    },
  };
}
const byHost = (handlers, log = []) => recording((entry) => {
  const host = hostOf(entry);
  log.push(host);
  return handlers[host]();
});

test("a transient failure is retried on the same model with the global wait, then the next model gets the same policy, in order", async () => {
  const log = [];
  const clock = fakeClock();
  const { fetch } = byHost({ a: () => failing(503), b: () => (log.filter((host) => host === "b").length < 3 ? failing(503) : ok("from b")) }, log);
  const response = await createFetchAi(config(["a", "b"], { retryPolicy: { retries: 2, waitMs: 7000 } }), { fetch, retryClock: clock }).complete(ASK);
  assert.equal(response.text, "from b");
  assert.deepEqual(log, ["a", "a", "a", "b", "b", "b"], "the first model with all its retries, then the second with all of its");
  assert.deepEqual(clock.waits, [7000, 7000, 7000, 7000], "the same wait before every retry of every model");
});

test("a refusal goes to the next model at once, with no retry and no wait", async () => {
  const log = [];
  const clock = fakeClock();
  const { fetch } = byHost({ a: () => failing(401), b: () => ok("from b") }, log);
  const response = await createFetchAi(config(["a", "b"], { retryPolicy: { retries: 3 } }), { fetch, retryClock: clock }).complete(ASK);
  assert.deepEqual([response.text, log, clock.waits], ["from b", ["a", "b"], []]);
});

test("retries 0 asks every model once", async () => {
  const log = [];
  const { fetch } = byHost({ a: () => failing(500), b: () => failing(500) }, log);
  const error = await createFetchAi(config(["a", "b"], { retryPolicy: { retries: 0 } }), { fetch, retryClock: fakeClock() }).complete(ASK).then(() => null, (failure) => failure);
  assert.deepEqual(log, ["a", "b"]);
  assert.ok(isAiChainExhausted(error));
});

test("the loop starts the route again from the first model after the pause, until a model answers", async () => {
  const log = [];
  const clock = fakeClock();
  const rounds = [];
  const { fetch } = byHost({ a: () => (log.filter((host) => host === "a").length < 3 ? failing(503) : ok("round 3")), b: () => failing(503) }, log);
  const response = await createFetchAi(config(["a", "b"], { retryPolicy: { retries: 0 }, loop: { enabled: true, maxRounds: null, pauseMs: 60_000, pauseStrategy: "fixed", pauseMaxMs: 600_000 } }), { fetch, retryClock: clock, onLoop: (notice) => rounds.push([notice.round, notice.of, notice.waitMs]) }).complete(ASK);
  assert.equal(response.text, "round 3");
  assert.deepEqual(log, ["a", "b", "a", "b", "a"]);
  assert.deepEqual(clock.waits, [60_000, 60_000]);
  assert.deepEqual(rounds, [[1, null, 60_000], [2, null, 60_000]]);
});

test("the loop's pauses grow when the strategy is exponential, up to the longest pause", () => {
  const loop = { pauseMs: 10_000, pauseStrategy: "exponential", pauseMaxMs: 60_000 };
  assert.deepEqual([2, 3, 4, 5, 6].map((round) => aiLoopPauseMs(loop, round)), [10_000, 20_000, 40_000, 60_000, 60_000]);
  assert.deepEqual([2, 3, 4].map((round) => aiLoopPauseMs({ ...loop, pauseStrategy: "fixed" }, round)), [10_000, 10_000, 10_000]);
});

test("maxRounds stops the loop: the error is the route's, with every attempt in its words", async () => {
  const log = [];
  const clock = fakeClock();
  const { fetch } = byHost({ a: () => failing(502), b: () => failing(502) }, log);
  const loop = { enabled: true, maxRounds: 2, pauseMs: 5000, pauseStrategy: "fixed", pauseMaxMs: 5000 };
  const error = await createFetchAi(config(["a", "b"], { retryPolicy: { retries: 0 }, loop }), { fetch, retryClock: clock }).complete(ASK).then(() => null, (failure) => failure);
  assert.deepEqual(log, ["a", "b", "a", "b"], "two rounds in all");
  assert.deepEqual(clock.waits, [5000], "one pause between two rounds");
  assert.ok(isAiChainExhausted(error));
  assert.deepEqual(error.attempts.map((attempt) => [attempt.round, attempt.model, attempt.cause]), [[1, "a-model", "first"], [1, "b-model", "fallback"], [2, "a-model", "loop"], [2, "b-model", "fallback"]]);
  assert.match(error.message, /Attempts \(4, in 2 rounds\)/);
  assert.doesNotMatch(error.message, /total routing time|maxTotalDurationMs/);
});

test("without the loop a failed route ends at once, and a loop never starts again for a refusal", async () => {
  const log = [];
  const clock = fakeClock();
  const loop = { enabled: true, maxRounds: null, pauseMs: 1000, pauseStrategy: "fixed", pauseMaxMs: 1000 };
  const { fetch } = byHost({ a: () => failing(401), b: () => failing(403) }, log);
  await createFetchAi(config(["a", "b"], { loop }), { fetch, retryClock: clock }).complete(ASK).then(() => null, () => null);
  assert.deepEqual([log, clock.waits], [["a", "b"], []]);
  const again = [];
  const { fetch: failingFetch } = byHost({ a: () => failing(503), b: () => failing(503) }, again);
  await createFetchAi(config(["a", "b"], { retryPolicy: { retries: 0 } }), { fetch: failingFetch, retryClock: clock }).complete(ASK).then(() => null, () => null);
  assert.deepEqual(again, ["a", "b"]);
});

test("Stop ends a wait between retries and a pause of the loop at once, and nothing more is sent", async () => {
  for (const [name, loop, wait] of [["a retry", undefined, 1], ["a loop pause", { enabled: true, maxRounds: null, pauseMs: 60_000, pauseStrategy: "fixed", pauseMaxMs: 60_000 }, 0]]) {
    const controller = new AbortController();
    const log = [];
    const clock = fakeClock(() => controller.abort(new DOMException("Stop", "AbortError")));
    const { fetch } = byHost({ a: () => failing(503), b: () => failing(503) }, log);
    const retryPolicy = wait ? { retries: 2, waitMs: 5000 } : { retries: 0 };
    const error = await createFetchAi(config(["a", "b"], { retryPolicy, ...(loop ? { loop } : {}) }), { fetch, retryClock: clock }).complete({ ...ASK, signal: controller.signal }).then(() => null, (failure) => failure);
    assert.equal(error?.name, "AbortError", name);
    assert.equal(clock.waits.length, 1, `${name}: only the wait that was stopped`);
    assert.ok(log.length <= 2, `${name}: nothing was sent after Stop (${log.join(",")})`);
  }
});

test("a reply cut by the output limit is an AiOutputTruncatedError: not retried, not sent to the next model, with the model, the tokens and the finish reason", async () => {
  const log = [];
  const clock = fakeClock();
  const { fetch } = byHost({ a: () => cut(), b: () => ok("from b") }, log);
  const error = await createFetchAi(config(["a", "b"], { retryPolicy: { retries: 3 } }), { fetch, retryClock: clock }).complete(ASK).then(() => null, (failure) => failure);
  assert.ok(error instanceof AiOutputTruncatedError);
  assert.deepEqual([log, clock.waits], [["a"], []], "one request, no retry, no wait, no fallback");
  assert.deepEqual([error.modelName, error.finishReason, error.tokensUsed?.outputTokens, error.truncated], ["a-model", "length", 20, true]);
  assert.equal(isAiChainExhausted(error), false, "it is the caller's to act on, not the end of a chain");
});

test("onTruncated: next-model goes on to the next model, and a loop never starts again for a cut reply", async () => {
  const log = [];
  const { fetch } = byHost({ a: () => cut(), b: () => ok("from b") }, log);
  const response = await createFetchAi(config(["a", "b"]), { fetch, retryClock: fakeClock() }).complete({ ...ASK, onTruncated: "next-model" });
  assert.deepEqual([response.text, log], ["from b", ["a", "b"]]);
  const loop = { enabled: true, maxRounds: null, pauseMs: 1000, pauseStrategy: "fixed", pauseMaxMs: 1000 };
  const again = [];
  const { fetch: allCut } = byHost({ a: () => cut(), b: () => cut() }, again);
  const error = await createFetchAi(config(["a", "b"], { loop }), { fetch: allCut, retryClock: fakeClock() }).complete({ ...ASK, onTruncated: "next-model" }).then(() => null, (failure) => failure);
  assert.deepEqual(again, ["a", "b"]);
  assert.ok(error instanceof AiOutputTruncatedError);
});

test("nothing bounds a call in time: a long chain of slow-but-successful retries is not cut", async () => {
  const log = [];
  const clock = fakeClock();
  const { fetch } = byHost({ a: () => failing(503), b: () => failing(503), c: () => failing(503), d: () => (log.filter((host) => host === "d").length < 3 ? failing(503) : ok("slow end")) }, log);
  const response = await createFetchAi(config(["a", "b", "c", "d"], { retryPolicy: { retries: 2, waitMs: 120_000 }, routingExecution: { maxCandidates: null } }), { fetch, retryClock: clock }).complete(ASK);
  assert.equal(response.text, "slow end");
  assert.ok(clock.waits.reduce((sum, ms) => sum + ms, 0) > 180_000, "far more than the old 180 s of routing time");
  assert.equal(log.length, 12);
});

test("the start and idle timeouts are the configuration's, for every integration", async () => {
  const attempts = [];
  const { fetch } = byHost({ a: () => failing(500), b: () => ok() });
  await createFetchAi(config(["a", "b"], { retryPolicy: { retries: 0 }, timeouts: { startMs: 77_000, idleMs: 55_000 } }), { fetch, retryClock: fakeClock(), onAttempt: (attempt) => attempts.push(attempt) }).complete(ASK);
  assert.deepEqual(attempts.map((attempt) => [attempt.model, attempt.timeouts.startMs, attempt.timeouts.idleMs]), [["a-model", 77_000, 55_000], ["b-model", 77_000, 55_000]]);
  const defaults = [];
  await createFetchAi(config(["a"]), { fetch: byHost({ a: () => ok() }).fetch, onAttempt: (attempt) => defaults.push(attempt) }).complete(ASK);
  assert.deepEqual([defaults[0].timeouts.startMs, defaults[0].timeouts.idleMs, defaults[0].timeouts.capMs], [600_000, 600_000, 14_400_000]);
});

test("the settings read the loop: an unknown shape is no loop, a number of rounds is kept in range", () => {
  assert.equal(normalizeAiLoopPolicy("on"), undefined);
  assert.equal(normalizeAiLoopPolicy({ enabled: true, maxRounds: 5000 }).maxRounds, 1000);
});
