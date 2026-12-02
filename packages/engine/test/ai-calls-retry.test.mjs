import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { recording } from "./transport-fakes.mjs";

// The records of a call whose client asked again (B64, B65 part, B66): every request is an attempt of the record, once, with why it was made (first, retry, fallback),
// the wait before it and the logical request it belongs to; the call carries the run, round, step, agent and family it was made for; and a provider that did not
// say how many tokens it served from its cache leaves the count unknown, never zero.

const { MemoryAiCallStore, RunCalls, aiRequestIdOf, createFetchAi } = engine;

const ASK = { capability: "autopilot", label: "editorial:director:decide", system: "SYS", user: "USR" };
const model = (name) => ({ id: name, name, capabilities: ["default"] });
const integration = (id, extra = {}) => ({ id, name: id.toUpperCase(), provider: "openai", endpoint: `https://${id}.example.test/v1`, apiKey: `sk-${id}-SECRET-0123456789`, chatModels: [model(`${id}-model`)], ...extra });
const config = (extra = {}) => ({
  aiIntegrations: [integration("a"), integration("b")],
  taskRouting: { autopilot: { primary: { integrationId: "a", model: "a-model" }, fallbacks: [{ integrationId: "b", model: "b-model" }] } },
  ...extra,
});
const hostOf = (entry) => new URL(entry.url).hostname.split(".")[0];
const ok = (text, usage) => Response.json({ choices: [{ message: { content: text }, finish_reason: "stop" }], ...(usage ? { usage } : {}) });
const failing = (status) => new Response(JSON.stringify({ error: { message: `provider said ${status}` } }), { status, headers: { "content-type": "application/json" } });
const clock = () => ({ now: () => 0, random: () => 0.5, sleep: () => Promise.resolve() });

function records() {
  const store = new MemoryAiCallStore();
  const calls = new RunCalls({ store, bookId: "book", accountScope: null, host: "server", secrets: () => [], onFailure: (error) => assert.fail(String(error)), now: () => new Date("2026-12-02T10:00:00Z") });
  return { store, calls };
}

const start = (calls, seq, extra = {}) => calls.start({
  runId: "run-7",
  activityId: `activity_${seq}`,
  seq: 1,
  stepAttempt: 1,
  task: "editorial",
  chapter: 3,
  scene: null,
  label: ASK.label,
  capability: ASK.capability,
  system: ASK.system,
  user: ASK.user,
  structured: false,
  tool: null,
  toolSchemaHash: null,
  maxOutputTokens: null,
  temperature: null,
  ...extra,
});

async function recorded(store, activityId) {
  for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  const task = await store.readTask("book", activityId);
  assert.ok(task, `the task ${activityId} is kept`);
  return task.calls[0];
}

test("B64: a call that was retried and then fell back keeps every request once, with why it was made, the wait before it and its logical request", async () => {
  const { store, calls } = records();
  const key = "run-7/round-2/decide/director";
  const call = start(calls, 1, { requestId: aiRequestIdOf(key), trace: { round: 2, step: "decide", agent: "director", family: "director" } });
  let fromA = 0;
  const { fetch } = recording((entry) => (hostOf(entry) === "a" ? (++fromA <= 2 ? failing(503) : failing(503)) : ok("done", { prompt_tokens: 5, completion_tokens: 2 })));
  const ai = createFetchAi(config({ retryPolicy: { retries: 1, waitMs: 2000 } }), { fetch, retryClock: clock() });
  const response = await ai.complete({ ...ASK, trace: { requestKey: key, runId: "run-7", round: 2, step: "decide", agent: "director", family: "director" }, onAttempt: call.onAttempt, onAttemptEnd: call.onAttemptEnd, onText: (text) => call.onText(text) });
  const info = call.end("ok", { response });
  assert.equal(info.attempts, 3);
  const record = await recorded(store, "activity_1");
  assert.equal(record.requestId, aiRequestIdOf(key), "the record names its logical request");
  assert.deepEqual([record.round, record.step, record.agent, record.family], [2, "decide", "director", "director"]);
  assert.deepEqual(record.attempts.map((attempt) => [attempt.integrationId, attempt.cause, attempt.candidateAttempt, attempt.outcome]), [["a", "first", 1, "failed"], ["a", "retry", 2, "failed"], ["b", "fallback", 1, "ok"]]);
  assert.deepEqual(record.attempts[1].retry, { number: 1, of: 1, reason: "503", waitedMs: 2000 });
  assert.equal(record.attempts[1].noRetry, "exhausted", "after its last retry the primary is not asked again");
  assert.deepEqual([...new Set(record.attempts.map((attempt) => attempt.requestId))], [aiRequestIdOf(key)]);
});

