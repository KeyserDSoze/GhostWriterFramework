import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { recording, settle, track } from "./transport-fakes.mjs";

const {
  AI_RETRY_LIMITS,
  AiChainExhaustedError,
  AiProviderError,
  AiReplyRejectedError,
  AiStreamInterruptedError,
  DEFAULT_AI_RETRY_POLICY,
  MAX_ROUTE_STEPS,
  aiRequestIdOf,
  aiRetryPolicyProblems,
  aiRetryWaitMs,
  classifyAiFailure,
  classifyAutopilotError,
  createFetchAi,
  effectiveAiRetryPolicy,
  isAiChainExhausted,
  normalizeAiRetryPolicy,
  normalizeErrorDetail,
  pickAiRuntimeConfig,
  planAiRetryWait,
  redactAiRuntimeConfig,
  redactSecrets,
  retryWithPolicy,
} = engine;

// The retry policy of the shared client (mandate §16, D12): a failure of the moment is asked again of the SAME integration, after a wait, up to the
// integration's policy (3 retries × 5 s, fixed, by default), and only then does the next integration of the route the author wrote get the request,
// with its own policy. Requests are counted with a fake fetch and the waits with a controlled clock: no test waits for real time.

const ASK = { capability: "autopilot", label: "t", system: "SYS", user: "USR" };
const SCHEMA = { name: "result", description: "A result", parameters: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] } };

const model = (name) => ({ id: name, name, capabilities: ["default"] });
const integration = (id, extra = {}) => ({ id, name: id.toUpperCase(), provider: "openai", endpoint: `http://${id}.test/v1`, apiKey: `sk-${id}-SECRET-0123456789`, chatModels: [model(`${id}-model`)], ...extra });
/** A route of the integrations named, in order: the first is the primary. */
function route(ids, extra = {}) {
  const [first, ...rest] = ids;
  return {
    aiIntegrations: [...new Set(ids)].map((id) => integration(id, extra.integrations?.[id] ?? {})),
    taskRouting: { autopilot: { primary: { integrationId: first, model: `${first}-model` }, fallbacks: rest.map((id) => ({ integrationId: id, model: `${id}-model` })) } },
    ...Object.fromEntries(Object.entries(extra).filter(([key]) => key !== "integrations")),
  };
}

const hostOf = (entry) => new URL(entry.url).hostname.replace(".test", "");
const hosts = (calls) => calls.map(hostOf);
const ok = (text = "fine", usage) => Response.json({ choices: [{ message: { content: text }, finish_reason: "stop" }], ...(usage ? { usage } : {}) });
const failing = (status, headers = {}) => new Response(JSON.stringify({ error: { message: `provider said ${status}` } }), { status, headers: { "content-type": "application/json", ...headers } });

