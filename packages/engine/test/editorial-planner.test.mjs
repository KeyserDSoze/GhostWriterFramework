import test from "node:test";
import assert from "node:assert/strict";
import * as editorial from "../dist/editorial/index.js";

const NOW = "2026-12-01T10:00:00.000Z";

function config(overrides = {}) {
  const { config, problems } = editorial.resolveEditorialConfig({
    request: {
      preset: "synopsis",
      scope: { kind: "book", ref: "book:self", label: "The book" },
      objective: "A tighter middle.",
      ...overrides,
      participants: { provocateurs: ["devils-advocate", "cliche-hunter"], guardians: ["continuity-keeper", "weaver"], readers: ["avid", "casual"], auditors: [], ...(overrides.participants ?? {}) },
    },
    runId: "run-test0000001",
    now: NOW,
    createdBy: "author",
  });
  assert.deepEqual(problems, []);
  return config;
}

/**
 * Drives the planner with scripted outcomes, as the real driver does with the model: every planned step is "executed" by `answer`, recorded,
 * and the planner is asked again, until it stops. Returns the final state and every step in order.
 */
function simulate(cfg, answer, context = {}) {
  let state = editorial.newEditorialRunState(cfg, NOW, { id: "base", round: 0, origin: "base", path: "outline", hash: "h0" });
  const executed = [];
  for (let guard = 0; guard < 500; guard += 1) {
    const plan = editorial.planEditorialSteps(state, typeof context === "function" ? context(state) : context);
    for (const skip of plan.skips ?? []) {
      state = editorial.recordStep(state, skip.step, { status: "skipped", reason: skip.reason }, NOW);
    }
    if (plan.kind === "stop") return { state: editorial.stopRun(state, plan.status, plan.code, plan.message, NOW), executed };
    assert.ok(plan.steps.length > 0 || (plan.skips ?? []).length > 0, "a plan moves the run: steps to run or steps to skip");
    for (const step of plan.steps) {
      executed.push(step);
      state = editorial.recordStep(state, step, answer(step, state), NOW);
    }
  }
  throw new Error("the run never stopped");
}

const usage = { calls: 1, inputTokens: 100, cachedInputTokens: 0, outputTokens: 50, cost: 0.01, ms: 5 };

function outcome(step, { approveAt = Infinity, score = 6, unchanged = false, accept = true, verdict } = {}) {
  if (step.phase === "materialize" || step.phase === "final-materialize") {
    return { status: "done", usage, candidate: { id: `c${step.round}${step.phase === "final-materialize" ? "f" : ""}`, round: step.round, origin: step.phase === "final-materialize" ? "final" : "round", path: `p${step.round}`, hash: `h${step.round}`, unchanged } };
  }
  if (step.role === "provocateur" || step.role === "guardian" || step.role === "brainstormer") {
    return { status: "done", usage, ideas: [{ id: `${step.key}:i1`, by: { role: step.role, participant: step.participant, name: step.participant }, title: "An idea", idea: "Do it", why: "Because", impact: "Chapter 2", refs: [], kind: "idea", fingerprint: step.key }] };
  }
  if (step.role === "reader") return { status: "done", usage, judgement: { reader: step.participant, name: step.participant, kind: "reading", score: 7, reaction: "Fine.", notes: [] } };
  if (step.phase === "decide" || step.phase === "redecide" || step.phase === "final-validate") {
    const approve = step.round >= approveAt || step.phase === "final-validate";
    const round = step.round;
    return {
      status: "done",
      usage,
      decision: {
        round,
        phase: step.phase,
        verdict: verdict ?? (approve ? "approve" : "revise"),
        score: approve ? 9 : score,
        summary: "Decided.",
        decisions: accept ? [{ id: "x", verdict: "accept", reason: "good" }] : [],
        instructions: approve ? [] : ["Tighten chapter 2."],
        preserve: [],
        research: [],
        questions: [],
        blocking: [],
      },
    };
  }
  return { status: "done", usage };
}

test("exact mode runs exactly N rounds, even when the Director approves early, and never a round N+1 (A33)", () => {
  const cfg = config({ rounds: { count: 3, mode: "exact" } });
  const { state, executed } = simulate(cfg, (step) => outcome(step, { approveAt: 1 }));
  assert.equal(Math.max(...executed.map((step) => step.round)), 3);
  assert.equal(executed.filter((step) => step.phase === "decide").length, 3);
  assert.equal(executed.filter((step) => step.phase === "materialize").length, 3);
  assert.equal(state.status, "approved");
});

