import test from "node:test";
import assert from "node:assert/strict";
import { SERVER_FEATURE_AUTHOR_CHOICES, serverSupportsAuthorChoices } from "narrarium-engine";
import { createFakeAutopilotAi } from "narrarium-engine/testing";
import { withServer } from "./helpers.mjs";
import { finished, seededBook } from "./fake-provider.mjs";
import { FAST, startOf } from "./hold.mjs";

// The author's choices (docs-internal/autopilot-author-choices-spec.md) through the personal server: the option, the questions in the snapshot, the answer route and the client.
// The engine does the work (packages/engine/test/author-choices.test.mjs); these tests are about what the server accepts, answers and announces.

const choicesAi = () => createFakeAutopilotAi({ chapters: 2, scenes: 1, reviewVerdict: () => "approve" });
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

test("a run that reaches a checkpoint waits with the questions in its snapshot; the answer goes through the route and the client, and the run goes on", async () => {
  const ai = choicesAi();
  await withServer(async (server, client) => {
    await seededBook(client, "b", { chapters: 2 });
    await client.startAutopilot("b", startOf(2, { options: { ...FAST, authorChoices: { scripting: "chapter" } } }));
    const waiting = await finished(client, "b");
    assert.equal(waiting.state.status, "waiting-author", waiting.state.lastError?.message);
    const set = waiting.state.authorChoices;
    assert.equal(set.stage, "scripting");
    assert.equal(set.chapterNumber, 1);
    assert.equal(waiting.summary.authorChoices.id, set.id, "the summary carries the questions");
    assert.equal(waiting.summary.question, null);
    const api = await rawApi(server);
    // What the route refuses.
    assert.equal((await api("POST", choicesRoute(), { setId: set.id })).status, 400, "answers must be a list");
    const unknownQuestion = await api("POST", choicesRoute(), { setId: set.id, answers: [{ questionId: "q9", optionId: "o1" }] });
    assert.deepEqual([unknownQuestion.status, unknownQuestion.json.code], [400, "invalid_request"]);
    const unknownOption = await api("POST", choicesRoute(), { setId: set.id, answers: [{ questionId: "q1", optionId: "o9" }] });
    assert.deepEqual([unknownOption.status, unknownOption.json.code], [400, "invalid_request"]);
    const stale = await api("POST", choicesRoute(), { setId: "choices-other", answers: [] });
    assert.deepEqual([stale.status, stale.json.code], [409, "choices_closed"]);
    assert.equal((await client.autopilot("b")).state.authorChoices.id, set.id, "nothing of that was applied");
    // The bold answer, with the typed client.
    const bold = set.questions[0].options.find((option) => option.kind === "bold");
    const answered = await client.answerChoices("b", { setId: set.id, answers: [{ questionId: set.questions[0].id, optionId: bold.id }] });
    assert.equal(answered.state.authorChoices, undefined);
    assert.equal(answered.state.status, "paused");
    assert.equal(answered.state.interventions.at(-1).text, `Author's choice for «${set.questions[0].question}»: ${bold.label}. Follow it.`);
    assert.equal(answered.state.authorChoiceHistory.at(-1).answers[0].kind, "bold");
    const again = await attempt(() => client.answerChoices("b", { setId: set.id, answers: [] }));
    assert.deepEqual([again.status, again.code], [409, "choices_closed"], "answered once");
    // Resumed, the run follows the choice (the scenes of the chapter are made again with it) and stops at the next chapter's checkpoint.
    await client.startAutopilot("b", {});
    const next = await finished(client, "b");
    assert.equal(next.state.authorChoices.chapterNumber, 2);
    assert.equal(ai.calls.filter((call) => call.label === "autopilot:scenes:1").length, 2, "the scenes of chapter 1 were made again with the choice");
    const scenes = ai.calls.filter((call) => call.label === "autopilot:scenes:1");
    assert.match(scenes[1].user, /Author's choice for «/);
    await client.answerChoices("b", { setId: next.state.authorChoices.id, answers: [] });
    await client.startAutopilot("b", {});
    const done = await finished(client, "b");
    assert.equal(done.state.status, "completed", done.state.lastError?.message);
    assert.equal(done.state.authorChoiceHistory.length, 2);
  }, { ai });
});

test("the answer route needs the permission to run; a reader cannot answer", async () => {
  await withServer(async (server, client) => {
    await seededBook(client, "b", { chapters: 1 });
    const api = await rawApi(server, ["read"]);
    assert.equal((await api("POST", choicesRoute(), { setId: "x", answers: [] })).status, 403);
  });
});