/** A controlled clock: `now` moves only when the client waits, and every wait is kept. `manual` waits stay open until `release()` (or the signal aborts them). */
function fakeClock({ manual = false, random = () => 0.5 } = {}) {
  let time = 1_000_000;
  const waits = [];
  const open = [];
  return {
    waits,
    open,
    now: () => time,
    random,
    sleep(ms, signal) {
      waits.push(ms);
      if (signal?.aborted) return Promise.reject(signal.reason);
      if (!manual) {
        time += ms;
        return Promise.resolve();
      }
      return new Promise((resolve, reject) => {
        const entry = { ms, resolve: () => { time += ms; resolve(); } };
        open.push(entry);
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    },
    release() {
      for (const entry of open.splice(0)) entry.resolve();
    },
    advance(ms) {
      time += ms;
    },
  };
}

/** The client with the fake fetch and the controlled clock; the attempts and their ends as the hooks report them. */
function client(config, handler, clock = fakeClock(), options = {}) {
  const { fetch, calls } = recording(handler);
  const attempts = [];
  const ends = [];
  const retries = [];
  const ai = createFetchAi(config, { fetch, retryClock: clock, onAttempt: (attempt) => attempts.push(attempt), onAttemptEnd: (end) => ends.push(end), onRetry: (notice) => retries.push(notice), ...options });
  return { ai, calls, attempts, ends, retries, clock };
}

const errorOf = (promise) => promise.then(() => assert.fail("the call should have failed"), (error) => error);

// ─── The policy ─────────────────────────────────────────────────────────────

test("the default policy is three retries five seconds apart, fixed, and it is frozen", () => {
  assert.deepEqual({ ...DEFAULT_AI_RETRY_POLICY }, { retries: 3, waitMs: 5000, strategy: "fixed", maxWaitMs: 60_000, jitter: false });
  assert.ok(Object.isFrozen(DEFAULT_AI_RETRY_POLICY));
  assert.deepEqual({ ...AI_RETRY_LIMITS }, { maxRetries: 10, maxWaitMs: 120_000 });
});

test("normalizeAiRetryPolicy keeps the valid fields of an override, clamps numbers into the limits and drops the rest", () => {
  assert.equal(normalizeAiRetryPolicy(undefined), undefined);
  assert.equal(normalizeAiRetryPolicy({}), undefined);
  assert.equal(normalizeAiRetryPolicy({ retries: "three", strategy: "random", jitter: "yes" }), undefined);
  assert.deepEqual(normalizeAiRetryPolicy({ retries: 0 }), { retries: 0 });
  assert.deepEqual(normalizeAiRetryPolicy({ retries: 2.6, waitMs: 1500.4 }), { retries: 3, waitMs: 1500 });
  assert.deepEqual(normalizeAiRetryPolicy({ retries: 99, waitMs: -5, maxWaitMs: 10_000_000 }), { retries: 10, waitMs: 0, maxWaitMs: 120_000 });
  assert.deepEqual(normalizeAiRetryPolicy({ strategy: "exponential", jitter: true, extra: 1 }), { strategy: "exponential", jitter: true });
});

test("aiRetryPolicyProblems says which value is out of its limits, and when the waits cannot fit the routing time", () => {
  assert.deepEqual(aiRetryPolicyProblems({ retries: 3, waitMs: 5000 }, 180_000), []);
  assert.deepEqual(aiRetryPolicyProblems({ retries: 11 }).map((problem) => problem.field), ["retries"]);
  assert.deepEqual(aiRetryPolicyProblems({ retries: 1.5 }).map((problem) => problem.field), ["retries"]);
  assert.deepEqual(aiRetryPolicyProblems({ waitMs: 200_000 }).map((problem) => problem.field), ["waitMs"]);
  assert.deepEqual(aiRetryPolicyProblems({ strategy: "exponential", waitMs: 10_000, maxWaitMs: 5_000 }).map((problem) => problem.field), ["maxWaitMs"]);
  const total = aiRetryPolicyProblems({ retries: 10, waitMs: 60_000 }, 180_000);
  assert.deepEqual(total.map((problem) => [problem.field, problem.problem]), [["total", "beyond-routing-time"]]);
  assert.equal(total[0].totalWaitMs, 600_000);
  assert.equal(total[0].routingMs, 180_000);
});

test("effectiveAiRetryPolicy: the defaults, then the global policy, then the integration's own, and where each value comes from", () => {
  const none = effectiveAiRetryPolicy({}, undefined);
  assert.deepEqual([none.retries, none.waitMs, none.strategy], [3, 5000, "fixed"]);
  assert.deepEqual(none.source, { retries: "default", waitMs: "default", strategy: "default", maxWaitMs: "default", jitter: "default" });
  const global = effectiveAiRetryPolicy({ retryPolicy: { retries: 0 } }, integration("a"));
  assert.equal(global.retries, 0);
  assert.equal(global.source.retries, "global");
  assert.equal(global.source.waitMs, "default");
  const own = effectiveAiRetryPolicy({ retryPolicy: { retries: 0, waitMs: 2000 } }, integration("b", { retryPolicy: { retries: 1 } }));
  assert.deepEqual([own.retries, own.waitMs], [1, 2000], "the integration overrides only what it says, and inherits the rest");
  assert.deepEqual([own.source.retries, own.source.waitMs], ["integration", "global"]);
});

test("aiRetryWaitMs: fixed waits are all the same, exponential ones double up to the cap, and the jitter moves them by a quarter at most", () => {
  const fixed = { ...DEFAULT_AI_RETRY_POLICY };
  assert.deepEqual([1, 2, 3].map((n) => aiRetryWaitMs(fixed, n)), [5000, 5000, 5000]);
  const exponential = { ...DEFAULT_AI_RETRY_POLICY, strategy: "exponential", maxWaitMs: 15_000 };
  assert.deepEqual([1, 2, 3, 4].map((n) => aiRetryWaitMs(exponential, n)), [5000, 10_000, 15_000, 15_000]);
  const jittered = { ...exponential, jitter: true };
  assert.equal(aiRetryWaitMs(jittered, 1, () => 0), 3750);
  assert.equal(aiRetryWaitMs(jittered, 1, () => 1), 6250);
  assert.equal(aiRetryWaitMs(jittered, 2, () => 0.5), 10_000);
});

test("planAiRetryWait honours Retry-After within the deadline, and says so explicitly when the wait would not fit", () => {
  const policy = { ...DEFAULT_AI_RETRY_POLICY };
  assert.deepEqual(planAiRetryWait({ policy, retry: 1 }), { waitMs: 5000 });
  assert.deepEqual(planAiRetryWait({ policy, retry: 1, retryAfterMs: 7000, routingLeftMs: 100_000 }), { waitMs: 7000 });
  assert.deepEqual(planAiRetryWait({ policy, retry: 1, retryAfterMs: 2000 }), { waitMs: 5000 }, "never sooner than the policy");
  assert.deepEqual(planAiRetryWait({ policy, retry: 1, retryAfterMs: 120_000, routingLeftMs: 60_000 }), { skip: "retry-after-beyond-deadline" });
  assert.deepEqual(planAiRetryWait({ policy, retry: 1, routingLeftMs: 4000 }), { skip: "out-of-time" });
  assert.deepEqual(planAiRetryWait({ policy, retry: 1, retryAfterMs: 300_000 }), { skip: "retry-after-beyond-deadline" }, "without a routing time, Retry-After is honoured up to the longest wait");
});

test("classifyAiFailure: network, recoverable timeouts, 408, 429 and 5xx are of the moment; credentials, bad requests, refusals of the reply and cancels are not", () => {
  const status = (code, extra = {}) => new AiProviderError(`HTTP ${code}`, code, code >= 500 || code === 429 || code === 408, extra);
  for (const code of [408, 429, 500, 502, 503, 504, 520, 524]) assert.equal(classifyAiFailure(status(code)), "transient", String(code));
  for (const code of [400, 401, 403, 404, 409, 413, 422, 501, 505]) assert.equal(classifyAiFailure(status(code)), "permanent", String(code));
  assert.equal(classifyAiFailure(new AiProviderError("fetch failed", undefined, true, { transient: true })), "transient", "a network error");
  assert.equal(classifyAiFailure(new AiStreamInterruptedError("cut", "lost")), "transient");
  assert.equal(classifyAiFailure(new AiProviderError("slow", undefined, true, { transient: true, timedOut: true, timeout: { phase: "start", ms: 30_000 } })), "transient");
  assert.equal(classifyAiFailure(new AiProviderError("slow", undefined, true, { transient: true, timedOut: true, timeout: { phase: "total", ms: 30_000, routing: true } })), "permanent", "no routing time is left to ask again");
  assert.equal(classifyAiFailure(new AiProviderError("cut", undefined, false, { truncated: true })), "permanent");
  assert.equal(classifyAiFailure(new AiReplyRejectedError("not JSON")), "rejected");
  assert.equal(classifyAiFailure(new DOMException("stop", "AbortError")), "cancelled");
  assert.equal(classifyAiFailure(new Error("anything")), "permanent");
  assert.equal(classifyAiFailure(new AiProviderError("the provider returned an empty reply", undefined, true)), "permanent", "an empty reply depends on the prompt, not on the moment");
});

// ─── B52: three retries of five seconds before the fallback ────────────────

test("B52: success on the second attempt never calls the fallback: two requests to the primary, one wait of five seconds", async () => {
  let count = 0;
  const { ai, calls, attempts, clock } = client(route(["a", "b"]), (entry) => (hostOf(entry) === "a" && ++count === 1 ? failing(503) : ok("second")));
  const response = await ai.complete(ASK);
  assert.equal(response.text, "second");
  assert.deepEqual(hosts(calls), ["a", "a"]);
  assert.deepEqual(clock.waits, [5000]);
  assert.deepEqual(attempts.map((attempt) => [attempt.cause, attempt.candidateAttempt]), [["first", 1], ["retry", 2]]);
  assert.equal(response.attempts, 2);
});

test("B52: a primary that keeps failing is asked four times (the first and three retries, five seconds apart) before the fallback is", async () => {
  const { ai, calls, attempts, ends, retries, clock } = client(route(["a", "b"]), (entry) => (hostOf(entry) === "a" ? failing(503) : ok("from b")));
  const response = await ai.complete(ASK);
  assert.equal(response.text, "from b");
  assert.deepEqual(hosts(calls), ["a", "a", "a", "a", "b"]);
  assert.deepEqual(clock.waits, [5000, 5000, 5000]);
  assert.deepEqual(attempts.map((attempt) => attempt.cause), ["first", "retry", "retry", "retry", "fallback"]);
  assert.deepEqual(attempts.slice(1, 4).map((attempt) => [attempt.retry.number, attempt.retry.of, attempt.retry.reason, attempt.retry.waitedMs]), [[1, 3, "503", 5000], [2, 3, "503", 5000], [3, 3, "503", 5000]]);
  assert.equal(attempts[1].retry.after, ends[0].attemptId, "a retry names the attempt it follows");
  assert.deepEqual(ends.slice(0, 4).map((end) => end.retryWaitMs), [5000, 5000, 5000, undefined]);
  assert.equal(ends[3].noRetry, "exhausted");
  assert.deepEqual(retries.map((notice) => [notice.retry, notice.of, notice.waitMs, notice.integrationId]), [[1, 3, 5000, "a"], [2, 3, 5000, "a"], [3, 3, 5000, "a"]]);
  assert.equal(new Set(attempts.map((attempt) => attempt.requestId)).size, 1, "one logical request");
});

// ─── B53: zero retries, overrides, inheritance, reload ─────────────────────

test("B53: with the global policy at zero retries the fallback is asked at once", async () => {
  const { ai, calls, clock } = client(route(["a", "b"], { retryPolicy: { retries: 0 } }), (entry) => (hostOf(entry) === "a" ? failing(503) : ok()));
  await ai.complete(ASK);
  assert.deepEqual(hosts(calls), ["a", "b"]);
  assert.deepEqual(clock.waits, []);
});

test("B53: the fallback has its own policy: an override of one retry on the fallback integration only", async () => {
  let fromB = 0;
  const config = route(["a", "b"], { retryPolicy: { retries: 0 }, integrations: { b: { retryPolicy: { retries: 1, waitMs: 2000 } } } });
  const { ai, calls, clock } = client(config, (entry) => (hostOf(entry) === "a" ? failing(503) : ++fromB === 1 ? failing(502) : ok()));
  await ai.complete(ASK);
  assert.deepEqual(hosts(calls), ["a", "b", "b"]);
  assert.deepEqual(clock.waits, [2000]);
});

test("B53: an override on the primary only changes the primary, and an integration without one inherits the global policy", async () => {
  const config = route(["a", "b"], { retryPolicy: { retries: 2, waitMs: 1000 }, integrations: { a: { retryPolicy: { retries: 0 } } } });
  const { ai, calls, clock } = client(config, () => failing(503));
  const error = await errorOf(ai.complete(ASK));
  assert.deepEqual(hosts(calls), ["a", "b", "b", "b"]);
  assert.deepEqual(clock.waits, [1000, 1000]);
  assert.ok(error instanceof AiChainExhaustedError);
});

test("B53: the settings' aiRetryPolicy and an integration's retryPolicy survive picking, a reload of a picked configuration, and the safe view", () => {
  const settings = {
    aiIntegrations: [integration("a", { retryPolicy: { retries: 1, strategy: "exponential", bogus: true } }), integration("b", { retryPolicy: { retries: "x" } })],
    aiRetryPolicy: { retries: 0, waitMs: 2500 },
  };
  const picked = pickAiRuntimeConfig(settings);
  assert.deepEqual(picked.retryPolicy, { retries: 0, waitMs: 2500 });
  assert.deepEqual(picked.aiIntegrations[0].retryPolicy, { retries: 1, strategy: "exponential" });
  assert.equal("retryPolicy" in picked.aiIntegrations[1], false, "an override with nothing valid is no override");
  const reloaded = pickAiRuntimeConfig(JSON.parse(JSON.stringify(picked)));
  assert.deepEqual(reloaded.retryPolicy, picked.retryPolicy, "a personal server reads back what it stored");
  assert.deepEqual(reloaded.aiIntegrations[0].retryPolicy, picked.aiIntegrations[0].retryPolicy);
  const safe = redactAiRuntimeConfig(reloaded);
  assert.deepEqual(safe.retryPolicy, { retries: 0, waitMs: 2500 });
  assert.deepEqual([safe.integrations[0].retry.retries, safe.integrations[0].retry.strategy, safe.integrations[0].retry.source.retries], [1, "exponential", "integration"]);
  assert.deepEqual([safe.integrations[1].retry.retries, safe.integrations[1].retry.waitMs, safe.integrations[1].retry.source.retries], [0, 2500, "global"]);
  assert.equal(pickAiRuntimeConfig({ aiIntegrations: [] }).retryPolicy, undefined, "absent: the defaults, and nothing to migrate");
});

// ─── B54: fixed and exponential, cap, Retry-After, deadline ────────────────

test("B54: an exponential policy doubles its waits up to its cap", async () => {
  const config = route(["a"], { retryPolicy: { retries: 3, waitMs: 5000, strategy: "exponential", maxWaitMs: 15_000 } });
  const { ai, calls, clock } = client(config, () => failing(503));
  await errorOf(ai.complete(ASK));
  assert.equal(calls.length, 4);
  assert.deepEqual(clock.waits, [5000, 10_000, 15_000]);
});

test("B54: a 429 with Retry-After is waited for when it is longer than the policy's wait and fits the routing time", async () => {
  let count = 0;
  const config = route(["a"], { routingExecution: { maxTotalDurationMs: 180_000 } });
  const { ai, calls, clock } = client(config, () => (++count === 1 ? failing(429, { "retry-after": "7" }) : ok()));
  await ai.complete(ASK);
  assert.equal(calls.length, 2);
  assert.deepEqual(clock.waits, [7000]);
});

test("B54: a Retry-After beyond the routing time is not waited for: the step says why, and the fallback is asked at once", async () => {
  const config = route(["a", "b"], { routingExecution: { maxTotalDurationMs: 60_000 } });
  const { ai, calls, clock, ends } = client(config, (entry) => (hostOf(entry) === "a" ? failing(429, { "retry-after": "120" }) : ok()));
  await ai.complete(ASK);
  assert.deepEqual(hosts(calls), ["a", "b"]);
  assert.deepEqual(clock.waits, []);
  assert.equal(ends[0].noRetry, "retry-after-beyond-deadline");
});

test("B54: a retry never starts after the routing time: the waits that do not fit end the retries with an explicit reason", async () => {
  const config = route(["a", "b"], { routingExecution: { maxTotalDurationMs: 12_000 } });
  const { ai, calls, clock, ends } = client(config, (entry) => (hostOf(entry) === "a" ? failing(503) : ok()));
  await ai.complete(ASK);
  assert.deepEqual(clock.waits, [5000, 5000], "a third wait of 5 s would end after 12 s");
  assert.deepEqual(hosts(calls), ["a", "a", "a", "b"]);
  assert.equal(ends[2].noRetry, "out-of-time");
  const failure = await errorOf(client(route(["a"], { routingExecution: { maxTotalDurationMs: 12_000 } }), () => failing(503)).ai.complete(ASK));
  assert.equal(failure.route.at(-1).noRetry, "out-of-time", "the route of the error says it too");
});

// ─── B55: permanent errors, cancel, pause ───────────────────────────────────

test("B55: credentials, bad requests and missing models are not asked again: the next integration is", async () => {
  for (const status of [400, 401, 403, 404, 422]) {
    const { ai, calls, clock } = client(route(["a", "b"]), (entry) => (hostOf(entry) === "a" ? failing(status) : ok()));
    await ai.complete(ASK);
    assert.deepEqual(hosts(calls), ["a", "b"], String(status));
    assert.deepEqual(clock.waits, [], String(status));
  }
});

test("B55: a reply that the client refuses is not a failure of the moment: no retry, the fallback as before", async () => {
  const toolLess = () => Response.json({ choices: [{ message: { content: "no call" }, finish_reason: "stop" }] });
  const { ai, calls, clock } = client(route(["a", "b"]), (entry) => (hostOf(entry) === "a" ? toolLess() : Response.json({ choices: [{ message: { tool_calls: [{ function: { name: "result", arguments: "{\"ok\":true}" } }] }, finish_reason: "tool_calls" }] })));
  const response = await ai.complete({ ...ASK, json: SCHEMA });
  assert.deepEqual(response.json, { ok: true });
  assert.deepEqual(hosts(calls), ["a", "b"]);
  assert.deepEqual(clock.waits, []);
});

test("B55: Pause/Stop during a wait ends it at once: an abort error, no further request and no fallback", async () => {
  const clock = fakeClock({ manual: true });
  const { ai, calls } = client(route(["a", "b"]), () => failing(503), clock);
  const controller = new AbortController();
  const outcome = track(ai.complete({ ...ASK, signal: controller.signal }));
  await settle();
  assert.equal(calls.length, 1);
  assert.equal(clock.open.length, 1, "the client is waiting before the first retry");
  controller.abort();
  await settle();
  assert.equal(outcome.done, true, "the wait ended at once");
  assert.equal(outcome.error.name, "AbortError");
  assert.equal(calls.length, 1, "nothing more was sent, to the primary or to the fallback");
});

test("B55: a host that is ending during a wait sends nothing more", async () => {
  let ending = false;
  const clock = fakeClock({ manual: true });
  const { ai, calls } = client(route(["a", "b"]), () => failing(503), clock, { interrupted: () => ending });
  const outcome = track(ai.complete(ASK));
  await settle();
  ending = true;
  clock.release();
  await settle();
  assert.equal(outcome.done, true);
  assert.equal(calls.length, 1);
});

test("B55: a cancel during an attempt is never followed by a retry or a fallback", async () => {
  const controller = new AbortController();
  const { ai, calls } = client(route(["a", "b"]), (_entry) => {
    controller.abort();
    return Promise.reject(new DOMException("stop", "AbortError"));
  });
  const error = await errorOf(ai.complete({ ...ASK, signal: controller.signal }));
  assert.equal(error.name, "AbortError");
  assert.equal(calls.length, 1);
});

// ─── B56: no multiplication, no duplicate ───────────────────────────────────

test("B56: two integrations that always fail make exactly (1 + 3) × 2 requests, in order, and end with one typed error that lists them", async () => {
  const { ai, calls, clock } = client(route(["a", "b"]), () => failing(503));
  const error = await errorOf(ai.complete({ ...ASK, trace: { requestKey: "book-1/write/3" } }));
  assert.deepEqual(hosts(calls), ["a", "a", "a", "a", "b", "b", "b", "b"]);
  assert.deepEqual(clock.waits, [5000, 5000, 5000, 5000, 5000, 5000]);
  assert.ok(error instanceof AiChainExhaustedError);
  assert.ok(error instanceof AiProviderError, "still a provider error, for the hosts that read it so");
  assert.ok(isAiChainExhausted(error));
  assert.equal(error.status, 503);
  assert.equal(error.transient, true);
  assert.equal(error.requestId, aiRequestIdOf("book-1/write/3"));
  assert.deepEqual(error.attempts.map((attempt) => [attempt.integrationId, attempt.candidateAttempt, attempt.cause, attempt.reason]), [
    ["a", 1, "first", "503"], ["a", 2, "retry", "503"], ["a", 3, "retry", "503"], ["a", 4, "retry", "503"],
    ["b", 1, "fallback", "503"], ["b", 2, "retry", "503"], ["b", 3, "retry", "503"], ["b", 4, "retry", "503"],
  ]);
  assert.match(error.message, /provider said 503/);
  assert.equal(error.route.length, 8, "every request is a step of the route");
  assert.equal(isAiChainExhausted({ name: "AiChainExhaustedError", attempts: [] }), true, "an error that crossed a boundary is still recognised");
  assert.equal(isAiChainExhausted(JSON.parse(JSON.stringify({ ...error }))), true, "its marks survive a copy");
  assert.equal(new AiChainExhaustedError("made by a host", 503, true, {}, [], "req_x") instanceof AiChainExhaustedError, true);
});

test("B56: the error of an exhausted chain keeps its own class: a cut stream is still an AiStreamInterruptedError, and a reply to repair or a cut reply is never marked", async () => {
  const cut = () => new Response(new ReadableStream({ start(controller) {
    controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "Half" } }] })}\n\n`));
    controller.close();
  } }), { status: 200, headers: { "content-type": "text/event-stream" } });
  const stream = await errorOf(client(route(["a"]), cut).ai.complete({ ...ASK, onText: () => undefined }));
  assert.ok(stream instanceof AiStreamInterruptedError);
  assert.ok(stream instanceof AiChainExhaustedError);
  assert.equal(stream.name, "AiStreamInterruptedError");
  const toolLess = () => Response.json({ choices: [{ message: { content: "no call" }, finish_reason: "stop" }] });
  const rejected = await errorOf(client(route(["a"]), toolLess).ai.complete({ ...ASK, json: SCHEMA }));
  assert.ok(rejected instanceof AiReplyRejectedError);
  assert.equal(rejected instanceof AiChainExhaustedError, false, "a reply to repair is the caller's");
  const truncated = await errorOf(client(route(["a"]), () => Response.json({ choices: [{ message: { content: "cut" }, finish_reason: "length" }] })).ai.complete(ASK));
  assert.equal(truncated.truncated, true);
  assert.equal(isAiChainExhausted(truncated), false, "a cut reply is the caller's (a larger limit)");
});

test("B56: the error detail of a run keeps every candidate of an exhausted chain, with its last attempt and its retries, within the steps a detail may keep", async () => {
  const { ai, calls } = client(route(["a", "b", "c", "d"]), () => failing(503));
  const error = await errorOf(ai.complete(ASK));
  assert.equal(calls.length, 16, "four candidates, each asked four times");
  assert.equal(error.route.length, 16, "the client says every attempt");
  const { detail } = classifyAutopilotError(error);
  assert.ok(detail.route.length <= MAX_ROUTE_STEPS, `${detail.route.length} steps`);
  const last = (id) => detail.route.filter((step) => step.integrationId === id).at(-1);
  for (const id of ["a", "b", "c", "d"]) {
    assert.ok(last(id), `${id} is in the detail`);
    assert.deepEqual([last(id).retry, last(id).waitedMs, last(id).noRetry], [3, 5000, "exhausted"], id);
  }
  assert.deepEqual(detail.route.map((step) => step.integrationId), [...detail.route.map((step) => step.integrationId)].sort(), "in the order they were asked");
  assert.deepEqual(normalizeErrorDetail(JSON.parse(JSON.stringify(detail))).route, detail.route, "a detail read from a file keeps them");
});

test("B56: a target written twice in a route is asked once, with its own retries", async () => {
  const config = route(["a", "a", "b"]);
  const { ai, calls } = client(config, (entry) => (hostOf(entry) === "a" ? failing(503) : ok()));
  await ai.complete(ASK);
  assert.deepEqual(hosts(calls), ["a", "a", "a", "a", "b"]);
});

test("B56: a reply that was streaming to the caller is not asked again of the same integration; a caller whose listeners take a restart can allow it", async () => {
  const cut = () => new Response(new ReadableStream({ start(controller) {
    controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "Half a sent" } }] })}\n\n`));
    controller.close();
  } }), { status: 200, headers: { "content-type": "text/event-stream" } });
  const texts = [];
  const first = client(route(["a", "b"]), (entry) => (hostOf(entry) === "a" ? cut() : ok("whole")));
  const response = await first.ai.complete({ ...ASK, onText: (text) => texts.push(text) });
  assert.equal(response.text, "whole");
  assert.deepEqual(hosts(first.calls), ["a", "b"]);
  assert.equal(first.ends[0].noRetry, "streamed");
  assert.ok(texts.includes(""), "the listener was told that the reply starts over");

  let count = 0;
  const second = client(route(["a", "b"]), (entry) => (hostOf(entry) === "a" && ++count === 1 ? cut() : ok("again")));
  const again = await second.ai.complete({ ...ASK, onText: () => undefined, restartableStream: true });
  assert.equal(again.text, "again");
  assert.deepEqual(hosts(second.calls), ["a", "a"]);

  let fromSilent = 0;
  const silent = client(route(["a", "b"]), (entry) => (hostOf(entry) === "a" && ++fromSilent === 1 ? cut() : ok("no listener")));
  await silent.ai.complete(ASK);
  assert.deepEqual(hosts(silent.calls), ["a", "a"], "nothing was delivered to anyone: asking again is safe");
});

