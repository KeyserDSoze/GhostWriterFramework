import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import * as editorial from "../dist/editorial/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// «No limit» for the model calls of an editorial run: `limits.maxCalls: null` is explicit, absent is the engine's 200, a number is that limit. A resolved
// configuration without `maxCalls` is a run without a call limit, and everything that read the number reads the lack of it.

const NOW = "2026-12-01T10:00:00.000Z";
const SCOPE = { kind: "book", ref: "book:self", label: "The book" };

function resolve(limits, { layers, ...extra } = {}) {
  return editorial.resolveEditorialConfig({
    request: { preset: "synopsis", scope: SCOPE, objective: "A tighter middle.", participants: { provocateurs: ["devils-advocate"], guardians: ["continuity-keeper"], readers: ["avid"], auditors: [] }, ...(limits === undefined ? {} : { limits }), ...extra },
    layers,
    runId: "run-test0000001",
    now: NOW,
    createdBy: "author",
  });
}

test("a null calls limit is an explicit «no limit»: no problem, and the configuration has no maxCalls", () => {
  const { config, problems, sources } = resolve({ maxCalls: null });
  assert.deepEqual(problems, []);
  assert.equal("maxCalls" in config.limits, false);
  assert.equal(config.limits.maxCalls, undefined);
  assert.equal(sources["limits.maxCalls"], "run");
  assert.equal(editorial.editorialCallsLimit(config.limits), undefined);
  // The other limits are as they were.
  assert.equal(config.limits.maxRetries, 1);
  assert.equal(config.limits.concurrency, 3);
});

test("a calls limit that is absent is the engine's 200, and a number is that limit", () => {
  const absent = resolve(undefined);
  assert.equal(absent.config.limits.maxCalls, 200);
  assert.equal(absent.sources["limits.maxCalls"], "engine");
  assert.equal(editorial.editorialCallsLimit(absent.config.limits), 200);
  const other = resolve({ concurrency: 2 });
  assert.equal(other.config.limits.maxCalls, 200, "a request that names other limits says nothing of the calls");
  for (const value of [1, 5000, 120]) {
    const { config, problems } = resolve({ maxCalls: value });
    assert.deepEqual(problems, []);
    assert.equal(config.limits.maxCalls, value);
  }
});

test("a calls limit out of range or not whole is still a problem, said in the same words", () => {
  for (const value of [0, 5001, 1.5, -3, Number.NaN, Number.POSITIVE_INFINITY, "200", false]) {
    const { problems } = resolve({ maxCalls: value });
    assert.deepEqual(problems, [`limits.maxCalls must be a whole number from 1 to ${editorial.EDITORIAL_MAX_CALLS}`], String(value));
  }
  assert.equal(editorial.EDITORIAL_MAX_CALLS, 5000);
});

test("the layers: a null of the run wins over the layers below it, and a null of a layer holds until the run says a number", () => {
  const below = { label: "book", limits: { maxCalls: 300 } };
  const noLimitBelow = { label: "account", limits: { maxCalls: null } };
  const run = resolve({ maxCalls: null }, { layers: [below] });
  assert.deepEqual(run.problems, []);
  assert.equal(run.config.limits.maxCalls, undefined);
  assert.equal(run.sources["limits.maxCalls"], "run");
  const layer = resolve(undefined, { layers: [noLimitBelow] });
  assert.deepEqual(layer.problems, []);
  assert.equal(layer.config.limits.maxCalls, undefined);
  assert.equal(layer.sources["limits.maxCalls"], "account");
  const number = resolve({ maxCalls: 80 }, { layers: [noLimitBelow] });
  assert.equal(number.config.limits.maxCalls, 80);
  const kept = resolve(undefined, { layers: [below] });
  assert.equal(kept.config.limits.maxCalls, 300);
});

test("the helper reads a number as a limit and anything else (absent, null, not a number) as none, so that a saved run is read softly", () => {
  assert.equal(editorial.editorialCallsLimit({ maxCalls: 150 }), 150);
  assert.equal(editorial.editorialCallsLimit({}), undefined);
  assert.equal(editorial.editorialCallsLimit({ maxCalls: null }), undefined);
  assert.equal(editorial.editorialCallsLimit({ maxCalls: "150" }), undefined);
  assert.equal(editorial.editorialCallsLimit({ maxCalls: Number.NaN }), undefined);
  assert.equal(editorial.editorialCallsLimit(undefined), undefined);
});

// ─── The planner ─────────────────────────────────────────────────────────────

const usage = { calls: 1_000, inputTokens: 100, cachedInputTokens: 0, outputTokens: 50, cost: 0.01, ms: 5 };

