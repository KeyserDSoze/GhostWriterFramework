import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { AUTOPILOT_ERROR_KINDS, FINAL_REVIEW_SUMMARY_CHARACTERS, FINAL_REVIEW_TEXT_CHARACTERS, MAX_CHAPTER_ROUNDS, summarizeAutopilotState } from "narrarium-engine";
import { MemoryBookStore, TestingAutopilotSession, createFakeAutopilotAi, seedBookFiles } from "narrarium-engine/testing";
import { adminLogin, until, withServer } from "./helpers.mjs";
import { ONE_CHAPTER, aiConfigFor, approve, fakeProvider, finished, seedBookFilesWithChapters, seededBook } from "./fake-provider.mjs";
import { autopilotEvents, bookEvents, filesHolding, followStream, historyOf, stateEvents } from "./api-helpers.mjs";

// What the engine's autopilot now says besides what it said (the final verdict, the working time, the kind and the detail of an error, the retries of the
// client, a pause on a chain no integration answered, the rounds of the review) goes through the server as it is: not filtered, not rewritten, not made up,
// and with no secret in it. Two runs against a provider on this machine give the data once, and each test reads what it is about.

const BOOK = "b";
/** A key that no pattern of a key would find: only knowing that it is the key tells a text that it must go. */
const KEY = "zzkey-7f3a91c2b8d44e0f9a1b";
/** The client's policy in the slow run: one retry, after 200 ms; the Retry-After of the provider (2 s) is longer, and is what the client waits then. */
const POLICY = { retries: 1, waitMs: 200 };
const RETRY_AFTER_MS = 2000;
const ALLOWED_DETAIL = ["attempt", "body", "endpoint", "integration", "model", "provider", "retries", "retryAfterMs", "route", "status"];

const stateText = (server, file = "state.json") => readFile(path.join(server.data.bookDirectory(BOOK), "autopilot", file), "utf8");
const succeeded = (activities) => activities.filter((activity) => activity.status === "succeeded");
const failed = (activities) => activities.filter((activity) => activity.status === "failed");
const durationOf = (activity) => Date.parse(activity.endedAt) - Date.parse(activity.startedAt);
const insightsOf = (messages, code) => autopilotEvents(messages).filter((event) => event.type === "insight" && event.code === code);

/**
 * What the run saved last, as the session says it besides the state (D13, `summary.checkpoint`): the last step it committed, with the commit git made of it, so
 * that a page tells «saved on the server» from «synced to GitHub». It is not in the state file: the summary of the state alone does not have it.
 */
function assertCheckpoint(snapshot) {
  const { checkpoint } = snapshot.summary;
  assert.equal(checkpoint?.kind, "step", "the last thing the run saved is a step");
  assert.equal(checkpoint.label, succeeded(snapshot.activities).at(-1).title, "the last step that succeeded");
  assert.match(checkpoint.revision ?? "", /^[0-9a-f]{40}$/, "with the commit that holds it");
  assert.equal(new Date(checkpoint.at).toISOString(), checkpoint.at);
  assert.equal("checkpoint" in snapshot.state, false, "never in the state file");
}

/** What the server holds that a secret could be in, and whether it is: every answer it gave, every line it logged, every file and every change git kept. */
async function leaksOf(server, client, answers) {
  const everything = JSON.stringify([...answers, await client.aiStatus()]);
  return {
    answers: everything.includes(KEY),
    files: await filesHolding(server.data.root, KEY),
    history: historyOf(server.data.bookDirectory(BOOK)).includes(KEY),
  };
}

/** Every AI call the server recorded for the book, once no task of it is running any more, in the order the tasks began. */
async function recordedCalls(client) {
  let tasks = [];
  await until(async () => {
    tasks = (await client.listCalls(BOOK, { limit: 100 })).tasks;
    return tasks.length > 0 && tasks.every((task) => task.status !== "running");
  }, 30_000);
  const calls = [];
  for (const task of [...tasks].reverse()) calls.push(...(await client.readCallTask(BOOK, task.activityId)).calls);
  return calls;
}

// ---------------------------------------------------------------------------------------------
// Run 1: a book that is written to the end, with a provider that says "slow down"
// ---------------------------------------------------------------------------------------------

