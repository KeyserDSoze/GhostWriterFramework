import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// The two families in an editorial run: each voice a call of its own through its family's router task (or its own), the Brainstormer called in a writing
// run, the Guardians answering the Provocateurs in the dialogue, the voices that cannot take part skipped with their reason, the profiles the run used
// recorded with their version and hash, and the author's account profiles applied wherever the run is driven (A35, A42, B36, B37, §3).

const NOW = new Date("2026-12-02T10:00:00.000Z");

function book(extra = {}) {
  return new MemoryBookStore({
    ...seedBookFiles({ chapters: 2 }),
    "chapters/001-one/chapter.md": "---\ntype: chapter\nid: chapter:001-one\nnumber: 1\ntitle: One\n---\n\n# One\n",
    "chapters/001-one/001-a.md": "---\ntype: paragraph\nid: paragraph:001-one:001-a\nchapter: chapter:001-one\nnumber: 1\ntitle: A\n---\n\nMira was very sad. The tide came in.\n",
    ...extra,
  });
}

async function drive(store, request, ai, options = {}) {
  const created = await engine.createEditorialRun({ store, now: () => NOW }, { rounds: { count: 1, mode: "exact" }, ...request }, { createdBy: "author", ...options });
  assert.deepEqual(created.problems, []);
  const state = await engine.driveEditorialRun({ store, ai: (call) => ai.complete(call), now: () => NOW }, created.state.config.runId);
  return state;
}

