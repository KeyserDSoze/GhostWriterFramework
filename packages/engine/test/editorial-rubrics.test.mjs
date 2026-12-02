import test from "node:test";
import assert from "node:assert/strict";
import * as editorial from "../dist/editorial/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// Mandate 2 §3.1, §5.1, §7.2 (B14 for every level, A63): the simulated readers of a Design run (a plan) and of a Writing run (prose) score the rubric of
// their level criterion by criterion, each with a reason — as the readers of a Script score the Scripting's — and the run's `targets.criteria` are honoured:
// the Director's approval counts only when every target is reached (the readers' average of the round's version, else the Director's own score), the Director
// reads the scores and the targets, the next version is told what is below target, and a run that ends short of them says so.

const NOW = new Date("2026-12-02T10:00:00.000Z");
const ISO = NOW.toISOString();

function book() {
  return new MemoryBookStore({
    ...seedBookFiles({ chapters: 2 }),
    "chapters/001-one/chapter.md": "---\ntype: chapter\nid: chapter:001-one\nnumber: 1\ntitle: One\n---\n\n# One\n",
    "chapters/001-one/001-a.md": "---\ntype: paragraph\nid: paragraph:001-one:001-a\nchapter: chapter:001-one\nnumber: 1\ntitle: A\n---\n\nMira came back to the harbour. The tide came in.\n",
  });
}

async function run(store, ai, request) {
  const created = await editorial.createEditorialRun({ store, now: () => NOW }, {
    mode: "refine",
    scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1" },
    ...request,
    participants: { provocateurs: [], guardians: [], readers: ["standard-general", "standard-emotional"], auditors: [], ...(request.participants ?? {}) },
  }, { createdBy: "author" });
  assert.deepEqual(created.problems, []);
  return editorial.driveEditorialRun({ store, ai: (call) => ai.complete(call), now: () => NOW }, created.state.config.runId);
}

const readingsOf = (state, round = 1) => state.rounds.find((entry) => entry.round === round).judgements.filter((entry) => entry.kind === "reading");