/**
 * The provider answers 429 to the second request with a Retry-After of 2 s: the client asks it again once the 2 s are over (its own wait is shorter), and the
 * step goes on. It answers 429 to the fifth and the sixth requests with no Retry-After: the client asks once more after its own wait, its policy is spent, and the
 * chain is exhausted, so the run pauses by itself (`aiExhausted`), keeping what it received. The author resumes it, and the book is written to the end.
 */
async function runWithSlowProvider() {
  const slow = { error: { message: `Rate limit reached for the key ${KEY}: slow down.` } };
  const arrivals = [];
  const provider = await fakeProvider({
    respond: (number) => {
      arrivals[number] = Date.now();
      if (number === 2) return { status: 429, body: slow, headers: { "retry-after": String(RETRY_AFTER_MS / 1000) } };
      if (number === 5 || number === 6) return { status: 429, body: slow };
      return undefined;
    },
  });
  const lines = [];
  const seen = { origin: provider.origin, url: provider.url };
  try {
    await withServer(async (server, client) => {
      await seededBook(client, BOOK);
      await approve(await adminLogin(server), provider.origin);
      // The client asks a failure of the moment again, as its policy says (ai-retry-policy.test.mjs): the run never repeats what the client repeated.
      await client.putAiConfig(aiConfigFor(provider, { apiKey: KEY, extra: { aiRetryPolicy: POLICY } }));
      const stream = await followStream(client);
      try {
        await client.startAutopilot(BOOK, ONE_CHAPTER);
        seen.paused = { snapshot: await finished(client, BOOK, 120_000), list: await client.listBooks(), stateFile: await stateText(server), activityFile: await stateText(server, "activity.json") };
        await until(() => stateEvents(stream.messages).at(-1)?.status === "paused", 10_000).catch(() => undefined);
        seen.pausedAt = stream.messages.length;
        await client.startAutopilot(BOOK);
        seen.done = { snapshot: await finished(client, BOOK, 180_000), list: await client.listBooks(), events: (await client.events(BOOK)).events, stateFile: await stateText(server), activityFile: await stateText(server, "activity.json") };
        await until(() => stateEvents(stream.messages).at(-1)?.status === "completed", 30_000).catch(() => undefined);
        seen.calls = await recordedCalls(client);
        seen.messages = [...stream.messages];
        seen.leaks = await leaksOf(server, client, [seen.paused, seen.done, seen.messages, seen.calls]);
      } finally {
        await stream.stop();
      }
    }, { ai: undefined, aiCalls: { minFreeDiskBytes: 0 }, log: (line) => lines.push(line) });
  } finally {
    await provider.close();
  }
  seen.log = lines;
  seen.arrivals = arrivals;
  seen.provider = { requests: provider.requests.length, withKey: provider.requests.filter((request) => (request.headers.authorization ?? "") === `Bearer ${KEY}`).length };
  return seen;
}

/** The same book written by the engine alone (no server, no provider, no git), for the parts of the state that do not depend on the time or on the files. */
async function runByTheEngine() {
  const store = new MemoryBookStore(seedBookFilesWithChapters());
  const session = new TestingAutopilotSession({ bookId: BOOK, store, ai: createFakeAutopilotAi(), host: "server", hostLabel: "the engine alone", retryDelayMs: 0 });
  await session.start(ONE_CHAPTER);
  await session.waitForIdle();
  return JSON.parse(store.files.get("autopilot/state.json"));
}

let slowRun;
let aloneRun;
const slow = () => (slowRun ??= runWithSlowProvider());
const alone = () => (aloneRun ??= runByTheEngine());