test("up-to mode stops at the first approval that reaches the target (A33)", () => {
  const cfg = config({ rounds: { count: 4, mode: "up-to" }, targets: { score: 8 } });
  const { state, executed } = simulate(cfg, (step) => outcome(step, { approveAt: 2 }));
  assert.equal(Math.max(...executed.map((step) => step.round)), 2);
  assert.equal(state.status, "approved");
  assert.equal(state.stop.code, "approved");
});

test("an approval under the target is not an approval: the run goes on", () => {
  const cfg = config({ rounds: { count: 2, mode: "up-to" }, targets: { score: 9.5 } });
  const { state, executed } = simulate(cfg, (step) => outcome(step, { approveAt: 1 }));
  assert.equal(Math.max(...executed.map((step) => step.round)), 2);
  assert.notEqual(state.stop.code, "approved");
});

test("the forced final decision materializes and validates inside the last round: no round N+1 (A34)", () => {
  const cfg = config({ rounds: { count: 2, mode: "up-to", forceFinalDecision: true } });
  const { state, executed } = simulate(cfg, (step) => outcome(step));
  assert.equal(Math.max(...executed.map((step) => step.round)), 2);
  const last = executed.filter((step) => step.round === 2).map((step) => step.phase);
  assert.deepEqual([...new Set(last)], ["materialize", "review", "decide", "final-materialize", "final-validate"]);
  assert.equal(executed.filter((step) => step.role === "director").length, 3);
  assert.equal(state.status, "approved");
  assert.equal(state.proposed, "c2f");
});

test("a forced final decision that cannot be materialized ends the run incomplete with the last valid candidate (A34)", () => {
  const cfg = config({ rounds: { count: 1, mode: "exact", forceFinalDecision: true }, limits: { maxRetries: 0 } });
  const { state } = simulate(cfg, (step) => (step.phase === "final-materialize" ? { status: "failed", reason: "The reply was rejected." } : outcome(step)));
  assert.equal(state.status, "incomplete");
  assert.equal(state.proposed, "c1");
});

test("an approved last round needs no final materialization: the final phases are skipped with their reason", () => {
  const cfg = config({ rounds: { count: 1, mode: "exact", forceFinalDecision: true } });
  const { state, executed } = simulate(cfg, (step) => outcome(step, { approveAt: 1 }));
  assert.equal(executed.some((step) => step.phase === "final-materialize"), false);
  const skipped = state.steps.find((step) => step.phase === "final-materialize");
  assert.equal(skipped.status, "skipped");
  assert.match(skipped.reason, /approved/);
});

test("every selected participant is a separate step; with no optional participant a round is the version and the decision (A35, A42)", () => {
  const full = simulate(config({ rounds: { count: 1, mode: "exact" } }), (step) => outcome(step)).executed;
  assert.deepEqual(full.filter((step) => step.role === "provocateur").map((step) => step.participant).sort(), ["cliche-hunter", "devils-advocate"]);
  assert.deepEqual(full.filter((step) => step.role === "reader").map((step) => step.participant).sort(), ["avid", "casual"]);
  assert.deepEqual(full.filter((step) => step.role === "guardian").map((step) => step.participant).sort(), ["continuity-keeper", "weaver"]);
  assert.equal(full.filter((step) => step.role === "sentinel" || step.role === "weaver").length, 0, "no old role is planned");
  const bare = simulate(config({ rounds: { count: 2, mode: "exact" }, participants: { provocateurs: [], guardians: [], readers: [], auditors: [] } }), (step) => outcome(step)).executed;
  assert.deepEqual(bare.map((step) => `${step.round}:${step.phase}`), ["1:materialize", "1:decide", "2:materialize", "2:decide"]);
});

test("a participant that cannot be called is skipped with a visible reason, never called; a Guardian is never skipped because an auditor is selected (A42, B37)", () => {
  const cfg = config({ rounds: { count: 1, mode: "exact" }, participants: { auditors: ["auditor:plot-keeper"], guardians: ["ledger-keeper", "continuity-keeper"] } });
  const { state, executed } = simulate(cfg, (step) => outcome(step), {
    unavailable: new Map([["provocateur:cliche-hunter", "The Cliché Hunter is turned off."], ["guardian:continuity-keeper", "The Continuity Guardian does not take part in the design workflow."]]),
  });
  assert.equal(executed.some((step) => step.participant === "cliche-hunter"), false);
  assert.equal(executed.some((step) => step.participant === "continuity-keeper"), false);
  assert.ok(executed.some((step) => step.role === "guardian" && step.participant === "ledger-keeper"), "the Ledger keeper is called although the Plot keeper auditor shares its theme");
  assert.ok(executed.some((step) => step.participant === "auditor:plot-keeper"));
  const reasons = Object.fromEntries(state.steps.filter((step) => step.status === "skipped").map((step) => [step.participant, step.reason]));
  assert.match(reasons["cliche-hunter"], /turned off/);
  assert.match(reasons["continuity-keeper"], /workflow/);
});