function outcome(step) {
  if (step.phase === "materialize" || step.phase === "final-materialize") {
    return { status: "done", usage, candidate: { id: `c${step.round}${step.phase === "final-materialize" ? "f" : ""}`, round: step.round, origin: step.phase === "final-materialize" ? "final" : "round", path: `p${step.round}`, hash: `h${step.round}`, unchanged: false } };
  }
  if (step.role === "provocateur" || step.role === "guardian" || step.role === "brainstormer") {
    return { status: "done", usage, ideas: [{ id: `${step.key}:i1`, by: { role: step.role, participant: step.participant, name: step.participant }, title: "An idea", idea: "Do it", why: "Because", impact: "Chapter 2", refs: [], kind: "idea", fingerprint: step.key }] };
  }
  if (step.role === "reader") return { status: "done", usage, judgement: { reader: step.participant, name: step.participant, kind: "reading", score: 7, reaction: "Fine.", notes: [] } };
  if (step.phase === "decide" || step.phase === "redecide" || step.phase === "final-validate") {
    return { status: "done", usage, decision: { round: step.round, phase: step.phase, verdict: "revise", score: 6, summary: "Decided.", decisions: [{ id: "x", verdict: "accept", reason: "good" }], instructions: ["Tighten chapter 2."], preserve: [], research: [], questions: [], blocking: [] } };
  }
  return { status: "done", usage };
}

function simulate(cfg) {
  let state = editorial.newEditorialRunState(cfg, NOW, { id: "base", round: 0, origin: "base", path: "outline", hash: "h0" });
  const executed = [];
  for (let guard = 0; guard < 500; guard += 1) {
    const plan = editorial.planEditorialSteps(state, {});
    for (const skip of plan.skips ?? []) state = editorial.recordStep(state, skip.step, { status: "skipped", reason: skip.reason }, NOW);
    if (plan.kind === "stop") return { state: editorial.stopRun(state, plan.status, plan.code, plan.message, NOW), executed };
    for (const step of plan.steps) {
      executed.push(step);
      state = editorial.recordStep(state, step, outcome(step), NOW);
    }
  }
  throw new Error("the run never stopped");
}

test("the planner never stops a run with no calls limit for its calls, however many it has made; with a limit the same run stops", () => {
  const request = { rounds: { count: 3, mode: "exact" } };
  const free = simulate(resolve({ maxCalls: null }, request).config);
  assert.equal(free.state.status, "completed_proposed", free.state.stop?.message);
  assert.equal(free.state.stop.code, "rounds");
  assert.equal(Math.max(...free.executed.map((step) => step.round)), 3, "every round was made");
  assert.ok(free.state.usage.calls > 5000, "far more calls than the largest limit a run can name");
  assert.equal(free.state.steps.some((step) => step.status === "skipped" && /budget|calls left/.test(step.reason ?? "")), false, "nothing is skipped for the calls");
  const limited = simulate(resolve({ maxCalls: 200 }, request).config);
  assert.equal(limited.state.status, "budget_exhausted");
});

test("the planner still stops a run with no calls limit for the other limits", () => {
  const cost = simulate(resolve({ maxCalls: null, maxCost: 0.03 }, { rounds: { count: 3, mode: "exact" } }).config);
  assert.equal(cost.state.status, "budget_exhausted");
  assert.match(cost.state.stop.message, /budget/);
  assert.doesNotMatch(cost.state.stop.message, /undefined|NaN/);
});

// ─── The estimate ────────────────────────────────────────────────────────────

test("the estimate of a run with no calls limit is never over the limit", () => {
  const request = { rounds: { count: 10, mode: "exact" }, participants: { provocateurs: ["devils-advocate", "cliche-hunter"], guardians: ["continuity-keeper", "weaver"], readers: ["avid", "casual"], auditors: [] } };
  const free = resolve({ maxCalls: null }, request).config;
  const estimate = editorial.estimateEditorialCalls(free);
  assert.ok(estimate.max > 50);
  assert.equal(estimate.overLimit, false);
  assert.equal(editorial.estimateEditorialCalls({ ...free, limits: { ...free.limits, maxCalls: 10 } }).overLimit, true);
  assert.equal(editorial.estimateEditorialCalls({ ...free, limits: { ...free.limits, maxCalls: estimate.max } }).overLimit, false);
  // The estimate of the money does not read the calls limit at all.
  assert.deepEqual(editorial.estimateEditorialCost(free, { models: {} }).calls, { min: estimate.min, max: estimate.max });
});

// ─── The research the Director asks ──────────────────────────────────────────