test("S5: a failure of the moment is asked again by the client, not by the run: the wait is the provider's Retry-After when it is longer than the policy's, each retry is in the record of its call, and the run never waits by itself", async () => {
  const { calls, arrivals, messages, paused, done } = await slow();
  // The request after the 429 that asked for 2 s came no sooner than that; the one after the 429 that asked for nothing, after the client's own wait.
  assert.ok(arrivals[3] - arrivals[2] >= RETRY_AFTER_MS - 50, `the retry waited what the provider asked (${arrivals[3] - arrivals[2]} ms)`);
  const own = arrivals[6] - arrivals[5];
  assert.ok(own >= POLICY.waitMs - 50 && own < RETRY_AFTER_MS, `with no Retry-After the wait is the policy's own (${own} ms)`);

  // The records of the calls say every request the client made, why each was made and what the client waited before it.
  const retried = calls.filter((call) => call.attempts.some((attempt) => attempt.cause === "retry"));
  assert.equal(retried.length, 2, "two calls were asked again: the one the retry saved, and the one whose policy was spent");
  const [saved, spent] = retried;
  assert.deepEqual(saved.attempts.map((attempt) => [attempt.cause, attempt.candidateAttempt, attempt.outcome, attempt.error?.status ?? null]), [["first", 1, "failed", 429], ["retry", 2, "ok", null]]);
  assert.deepEqual(saved.attempts[1].retry, { number: 1, of: POLICY.retries, reason: "429", waitedMs: RETRY_AFTER_MS }, "retry 1 of the 1 the policy allows, after a 429, having waited what the provider asked");
  assert.equal(saved.status, "ok", "the retry's answer is the call's answer");
  assert.equal(saved.requestId, saved.attempts[1].requestId, "both requests are the same logical request");
  assert.deepEqual(spent.attempts.map((attempt) => [attempt.cause, attempt.outcome, attempt.error?.status ?? null, attempt.retry?.waitedMs ?? null, attempt.noRetry ?? null]), [["first", "failed", 429, null, null], ["retry", "failed", 429, POLICY.waitMs, "exhausted"]], "the call whose retries were all made says so");
  assert.equal(JSON.stringify(calls).includes(KEY), false, "no key in any record");

  // The run itself never waits to try a step again: no `summary.retry` anywhere, no retry of its own, and nothing of a retry saved in its files.
  assert.ok(stateEvents(messages).every((state) => state.retry === undefined), "no state event says a wait of the run");
  assert.ok(bookEvents(messages).every((summary) => summary.autopilot?.retry === undefined), "nor any book event");
  assert.deepEqual(insightsOf(messages, "failureRetry"), [], "the run does not repeat what the client repeated");
  for (const snapshot of [paused.snapshot, done.snapshot]) assert.equal(snapshot.summary.retry, undefined);
  assert.equal("retry" in JSON.parse(paused.stateFile), false, "it is never saved: not in the state file…");
  assert.ok(JSON.parse(paused.activityFile).activities.every((activity) => !("retry" in activity)), "…nor in the log of the activities");
});

test("S5: a chain that no request answered pauses the run by itself (`aiExhausted`), never an error that ends it: the snapshot, the list and the stream say why, and the usual Resume goes on to the end of the book", async () => {
  const { paused, done, messages, pausedAt } = await slow();
  const { state } = paused.snapshot;
  assert.equal(paused.snapshot.running, false);
  assert.deepEqual([state.status, state.lastError?.code, state.lastError?.errorKind], ["paused", "aiExhausted", "rate_limit"], "a recoverable pause, with its reason");
  assert.match(state.message ?? "", /no AI integration answered/i, "the message says why, and that what it received is saved");
  assertCheckpoint(paused.snapshot);
  const expected = summarizeAutopilotState(state, { pausePending: null, limits: null, defaultPublish: "step", checkpoint: paused.snapshot.summary.checkpoint });
  assert.deepEqual(paused.snapshot.summary, expected, "the summary of the snapshot is what the engine makes of the state");
  assert.deepEqual(paused.list[0].autopilot, expected, "the list says the same");
  const first = messages.slice(0, pausedAt);
  assert.deepEqual(stateEvents(first).at(-1), expected, "and so does the last state event of the first run");
  assert.equal(insightsOf(first, "aiExhausted").length, 1, "the pause is told once, with its code");
  const ended = autopilotEvents(first).filter((event) => event.type === "run-ended");
  assert.deepEqual(ended.map((event) => [event.status, event.code]), [["paused", "aiExhausted"]]);

  // Resumed as any pause is: the step that paused is done again from where it stopped, and the book is written to the end.
  const events = autopilotEvents(messages.slice(pausedAt));
  assert.ok(events.some((event) => event.type === "task-started"), "the step was tried again");
  assert.equal(done.snapshot.state.status, "completed");
  assert.equal(done.snapshot.state.lastError, null, "the pause is over: nothing is left of it");
  assert.equal(done.snapshot.summary.lastError, null);
  assert.equal(done.list[0].autopilot.retry, undefined);
  // A client that comes later is told as well: the replay holds the pause and why.
  assert.ok(done.events.some((event) => event.type === "insight" && event.code === "aiExhausted"), "the replay of the events has the pause");
  assert.ok(done.events.some((event) => event.type === "run-ended" && event.status === "paused" && event.code === "aiExhausted"));
});

