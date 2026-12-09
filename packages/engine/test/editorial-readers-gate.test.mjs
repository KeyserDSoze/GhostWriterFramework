import test from "node:test";
import assert from "node:assert/strict";
import * as editorial from "../dist/editorial/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// §5.1: `targets.readers`, the readers' gate: the Director's approval counts only when the readers' average of the round's version reaches the target with at least
// `minVotes` valid votes; an unknown average never approves; a round the readers did not read cannot approve, so the last round is read again.

const ISO = "2026-12-01T10:00:00.000Z";
const usage = { calls: 1, inputTokens: 1, cachedInputTokens: 0, outputTokens: 1, cost: 0, ms: 1 };
const scope = { kind: "chapter", ref: "chapter:1", chapter: 1, label: "C" };

function config(over = {}) {
  const { config, problems } = editorial.resolveEditorialConfig({
    request: { preset: "chapter-design", scope, rounds: { count: 3, mode: "up-to" }, participants: { provocateurs: [], guardians: [], readers: ["a", "b", "c"], auditors: [] }, targets: { score: 8, readers: { average: 9, minVotes: 3 } }, ...over },
    runId: "run-test0000001",
    now: ISO,
    createdBy: "author",
  });
  assert.deepEqual(problems, [], "the config is valid");
  return config;
}

/** The planner driven with scripted outcomes: `votes(round, slug)` is the reader's vote (undefined: it does not answer), `criteria` makes it vote per criterion. */
function simulate(cfg, { votes, perCriterion = false }) {
  let state = editorial.newEditorialRunState(cfg, ISO, { id: "base", round: 0, origin: "base", path: "base", hash: "h0" });
  const read = [];
  for (let guard = 0; guard < 200; guard += 1) {
    const plan = editorial.planEditorialSteps(state);
    for (const skip of plan.skips ?? []) state = editorial.recordStep(state, skip.step, { status: "skipped", reason: skip.reason }, ISO);
    if (plan.kind === "stop") return { state: editorial.stopRun(state, plan.status, plan.code, plan.message, ISO), plan, read };
    for (const step of plan.steps) {
      let outcome = { status: "done", usage };
      if (step.phase === "materialize") outcome = { ...outcome, candidate: { id: `c${step.round}`, round: step.round, origin: "round", path: `p${step.round}`, hash: `h${step.round}` } };
      else if (step.role === "reader") {
        read.push(`${step.round}:${step.participant}`);
        const vote = votes(step.round, step.participant);
        outcome = vote === undefined ? { status: "failed", reason: "no reply", attempts: 1, usage } : { ...outcome, judgement: { reader: step.participant, name: step.participant, kind: "reading", score: perCriterion ? null : vote, reaction: "Read.", notes: [], ...(perCriterion ? { criteria: [{ criterion: "x", score: vote }, { criterion: "y", score: vote }] } : {}) } };
      } else if (step.role === "director") outcome = { ...outcome, decision: { round: step.round, phase: step.phase, verdict: "approve", score: 9, summary: "Approved.", decisions: [], instructions: [], preserve: [], research: [], questions: [], blocking: [], ...{} } };
      state = editorial.recordStep(state, step, outcome, ISO);
    }
  }
  throw new Error("the run never stopped");
}