function stateOf(cfg, usageOf = {}) {
  const state = editorial.newEditorialRunState(cfg, NOW);
  return { ...state, usage: { ...state.usage, ...usageOf } };
}

test("the research budget of a run with no calls limit asks for no calls ceiling of its own: nothing is NaN or negative, and the money still follows its limit", () => {
  const request = { rounds: { count: 3, mode: "exact" }, research: { enabled: true, maxRequests: 2 }, participants: { researcher: true } };
  const free = stateOf(resolve({ maxCalls: null }, request).config, { calls: 900 });
  for (const round of [1, 2, 3]) {
    const budget = editorial.researchBudgetOf(free, round);
    assert.equal(budget.maxCalls, undefined, `round ${round}`);
    assert.equal(Object.values(budget).every((value) => value === undefined || (Number.isFinite(value) && value >= 0)), true);
    assert.equal(JSON.stringify(budget).includes("null"), false);
  }
  const withCost = stateOf(resolve({ maxCalls: null, maxCost: 2 }, request).config, { calls: 10, cost: 0.5 });
  assert.deepEqual(editorial.researchBudgetOf(withCost, 1), { maxCost: 1.5 });
  // With a limit the budget is what it was: the calls the run has left once the decisions that must follow are paid for.
  const limited = stateOf(resolve({ maxCalls: 50 }, request).config, { calls: 10 });
  const left = editorial.researchBudgetOf(limited, 3);
  assert.ok(Number.isInteger(left.maxCalls) && left.maxCalls > 0 && left.maxCalls < 40, String(left.maxCalls));
  assert.equal(editorial.researchBudgetOf(stateOf(resolve({ maxCalls: 50 }, request).config, { calls: 50 }), 1).maxCalls, 0);
});

// ─── A saved run is read softly ──────────────────────────────────────────────

test("a run saved with a number keeps its limit, and a saved configuration without maxCalls is a run with no calls limit", () => {
  const saved = (limits) => {
    const config = resolve({ maxCalls: 150 }).config;
    const state = editorial.newEditorialRunState({ ...config, limits }, NOW, { id: "base", round: 0, origin: "base", path: "outline", hash: "h0" });
    return editorial.readEditorialRun(editorial.serializeEditorialRun(state));
  };
  const withNumber = saved({ maxCalls: 150, maxRetries: 1, concurrency: 3 });
  assert.equal(withNumber.config.limits.maxCalls, 150);
  assert.equal(editorial.editorialCallsLimit(withNumber.config.limits), 150);
  const without = saved({ maxRetries: 1, concurrency: 3 });
  assert.equal(without.config.limits.maxCalls, undefined);
  assert.equal(editorial.editorialCallsLimit(without.config.limits), undefined);
  const plan = editorial.planEditorialSteps({ ...without, usage: { ...without.usage, calls: 10_000 } }, {});
  assert.equal(plan.kind, "steps", "a run saved without a calls limit is not stopped for its calls");
  const nulled = saved({ maxCalls: null, maxRetries: 1, concurrency: 3 });
  assert.equal(editorial.planEditorialSteps({ ...nulled, usage: { ...nulled.usage, calls: 10_000 } }, {}).kind, "steps", "a null written by hand reads as none too");
});

// ─── A driven run ────────────────────────────────────────────────────────────

const chapterFile = (slug, number) => `---\ntype: chapter\nid: chapter:${slug}\nnumber: ${number}\ntitle: Chapter ${number}\n---\n\n# Chapter ${number}\n`;

function book() {
  return new MemoryBookStore({ ...seedBookFiles({ chapters: 2 }), "chapters/001-one/chapter.md": chapterFile("001-one", 1) });
}

async function drive(limits) {
  const store = book();
  const ai = createFakeAutopilotAi();
  const created = await engine.createEditorialRun({ store, now: () => new Date(NOW) }, { preset: "synopsis", scope: { kind: "book", ref: "book:self", label: "The Synopsis" }, rounds: { count: 2, mode: "exact" }, participants: { provocateurs: ["devils-advocate"], guardians: [], readers: [], auditors: [] }, limits }, { createdBy: "author" });
  assert.deepEqual(created.problems, []);
  const state = await engine.driveEditorialRun({ store, ai: (request) => ai.complete(request), now: () => new Date(NOW) }, created.state.config.runId);
  return { state, ai, store, runId: created.state.config.runId };
}