test("with the dialogue the Guardians answer the Provocateurs: a counter phase after the review, never before (§5.1, §6.3)", () => {
  const cfg = config({ rounds: { count: 2, mode: "exact" }, participants: { guardians: ["authors-advocate"], guardianDialogue: true } });
  const { executed } = simulate(cfg, (step) => outcome(step));
  for (const round of [1, 2]) {
    const steps = executed.filter((step) => step.round === round);
    const lastProvocateur = Math.max(...steps.map((step, index) => (step.role === "provocateur" ? index : -1)));
    const guardian = steps.findIndex((step) => step.role === "guardian");
    assert.ok(guardian > lastProvocateur, `round ${round}: the Guardian comes after every Provocateur`);
    assert.equal(steps[guardian].phase, "counter");
    assert.equal(steps[guardian].key, `r${round}:counter:guardian:authors-advocate`);
    assert.ok(guardian < steps.findIndex((step) => step.phase === "decide"));
  }
  const without = simulate(config({ rounds: { count: 1, mode: "exact" }, participants: { guardians: ["authors-advocate"] } }), (step) => outcome(step)).executed;
  assert.equal(without.find((step) => step.role === "guardian").phase, "review", "without the dialogue the Guardians review beside the others");
});

test("in a writing run the Brainstormer proposes improvements: a call of its own in every round (A35, §7.2)", () => {
  const cfg = editorial.resolveEditorialConfig({ request: { preset: "chapter-writing", scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1" }, rounds: { count: 2, mode: "exact" }, participants: { provocateurs: [], guardians: [], readers: [], auditors: [] } }, runId: "run-test0000002", now: NOW, createdBy: "author" }).config;
  assert.equal(cfg.participants.brainstormer, "brainstormer:main", "the Brainstormer is a participant of a writing run by default");
  const { executed } = simulate(cfg, (step) => outcome(step));
  const brainstormer = executed.filter((step) => step.role === "brainstormer");
  assert.deepEqual(brainstormer.map((step) => `${step.round}:${step.phase}`), ["1:review", "2:review"]);
  const design = simulate(config({ rounds: { count: 1, mode: "exact" } }), (step) => outcome(step)).executed;
  assert.deepEqual(design.filter((step) => step.role === "brainstormer").map((step) => step.phase), ["materialize"], "in a design run the Brainstormer makes the version, it is not asked twice");
});

test("readers read only in the rounds the configuration gives them", () => {
  const cfg = config({ rounds: { count: 3, mode: "exact", readerRounds: 1 } });
  const { executed } = simulate(cfg, (step) => outcome(step));
  assert.deepEqual([...new Set(executed.filter((step) => step.role === "reader").map((step) => step.round))], [1]);
});

test("the readers' review of the ideas is a separate step after the ideas exist", () => {
  const cfg = config({ rounds: { count: 1, mode: "exact" }, participants: { readerIdeaReview: true } });
  const { executed } = simulate(cfg, (step) => outcome(step));
  const phases = executed.map((step) => step.phase);
  assert.ok(phases.indexOf("reader-ideas") > phases.lastIndexOf("review"));
  assert.ok(phases.indexOf("reader-ideas") < phases.indexOf("decide"));
  assert.equal(executed.filter((step) => step.phase === "reader-ideas").length, 2);
});

test("up-to mode stops when the work converged: the version did not change and nothing new was accepted", () => {
  const cfg = config({ rounds: { count: 5, mode: "up-to" } });
  const { state, executed } = simulate(cfg, (step) => outcome(step, { unchanged: step.round >= 2, accept: step.round < 2 }));
  assert.equal(Math.max(...executed.map((step) => step.round)), 2);
  assert.equal(state.stop.code, "converged");
  assert.equal(state.status, "completed_proposed");
});

test("the budget of calls is never exceeded: optional reviewers are skipped for it first, and the run stops when the decision cannot be paid (A41)", () => {
  const cfg = config({ rounds: { count: 3, mode: "exact" }, limits: { maxCalls: 10 } });
  const { state, executed } = simulate(cfg, (step) => outcome(step));
  assert.ok(executed.length <= 10, `${executed.length} calls`);
  assert.ok(state.steps.some((step) => step.status === "skipped" && /budget/.test(step.reason)));
  assert.equal(state.status, "budget_exhausted");
  assert.ok(state.proposed);
});

test("a blocked decision stops the run for the author, whatever the mode", () => {
  const cfg = config({ rounds: { count: 3, mode: "exact" } });
  const { state } = simulate(cfg, (step) => outcome(step, { verdict: step.phase === "decide" ? "blocked" : undefined }));
  assert.equal(state.status, "needs_human");
});

test("a cancelled run stops at once and a paused one keeps its state", () => {
  const cfg = config({ rounds: { count: 3, mode: "exact" } });
  assert.equal(simulate(cfg, (step) => outcome(step), (state) => (state.steps.length >= 2 ? { stopRequested: "cancel" } : {})).state.status, "cancelled");
  assert.equal(simulate(cfg, (step) => outcome(step), (state) => (state.steps.length >= 2 ? { stopRequested: "pause" } : {})).state.status, "paused");
});

test("evaluation mode makes no version: the reviewers judge the base and the Director decides once", () => {
  const cfg = config({ preset: "book-review", mode: "evaluate", rounds: { count: 1, mode: "exact" } });
  const { executed, state } = simulate(cfg, (step) => outcome(step));
  assert.equal(executed.some((step) => step.phase === "materialize"), false);
  assert.equal(executed.filter((step) => step.phase === "decide").length, 1);
  assert.equal(state.candidates.length, 1);
});

test("the configuration refuses what is out of range instead of clamping it, and keeps the layer of every value", () => {
  const { problems } = editorial.resolveEditorialConfig({
    request: { preset: "synopsis", scope: { kind: "book", ref: "book:self", label: "Book" }, rounds: { count: 0 }, limits: { maxCalls: 0, concurrency: 99 }, targets: { score: 11 }, participants: { provocateurs: ["../x"], director: "director:evil/../x" } },
    runId: "r",
    now: NOW,
    createdBy: "author",
  });
  assert.ok(problems.some((problem) => /rounds.count/.test(problem)));
  assert.ok(problems.some((problem) => /maxCalls/.test(problem)));
  assert.ok(problems.some((problem) => /concurrency/.test(problem)));
  assert.ok(problems.some((problem) => /targets.score/.test(problem)));
  assert.ok(problems.some((problem) => /invalid id/.test(problem)));
  assert.ok(problems.some((problem) => /Director profile/.test(problem)));
  const layered = editorial.resolveEditorialConfig({
    request: { preset: "synopsis", scope: { kind: "book", ref: "book:self", label: "Book" } },
    layers: [{ label: "account", rounds: { count: 4 } }, { label: "book", targets: { score: 7 } }],
    runId: "r",
    now: NOW,
    createdBy: "author",
  });
  assert.equal(layered.config.rounds.count, 4);
  assert.equal(layered.sources["rounds.count"], "account");
  assert.equal(layered.sources["targets.score"], "book");
  // The calls are 200 unless the request or a layer says otherwise; `null` is no limit and is no problem (editorial-no-call-limit.test.mjs).
  assert.equal(layered.config.limits.maxCalls, 200);
  assert.equal(layered.sources["limits.maxCalls"], "engine");
  const unlimited = editorial.resolveEditorialConfig({ request: { preset: "synopsis", scope: { kind: "book", ref: "book:self", label: "Book" }, limits: { maxCalls: null } }, runId: "r", now: NOW, createdBy: "author" });
  assert.deepEqual(unlimited.problems, []);
  assert.equal("maxCalls" in unlimited.config.limits, false);
});

test("the estimate of a run is an interval: the fewest calls of an up-to run that stops at once, the most of every round, sub-phase, retry and research", () => {
  const cfg = config({ rounds: { count: 3, mode: "up-to", forceFinalDecision: true }, limits: { maxRetries: 0, maxCalls: 30 }, research: { enabled: true, maxRequests: 1 }, participants: { researcher: true } });
  const estimate = editorial.estimateEditorialCalls(cfg, { researchCallsEach: 3 });
  // A round: the version, 2 Provocateurs, 2 Guardians (the Continuity Guardian and the Plot weaver), 2 readers and the Director = 8 calls.
  assert.equal(estimate.min, 8);
  assert.equal(estimate.max, 3 * 8 + 2 + 4);
  assert.equal(estimate.overLimit, false);
  assert.equal(editorial.estimateEditorialCalls({ ...cfg, limits: { ...cfg.limits, maxCalls: 10 } }).overLimit, true);
  // The planner never goes past the estimate.
  const { executed } = simulate(cfg, (step) => outcome(step));
  assert.ok(executed.length <= estimate.max);
});