test("config: targets.readers is resolved, checked (1–10, minVotes within the readers, at least one reader) and shown", () => {
  assert.deepEqual(config().targets, { score: 8, readers: { average: 9, minVotes: 3 } });
  assert.deepEqual(config({ targets: { score: 8, readers: { average: 9 } } }).targets.readers, { average: 9 });
  const resolve = (targets, readers = ["a", "b"]) => editorial.resolveEditorialConfig({ request: { preset: "chapter-design", scope, participants: { readers }, targets }, runId: "run-test0000001", now: ISO, createdBy: "author" }).problems;
  assert.deepEqual(resolve({ readers: { average: 11 } }), ["targets.readers.average must be a number from 1 to 10"]);
  assert.deepEqual(resolve({ readers: { average: 0 } }), ["targets.readers.average must be a number from 1 to 10"]);
  assert.deepEqual(resolve({ readers: { average: 9, minVotes: 3 } }), ["targets.readers.minVotes is 3 but the run has 2 readers"]);
  assert.deepEqual(resolve({ readers: { average: 9, minVotes: 0 } }), ["targets.readers.minVotes must be a whole number from 1 to 40"]);
  assert.deepEqual(resolve({ readers: { average: 9 } }, []), ["targets.readers needs at least one reader: with no readers nothing can reach their average"]);
  assert.deepEqual(resolve({ score: 8 }, []), [], "no gate, no problem with no readers");
});

