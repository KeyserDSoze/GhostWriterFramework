import test from "node:test";
import assert from "node:assert/strict";
import * as editorial from "../dist/editorial/index.js";
import { MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";

const NOW = new Date("2026-12-01T10:00:00.000Z");
const SECRET = "---\ntype: secret\nid: secret:the-father\ntitle: The father\nknown_from: chapter:003\nreveal_in: chapter:003\n---\n\nTRUTH-XYZ: the father is alive and runs the lighthouse.\n";

function book() {
  return new MemoryBookStore({ ...seedBookFiles({ chapters: 3 }), "secrets/the-father.md": SECRET, "outline/book.md": "---\ntype: outline\nid: outline:book\norigin: author\n---\n\nA town of glassmakers waits for a father who drowned.\n" });
}

/** A scripted model: it answers each editorial tool, records every request, and lets a test change any answer. */
function fakeAi(options = {}) {
  const calls = [];
  const ai = async (request) => {
    calls.push(request);
    if (options.before) await options.before(request, calls.length);
    const custom = options.answer?.(request, calls.length);
    const json = custom !== undefined ? custom : defaultAnswer(request);
    const cost = options.cost ? options.cost(request) : 0.01;
    return { text: "", json, usage: { inputTokens: 100, outputTokens: 40, cachedInputTokens: 0 }, usageKnown: true, cost: cost === null ? undefined : cost, costKnown: cost !== null, currency: "USD", model: "fake" };
  };
  return { ai, calls };
}

function defaultAnswer(request) {
  const tool = request.json?.name;
  const round = Number(/Round (\d+) of/.exec(request.user)?.[1] ?? "1");
  switch (tool) {
    case "editorial_version":
      return { unchanged: false, rationale: `Version of round ${round}.`, changes: ["tightened"], integrated: [], version: { chapters: [1, 2, 3].map((number) => ({ number, title: `Chapter ${number} r${round}`, text: `In round ${round} chapter ${number} turns.` })) } };
    case "editorial_ideas":
      return { ideas: [{ title: `Idea of ${request.label}`, idea: `Make chapter 2 about ${request.label}.`, why: "Tension.", impact: "Chapter 2." }] };
    case "editorial_guardian":
      return { preserve: [{ title: "The opening image", why: "It works." }], contest: [{ title: "A gap", target: "version", argument: "Chapter 3 jumps.", evidence: "Chapter 3", alternative: "Bridge it." }], improvements: [] };
    case "editorial_weave":
      return { connections: [{ title: "The bell", idea: "The bell of chapter 1 rings again in chapter 3.", why: "Payoff.", kind: "callback", from: "chapter 1", to: "chapter 3" }], gaps: [] };
    case "editorial_reading":
      // Every criterion of the rubric the reading's tool names (§3.1), each scored with a reason.
      return { score: 7, reaction: `Read by ${request.label}.`, emotions: ["curious"], confusion: [], continue: true, criteria: (request.json.parameters.properties.criteria?.items.properties.criterion.enum ?? []).map((criterion) => ({ criterion, score: 7, why: "As read." })) };
    case "editorial_idea_votes": {
      const ids = [...request.user.matchAll(/\[([^\]]+#\d+)\]/g)].map((match) => match[1]);
      return { votes: ids.map((id) => ({ id, vote: "for", why: "I want it." })) };
    }
    case "editorial_decision": {
      const ids = [...request.user.matchAll(/- \[([^\]]+#\d+)\]/g)].map((match) => match[1]);
      return { verdict: "revise", score: 6, summary: `Decision of round ${round}.`, decisions: ids.map((id, index) => ({ id, verdict: index === 0 ? "accept" : "reject", reason: index === 0 ? "Strong." : "Off tone." })), instructions: [`Instruction of round ${round}.`], preserve: ["The opening image"] };
    }
    default:
      throw new Error(`unexpected tool ${tool}`);
  }
}

async function start(store, request, extra = {}) {
  const created = await editorial.createEditorialRun({ store, now: () => NOW }, {
    preset: "synopsis",
    scope: { kind: "book", ref: "book:self", label: "The Synopsis" },
    objective: "A tighter middle.",
    rounds: { count: 2, mode: "exact" },
    participants: { provocateurs: ["devils-advocate", "cliche-hunter"], guardians: ["continuity-keeper", "weaver"], readers: ["standard-general", "standard-emotional"], auditors: [] },
    ...request,
  }, { createdBy: "author", ...extra });
  assert.deepEqual(created.problems, []);
  return created.state;
}

test("every participant is a call of its own, and the run proposes without touching the Synopsis (A35, A12)", async () => {
  const store = book();
  const outlineBefore = Object.fromEntries([...store.files].filter(([path]) => path.startsWith("outline/")));
  const created = await start(store, {});
  const { ai, calls } = fakeAi();
  const state = await editorial.driveEditorialRun({ store, ai, now: () => NOW }, created.config.runId);
  assert.equal(state.status, "completed_proposed");
  const labels = calls.map((request) => request.label);
  for (const label of ["editorial:provocateur:devils-advocate", "editorial:provocateur:cliche-hunter", "editorial:guardian:continuity-keeper", "editorial:guardian:weaver", "editorial:reader:standard-general", "editorial:reader:standard-emotional"]) {
    assert.equal(labels.filter((entry) => entry === label).length, 2, `${label} once per round`);
  }
  assert.equal(labels.filter((entry) => entry.startsWith("editorial:director:")).length, 2);
  assert.equal(labels.filter((entry) => entry === "editorial:synopsis:materialize").length, 2);
  const outlineAfter = Object.fromEntries([...store.files].filter(([path]) => path.startsWith("outline/")));
  assert.deepEqual(outlineAfter, outlineBefore, "a run never writes the active Synopsis");
  assert.ok(store.files.has(`editorial/runs/${created.config.runId}/cand-r2.json`));
  assert.equal(state.proposed, "cand-r2");
});

test("the next version integrates the Director's decisions: accepted marked to use, rejected marked not to use, what to preserve (A36)", async () => {
  const store = book();
  const created = await start(store, {});
  const { ai, calls } = fakeAi();
  await editorial.driveEditorialRun({ store, ai, now: () => NOW }, created.config.runId);
  const second = calls.find((request) => request.label === "editorial:synopsis:materialize" && /Round 2 of/.test(request.user));
  assert.match(second.user, /THE DIRECTOR'S DECISION OF ROUND 1/);
  assert.match(second.user, /Instruction of round 1\./);
  assert.match(second.user, /ACCEPTED: Idea of editorial:provocateur:devils-advocate/);
  assert.match(second.user, /REJECTED: /);
  assert.match(second.user, /What must be preserved:\n- The opening image/);
  assert.match(second.user, /THE VERSION TO START FROM \(cand-r1\)/);
});

test("a reader reads alone: no secret, no plan, no idea, no other judgement; the ideas are voted in a separate call (A37)", async () => {
  const store = book();
  const created = await start(store, { rounds: { count: 1, mode: "exact" }, participants: { provocateurs: ["devils-advocate"], guardians: [], readers: ["standard-general", "standard-emotional"], readerIdeaReview: true, auditors: [] } });
  const { ai, calls } = fakeAi();
  await editorial.driveEditorialRun({ store, ai, now: () => NOW }, created.config.runId);
  const readings = calls.filter((request) => request.label.startsWith("editorial:reader:"));
  assert.equal(readings.length, 2);
  for (const reading of readings) {
    const text = `${reading.system}\n${reading.user}`;
    assert.doesNotMatch(text, /TRUTH-XYZ/, "no secret");
    assert.doesNotMatch(text, /Idea of/, "no idea of the room");
    assert.doesNotMatch(text, /Read by/, "no other reader");
    assert.doesNotMatch(text, /CONSTITUTION|LOCKED DECISIONS|THE CANON/, "no plan of the author");
  }
  const director = calls.find((request) => request.label === "editorial:director:decide");
  assert.match(director.user, /TRUTH-XYZ|the-father/, "the Director knows the secrets");
  const votes = calls.filter((request) => request.label.startsWith("editorial:reader-ideas:"));
  assert.equal(votes.length, 2);
  assert.match(votes[0].user, /Idea of editorial:provocateur:devils-advocate/);
  assert.doesNotMatch(votes[0].user, /Read by/);
  assert.ok(calls.indexOf(votes[0]) > calls.indexOf(readings[1]), "the vote comes after the readings");
});

test("a run interrupted by a crash resumes where it stopped: no step that was committed is executed again (A40)", async () => {
  const store = book();
  const created = await start(store, {});
  let commits = 0;
  // The tab is closed at the third write after the start: nothing more is ever written by that drive.
  store.beforeCommit = () => {
    commits += 1;
    if (commits >= 3) throw new Error("the tab was closed");
  };
  const first = fakeAi();
  await assert.rejects(editorial.driveEditorialRun({ store, ai: first.ai, now: () => NOW, checkpointRetryDelayMs: 0 }, created.config.runId), /tab was closed/);
  store.beforeCommit = undefined;
  const committed = (await editorial.readEditorialRunFromStore(store, created.config.runId)).state.steps.map((step) => step.key);
  assert.ok(committed.length > 0);
  const second = fakeAi();
  const state = await editorial.driveEditorialRun({ store, ai: second.ai, now: () => NOW }, created.config.runId);
  assert.equal(state.status, "completed_proposed");
  const keysOf = (request) => request.label;
  // The materialization of round 1 was committed before the crash: the resumed driver never asks it again.
  assert.equal(second.calls.filter((request) => keysOf(request) === "editorial:synopsis:materialize" && /Round 1 of/.test(request.user)).length, 0);
  const keys = state.steps.map((step) => step.key);
  assert.equal(new Set(keys).size, keys.length, "every step recorded once");
});

test("a run cancelled while its calls are on their way keeps nothing of them (A40)", async () => {
  const store = book();
  const created = await start(store, { rounds: { count: 1, mode: "exact" } });
  let cancel = false;
  const { ai } = fakeAi({ before: (request) => { if (request.label === "editorial:synopsis:materialize") cancel = true; } });
  const state = await editorial.driveEditorialRun({ store, ai, now: () => NOW, stopRequested: () => (cancel ? "cancel" : undefined) }, created.config.runId);
  assert.equal(state.status, "cancelled");
  assert.equal(store.files.has(`editorial/runs/${created.config.runId}/cand-r1.json`), false, "the late reply is not written");
  assert.equal(state.candidates.some((candidate) => candidate.id === "cand-r1"), false);
});

test("costs are counted once per call; an unknown cost makes the total unknown, never zero (A41)", async () => {
  const known = book();
  const run = await start(known, { rounds: { count: 1, mode: "exact" }, participants: { provocateurs: [], guardians: [], readers: [], auditors: [] } });
  const counted = fakeAi();
  const state = await editorial.driveEditorialRun({ store: known, ai: counted.ai, now: () => NOW }, run.config.runId);
  assert.equal(state.usage.calls, counted.calls.length);
  assert.ok(Math.abs(state.usage.cost - 0.01 * counted.calls.length) < 1e-9);
  const unknown = book();
  const other = await start(unknown, { rounds: { count: 1, mode: "exact" }, participants: { provocateurs: [], guardians: [], readers: [], auditors: [] } });
  const unpriced = fakeAi({ cost: (request) => (request.label.startsWith("editorial:director") ? null : 0.01) });
  const after = await editorial.driveEditorialRun({ store: unknown, ai: unpriced.ai, now: () => NOW }, other.config.runId);
  assert.equal(after.usage.cost, null);
});

test("a reply that is not usable is asked again with the reason, within the retries, and every attempt is paid", async () => {
  const store = book();
  const run = await start(store, { rounds: { count: 1, mode: "exact" }, participants: { provocateurs: [], guardians: [], readers: [], auditors: [] }, limits: { maxRetries: 1 } });
  let first = true;
  const { ai, calls } = fakeAi({ answer: (request) => {
    if (request.json?.name === "editorial_version" && first) {
      first = false;
      return { unchanged: false, rationale: "x", version: { chapters: [] } };
    }
    return undefined;
  } });
  const state = await editorial.driveEditorialRun({ store, ai, now: () => NOW }, run.config.runId);
  const materialize = calls.filter((request) => request.label === "editorial:synopsis:materialize");
  assert.equal(materialize.length, 2);
  assert.match(materialize[1].user, /Your previous reply was rejected: The version was rejected: the Synopsis has no chapter/);
  assert.equal(state.steps.find((step) => step.phase === "materialize").attempts, 2);
  assert.equal(state.usage.calls, calls.length);
});

test("the Director's research goes through the host's Deep Research: reused when the archive answers, run otherwise, never invented (A58, A59, A60)", async () => {
  const store = book();
  const run = await start(store, { rounds: { count: 2, mode: "exact" }, research: { enabled: true, maxRequests: 2 }, participants: { provocateurs: [], guardians: [], readers: [], auditors: [], researcher: true } });
  const asked = [];
  const port = {
    find: async () => [],
    run: async (request) => {
      asked.push(request);
      return { status: "done", calls: 3, cost: 0.05, currency: "USD", report: { path: "research/2026-12-01-meals.md", title: "Meals in Judea", query: request.query, createdAt: NOW.toISOString(), markdown: "# Meals in Judea\n\nThe main meal was usually in the evening; practice varied.\n\n## Limits\n\nSources are sparse for rural families.\n", sources: [{ title: "A scholarly study", url: "https://example.org/study" }] } };
    },
  };
  const { ai, calls } = fakeAi({ answer: (request) => request.json?.name === "editorial_decision" && /Round 1 of/.test(request.user)
    ? { verdict: "revise", score: 6, summary: "Check the meals.", decisions: [], instructions: ["Fix the meal scene."], preserve: [], research: [{ query: "How were daily meals organised in Judea in the early first century?", questions: ["What time was the main meal?"], context: "Judea, late 1st century BC to early 1st century AD", reason: "Chapter 2 has a dinner.", depth: "medium" }] }
    : undefined });
  const state = await editorial.driveEditorialRun({ store, ai, research: port, now: () => NOW }, run.config.runId);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].origin.kind, "director");
  assert.equal(asked[0].origin.runId, run.config.runId);
  assert.doesNotMatch(JSON.stringify(asked[0]), /TRUTH-XYZ|glassmakers/, "the book's private text never goes to the provider");
  const request = state.research[0];
  assert.equal(request.status, "done");
  assert.equal(request.report, "research/2026-12-01-meals.md");
  const second = calls.find((entry) => entry.label === "editorial:synopsis:materialize" && /Round 2 of/.test(entry.user));
  assert.match(second.user, /RESEARCH «Meals in Judea»/);
  assert.match(second.user, /external_content/);
  assert.ok(state.usage.calls >= calls.length + 3, "the research calls count in the run");

  const unavailable = book();
  const other = await start(unavailable, { rounds: { count: 1, mode: "exact" }, research: { enabled: true, maxRequests: 1 }, participants: { provocateurs: [], guardians: [], readers: [], auditors: [], researcher: true } });
  const asks = fakeAi({ answer: (entry) => entry.json?.name === "editorial_decision" && entry.label === "editorial:director:decide" ? { verdict: "revise", score: 6, summary: "Check.", decisions: [], instructions: [], preserve: [], research: [{ query: "When was glass first blown in Judea?", reason: "A detail.", depth: "low" }] } : undefined });
  const stopped = await editorial.driveEditorialRun({ store: unavailable, ai: asks.ai, now: () => NOW }, other.config.runId);
  assert.equal(stopped.research[0].status, "unavailable");
  assert.equal(stopped.research[0].sources, undefined, "no source is invented");

  const reused = book();
  const third = await start(reused, { rounds: { count: 1, mode: "exact" }, research: { enabled: true, maxRequests: 1 }, participants: { provocateurs: [], guardians: [], readers: [], auditors: [], researcher: true } });
  let ran = 0;
  const archive = { find: async () => [{ path: "research/2026-11-01-glass.md", title: "Glass blowing in Judea", query: "When was glass first blown in Judea?", createdAt: "2026-11-01T00:00:00.000Z", depth: "medium", markdown: "# Glass\n\nGlass blowing appears in the 1st century BC.", sources: [{ title: "Museum", url: "https://example.org/m" }] }], run: async () => { ran += 1; return { status: "failed" }; } };
  const reusing = await editorial.driveEditorialRun({ store: reused, ai: asks.ai, research: archive, now: () => NOW }, third.config.runId);
  assert.equal(ran, 0);
  assert.equal(reusing.research[0].status, "reused");
  assert.equal(reusing.research[0].report, "research/2026-11-01-glass.md");
});

test("a configuration with problems is refused before anything is written", async () => {
  const store = book();
  const before = store.commits.length;
  const created = await editorial.createEditorialRun({ store, now: () => NOW }, { preset: "synopsis", scope: { kind: "chapter", ref: "chapter:1", label: "x" } }, { createdBy: "author" });
  assert.ok(created.problems.length > 0);
  assert.equal(store.commits.length, before);
});