const writing = (participants) => ({ preset: "chapter-writing", mode: "review", scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1" }, participants: { readers: [], auditors: [], ...participants } });

test("a writing run calls the Brainstormer, each Provocateur, each Guardian and each reader separately, each through its own router task (A35, B36)", async () => {
  const store = book();
  const ai = createFakeAutopilotAi();
  const state = await drive(store, writing({ provocateurs: ["devils-advocate", "poet"], guardians: ["authors-advocate", "weaver"], readers: ["standard-general", "standard-emotional"] }), ai);
  const labels = ai.calls.map((call) => call.label);
  for (const label of ["editorial:brainstormer:review", "editorial:provocateur:devils-advocate", "editorial:provocateur:poet", "editorial:guardian:authors-advocate", "editorial:guardian:weaver", "editorial:reader:standard-general", "editorial:reader:standard-emotional"]) {
    assert.equal(labels.filter((entry) => entry === label).length, 1, label);
  }
  const capability = (label) => ai.calls.find((call) => call.label === label).capability;
  assert.equal(capability("editorial:provocateur:poet"), "provocateurs");
  assert.equal(capability("editorial:guardian:authors-advocate"), "guardians");
  assert.equal(capability("editorial:guardian:weaver"), "guardians");
  assert.equal(capability("editorial:brainstormer:review"), "brainstormer");
  assert.equal(ai.calls.find((call) => call.label === "editorial:guardian:weaver").json.name, "editorial_weave", "the Plot weaver weaves");
  // The Brainstormer's ideas are in the round, said as its own.
  assert.ok(state.rounds[0].ideas.some((idea) => idea.by.role === "brainstormer"));
  // The Director reads the contributions grouped by family.
  const director = ai.calls.find((call) => call.label === "editorial:director:decide").user;
  assert.match(director, /THE PROVOCATEURS[\s\S]*THE BRAINSTORMER[\s\S]*THE GUARDIANS/);
});

test("the dialogue: the Guardians answer the Provocateurs after them, with their proposals by id and the previous version; the Provocateurs never see the Guardians", async () => {
  const store = book();
  const ai = createFakeAutopilotAi();
  const state = await drive(store, { ...writing({ provocateurs: ["devils-advocate"], guardians: ["authors-advocate"], guardianDialogue: true }), rounds: { count: 2, mode: "exact" } }, ai);
  const order = ai.calls.map((call) => call.label);
  for (const round of [0, 1]) {
    const provocateur = order.indexOf("editorial:provocateur:devils-advocate", round ? order.indexOf("editorial:provocateur:devils-advocate") + 1 : 0);
    const guardian = order.indexOf("editorial:guardian:authors-advocate", round ? order.indexOf("editorial:guardian:authors-advocate") + 1 : 0);
    assert.ok(guardian > provocateur, "the Guardian is asked after the Provocateur");
  }
  const guardianCalls = ai.calls.filter((call) => call.label === "editorial:guardian:authors-advocate");
  assert.match(guardianCalls[0].user, /THE PROPOSALS OF THIS ROUND YOU ANSWER[\s\S]*r1:review:provocateur:devils-advocate#1/);
  assert.match(guardianCalls[1].user, /THE PREVIOUS VERSION \(cand-r1\)/, "in round 2 the Guardian sees the version the round started from");
  assert.ok(ai.calls.filter((call) => call.label.startsWith("editorial:provocateur:")).every((call) => !/THE PROPOSALS OF THIS ROUND|What must stay/.test(call.user)));
  const contest = state.rounds[0].ideas.find((idea) => idea.by.role === "guardian" && idea.kind === "objection");
  assert.equal(contest.answers, "r1:review:provocateur:devils-advocate#1", "the contest says which proposal it answers");
  assert.ok(state.steps.some((step) => step.key === "r1:counter:guardian:authors-advocate"));
});

test("a voice that is off, has a file with problems or is not of the run's workflow is skipped with its reason and never called; with no voice a round is the version and the decision (A42)", async () => {
  const store = book({
    "provocateurs/poet.md": "---\nenabled: false\n---\n",
    "guardians/ledger-keeper.md": "---\nworkflows: [design]\n---\n",
    "guardians/broken.md": "---\nname: [unclosed\n---\n",
  });
  const ai = createFakeAutopilotAi();
  const state = await drive(store, writing({ brainstormer: "", provocateurs: ["poet", "devils-advocate", "nobody"], guardians: ["ledger-keeper", "broken", "authors-advocate"] }), ai);
  const labels = ai.calls.map((call) => call.label);
  assert.ok(!labels.some((label) => /poet|ledger-keeper|broken|nobody/.test(label)), labels.join(", "));
  assert.ok(labels.includes("editorial:provocateur:devils-advocate") && labels.includes("editorial:guardian:authors-advocate"));
  const reason = (participant) => state.steps.find((step) => step.participant === participant && step.status === "skipped")?.reason ?? "";
  assert.match(reason("poet"), /turned off/);
  assert.match(reason("ledger-keeper"), /does not take part in the writing workflow/);
  assert.match(reason("broken"), /problems in its file/);
  assert.match(reason("nobody"), /There is no Provocateur «nobody»/);
  // No voice at all: the version and the decision.
  const bare = createFakeAutopilotAi();
  const quiet = await drive(book(), writing({ brainstormer: "", provocateurs: [], guardians: [] }), bare);
  assert.deepEqual(quiet.steps.map((step) => `${step.phase}:${step.role}`), ["materialize:ghostwriter", "decide:director"]);
});

test("the run records the profiles it used, with version and hash; the author's account profiles apply wherever the run is driven; a profile's own router task is honoured (B36, §3)", async () => {
  const store = book();
  // The author's account: the Devil's Advocate made bolder, and a Guardian of their own routed to the review.
  const account = [
    engine.parseTeamProfile("provocateur", "devils-advocate", "---\nname: My Devil\naudacity: 10\n---\n"),
    { ...engine.parseTeamProfile("guardian", "editor", "---\nid: guardian:custom:editor\nname: The Editor\nmandate: Defends the pace.\ncapability: review\n---\n\nKeep the pace.\n"), source: "account" },
  ].map((profile) => ({ ...profile, source: "account" }));
  const created = await engine.createEditorialRun({ store, now: () => NOW }, { ...writing({ brainstormer: "", provocateurs: ["devils-advocate"], guardians: ["guardian:custom:editor", "authors-advocate"] }), rounds: { count: 1, mode: "exact" } }, { createdBy: "author", teamAccount: account });
  assert.deepEqual(created.problems, []);
  const profiles = created.state.config.profiles;
  assert.deepEqual(profiles.map((entry) => entry.id), ["provocateur:devils-advocate", "guardian:custom:editor", "guardian:authors-advocate"]);
  assert.ok(profiles.every((entry) => entry.version === 1 && /^[0-9a-f]{16}$/.test(entry.hash)));
  assert.deepEqual(profiles.map((entry) => entry.source), ["account", "account", "builtin"]);
  assert.match(profiles[0].text, /audacity: 10/, "the account's text is recorded with the run");
  // Driven by a host that knows nothing of the account (a personal server): the recorded profiles are the ones asked.
  const ai = createFakeAutopilotAi();
  const state = await engine.driveEditorialRun({ store, ai: (call) => ai.complete(call), now: () => NOW }, created.state.config.runId);
  const devil = ai.calls.find((call) => call.label === "editorial:provocateur:devils-advocate");
  assert.match(devil.user, /You are «My Devil», a Provocateur/);
  assert.equal(devil.temperature, engine.teamTemperatureOf({ audacity: 10 }));
  const editor = ai.calls.find((call) => call.label === "editorial:guardian:editor");
  assert.equal(editor.capability, "review", "the profile's own task");
  assert.equal(ai.calls.find((call) => call.label === "editorial:guardian:authors-advocate").capability, "guardians");
  const step = state.steps.find((entry) => entry.key === "r1:review:provocateur:devils-advocate");
  assert.deepEqual(step.profile, { id: "provocateur:devils-advocate", version: 1, hash: profiles[0].hash });
  assert.equal(step.capability, "provocateurs");
});

test("the old names of a request are read as the new ones and said: sentinels are Guardians, the weaver the Plot weaver (D10)", () => {
  const resolved = engine.resolveEditorialConfig({ request: { preset: "synopsis", scope: { kind: "book", ref: "book:self", label: "B" }, participants: { sentinels: ["continuity-keeper"], weaver: true, provocateurs: ["wildcard:poet"] } }, runId: "run-test0000009", now: NOW.toISOString(), createdBy: "mcp" });
  assert.deepEqual(resolved.problems, []);
  assert.deepEqual(resolved.config.participants.guardians, ["continuity-keeper", "weaver"]);
  assert.deepEqual(resolved.config.participants.provocateurs, ["provocateur:poet"]);
  assert.equal("sentinels" in resolved.config.participants, false);
  assert.equal(resolved.deprecations.length, 2);
  const wrong = engine.resolveEditorialConfig({ request: { preset: "synopsis", scope: { kind: "book", ref: "book:self", label: "B" }, participants: { provocateurs: ["authors-advocate"] } }, runId: "run-test0000010", now: NOW.toISOString(), createdBy: "mcp" });
  assert.match(wrong.problems.join(" "), /«authors-advocate» is a Guardian, not a Provocateur/);
});