test("S5: the step whose chain was exhausted says its kind and where it happened, every request of the client in its route, in the activity and in the event; the step a retry saved is no failure", async () => {
  const { done, messages, origin } = await slow();
  const attempts = failed(done.snapshot.activities);
  assert.equal(attempts.length, 1, "one step failed: the one whose chain was exhausted (the retry of the client saved the other)");
  const [activity] = attempts;
  assert.equal(activity.errorKind, "rate_limit");
  // The fields are those of the last request the call made; the route (engine 0.1.17) says every request of the chain, as each ended.
  const { route, ...fields } = activity.errorDetail;
  // What the provider answered (engine 0.1.19), in its own words with the key it quoted taken out.
  const body = { status: 429, shape: "openai", message: "Rate limit reached for the key [redacted]: slow down." };
  assert.deepEqual(fields, { status: 429, endpoint: origin, body, model: "gpt-test", provider: "openai", integration: "p" }, "no retry of the run in it (it made none), and no Retry-After made up: the provider gave none");
  assert.deepEqual(route.map((step) => [step.position, step.integrationId, step.integrationName, step.model, step.outcome, step.status, step.retry ?? null, step.noRetry ?? null]), [
    [0, "p", "Local provider", "gpt-test", "failed", 429, null, null],
    [0, "p", "Local provider", "gpt-test", "failed", 429, 1, "exhausted"],
  ], "the one candidate, asked and then asked again as its policy allows, as each request ended");
  assert.equal(route[1].waitedMs, POLICY.waitMs, "with the wait before the retry");
  assert.equal(JSON.stringify(route).includes(KEY), false, "no key in the route");
  assert.ok(AUTOPILOT_ERROR_KINDS.includes(activity.errorKind));
  assert.ok(Object.keys(activity.errorDetail).every((key) => ALLOWED_DETAIL.includes(key)));
  assert.match(activity.error, /HTTP 429/);
  assert.ok(activity.error.includes("[redacted]") && !activity.error.includes(KEY), "what the provider said of the key is gone");
  const event = autopilotEvents(messages).find((entry) => entry.type === "task-finished" && entry.activity.id === activity.id);
  assert.equal(event.activity.errorKind, activity.errorKind, "the event carries them too");
  assert.deepEqual(event.activity.errorDetail, activity.errorDetail);
  assert.equal(done.snapshot.state.stats.failures, 1, "the exhausted chain is the one failure; the call the retry saved is none");
  assert.equal(done.snapshot.state.lastError, null);
  assert.equal(done.snapshot.summary.lastError, null);
  assert.ok(succeeded(done.snapshot.activities).every((activity) => activity.errorKind === undefined && activity.errorDetail === undefined), "a step that worked has neither, the one the retry saved included");
});

test("S5: the final verdict is in the state, in the snapshot's summary, in the list and in the last state event, as the engine summarizes it", async () => {
  const { done, messages } = await slow();
  const { state } = done.snapshot;
  assert.deepEqual(Object.keys(state.finalReview).sort(), ["at", "points", "score", "text", "verdict"]);
  assert.ok(state.finalReview.points.length > 0 && state.finalReview.points.every((point) => typeof point === "string" && point.length > 0), "the points of the judgement, which the corrections of the book cite");
  assert.ok(["approve", "revise"].includes(state.finalReview.verdict));
  assert.ok(typeof state.finalReview.score === "number" && state.finalReview.score >= 0 && state.finalReview.score <= 10);
  assert.ok(state.finalReview.text.length > 0 && state.finalReview.text.length <= FINAL_REVIEW_TEXT_CHARACTERS);
  assert.equal(new Date(state.finalReview.at).toISOString(), state.finalReview.at);
  assert.ok(JSON.parse(done.stateFile).finalReview, "it is in the file that the engine saved");
  assert.deepEqual(JSON.parse(done.stateFile).finalReview, state.finalReview, "and the snapshot is that file");

  const expected = summarizeAutopilotState(state, { pausePending: null, limits: null, defaultPublish: "step", checkpoint: done.snapshot.summary.checkpoint });
  assertCheckpoint(done.snapshot);
  assert.ok(expected.finalReview.text.length <= FINAL_REVIEW_SUMMARY_CHARACTERS);
  assert.deepEqual(Object.keys(expected.finalReview).sort(), ["at", "score", "text", "verdict"], "the summary does not carry the points: they are in the state");
  assert.deepEqual(done.snapshot.summary, expected, "the summary of the snapshot is what the engine makes of the state, field for field");
  assert.deepEqual(done.list[0].autopilot, expected, "the list says the same");
  assert.deepEqual(stateEvents(messages).at(-1), expected, "and so does the last state event of the run");

  const alonest = await alone();
  assert.deepEqual({ verdict: state.finalReview.verdict, score: state.finalReview.score, text: state.finalReview.text }, { verdict: alonest.finalReview.verdict, score: alonest.finalReview.score, text: alonest.finalReview.text }, "the verdict is the one the engine gives with no server around it");
});