test("a run driven with no calls limit completes, says so to the Director, and is saved without a calls limit", async () => {
  const { state, ai, store, runId } = await drive({ maxCalls: null });
  assert.ok(["approved", "completed_proposed"].includes(state.status), `${state.status}: ${state.stop?.message}`);
  assert.equal(state.config.limits.maxCalls, undefined);
  const saved = JSON.parse(store.files.get(`editorial/runs/${runId}/run.json`));
  assert.equal("maxCalls" in saved.config.limits, false);
  const decisions = ai.calls.filter((request) => request.label === "editorial:director:decide");
  assert.ok(decisions.length >= 2);
  for (const request of decisions) {
    assert.match(request.user, /Calls of the run: \d+ \(no limit\)\./);
    assert.doesNotMatch(request.user, /Calls of the run: [^\n]*(undefined|NaN|null)/);
  }
});

test("a run driven with a limit still tells the Director how many calls it has", async () => {
  const { state, ai } = await drive({ maxCalls: 500 });
  assert.ok(["approved", "completed_proposed"].includes(state.status), `${state.status}: ${state.stop?.message}`);
  assert.equal(state.config.limits.maxCalls, 500);
  const request = ai.calls.find((entry) => entry.label === "editorial:director:decide");
  assert.match(request.user, /Calls of the run: \d+ of 500\./);
});

// ─── The research of a run with no calls limit ───────────────────────────────

test("a research asked in a run with no calls limit goes with no calls ceiling of the run's, and the run completes", async () => {
  const { fakeNetwork, scriptedAi, wikipedia } = await import("./research-fakes.mjs");
  const historian = engine.builtinResearchers("en").find((entry) => entry.id === "researcher:historian");
  const store = new MemoryBookStore({ ...seedBookFiles({ chapters: 2 }), "researchers/historian.md": engine.serializeResearcher({ ...historian, enabled: true }) });
  const network = fakeNetwork({ "en.wikipedia.org": wikipedia("Meals_in_Judea", "In Roman-era Judea the main meal was usually eaten in the evening.") }, { environment: "test", pageFetch: false });
  const scripted = scriptedAi({ synthesize: () => ({ text: "# Meals in Judea\n\nThe main meal was usually in the evening [1].\n\n## Sources\n\n- https://en.wikipedia.org/wiki/Meals_in_Judea\n\n## Limits\n\nOne encyclopedia.\n" }) });
  const researchAi = { calls: scripted.calls, complete: async (request) => ({ ...(await scripted.complete(request)), currency: "USD" }) };
  const port = engine.createResearchPort({
    researchers: (language) => engine.loadBookResearchers(store, language),
    host: () => ({ environment: "test", network: true, pageFetch: false, internal: true, noWebAi: true, keys: {} }),
    ports: () => ({ ai: researchAi, noWebAi: researchAi, network: network.network, internal: engine.bookInternalSources(store), archive: engine.bookStoreResearchArchive(store), now: () => new Date(NOW) }),
  });
  const asked = [];
  const spy = { ...port, run: async (request, options) => { asked.push(request); return port.run(request, options); } };
  const created = await engine.createEditorialRun({ store, now: () => new Date(NOW) }, {
    preset: "synopsis",
    scope: { kind: "book", ref: "book:self", label: "The Synopsis" },
    rounds: { count: 1, mode: "exact" },
    research: { enabled: true, maxRequests: 2, depth: "medium" },
    participants: { provocateurs: [], guardians: [], readers: [], auditors: [], researcher: true },
    limits: { maxCalls: null },
  }, { createdBy: "author" });
  assert.deepEqual(created.problems, []);
  const request = { researcher: "researcher:historian", mode: "deep", query: "Daily meals in Judea in the early first century", questions: [], reason: "Chapter 2 has a dinner.", period: "early first century AD", place: "rural Judea", constraints: [], intents: ["encyclopedia"], output: "Meal times.", depth: "low" };
  const ai = createFakeAutopilotAi({ editorialDecision: (call) => (call.label === "editorial:director:decide" && /Round 1 of/.test(call.user) ? { verdict: "revise", score: 6, summary: "Facts.", decisions: [], instructions: ["Fix the dinner."], preserve: [], research: [request] } : { verdict: "approve", score: 9, summary: "Approved.", decisions: [], instructions: [], preserve: [] }) });
  const state = await engine.driveEditorialRun({ store, ai: (call) => ai.complete(call), research: spy, now: () => new Date(NOW) }, created.state.config.runId);
  assert.equal(state.research.filter((entry) => entry.status === "done").length, 1, JSON.stringify(state.research));
  assert.equal(asked.length, 1);
  assert.equal(asked[0].budget?.maxCalls, undefined, "the run's calls give the research no ceiling: the researcher's own limit holds");
  assert.ok(["approved", "completed_proposed"].includes(state.status), `${state.status}: ${state.stop?.message}`);
});