test("B64: the same attempt reported twice (a host that replays its hooks) is kept once, and a resumed request keeps its id but counts only its own requests", async () => {
  const { store, calls } = records();
  const key = "book/write/3/ghostwriter";
  const first = start(calls, 1);
  const { fetch } = recording(() => ok("prose", { prompt_tokens: 10, completion_tokens: 4 }));
  const pricing = { inputPerMTok: 1_000_000, outputPerMTok: 1_000_000 };
  const ai = createFetchAi(config({ aiIntegrations: [integration("a", { pricing }), integration("b")] }), { fetch, retryClock: clock() });
  const replay = [];
  const response = await ai.complete({
    ...ASK,
    trace: { requestKey: key },
    onAttempt: (attempt) => {
      first.onAttempt(attempt);
      first.onAttempt(attempt);
    },
    onAttemptEnd: (end) => {
      replay.push(end);
      first.onAttemptEnd(end);
      first.onAttemptEnd(end);
    },
  });
  first.end("ok", { response });
  const kept = await recorded(store, "activity_1");
  assert.equal(kept.attempts.length, 1, "one request, one attempt");
  assert.equal(kept.attempts[0].index, 1);

  const resumed = start(calls, 2);
  const again = await ai.complete({ ...ASK, trace: { requestKey: key }, onAttempt: resumed.onAttempt, onAttemptEnd: resumed.onAttemptEnd });
  resumed.end("ok", { response: again });
  const second = await recorded(store, "activity_2");
  assert.equal(again.requestId, response.requestId, "the resumed request is the same logical request");
  assert.equal(second.attempts[0].requestId, kept.attempts[0].requestId);
  assert.equal(kept.attempts[0].requestId, aiRequestIdOf(key));
  assert.equal(second.attempts.length, 1, "the resumed call keeps its own request, and only it");
  assert.equal(replay.length, 1);
  assert.equal(response.cost, 14);
  assert.equal(again.cost, 14, "the resumed call says what its own request cost, never the first one's again");
});

test("B66: an attempt whose provider did not say how many tokens it served from its cache keeps the count unknown (null), never an invented zero", async () => {
  const { store, calls } = records();
  const unknown = start(calls, 1);
  const silent = createFetchAi(config(), { fetch: recording(() => ok("x", { prompt_tokens: 10, completion_tokens: 2 })).fetch, retryClock: clock() });
  unknown.end("ok", { response: await silent.complete({ ...ASK, onAttempt: unknown.onAttempt, onAttemptEnd: unknown.onAttemptEnd }) });
  const recordUnknown = await recorded(store, "activity_1");
  assert.deepEqual(recordUnknown.attempts[0].usage, { inputTokens: 10, outputTokens: 2, cachedInputTokens: null });

  const known = start(calls, 2);
  const said = createFetchAi(config(), { fetch: recording(() => ok("x", { prompt_tokens: 10, completion_tokens: 2, prompt_tokens_details: { cached_tokens: 0 } })).fetch, retryClock: clock() });
  known.end("ok", { response: await said.complete({ ...ASK, onAttempt: known.onAttempt, onAttemptEnd: known.onAttemptEnd }) });
  const recordKnown = await recorded(store, "activity_2");
  assert.deepEqual(recordKnown.attempts[0].usage, { inputTokens: 10, outputTokens: 2, cachedInputTokens: 0 }, "a provider that says zero said it");
});

test("the records of an engine that says nothing of retries are what they were: no request id, no cause, the counts as numbers", async () => {
  const { store, calls } = records();
  const call = start(calls, 1);
  const startReport = { attemptId: "attempt_x", label: ASK.label, capability: ASK.capability, provider: "fake", model: "fake-model", integrationId: "fake", index: 0, messages: [], endpoint: "https://fake.example.test/v1", stream: true, tools: false, timeoutMs: 1000, timeouts: { startMs: 1000, idleMs: 1000, capMs: 1000 }, streamMode: "auto", toolsOnly: true };
  call.onAttempt(startReport);
  call.onAttemptEnd({ attemptId: "attempt_x", label: ASK.label, capability: ASK.capability, provider: "fake", model: "fake-model", integrationId: "fake", index: 0, outcome: "ok", usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0 }, usageKnown: true, cost: 0, costKnown: true, currency: "USD", streamed: true, durationMs: 3 });
  call.end("ok", { response: { text: "x" } });
  const record = await recorded(store, "activity_1");
  assert.equal("requestId" in record, false);
  assert.equal("cause" in record.attempts[0], false);
  assert.deepEqual(record.attempts[0].usage, { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0 });
});