test("a Design run: each reader scores the design rubric criterion by criterion, with a reason; the Director reads the scores and the rubric", async () => {
  const ai = createFakeAutopilotAi();
  const state = await run(book(), ai, { preset: "chapter-design", rounds: { count: 1, mode: "exact" } });
  const reading = ai.calls.find((call) => call.label.startsWith("editorial:reader:"));
  assert.equal(reading.json.name, "editorial_reading");
  assert.deepEqual(reading.json.parameters.properties.criteria.items.properties.criterion.enum, [...editorial.DESIGN_READING_CRITERIA]);
  assert.deepEqual(reading.json.parameters.required, ["score", "reaction", "criteria"]);
  assert.match(reading.system, /You are reading the PLAN of a part of the book/);
  assert.match(reading.system, /stakes \(the stakes and the conflict/);
  const readings = readingsOf(state);
  assert.equal(readings.length, 2);
  for (const judgement of readings) {
    assert.deepEqual(judgement.criteria.map((entry) => entry.criterion), [...editorial.DESIGN_READING_CRITERIA]);
    assert.ok(judgement.criteria.every((entry) => typeof entry.score === "number" && entry.note), "every criterion with its score and its reason");
  }
  const decide = ai.calls.find((call) => call.label === "editorial:director:decide");
  assert.match(decide.user, /THE RUBRIC OF THIS LEVEL/);
  assert.match(decide.user, /constitution \(the fit with the author's Constitution/, "the Director scores what no reader sees");
  assert.match(decide.user, /THE READERS' AVERAGES ON THE RUBRIC \(this round's version\): interest 6 \(2 readers\)/);
  assert.match(decide.user, /interest 6 \(As I read it\.\)/, "each reader's scores reach the Director with their reasons");
});

test("a Writing run: the readers score the prose rubric (voice, clarity, rhythm, dialogue, show-don't-tell, emotion, consistency…)", async () => {
  const ai = createFakeAutopilotAi();
  const state = await run(book(), ai, { preset: "chapter-writing", rounds: { count: 1, mode: "exact" }, participants: { brainstormer: "" } });
  const reading = ai.calls.find((call) => call.label.startsWith("editorial:reader:"));
  assert.deepEqual(reading.json.parameters.properties.criteria.items.properties.criterion.enum, [...editorial.PROSE_READING_CRITERIA]);
  assert.match(reading.system, /You are reading the prose of the book/);
  for (const judgement of readingsOf(state)) assert.deepEqual(judgement.criteria.map((entry) => entry.criterion), ["engagement", "voice", "clarity", "rhythm", "dialogue", "show_dont_tell", "emotion", "consistency"]);
  assert.equal(editorial.editorialRubricOf("prose").level, "writing");
  assert.equal(editorial.editorialRubricOf("synopsis").level, "design");
  assert.equal(editorial.editorialRubricOf("script").level, "scripting");
  assert.equal(editorial.editorialRubricOf("review-plan"), null, "a review of summaries keeps the plain reading");
});

test("a reading that leaves out a criterion is asked again with the reason; one the reader could not judge is kept with no score", () => {
  const rubric = editorial.editorialRubricOf("chapter-design");
  const all = (score) => editorial.DESIGN_READING_CRITERIA.map((criterion) => ({ criterion, score, why: "Because." }));
  assert.throws(() => editorial.readRubricReadingReply({ score: 7, reaction: "Fine.", criteria: all(7).slice(1) }, { slug: "r", name: "R" }, rubric), /give every criterion of the rubric.*missing: interest/);
  assert.throws(() => editorial.readRubricReadingReply({ score: 7, criteria: all(7) }, { slug: "r", name: "R" }, rubric), /the reaction is missing/);
  const judgement = editorial.readRubricReadingReply({ score: 7, reaction: "Fine.", criteria: [{ criterion: "Character arcs", score: 7, why: "They change." }, ...all(8).filter((entry) => entry.criterion !== "character_arcs").map((entry) => (entry.criterion === "promises" ? { ...entry, score: "n/a" } : entry)), { criterion: "polish", score: 2 }] }, { slug: "r", name: "R" }, rubric);
  assert.deepEqual(judgement.criteria.map((entry) => entry.criterion), [...editorial.DESIGN_READING_CRITERIA], "in the rubric's order; a criterion it does not have left out");
  assert.equal(judgement.criteria.find((entry) => entry.criterion === "character_arcs").score, 7, "a criterion named in words is read as its key");
  assert.equal(judgement.criteria.find((entry) => entry.criterion === "promises").score, null, "never an invented score");
});

test("the targets of the criteria: keys normalized, bad ones refused; the Director's scores of the rubric kept with its decision", () => {
  const resolve = (criteria) => editorial.resolveEditorialConfig({ request: { preset: "chapter-writing", scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "C" }, targets: { score: 8, criteria } }, runId: "run-test0000001", now: ISO, createdBy: "author" });
  const fine = resolve({ "Show don't tell": 7, Voice: 8 });
  assert.deepEqual(fine.problems, []);
  assert.deepEqual(fine.config.targets, { score: 8, criteria: { show_dont_tell: 7, voice: 8 } });
  assert.deepEqual(resolve({ voice: 11, "!!": 5 }).problems, ["the target of voice must be from 1 to 10", "targets.criteria has an invalid criterion «!!»"]);
  assert.deepEqual(resolve({ voice: 7, VOICE: 8 }).problems, ["targets.criteria names voice twice"]);
  const read = editorial.readDecisionReply({ verdict: "approve", score: 9, summary: "Good.", decisions: [], instructions: [], preserve: [], criteria: [{ criterion: "Show don't tell", score: 6, evidence: "It explains the grief." }, { criterion: "constitution", score: 9 }] }, { round: 1, phase: "decide", ids: new Set(), candidates: new Set(["base"]) });
  assert.deepEqual(read.decision.criteria, [{ criterion: "show_dont_tell", score: 6, evidence: "It explains the grief." }, { criterion: "constitution", score: 9 }]);
});

/** A planner run with scripted outcomes (as the planner tests drive it): the readers' scores of `coherence` and the Director's decisions by round. */
function simulate(config, { coherence, director = {} }) {
  let state = editorial.newEditorialRunState(config, ISO, { id: "base", round: 0, origin: "base", path: "base", hash: "h0" });
  const usage = { calls: 1, inputTokens: 1, cachedInputTokens: 0, outputTokens: 1, cost: 0, ms: 1 };
  for (let guard = 0; guard < 200; guard += 1) {
    const plan = editorial.planEditorialSteps(state);
    for (const skip of plan.skips ?? []) state = editorial.recordStep(state, skip.step, { status: "skipped", reason: skip.reason }, ISO);
    if (plan.kind === "stop") return { state: editorial.stopRun(state, plan.status, plan.code, plan.message, ISO), plan };
    for (const step of plan.steps) {
      let outcome = { status: "done", usage };
      if (step.phase === "materialize") outcome = { ...outcome, candidate: { id: `c${step.round}`, round: step.round, origin: "round", path: `p${step.round}`, hash: `h${step.round}` } };
      else if (step.role === "reader") outcome = { ...outcome, judgement: { reader: step.participant, name: step.participant, kind: "reading", score: 8, reaction: "Fine.", notes: [], criteria: [{ criterion: "coherence", score: coherence(step.round), note: "As read." }, { criterion: "interest", score: 8 }] } };
      else if (step.role === "director") outcome = { ...outcome, decision: { round: step.round, phase: step.phase, verdict: "approve", score: 9, summary: "Approved.", decisions: [], instructions: [], preserve: [], research: [], questions: [], blocking: [], ...(director[step.round] ? { criteria: director[step.round] } : {}) } };
      state = editorial.recordStep(state, step, outcome, ISO);
    }
  }
  throw new Error("the run never stopped");
}

function designConfig(criteria, rounds = 3) {
  const { config, problems } = editorial.resolveEditorialConfig({ request: { preset: "synopsis", scope: { kind: "book", ref: "book:self", label: "The book" }, rounds: { count: rounds, mode: "up-to" }, targets: { score: 8, criteria }, participants: { provocateurs: [], guardians: [], readers: ["avid", "casual"], auditors: [] } }, runId: "run-test0000001", now: ISO, createdBy: "author" });
  assert.deepEqual(problems, []);
  return config;
}

test("the Director's approval does not end the run while a criterion target is not reached; it ends when the readers' average reaches it", () => {
  const { state, plan } = simulate(designConfig({ coherence: 8 }), { coherence: (round) => (round === 1 ? 6 : 8.5) });
  assert.equal(plan.status, "approved");
  assert.equal(state.round, 2, "round 1 was approved at 9/10 with coherence 6 of 8: the run went on");
  const round1 = editorial.editorialRoundCriteria(state, 1).find((measure) => measure.criterion === "coherence");
  assert.deepEqual(round1, { criterion: "coherence", readers: 6, readerCount: 2, director: null, score: 6, source: "readers", target: 8, reached: false });
  assert.equal(editorial.editorialRoundCriteria(state, 2).find((measure) => measure.criterion === "coherence").reached, true);
  assert.deepEqual(editorial.editorialCriteriaShortfall(state, 1), [{ criterion: "coherence", score: 6, target: 8 }]);
});

test("a target no reader scores is measured by the Director's score; never scored, it is never reached and the end of the run says so", () => {
  const scored = simulate(designConfig({ constitution: 8 }, 2), { coherence: () => 9, director: { 1: [{ criterion: "constitution", score: 6 }], 2: [{ criterion: "constitution", score: 8 }] } });
  assert.equal(scored.plan.status, "approved");
  assert.equal(scored.state.round, 2);
  assert.equal(editorial.editorialRoundCriteria(scored.state, 2).find((measure) => measure.criterion === "constitution").source, "director");

  const never = simulate(designConfig({ constitution: 8 }, 2), { coherence: () => 9 });
  assert.equal(never.plan.status, "completed_proposed");
  assert.equal(never.plan.code, "criteria");
  assert.match(never.plan.message, /approved the version of round 2, but it does not reach the targets of the criteria \(constitution not scored \(target 8\)\)/);
  // The readers' average is not overruled by a Director that scores the criterion higher.
  const overruled = simulate(designConfig({ coherence: 8 }, 1), { coherence: () => 6, director: { 1: [{ criterion: "coherence", score: 10 }] } });
  assert.equal(overruled.plan.code, "criteria");
});

test("driven end to end: the next version is told what is below target, the Director the targets, and the run ends short of them truthfully", async () => {
  const ai = createFakeAutopilotAi();
  // The fake readers give `interest` 6: a target of 9 is never reached, whatever the Director approves.
  const state = await run(book(), ai, { preset: "chapter-design", rounds: { count: 2, mode: "up-to" }, targets: { score: 8, criteria: { interest: 9 } } });
  assert.equal(state.status, "completed_proposed");
  assert.equal(state.stop.code, "criteria");
  const decide = ai.calls.find((call) => call.label === "editorial:director:decide");
  assert.match(decide.user, /THE TARGETS OF THE CRITERIA \(approve only when each is reached too;[^)]*\): interest 9 \(the readers now: 6\)/);
  const second = ai.calls.filter((call) => call.label === "editorial:chapter-design:materialize")[1];
  assert.match(second.user, /THE CRITERIA BELOW THEIR TARGET AFTER ROUND 1 \([^)]*\): interest 6 of 9\./);
});