test("the readers' gate: approves only at an average ≥ the target with at least minVotes valid votes", () => {
  const reached = simulate(config(), { votes: () => 9 });
  assert.equal(reached.plan.status, "approved");
  assert.equal(reached.state.round, 1, "approved in the first round");
  assert.deepEqual(editorial.editorialReadersMeasure(reached.state, 1), { average: 9, exact: 9, votes: 3, target: 9, minVotes: 3, reached: true });
  assert.equal(editorial.editorialReadersShortfall(reached.state, 1), null);

  // 9, 9, 8.9: the average is 8.97, under 9: it is not rounded up into a pass.
  const short = simulate(config({ rounds: { count: 1, mode: "up-to" } }), { votes: (_, reader) => (reader === "c" ? 8.9 : 9) });
  assert.equal(short.plan.status, "completed_proposed");
  assert.equal(short.plan.code, "readers");
  assert.match(short.plan.message, /approved the version of round 1, but it does not reach the targets \(The readers' average is 8\.96; the target is 9\): the best version is proposed\./);
  assert.equal(editorial.editorialReadersMeasure(short.state, 1).reached, false);

  const two = simulate(config({ rounds: { count: 1, mode: "up-to" } }), { votes: (_, reader) => (reader === "c" ? undefined : 10) });
  assert.equal(two.plan.status, "completed_proposed");
  assert.equal(editorial.editorialReadersShortfall(two.state, 1), "Only 2 readers voted (the readers' average is 10); the target is 9 with at least 3 votes");
  assert.match(two.plan.message, /Only 2 readers voted/);
});

test("an unknown average never approves; a reader that voted per criterion counts by the mean of its criteria", () => {
  const nobody = simulate(config({ rounds: { count: 1, mode: "up-to" }, targets: { score: 8, readers: { average: 9 } } }), { votes: () => undefined });
  assert.equal(nobody.plan.status, "completed_proposed");
  assert.equal(editorial.editorialReadersMeasure(nobody.state, 1).average, null);
  assert.equal(editorial.editorialReadersShortfall(nobody.state, 1), "No reader voted; the target is a readers' average of 9 with at least 1 vote");

  const perCriterion = simulate(config(), { votes: () => 9.5, perCriterion: true });
  assert.equal(perCriterion.plan.status, "approved");
  assert.equal(editorial.editorialReaderVote({ score: null, criteria: [{ criterion: "a", score: 8 }, { criterion: "b", score: 9 }, { criterion: "c", score: null }] }), 8.5);
  assert.equal(editorial.editorialReaderVote({ score: null, criteria: [] }), null);
  assert.equal(editorial.editorialReaderVote({ score: 7, criteria: [{ criterion: "a", score: 1 }] }), 7);
});

test("the gate holds the run to the next round until the readers' average is reached", () => {
  const run = simulate(config(), { votes: (round) => (round === 1 ? 7 : 9.5) });
  assert.equal(run.plan.status, "approved");
  assert.equal(run.state.round, 2);
  assert.equal(editorial.editorialReadersShortfall(run.state, 1), "The readers' average is 7; the target is 9");
});

test("readerRounds: with the gate the last round is read again, so a round nobody read can never approve", () => {
  const cfg = config({ rounds: { count: 3, mode: "up-to", readerRounds: 1 } });
  assert.equal(editorial.readersReadInRound(cfg, 1), true);
  assert.equal(editorial.readersReadInRound(cfg, 2), false);
  assert.equal(editorial.readersReadInRound(cfg, 3), true, "the last round is read again");
  const run = simulate(cfg, { votes: (round) => (round === 1 ? 5 : 9.5) });
  assert.equal(run.plan.status, "approved");
  assert.equal(run.state.round, 3, "round 2 was not read: it could not approve, the run went to the last round");
  assert.deepEqual(run.read.map((entry) => entry.split(":")[0]).filter((round, index, all) => all.indexOf(round) === index), ["1", "3"]);
  // Without the gate the readers do not read again.
  const free = config({ rounds: { count: 3, mode: "up-to", readerRounds: 1 }, targets: { score: 8 } });
  assert.equal(editorial.readersReadInRound(free, 3), false);
});

test("the estimate counts the extra reading round the gate asks for", () => {
  const withGate = editorial.estimateEditorialCalls(config({ rounds: { count: 3, mode: "exact", readerRounds: 1 } }));
  const without = editorial.estimateEditorialCalls(config({ rounds: { count: 3, mode: "exact", readerRounds: 1 }, targets: { score: 8 } }));
  assert.equal(withGate.max - without.max, 3 * 2, "three readers, one more round, two attempts each at the most");
  assert.equal(withGate.min - without.min, 3);
  // Up to: a round nobody reads cannot approve, so the fewest rounds are those up to the first one read.
  const lazy = editorial.estimateEditorialCalls(config({ rounds: { count: 3, mode: "up-to", readerRounds: 0 } }));
  const plain = editorial.estimateEditorialCalls(config({ rounds: { count: 3, mode: "up-to", readerRounds: 0 }, targets: { score: 8 }, participants: { provocateurs: [], guardians: [], readers: ["a", "b", "c"], auditors: [] } }));
  assert.ok(lazy.min > plain.min, "with the gate the shortest run goes to the last round");
});

test("the Director is told the gate, and the next version what the readers found short", async () => {
  const ai = createFakeAutopilotAi();
  const store = new MemoryBookStore({ ...seedBookFiles(), "outline/chapters/001.md": `---\ntype: outline-chapter\nid: outline-chapter:001\nnumber: 1\ntitle: The Harbour\nuid: ch-harbour0001\norigin: author\n---\n\nMira returns.\n` });
  const created = await editorial.createEditorialRun({ store, now: () => new Date(ISO) }, { preset: "chapter-design", scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1" }, rounds: { count: 2, mode: "up-to" }, participants: { provocateurs: [], guardians: [], readers: ["standard-general", "standard-plot"], auditors: [] }, targets: { score: 8, readers: { average: 9.5, minVotes: 2 } } }, { createdBy: "author" });
  assert.deepEqual(created.problems, []);
  const state = await editorial.driveEditorialRun({ store, ai: (call) => ai.complete(call), now: () => new Date(ISO) }, created.state.config.runId);
  // The fake readers vote 7.5: a gate of 9.5 is never reached, whatever the Director approves.
  assert.equal(state.status, "completed_proposed");
  assert.equal(state.stop.code, "readers");
  const decide = ai.calls.find((call) => call.label === "editorial:director:decide");
  assert.match(decide.user, /THE READERS' GATE \(approve only when it is reached too\): the readers' average must be at least 9\.5, with at least 2 valid votes; now 7\.5 \(2 votes\)/);
  const second = ai.calls.filter((call) => call.label === "editorial:chapter-design:materialize")[1];
  assert.match(second.user, /THE READERS' GATE AFTER ROUND 1 \([^)]*\): The readers' average is 7\.5; the target is 9\.5\./);
});