test("S5: the working time is the sum of the steps that were saved, over the runs, and is the same in the state, the summary, the list and the last state event", async () => {
  const { done, messages, paused } = await slow();
  const workedMs = done.snapshot.state.stats.workedMs;
  assert.ok(Number.isInteger(workedMs) && workedMs >= 0, String(workedMs));
  const worked = succeeded(done.snapshot.activities);
  assert.equal(workedMs, worked.reduce((total, activity) => total + durationOf(activity), 0), "each step from its start to its end, as its activity shows");
  assert.equal(failed(done.snapshot.activities).length, 1, "(the step whose chain was exhausted is in the log, and not in the sum)");
  assert.ok(succeeded(paused.snapshot.activities).length >= 1, "(the first run saved a step before it paused: the sum is over both runs)");
  assert.equal(paused.snapshot.state.stats.workedMs, succeeded(paused.snapshot.activities).reduce((total, activity) => total + durationOf(activity), 0), "what the first run had worked when it stopped");
  assert.equal(JSON.parse(done.stateFile).stats.workedMs, workedMs, "it is in the file");
  assert.equal(done.snapshot.summary.stats.workedMs, workedMs);
  assert.equal(done.list[0].autopilot.stats.workedMs, workedMs);
  assert.equal(stateEvents(messages).at(-1).stats.workedMs, workedMs);
  assert.ok(paused.snapshot.state.stats.workedMs <= workedMs, "and it only grows");

  // Since when it counts: the start of the first step that was counted, written once and the same everywhere.
  const since = [...worked].sort((left, right) => Date.parse(left.startedAt) - Date.parse(right.startedAt))[0].startedAt;
  assert.equal(done.snapshot.state.stats.workedMsSince, since, "the moment the first counted step began");
  assert.equal(paused.snapshot.state.stats.workedMsSince, since, "the first run said it, and the second did not move it");
  assert.equal(JSON.parse(done.stateFile).stats.workedMsSince, since, "it is in the file");
  assert.equal(done.snapshot.summary.stats.workedMsSince, since);
  assert.equal(done.list[0].autopilot.stats.workedMsSince, since);
  assert.equal(stateEvents(messages).at(-1).stats.workedMsSince, since);
});

test("S5: the rounds of the review of a chapter are in the state as the engine wrote them, and are the rounds the engine gives with no server around it", async () => {
  const { done } = await slow();
  const rounds = done.snapshot.state.plan.chapters.map((chapter) => chapter.rounds);
  assert.ok(rounds.every((list) => Array.isArray(list) && list.length >= 1 && list.length <= MAX_CHAPTER_ROUNDS), JSON.stringify(rounds));
  for (const round of rounds.flat()) {
    assert.ok(Object.keys(round).every((key) => ["contentDigest", "director", "readers", "readerVotes", "wildcardVotes", "wildcards", "round", "reading", "verdict", "accepted", "rejected"].includes(key)), JSON.stringify(round));
    assert.ok(typeof round.director === "number" && round.director >= 0 && round.director <= 10);
    assert.ok(round.verdict === "approve" || round.verdict === "revise", `the verdict of the round: ${JSON.stringify(round)}`);
  }
  assert.deepEqual(JSON.parse(done.stateFile).plan.chapters.map((chapter) => chapter.rounds), rounds, "they are in the file, and the snapshot is that file");
  const withoutRevisionDigests = (chapters) => chapters.map((chapter) => chapter.rounds.map(({ contentDigest: _digest, ...round }) => round));
  assert.deepEqual(withoutRevisionDigests((await alone()).plan.chapters), withoutRevisionDigests(done.snapshot.state.plan.chapters), "the same semantic rounds as the engine alone writes; their content digests belong to each isolated run");
});

