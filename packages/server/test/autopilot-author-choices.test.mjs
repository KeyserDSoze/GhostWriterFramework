import test from "node:test";
import assert from "node:assert/strict";
import { PILOT_STAGES, SERVER_FEATURE_AUTHOR_CHOICES, pilotPreset, preparePilotRuns, remoteBookStore, serverSupportsAuthorChoices, splitStage } from "narrarium-engine";
import { createFakeAutopilotAi, pilotFixtureRoster } from "narrarium-engine/testing";
import { withServer } from "./helpers.mjs";
import { finished, seededBook } from "./fake-provider.mjs";
import { FAST, startOf } from "./hold.mjs";

// The author's choices (docs-internal/autopilot-author-choices-spec.md) through the personal server: the option, the questions in the snapshot, the answer route and the client.
// The engine does the work (packages/engine/test/author-choices.test.mjs); these tests are about what the server accepts, answers and announces.

const startRoute = (bookId = "b") => `/api/v1/books/${bookId}/autopilot/start`;
const choicesRoute = (bookId = "b") => `/api/v1/books/${bookId}/autopilot/choices`;
const optionsRoute = (bookId = "b") => `/api/v1/books/${bookId}/autopilot/options`;

async function rawApi(server, scopes = ["read", "write", "run"]) {
  const { token } = await server.auth.issue("raw client", scopes);
  return async (method, route, body) => {
    const response = await fetch(`${server.url}${route}`, { method, headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await response.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    return { status: response.status, json };
  };
}

const refusal = (error) => ({ status: error.status, code: error.code, message: error.message });
const attempt = (action) => action().then(() => ({ status: 200 }), refusal);

test("the server announces the author's choices, and the info lists the feature", async () => {
  await withServer(async (server) => {
    const info = await (await fetch(`${server.url}/api/v1/info`)).json();
    assert.ok(info.features.includes(SERVER_FEATURE_AUTHOR_CHOICES));
    assert.equal(SERVER_FEATURE_AUTHOR_CHOICES, "author-choices");
    assert.equal(serverSupportsAuthorChoices(info), true);
  });
});

test("the options route takes authorChoices per stage (merged, null turns it off) and refuses what it does not know, applying nothing", async () => {
  await withServer(async (server, client) => {
    await seededBook(client, "b", { chapters: 2 });
    const first = await client.updateAutopilotOptions("b", { authorChoices: { planning: "loop", writing: "chapter" } });
    assert.deepEqual(first.state.options.authorChoices, { planning: "loop", scripting: "off", writing: "chapter" });
    const merged = await client.updateAutopilotOptions("b", { authorChoices: { scripting: "chapter" }, pauseAfterEachChapter: true });
    assert.deepEqual(merged.state.options.authorChoices, { planning: "loop", scripting: "chapter", writing: "chapter" });
    const api = await rawApi(server);
    const before = JSON.stringify((await client.autopilot("b")).state.options);
    for (const bad of [{ authorChoices: "loop" }, { authorChoices: [] }, { authorChoices: {} }, { authorChoices: { planning: "often" } }, { authorChoices: { planning: 1 } }, { authorChoices: { stage: "loop" } }, { authorChoices: { writing: "off" }, readers: false }]) {
      const answer = await api("PUT", optionsRoute(), bad);
      assert.equal(answer.status, 400, JSON.stringify(bad));
      assert.equal(answer.json.code, "invalid_request");
      assert.match(answer.json.message, /authorChoices/);
      assert.equal(JSON.stringify((await client.autopilot("b")).state.options), before, `${JSON.stringify(bad)} changed nothing`);
    }
    const off = await client.updateAutopilotOptions("b", { authorChoices: null });
    assert.equal(off.state.options.authorChoices, undefined);
  });
});

test("a pilot run that reaches a checkpoint waits with the questions in its snapshot; the answer goes through the route and the client, and the pilot goes on where it stopped", async () => {
  const ai = createFakeAutopilotAi({});
  await withServer(async (server, client) => {
    await seededBook(client, "b", { chapters: 2 });
    const store = remoteBookStore(client, "b");
    const plan = pilotPreset("auto-design", { roster: pilotFixtureRoster("en"), chapters: [1], gating: "skip" });
    for (const stage of PILOT_STAGES) plan.stages[stage].squad = `builtin-${splitStage(stage).family}-minimal`;
    plan.directorMayApprove = true;
    plan.confirmEach = false;
    const prepared = await preparePilotRuns(store, plan, { now: new Date() });
    const api = await rawApi(server);
    const started = await api("POST", startRoute(), { editorial: { runs: [], purpose: "campaign", selection: prepared.selection }, options: { ...FAST, ...prepared.options, authorChoices: { planning: "loop" } } });
    assert.equal(started.status, 200, JSON.stringify(started.json));
    const waiting = await finished(client, "b");
    assert.equal(waiting.state.status, "waiting-author", waiting.state.lastError?.message);
    const set = waiting.state.authorChoices;
    assert.equal(set.stage, "planning");
    assert.equal(set.trigger, "loop");
    assert.match(set.runId, /^run-/);
    assert.ok(set.unit);
    assert.equal(waiting.summary.authorChoices.id, set.id, "the summary carries the questions");
    assert.equal(waiting.summary.question, null);
    assert.equal(ai.calls.filter((call) => call.json?.name === "author_choices").length, 1);
    // What the route refuses.
    assert.equal((await api("POST", choicesRoute(), { setId: set.id })).status, 400, "answers must be a list");
    const unknownQuestion = await api("POST", choicesRoute(), { setId: set.id, answers: [{ questionId: "q9", optionId: "o1" }] });
    assert.deepEqual([unknownQuestion.status, unknownQuestion.json.code], [400, "invalid_request"]);
    const unknownOption = await api("POST", choicesRoute(), { setId: set.id, answers: [{ questionId: "q1", optionId: "o9" }] });
    assert.deepEqual([unknownOption.status, unknownOption.json.code], [400, "invalid_request"]);
    const stale = await api("POST", choicesRoute(), { setId: "choices-other", answers: [] });
    assert.deepEqual([stale.status, stale.json.code], [409, "choices_closed"]);
    assert.equal((await client.autopilot("b")).state.authorChoices.id, set.id, "nothing of that was applied");
    // The bold answer, with the typed client: it is the instruction of the next round.
    const bold = set.questions[0].options.find((option) => option.kind === "bold");
    const answered = await client.answerChoices("b", { setId: set.id, answers: [{ questionId: set.questions[0].id, optionId: bold.id }] });
    assert.equal(answered.state.authorChoices, undefined);
    assert.equal(answered.state.status, "paused");
    assert.equal(answered.state.authorChoiceEffect.runId, set.runId);
    assert.equal(answered.state.authorChoiceHistory.at(-1).answers[0].kind, "bold");
    const again = await attempt(() => client.answerChoices("b", { setId: set.id, answers: [] }));
    assert.deepEqual([again.status, again.code], [409, "choices_closed"], "answered once");
    // Resumed, the pilot makes one more round of that unit with the choice, and goes on.
    await client.startAutopilot("b", {});
    const next = await finished(client, "b");
    assert.equal(next.state.authorChoiceEffect, undefined, "handed to the run");
    const [file] = await client.readFiles("b", [`editorial/runs/${set.runId}/run.json`]);
    const run = JSON.parse(file.content);
    assert.equal(run.config.rounds.count, 2, "one more round than the unit was set to make");
    assert.match(run.rounds[0].decision.instructions.join(" "), new RegExp(`Author's choice for «${set.questions[0].question.replace(/[?]/g, "\\?")}»`));
  }, { ai });
});

test("the answer route needs the permission to run; a reader cannot answer", async () => {
  await withServer(async (server, client) => {
    await seededBook(client, "b", { chapters: 1 });
    const api = await rawApi(server, ["read"]);
    assert.equal((await api("POST", choicesRoute(), { setId: "x", answers: [] })).status, 403);
  });
});

test("a set of twelve questions is kept whole and answered with many answers; more than twenty answers are refused", async () => {
  const options = [{ label: "Keep it", kind: "recommended", rationale: "Because." }, { label: "Tell it", kind: "valid", rationale: "Because." }, { label: "Burn it", kind: "bold", rationale: "Because." }];
  const ai = createFakeAutopilotAi({
    answer: (request) => request.json?.name === "author_choices" ? { questions: Array.from({ length: 12 }, (_, index) => ({ question: `Fork number ${index + 1}?`, context: "It decides a turn.", options })) } : undefined,
  });
  await withServer(async (server, client) => {
    await seededBook(client, "b", { chapters: 2 });
    const store = remoteBookStore(client, "b");
    const plan = pilotPreset("auto-design", { roster: pilotFixtureRoster("en"), chapters: [1], gating: "skip" });
    for (const stage of PILOT_STAGES) plan.stages[stage].squad = `builtin-${splitStage(stage).family}-minimal`;
    plan.directorMayApprove = true;
    plan.confirmEach = false;
    const prepared = await preparePilotRuns(store, plan, { now: new Date() });
    const api = await rawApi(server);
    const started = await api("POST", startRoute(), { editorial: { runs: [], purpose: "campaign", selection: prepared.selection }, options: { ...FAST, ...prepared.options, authorChoices: { planning: "loop" } } });
    assert.equal(started.status, 200, JSON.stringify(started.json));
    const waiting = await finished(client, "b");
    const set = waiting.state.authorChoices;
    assert.equal(set.questions.length, 12, "none of the twelve was cut");
    const tooMany = await api("POST", choicesRoute(), { setId: set.id, answers: Array.from({ length: 21 }, (_, index) => ({ questionId: `q${(index % 12) + 1}`, optionId: "o1" })) });
    assert.deepEqual([tooMany.status, tooMany.json.code], [400, "invalid_request"]);
    assert.equal((await client.autopilot("b")).state.authorChoices.id, set.id, "nothing of that was applied");
    const answered = await client.answerChoices("b", { setId: set.id, answers: set.questions.map((entry, index) => index % 3 === 0 ? { questionId: entry.id, optionId: entry.options.find((option) => option.kind === "bold").id } : index % 3 === 1 ? { questionId: entry.id, text: `My own way ${index}` } : { questionId: entry.id, optionId: "o1" }) });
    assert.equal(answered.state.authorChoices, undefined);
    const record = answered.state.authorChoiceHistory.at(-1);
    assert.equal(record.answers.length, 12);
    assert.equal(answered.state.authorChoiceEffect.instructions.length, 8, "the eight answers away from the recommended one are instructions");
  }, { ai });
});