// ─── B64: one logical request, separate attempts ────────────────────────────

test("B64: one logical request with a retry and a fallback: three attempts with one request id, each costed once, and the response says the sum", async () => {
  const pricing = { inputPerMTok: 1_000_000, outputPerMTok: 1_000_000 };
  const config = route(["a", "b"], { retryPolicy: { retries: 1 }, integrations: { a: { pricing }, b: { pricing } } });
  // A stream that the provider closes before the end, after it said what it used: a failure of the moment, billed.
  const cut = () => new Response(new ReadableStream({ start(controller) {
    controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "Hal" } }] })}\n\ndata: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 3, completion_tokens: 1 } })}\n\n`));
    controller.close();
  } }), { status: 200, headers: { "content-type": "text/event-stream" } });
  const { ai, calls, ends, attempts } = client(config, (entry) => (hostOf(entry) === "a" ? cut() : ok("done", { prompt_tokens: 5, completion_tokens: 2 })));
  const response = await ai.complete({ ...ASK, trace: { requestKey: "run-7/round-2/director", runId: "run-7", round: 2, step: "decide", agent: "director", family: "director" } });
  assert.deepEqual(hosts(calls), ["a", "a", "b"]);
  assert.equal(ends.length, 3);
  assert.equal(new Set(ends.map((end) => end.attemptId)).size, 3);
  assert.deepEqual([...new Set(ends.map((end) => end.requestId))], [aiRequestIdOf("run-7/round-2/director")]);
  assert.deepEqual(ends.map((end) => end.cause), ["first", "retry", "fallback"]);
  assert.deepEqual(ends.map((end) => end.cost), [4, 4, 7]);
  assert.equal(response.cost, 15, "the cost of the call is every attempt once");
  assert.deepEqual(response.usage, { inputTokens: 11, outputTokens: 4, cachedInputTokens: 0 });
  assert.equal(response.requestId, aiRequestIdOf("run-7/round-2/director"));
  assert.deepEqual(attempts[0].trace, { runId: "run-7", round: 2, step: "decide", agent: "director", family: "director" });
  assert.deepEqual(ends[2].trace, attempts[0].trace);
});

test("B64: the request id is derived from the caller's key, so a resumed request keeps it; without a key every call has its own", async () => {
  assert.equal(aiRequestIdOf("book/step-3/director"), aiRequestIdOf("book/step-3/director"));
  assert.notEqual(aiRequestIdOf("book/step-3/director"), aiRequestIdOf("book/step-3/guardian"));
  assert.match(aiRequestIdOf("book/step-3/director"), /^req_[0-9a-f]{16}$/);
  const { ai, ends } = client(route(["a"]), () => ok());
  const first = await ai.complete({ ...ASK, trace: { requestKey: "k" } });
  const resumed = await ai.complete({ ...ASK, trace: { requestKey: "k" } });
  assert.equal(first.requestId, resumed.requestId);
  const one = await ai.complete(ASK);
  const two = await ai.complete(ASK);
  assert.notEqual(one.requestId, two.requestId);
  assert.equal(ends.length, 4);
  const given = await ai.complete({ ...ASK, trace: { requestId: "req_0123456789abcdef", requestKey: "ignored" } });
  assert.equal(given.requestId, "req_0123456789abcdef", "an id the caller already has wins");
});

test("B66: an attempt whose provider did not say how many tokens it served from its cache says so: the count is not known", async () => {
  const { ai, ends } = client(route(["a"]), () => ok("x", { prompt_tokens: 10, completion_tokens: 2 }));
  await ai.complete(ASK);
  assert.equal(ends[0].cachedReported, false);
  const cached = client(route(["a"]), () => ok("x", { prompt_tokens: 10, completion_tokens: 2, prompt_tokens_details: { cached_tokens: 0 } }));
  await cached.ai.complete(ASK);
  assert.equal(cached.ends[0].cachedReported, true, "a provider that says zero said it");
});

// ─── B67: privacy of addresses ──────────────────────────────────────────────

test("B67: the parameters of a query that carry a secret are redacted: code, secret, password, token, key, sig and their kin", () => {
  const url = "https://fn.example.net/api/x?code=FUNCTION-CODE&secret=S2S2S2&password=P4ss&token=T0k3n&key=K3y&sig=S1g&client_secret=CS&pwd=pw1&keep=visible";
  const redacted = redactSecrets(`failed: ${url}`);
  for (const secret of ["FUNCTION-CODE", "S2S2S2", "P4ss", "T0k3n", "K3y", "S1g", "CS&", "pw1"]) assert.equal(redacted.includes(secret), false, secret);
  assert.match(redacted, /keep=visible/);
  assert.match(redacted, /code=\[redacted\]/);
});

// ─── The helper for what is not the chat client ─────────────────────────────

test("retryWithPolicy: the same rules for a request that does not go through the chat client (images, voice)", async () => {
  const clock = fakeClock();
  let count = 0;
  const value = await retryWithPolicy(async () => {
    count += 1;
    if (count < 3) throw Object.assign(new Error("busy"), { status: 503 });
    return "image";
  }, { policy: { ...DEFAULT_AI_RETRY_POLICY }, clock });
  assert.equal(value, "image");
  assert.deepEqual(clock.waits, [5000, 5000]);
  const denied = await retryWithPolicy(async () => {
    throw Object.assign(new Error("bad key"), { status: 401 });
  }, { policy: { ...DEFAULT_AI_RETRY_POLICY }, clock: fakeClock() }).then(() => null, (error) => error);
  assert.equal(denied.status, 401);
  const notices = [];
  await retryWithPolicy(async (attempt) => {
    if (attempt === 1) throw Object.assign(new Error("slow"), { status: 429, headers: new Headers({ "retry-after": "9" }) });
    return "ok";
  }, { policy: { ...DEFAULT_AI_RETRY_POLICY }, clock: fakeClock(), onRetry: (notice) => notices.push(notice) });
  assert.deepEqual(notices.map((notice) => [notice.retry, notice.waitMs, notice.reason]), [[1, 9000, "429"]]);
});