test("S5: no key, in any answer, event, log line, file or change of the book, though the provider named it in what it said", async () => {
  const { leaks, log, provider } = await slow();
  assert.ok(provider.requests >= 15 && provider.withKey === provider.requests, "the key was used for every request, so the search below is worth something");
  assert.equal(leaks.answers, false, "answers and events");
  assert.deepEqual(leaks.files, [], "files");
  assert.equal(leaks.history, false, "what git kept");
  assert.ok(log.length > 0, "the server logged what it did");
  assert.deepEqual(log.filter((line) => line.includes(KEY)), [], "the log");
});

// ---------------------------------------------------------------------------------------------
// Run 2: a provider that refuses the key, and says it in full
// ---------------------------------------------------------------------------------------------

async function runWithRefusedKey() {
  const provider = await fakeProvider({
    respond: () => ({ status: 401, body: { error: { message: `Incorrect API key provided: ${KEY}. You can find your API key at https://platform.openai.com/account/api-keys.`, type: "invalid_request_error", code: "invalid_api_key" } } }),
  });
  const lines = [];
  const seen = { origin: provider.origin, url: provider.url };
  try {
    await withServer(async (server, client) => {
      await seededBook(client, BOOK);
      await approve(await adminLogin(server), provider.origin);
      await client.putAiConfig(aiConfigFor(provider, { apiKey: KEY }));
      const stream = await followStream(client);
      try {
        await client.startAutopilot(BOOK, ONE_CHAPTER);
        seen.snapshot = await finished(client, BOOK, 120_000);
        await until(() => stateEvents(stream.messages).at(-1)?.status === "paused", 30_000).catch(() => undefined);
        seen.list = await client.listBooks();
        seen.events = (await client.events(BOOK)).events;
        seen.stateFile = await stateText(server);
        seen.messages = [...stream.messages];
        seen.leaks = await leaksOf(server, client, [seen.snapshot, seen.list, seen.events, seen.messages]);
      } finally {
        await stream.stop();
      }
    }, { ai: undefined, log: (line) => lines.push(line) });
  } finally {
    await provider.close();
  }
  seen.log = lines;
  seen.provider = { requests: provider.requests.length, withKey: provider.requests.filter((request) => (request.headers.authorization ?? "") === `Bearer ${KEY}`).length };
  return seen;
}

let refusedRun;
const refused = () => (refusedRun ??= runWithRefusedKey());

test("S5: a failure that stops the run puts its kind and detail in `lastError`, in the summary as `kind` and `detail`, and in the failed activity: the same in the snapshot, the list and the stream", async () => {
  const { snapshot, list, messages, origin, url, stateFile, provider } = await refused();
  // A key the provider refuses is never asked again (it is not a failure of the moment), and the only integration of the route is then exhausted: the run pauses by
  // itself with its reason (`aiExhausted`), so that the author resumes it once the key is right; it is not an error that ends it.
  assert.equal(provider.requests, 1, "asked once: a refusal is not asked again");
  assert.deepEqual([snapshot.state.status, snapshot.state.lastError.code], ["paused", "aiExhausted"]);
  // The fields are the last candidate's, and the route (engine 0.1.17) is every candidate that was asked: here the one, as it ended.
  const { route, ...fields } = snapshot.state.lastError.errorDetail;
  // What the provider answered (engine 0.1.19), in its own words with the key it quoted taken out.
  const body = { status: 401, shape: "openai", message: "Incorrect API key provided: [redacted]. You can find your API key at https://platform.openai.com/account/api-keys.", type: "invalid_request_error", code: "invalid_api_key" };
  assert.deepEqual(fields, { status: 401, endpoint: origin, body, model: "gpt-test", provider: "openai", integration: "p" }, "the detail says only the origin of the address; a failure that is never retried has no retry in it");
  assert.deepEqual(route.map((step) => [step.position, step.integrationId, step.model, step.outcome, step.status, step.endpoint, step.retry ?? null]), [[0, "p", "gpt-test", "failed", 401, origin, null]], "the route has the only candidate, with the origin too, and no retry");
  const detail = { ...fields, route };
  assert.notEqual(url, origin, "the provider's address has a path (/v1) …");
  assert.deepEqual(snapshot.state.lastError.errorDetail, detail, "… and the detail says only its origin");
  assert.equal(snapshot.state.lastError.errorKind, "auth");
  assert.ok(AUTOPILOT_ERROR_KINDS.includes(snapshot.state.lastError.errorKind));
  assert.equal(snapshot.state.lastError.task, "concept");
  assert.deepEqual(JSON.parse(stateFile).lastError, snapshot.state.lastError, "it is in the file, and the snapshot is that file");

  const expected = summarizeAutopilotState(snapshot.state, { pausePending: null, limits: null, defaultPublish: "step" });
  assert.equal(expected.lastError.kind, "auth");
  assert.deepEqual(expected.lastError.detail, detail);
  assert.deepEqual(snapshot.summary, expected, "the summary is what the engine makes of the state, with the kind and the detail also under their short names");
  assert.deepEqual(list[0].autopilot, expected);
  assert.deepEqual(stateEvents(messages).at(-1), expected, "and the last state event of the run");

  const activity = failed(snapshot.activities).at(-1);
  assert.equal(activity.errorKind, "auth");
  assert.deepEqual(activity.errorDetail, detail);
  assert.equal(snapshot.state.lastError.activityId, activity.id, "it says which step failed: the one of the log");
  assert.equal(snapshot.summary.lastError.activityId, activity.id);
  assert.equal(list[0].autopilot.lastError.activityId, activity.id);
  const event = autopilotEvents(messages).find((entry) => entry.type === "task-finished" && entry.activity.id === activity.id);
  assert.deepEqual([event.activity.errorKind, event.activity.errorDetail], [activity.errorKind, activity.errorDetail]);
  assert.match(snapshot.state.lastError.message, /HTTP 401/);
  assert.ok(snapshot.state.lastError.message.includes("[redacted]"), "what the provider said of the key is gone");
});

test("S5: no key, in any answer, event, log line, file or change of the book, though the provider answered with it in full", async () => {
  const { leaks, log, provider } = await refused();
  assert.ok(provider.requests >= 1 && provider.withKey === provider.requests, "the key was used, so the search below is worth something");
  assert.equal(leaks.answers, false, "answers and events");
  assert.deepEqual(leaks.files, [], "files");
  assert.equal(leaks.history, false, "what git kept");
  assert.deepEqual(log.filter((line) => line.includes(KEY)), [], "the log");
});

// ---------------------------------------------------------------------------------------------
// What an older file says, and what a book that never ran says
// ---------------------------------------------------------------------------------------------

test("S5: a book that never ran, and a state from an engine that knew none of this, read as they always did: nothing is made up and nothing is added", async () => {
  await withServer(async (server, client) => {
    await seededBook(client, BOOK);
    const fresh = await client.configureAutopilot(BOOK, { options: { pauseAfterEachChapter: false } });
    assert.equal(fresh.state.finalReview, undefined);
    assert.ok(!("workedMs" in fresh.state.stats), "not zero, not NaN: nothing");
    assert.ok(!("finalReview" in fresh.summary) && !("retry" in fresh.summary) && !("workedMs" in fresh.summary.stats));
    assert.equal(fresh.summary.lastError, null);

    const older = JSON.parse(await stateText(server));
    delete older.stats.workedMs;
    delete older.finalReview;
    older.status = "error";
    older.message = "An older failure.";
    older.lastError = { message: "An older failure.", at: "2026-01-01T00:00:00.000Z", task: "concept" };
    await client.commitFiles(BOOK, [{ path: "autopilot/state.json", content: `${JSON.stringify(older, null, 2)}\n` }], "an older engine's state");
    const snapshot = await client.autopilot(BOOK);
    assert.deepEqual(snapshot.state.lastError, older.lastError, "no kind, no detail: none is added");
    assert.deepEqual(snapshot.summary.lastError, older.lastError, "and the summary has none either");
    assert.ok(!("kind" in snapshot.summary.lastError) && !("detail" in snapshot.summary.lastError));
    assert.deepEqual((await client.listBooks())[0].autopilot.lastError, older.lastError);
    assert.ok(!("workedMs" in snapshot.state.stats) && !("workedMs" in snapshot.summary.stats));
    assert.ok(!("finalReview" in snapshot.summary));
  });
});
