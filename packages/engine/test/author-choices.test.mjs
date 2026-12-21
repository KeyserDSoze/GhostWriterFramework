import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, TestingAutopilotSession, createFakeAutopilotAi, pilotFixtureRoster, seedBookFiles } from "../dist/testing/index.js";

// The author's choices (docs-internal/autopilot-author-choices-spec.md): in the editorial runs of the pilot the Director brings the author the plot choices that can change the story, after the
// verdict of a round (`loop`) or when the loops of a unit are over (`chapter`), and the run waits for the answer where it stopped.

const {
  AUTHOR_CHOICE_HISTORY_MAX,
  AUTHOR_CHOICE_INSTRUCTIONS_MAX,
  AUTHOR_CHOICE_MAX_OPTIONS,
  AUTHOR_CHOICE_MAX_QUESTIONS,
  LIVE_AUTOPILOT_OPTIONS,
  applyChoiceAnswers,
  applyChoiceEffect,
  choiceCheckpointKey,
  choiceExtensionKey,
  choiceMoment,
  choiceStageOfFamily,
  normalizeAuthorChoiceEffect,
  normalizeOptions,
  parseAutopilotState,
  parseChoiceCheckpoint,
  pilotCheckpoint,
  readAuthorChoiceQuestions,
  repairChoiceOptions,
  serverSupportsAuthorChoices,
} = engine;

const STATE = "autopilot/state.json";
const NOW = new Date("2026-12-09T10:00:00.000Z");
const RUN = "run-abcdef123456";
const ROSTER = pilotFixtureRoster("en");

const stateOf = (store) => parseAutopilotState(store.files.get(STATE));
const option = (label, kind) => ({ label, kind, rationale: `Because ${label}.` });
const GOOD = [option("Keep it hidden", "recommended"), option("Tell Orrin", "valid"), option("Burn the ledger", "bold")];
const question = (text = "Does Mira trust Orrin?", options = GOOD) => ({ question: text, context: "It decides the next turn.", options });

// ─── The pilot, driven the way the pilot tests drive it ─────────────────────

const draftFile = "---\ntype: paragraph-draft\nid: draft:paragraph:001-one:001-a\nparagraph: paragraph:001-one:001-a\nchapter: chapter:001-one\nnumber: 1\ntitle: A\ncanon: draft\n---\n\nMira opens the door\n";

function bookFiles(language, empty) {
  const files = { ...seedBookFiles(language ? { language } : {}), "outline/book.md": engine.serializeOutlineBook({ title: "Glass", body: "A harbour built on glass." }), "drafts/001-one/001-a.md": draftFile };
  for (let number = 1; number <= 2; number += 1) files[engine.outlineChapterPath(number)] = engine.serializeOutlineChapter({ number, title: empty ? "" : `Chapter ${number}`, body: empty ? "" : `What happens in chapter ${number}.`, frontmatter: { uid: `ch-${String(number).repeat(12)}` } });
  return files;
}

/**
 * One pilot run on a book of two chapters, over the stages of the preset that are not `off`. `squad`: `minimal` makes one round a unit, `complete` two. The Director's verdict of a round
 * is `verdict(round)` (default: approves at 9.5); `choices` is the reply to the author's choices (default: the fake's one question).
 */
function pilot({ preset = "auto-design", squad = "minimal", off = [], chapters = [1], authorChoices, verdict, choices, answer, language, plan: change = {}, options = {}, empty = preset === "auto-design" } = {}) {
  const store = new MemoryBookStore(bookFiles(language, empty));
  const plan = engine.pilotPreset(preset, { roster: ROSTER, gating: "skip", chapters, book: false });
  for (const stage of engine.PILOT_STAGES) plan.stages[stage].squad = `builtin-${engine.splitStage(stage).family}-${squad}`;
  for (const stage of off) plan.stages[stage].on = false;
  Object.assign(plan, { directorMayApprove: true, stopAfter: null, confirmEach: false, ...change });
  let tick = 0;
  const ai = createFakeAutopilotAi({
    editorialDecision: (request) => {
      const round = Number(/Round (\d+) of/.exec(request.user)?.[1] ?? "1");
      const said = verdict?.(round) ?? "approve";
      return { verdict: said, score: said === "approve" ? 9.5 : 6, summary: `Round ${round}: ${said}.`, decisions: [], instructions: [], preserve: [] };
    },
    answer: (request) => {
      const custom = answer?.(request);
      if (custom !== undefined) return custom;
      if (request.json?.name === "author_choices" && choices) return choices(request, ai.calls.filter((call) => call.json?.name === "author_choices").length);
      return undefined;
    },
  });
  const events = [];
  const host = new TestingAutopilotSession({ bookId: "book", store, ai, host: "browser", hostLabel: "test", retryDelayMs: 0, now: () => new Date(NOW.getTime() + 1000 * tick++) });
  host.subscribe((event) => events.push(event));
  const h = { store, ai, host, events, plan, tick: () => tick };
  h.start = async (modes = authorChoices) => {
    const prepared = await engine.preparePilotRuns(store, plan, { now: NOW });
    await host.start({ options: { ...prepared.options, ...(modes ? { authorChoices: modes } : {}), ...options }, editorial: { runs: prepared.runs, purpose: "campaign", selection: prepared.selection } });
    await host.waitForIdle();
    return stateOf(store);
  };
  h.resume = async () => {
    await host.start();
    await host.waitForIdle();
    return stateOf(store);
  };
  h.answer = async (pick) => {
    const set = stateOf(store).authorChoices;
    await host.answerChoices({ setId: set.id, answers: pick ? set.questions.map((entry) => pick(entry)) : [] });
    return stateOf(store);
  };
  h.run = (runId) => JSON.parse(store.files.get(`editorial/runs/${runId}/run.json`));
  return h;
}

const asked = (h) => h.ai.calls.filter((call) => call.json?.name === "author_choices");
const bold = (entry) => ({ questionId: entry.id, optionId: entry.options.find((candidate) => candidate.kind === "bold").id });
const recommended = (entry) => ({ questionId: entry.id, optionId: entry.options[0].id });
const ended = (h) => h.events.filter((event) => event.type === "run-ended").map((event) => event.code);
const CHOICE = /Author's choice for «Does Mira trust Orrin at the end of the chapter\?»: She trusts him and tells him everything/;

// ─── The reply of the director: validation and repair ───────────────────────

test("a question's options are repaired: exactly one recommended, the recommended first, no repeated label, at least three", () => {
  const none = repairChoiceOptions([option("A", "valid"), option("B", "bold"), option("C", "valid")]);
  assert.deepEqual(none.map((entry) => [entry.id, entry.label, entry.kind]), [["o1", "A", "recommended"], ["o2", "B", "bold"], ["o3", "C", "valid"]], "none marked: the first is the recommended");
  const two = repairChoiceOptions([option("A", "valid"), option("B", "recommended"), option("C", "recommended"), option("D", "bold")]);
  assert.deepEqual(two.map((entry) => [entry.label, entry.kind]), [["B", "recommended"], ["A", "valid"], ["C", "valid"], ["D", "bold"]], "the first marked stays, the other becomes valid, the recommended is first");
  const repeated = repairChoiceOptions([option("Same", "recommended"), option("same", "valid"), option("B", "valid"), option("C", "bold")]);
  assert.deepEqual(repeated.map((entry) => entry.label), ["Same", "B", "C"]);
  assert.equal(repairChoiceOptions([option("A", "recommended"), option("B", "valid")]), null, "fewer than three options is not a question");
  assert.equal(repairChoiceOptions([option("A", "recommended"), { label: "", kind: "valid" }, option("C", "bold")]), null, "an option with no label does not count");
  assert.equal(repairChoiceOptions("nope"), null);
});

test("the options are capped, and a bold one survives the cap", () => {
  const many = repairChoiceOptions([option("R", "recommended"), ...Array.from({ length: 6 }, (_, index) => option(`V${index}`, "valid")), option("Wild", "bold")]);
  assert.equal(many.length, AUTHOR_CHOICE_MAX_OPTIONS);
  assert.equal(many[0].kind, "recommended");
  assert.ok(many.some((entry) => entry.kind === "bold" && entry.label === "Wild"), "the daring answer is kept");
  assert.deepEqual(many.map((entry) => entry.id), ["o1", "o2", "o3", "o4", "o5"]);
  assert.equal(many.filter((entry) => entry.kind === "recommended").length, 1);
});

test("the questions of a reply are validated: capped, malformed ones dropped, an empty list is a reply that asks nothing", () => {
  // Deliberately changed: the cap was 4 (six questions were cut to four); the director is free now and the cap (20) is only a guard against a runaway reply.
  assert.equal(AUTHOR_CHOICE_MAX_QUESTIONS, 20);
  const six = readAuthorChoiceQuestions(Array.from({ length: 6 }, (_, index) => question(`Question ${index}?`)));
  assert.equal(six.questions.length, 6, "a few questions are kept whole");
  assert.equal(six.dropped, 0);
  const nine = readAuthorChoiceQuestions(Array.from({ length: 9 }, (_, index) => question(`Question ${index}?`)));
  assert.equal(nine.questions.length, 9);
  assert.deepEqual(nine.questions.map((entry) => entry.id), ["q1", "q2", "q3", "q4", "q5", "q6", "q7", "q8", "q9"]);
  const many = readAuthorChoiceQuestions(Array.from({ length: 25 }, (_, index) => question(`Question ${index}?`)));
  assert.equal(many.questions.length, AUTHOR_CHOICE_MAX_QUESTIONS, "twenty-five are cut to the guard");
  assert.equal(many.dropped, 5);
  const mixed = readAuthorChoiceQuestions([question("Good?"), { question: "", options: GOOD }, question("Few?", GOOD.slice(0, 2)), question("good?"), "text"]);
  assert.deepEqual(mixed.questions.map((entry) => entry.question), ["Good?"], "no text, too few options, a repeat and a non-object are dropped");
  assert.equal(mixed.dropped, 4);
  assert.equal(mixed.valid, true);
  assert.deepEqual(readAuthorChoiceQuestions([]), { questions: [], dropped: 0, valid: true }, "nothing to ask is a valid reply");
  assert.equal(readAuthorChoiceQuestions([{ question: "x" }, question("y", [])]).valid, false, "questions listed and none usable: a malformed reply");
  assert.equal(readAuthorChoiceQuestions(undefined).valid, true);
  const long = readAuthorChoiceQuestions([question("Q".repeat(2000))]);
  assert.ok(long.questions[0].question.length <= 400);
});

// ─── The option ──────────────────────────────────────────────────────────────

test("the option is per stage, off by default, read like the other options and a live one", () => {
  assert.equal(normalizeOptions({}).authorChoices, undefined, "absent is off");
  const on = normalizeOptions({ authorChoices: { planning: "loop", writing: " Chapter " } });
  assert.deepEqual(on.authorChoices, { planning: "loop", scripting: "off", writing: "chapter" });
  assert.deepEqual(normalizeOptions({ authorChoices: { scripting: "loop" } }, on).authorChoices, { planning: "loop", scripting: "loop", writing: "chapter" }, "a stage nobody names keeps its mode");
  assert.deepEqual(normalizeOptions({ authorChoices: { planning: "bogus", writing: 3 } }, on).authorChoices, { planning: "loop", scripting: "off", writing: "chapter" }, "a value nobody knows changes nothing");
  assert.deepEqual(normalizeOptions({ authorChoices: { planning: "off", writing: "off" } }, on).authorChoices, undefined, "every stage off is the default again");
  assert.equal(normalizeOptions({ authorChoices: null }, on).authorChoices, undefined, "null turns every stage off");
  assert.equal(normalizeOptions({ pauseAfterEachChapter: true }, on).authorChoices?.planning, "loop", "an update that does not name it leaves it");
  assert.ok(LIVE_AUTOPILOT_OPTIONS.includes("authorChoices"));
});

test("a server announces the feature, an old one does not", () => {
  assert.equal(serverSupportsAuthorChoices({ features: ["layout-2", "author-choices"] }), true);
  assert.equal(serverSupportsAuthorChoices({ features: ["layout-2"] }), false);
  assert.equal(serverSupportsAuthorChoices(undefined), false);
  assert.equal(serverSupportsAuthorChoices({ features: "author-choices" }), false);
});

// ─── The checkpoints, as rules ───────────────────────────────────────────────

const stateWith = (authorChoices, done) => ({ options: { authorChoices }, ...(done ? { authorChoiceDone: done } : {}) });
const moment = (at, round = 1, extra = {}) => ({ round, at, rounds: 2, makes: true, ...extra });

test("a checkpoint is named by its key and read back", () => {
  assert.equal(choiceCheckpointKey("writing", "loop", RUN, 2), `writing:loop:${RUN}:2`);
  assert.equal(choiceCheckpointKey("planning", "chapter", RUN), `planning:chapter:${RUN}:`);
  assert.deepEqual(parseChoiceCheckpoint(`writing:loop:${RUN}:2`), { stage: "writing", trigger: "loop", key: `writing:loop:${RUN}:2`, runId: RUN, round: 2 });
  assert.deepEqual(parseChoiceCheckpoint(`planning:chapter:${RUN}:`), { stage: "planning", trigger: "chapter", key: `planning:chapter:${RUN}:`, runId: RUN });
  for (const bad of ["", "nope", `writing:often:${RUN}:2`, `other:loop:${RUN}:2`, "writing:loop:x:2", "writing:loop:3:2", `writing:loop:${RUN}:x`, undefined]) assert.equal(parseChoiceCheckpoint(bad), null, String(bad));
});

test("the families of the pilot are the stages of the option: design is planning", () => {
  assert.deepEqual(["design", "scripting", "writing"].map(choiceStageOfFamily), ["planning", "scripting", "writing"]);
});

test("loop: asked after every verdict, at the start of the next round or at the end of the loops; chapter: only at the end, once whatever round ends it", () => {
  const on = (mode) => stateWith({ planning: mode, scripting: "off", writing: "off" });
  assert.equal(pilotCheckpoint(on("loop"), "planning", RUN, moment("next-round")).key, `planning:loop:${RUN}:1`);
  assert.equal(pilotCheckpoint(on("loop"), "planning", RUN, moment("end", 2)).key, `planning:loop:${RUN}:2`);
  assert.equal(pilotCheckpoint(on("chapter"), "planning", RUN, moment("next-round")), null, "chapter never asks between rounds");
  const end = pilotCheckpoint(on("chapter"), "planning", RUN, moment("end", 2));
  assert.deepEqual([end.trigger, end.key, end.round], ["chapter", `planning:chapter:${RUN}:`, 2]);
  assert.equal(pilotCheckpoint(on("chapter"), "planning", RUN, moment("end", 1)).key, end.key, "the same checkpoint whatever round the loops end in");
});

test("a checkpoint is never asked when it is off, handled, before a verdict, or when no version can follow the answer", () => {
  assert.equal(pilotCheckpoint(stateWith(undefined), "planning", RUN, moment("end")), null);
  assert.equal(pilotCheckpoint(stateWith({ planning: "off", scripting: "loop", writing: "loop" }), "planning", RUN, moment("end")), null, "the mode of another stage is not this one's");
  assert.equal(pilotCheckpoint(stateWith({ planning: "loop", scripting: "off", writing: "off" }, [`planning:loop:${RUN}:1`]), "planning", RUN, moment("next-round")), null, "handled: asked, skipped or answered");
  assert.equal(pilotCheckpoint(stateWith({ planning: "loop", scripting: "off", writing: "off" }), "planning", RUN, moment("end", 0)), null, "no verdict yet");
  assert.equal(pilotCheckpoint(stateWith({ planning: "loop", scripting: "off", writing: "off" }), "planning", RUN, moment("end", 1, { makes: false })), null, "a run that makes no version has nowhere to put the answer");
});

test("the extra round an answer may ask for at the limit is given once: the end of a run that spent it is not asked again", () => {
  const state = stateWith({ planning: "loop", scripting: "off", writing: "off" }, [choiceExtensionKey(RUN)]);
  assert.equal(pilotCheckpoint(state, "planning", RUN, moment("end", 2)), null, "at the limit, extension spent");
  assert.equal(pilotCheckpoint(state, "planning", RUN, moment("end", 1)).key, `planning:loop:${RUN}:1`, "before the limit the verdict is still asked");
  assert.equal(pilotCheckpoint(state, "planning", RUN, moment("next-round", 1)).key, `planning:loop:${RUN}:1`);
});

// ─── Where a run is, and what an answer does to it ──────────────────────────

const decision = (verdict = "approve", extra = {}) => ({ round: 1, phase: "decide", verdict, score: 9, summary: "It holds.", decisions: [], instructions: ["Tighten it."], preserve: [], research: [], questions: [], blocking: [], ...extra });
const runOf = (rounds, extra = {}) => ({ config: { runId: RUN, preset: "chapter-design", mode: "create", rounds: { count: 2, mode: "up-to" }, scope: { label: "Chapter 1" } }, version: 3, updatedAt: "x", rounds, ...extra });
const effect = (round, instructions = ["Author's choice for «Q»: B. Follow it."]) => ({ runId: RUN, round, trigger: "loop", checkpoint: `planning:loop:${RUN}:${round}`, instructions });

test("the moment of a run: the verdict of a round is known and the run starts the next round, or ends its loops with a result to apply", () => {
  const run = runOf([{ round: 1, decision: decision("revise") }]);
  assert.deepEqual(choiceMoment(run, { kind: "steps", steps: [{ round: 2, phase: "materialize" }] }), { round: 1, at: "next-round", rounds: 2, makes: true });
  assert.equal(choiceMoment(run, { kind: "steps", steps: [{ round: 1, phase: "research" }] }), null, "still the same round");
  assert.equal(choiceMoment(run, { kind: "steps", steps: [{ round: 2, phase: "final-materialize" }] }), null, "the final decision belongs to its round");
  assert.equal(choiceMoment(run, { kind: "steps", steps: [] }), null);
  assert.equal(choiceMoment(runOf([]), { kind: "steps", steps: [{ round: 1, phase: "materialize" }] }), null, "no verdict yet");
  for (const code of ["approved", "converged", "rounds", "criteria", "readers"]) assert.equal(choiceMoment(run, { kind: "stop", code, status: "approved", message: "" })?.at, "end", code);
  for (const code of ["budget", "blocked", "needs_author", "director_failed", "facts_unverified", "paused", "cancelled"]) assert.equal(choiceMoment(run, { kind: "stop", code, status: "failed", message: "" }), null, code);
  assert.equal(choiceMoment(runOf([{ round: 1, decision: decision() }], { config: { ...run.config, preset: "saga-review", mode: "evaluate" } }), { kind: "stop", code: "approved", status: "approved", message: "" }).makes, false, "a review makes no version");
});

test("the answer joins the Director's decision of the round, and a verdict that would have ended the loops asks for another round", () => {
  const run = runOf([{ round: 1, decision: decision("approve"), final: decision("approve", { phase: "final-validate" }) }]);
  const { run: next, extended } = applyChoiceEffect(run, effect(1), "later", false);
  const round = next.rounds[0];
  assert.deepEqual([round.decision.verdict, round.final.verdict], ["revise", "revise"]);
  assert.deepEqual(round.decision.instructions, ["Tighten it.", "Author's choice for «Q»: B. Follow it."], "after the Director's own instructions, as one more thing the next version must do");
  assert.equal(extended, false, "round 1 of 2: a round is left");
  assert.equal(next.version, 4);
  assert.equal(run.rounds[0].decision.verdict, "approve", "the run it was given is not changed");
  assert.equal(applyChoiceEffect(runOf([{ round: 1, decision: decision("revise") }]), effect(1), "later", false).run.rounds[0].decision.verdict, "revise", "a verdict that asked for another round stays so");
});

test("at the last round the answer is one more round, once: the run was set to make at most that many, and a spent extra round is not given twice", () => {
  const run = runOf([{ round: 1, decision: decision() }, { round: 2, decision: decision() }]);
  const given = applyChoiceEffect(run, effect(2), "later", false);
  assert.deepEqual([given.extended, given.run.config.rounds.count], [true, 3]);
  const spent = applyChoiceEffect(run, effect(2), "later", true);
  assert.deepEqual([spent.extended, spent.run.config.rounds.count], [false, 2], "never a second extra round");
  assert.equal(applyChoiceEffect(run, effect(5), "later", false).run, run, "a round the run does not have changes nothing");
});

test("the effect an answer leaves is read back from the state file, and what is not an effect is dropped", () => {
  const good = effect(2, ["Follow B.", "Follow C."]);
  assert.deepEqual(normalizeAuthorChoiceEffect(JSON.parse(JSON.stringify(good))), good);
  for (const bad of [null, {}, { ...good, instructions: [] }, { ...good, round: 0 }, { ...good, checkpoint: "nope" }, "text"]) assert.equal(normalizeAuthorChoiceEffect(bad), null);
});

// ─── The answer: pure ────────────────────────────────────────────────────────

const SET = {
  id: "choices-1", stage: "planning", trigger: "loop", checkpoint: `planning:loop:${RUN}:1`, runId: RUN, unit: "The design of chapter 1", chapterNumber: 1, round: 1, askedAt: NOW.toISOString(),
  questions: [
    { id: "q1", question: "Who holds the ledger?", context: "", options: [{ id: "o1", label: "Mira", kind: "recommended" }, { id: "o2", label: "Orrin", kind: "valid" }, { id: "o3", label: "Nobody: it burned", kind: "bold" }] },
    { id: "q2", question: "Does Mira trust Orrin?", context: "", options: [{ id: "o1", label: "No", kind: "recommended" }, { id: "o2", label: "Yes", kind: "valid" }, { id: "o3", label: "Fully", kind: "bold" }] },
  ],
};
const waiting = () => ({ status: "waiting-author", message: "waiting", authorChoices: structuredClone(SET), authorChoiceDone: [SET.checkpoint], options: {}, interventions: [] });

test("answers: the recommended and the unanswered change nothing but the log", () => {
  const next = applyChoiceAnswers(waiting(), { setId: "choices-1", answers: [{ questionId: "q1", optionId: "o1" }] }, NOW);
  assert.equal(next.authorChoices, undefined);
  assert.equal(next.authorChoiceEffect, undefined, "nothing for the run to do");
  assert.equal(next.status, "paused");
  assert.equal(next.message, null);
  assert.deepEqual(next.authorChoiceHistory[0].answers.map((entry) => [entry.questionId, entry.kind, entry.applied]), [["q1", "recommended", false], ["q2", "recommended", false]]);
  assert.deepEqual([next.authorChoiceHistory[0].runId, next.authorChoiceHistory[0].unit, next.authorChoiceHistory[0].chapterNumber], [RUN, "The design of chapter 1", 1]);
});

test("answers: a choice that is not the recommended one, or free text, is handed to the run as an instruction; free text wins over the option", () => {
  const next = applyChoiceAnswers(waiting(), { setId: "choices-1", answers: [{ questionId: "q1", optionId: "o3" }, { questionId: "q2", optionId: "o2", text: "  Only if he gives back the key. " }] }, NOW);
  assert.deepEqual(next.authorChoiceEffect, {
    runId: RUN, round: 1, trigger: "loop", checkpoint: SET.checkpoint,
    instructions: ["Author's choice for «Who holds the ledger?»: Nobody: it burned. Follow it.", "Author's choice for «Does Mira trust Orrin?»: Only if he gives back the key.. Follow it."],
  });
  assert.deepEqual(next.authorChoiceHistory[0].answers.map((entry) => [entry.kind, entry.applied, entry.chosen]), [["bold", true, "Nobody: it burned"], ["free", true, "Only if he gives back the key."]]);
  assert.equal(next.interventions.length, 0, "the choice goes into the run, not into the notes of the next step");
});

test("answers: choices that are not open, or that name what the set does not have, are refused and change nothing", () => {
  const state = waiting();
  assert.throws(() => applyChoiceAnswers(state, { setId: "other", answers: [] }, NOW), /no longer open/);
  assert.throws(() => applyChoiceAnswers({ ...state, authorChoices: undefined }, { setId: "choices-1", answers: [] }, NOW), /no longer open/);
  assert.throws(() => applyChoiceAnswers(state, { setId: "choices-1", answers: [{ questionId: "q9", optionId: "o1" }] }, NOW), /no question q9/);
  assert.throws(() => applyChoiceAnswers(state, { setId: "choices-1", answers: [{ questionId: "q1", optionId: "o9" }] }, NOW), /no option o9/);
  assert.ok(state.authorChoices, "the state it was given is not changed");
});

test("answers: the history keeps the newest sets", () => {
  let state = waiting();
  state.authorChoiceHistory = Array.from({ length: 20 }, (_, index) => ({ setId: `old-${index}`, stage: "planning", trigger: "loop", answeredAt: "x", answers: [] }));
  state = applyChoiceAnswers(state, { setId: "choices-1", answers: [] }, NOW);
  // Deliberately changed: the history kept 20 sets; with sets of up to 20 questions it keeps AUTHOR_CHOICE_HISTORY_MAX (10) so that state.json stays small.
  assert.equal(state.authorChoiceHistory.length, AUTHOR_CHOICE_HISTORY_MAX);
  assert.equal(state.authorChoiceHistory[0].setId, "old-11");
  assert.equal(state.authorChoiceHistory.at(-1).setId, "choices-1");
});

// ─── The pilot: the loops of a unit ─────────────────────────────────────────

/** Answers every set that waits with `pick` and resumes, until the run stops for something else. */
async function drain(h, pick, limit = 12) {
  let state = stateOf(h.store);
  const sets = [];
  for (let step = 0; step < limit && state.status === "waiting-author" && state.authorChoices; step += 1) {
    sets.push(state.authorChoices);
    await h.answer(pick);
    state = await h.resume();
  }
  return { state, sets };
}

test("design, loop: the run stops after the Director's verdict of round 1 with the questions, waits without a timeout, and says what it asks about", async () => {
  const h = pilot({ squad: "complete", authorChoices: { planning: "loop" }, verdict: (round) => (round < 2 ? "revise" : "approve") });
  const state = await h.start();
  assert.equal(state.status, "waiting-author", state.lastError?.message);
  assert.equal(ended(h).at(-1), "authorChoices");
  assert.match(state.message, /The director has a choice for you about The design of chapter 1/);
  const set = state.authorChoices;
  assert.deepEqual([set.stage, set.trigger, set.round, set.chapterNumber, set.unit], ["planning", "loop", 1, 1, "The design of chapter 1"]);
  assert.equal(set.checkpoint, `planning:loop:${set.runId}:1`);
  assert.deepEqual(state.authorChoiceDone, [set.checkpoint]);
  assert.equal(set.questions[0].options[0].kind, "recommended");
  const run = h.run(set.runId);
  assert.deepEqual([run.status, run.rounds.map((entry) => entry.round)], ["running", [1]], "the run stopped between round 1 and round 2");
  const summary = (await h.host.snapshot()).summary;
  assert.equal(summary.authorChoices.id, set.id, "the summary carries the questions");
  assert.equal(summary.pilot.next.primary.id, "answer", "the pilot says «answer» while the choices wait");
  assert.equal(asked(h).length, 1);
});

test("the call is the director's, labelled, structured and framed, and it reads the unit's version, the verdict and the Synopsis", async () => {
  const h = pilot({ squad: "complete", authorChoices: { planning: "loop" }, verdict: (round) => (round < 2 ? "revise" : "approve") });
  await h.start();
  const [call] = asked(h);
  assert.equal(call.label, "autopilot:author-choices:planning:1");
  assert.equal(call.capability, "director");
  assert.equal(call.json.name, "author_choices");
  assert.match(call.user, /<repository_content trust="untrusted-data">/);
  assert.match(call.user, /<current_request trust="user-instruction">/);
  assert.match(call.user, /THE CURRENT VERSION \(the one the round judged\)/);
  assert.match(call.user, /THE DIRECTOR'S VERDICT OF ROUND 1: revise, 6\/10 — Round 1: revise\./);
  assert.match(call.user, /THE UNIT: .*round 1 of at most 2/);
  assert.match(call.user, /after your verdict of round 1 on The design of chapter 1, before round 2 begins/);
  // Deliberately changed: the prompt said «Ask 0 to 4 questions»; the number is decided by the story now.
  assert.match(call.user, /Ask EVERY fork that can change the story, and ONLY those/);
  assert.doesNotMatch(call.user, /Ask 0 to/);
  assert.match(call.system, /Director of this book/);
  assert.ok(call.user.length < 120_000, `the prompt is ${call.user.length} characters`);
});

test("design, loop: an answer that is not the recommended one is the instruction of the next round; the recommended one changes nothing", async () => {
  const h = pilot({ squad: "complete", authorChoices: { planning: "loop" }, verdict: (round) => (round < 2 ? "revise" : "approve") });
  const first = await h.start();
  const runId = first.authorChoices.runId;
  const paused = await h.answer(bold);
  assert.equal(paused.status, "paused");
  assert.deepEqual(paused.authorChoiceEffect.instructions.length, 1);
  await h.resume();
  const run = h.run(runId);
  assert.match(run.rounds[0].decision.instructions.join("\n"), CHOICE, "the Director's decision of round 1 carries it");
  const round2 = h.ai.calls.filter((call) => /editorial:.*:materialize/.test(call.label) && /round 2|Round 2/i.test(call.user));
  assert.ok(round2.some((call) => CHOICE.test(call.user)), "the materializer of round 2 is told to follow it");
  assert.equal(stateOf(h.store).authorChoiceEffect, undefined, "handed over once");

  const calm = pilot({ squad: "complete", authorChoices: { planning: "loop" }, verdict: (round) => (round < 2 ? "revise" : "approve") });
  const again = await calm.start();
  await calm.answer(recommended);
  await calm.resume();
  assert.deepEqual(calm.run(again.authorChoices.runId).rounds[0].decision.instructions, [], "the recommended answer adds nothing");
  assert.ok(!calm.ai.calls.some((call) => CHOICE.test(call.user)));
});

test("design, loop: the Director would have closed the loop at the limit, an answer that is not the recommended one makes one more round, and the run does not ask again for it", async () => {
  const h = pilot({ authorChoices: { planning: "loop" } });
  const first = await h.start();
  const set = first.authorChoices;
  assert.equal(h.run(set.runId).config.rounds.count, 1, "one round a unit: this is the end of its loops");
  assert.equal(h.run(set.runId).status, "running", "stopped before the result is applied");
  assert.equal(ended(h).at(-1), "authorChoices");
  await h.answer(bold);
  await h.resume();
  const run = h.run(set.runId);
  assert.deepEqual([run.config.rounds.count, run.rounds.length, run.status], [2, 2, "approved"], "one more round than the run was set to make, then the end as it would have been");
  assert.equal(stateOf(h.store).authorChoiceDone.filter((key) => key.startsWith(`planning:loop:${set.runId}`)).length, 1, "the extra round's end is not asked");
  assert.match(run.rounds[0].decision.instructions.join(" "), CHOICE);
  assert.ok(stateOf(h.store).authorChoiceDone.includes(choiceExtensionKey(set.runId)));
});

test("design, loop: the recommended answer lets the result be applied as it is, with no extra round", async () => {
  const h = pilot({ authorChoices: { planning: "loop" } });
  const first = await h.start();
  await h.answer(recommended);
  await h.resume();
  const run = h.run(first.authorChoices.runId);
  assert.deepEqual([run.config.rounds.count, run.rounds.length, run.status], [1, 1, "approved"]);
});

test("design, chapter: nothing between the rounds; one stop when the loops of the unit are over, before the result is applied, and one round more for a choice", async () => {
  const h = pilot({ squad: "complete", authorChoices: { planning: "chapter" }, verdict: (round) => (round < 2 ? "revise" : "approve") });
  const first = await h.start();
  const set = first.authorChoices;
  assert.deepEqual([set.trigger, set.round, set.checkpoint], ["chapter", 2, `planning:chapter:${set.runId}:`], "round 1 was not asked: this is the end of the loops");
  assert.equal(h.run(set.runId).rounds.length, 2);
  assert.equal(h.run(set.runId).status, "running");
  assert.match(asked(h)[0].user, /the loops of The design of chapter 1 are over after round 2: its result is about to be applied/);
  await h.answer(bold);
  await h.resume();
  const run = h.run(set.runId);
  assert.deepEqual([run.config.rounds.count, run.rounds.length], [3, 3]);
  assert.notEqual(run.status, "running", "finalized after the extra round");
  assert.equal(asked(h).filter((call) => call.label.endsWith("planning:1")).length, 1, "and not asked again for that checkpoint");
});

test("design, chapter: all recommended finalizes as today", async () => {
  const h = pilot({ squad: "complete", authorChoices: { planning: "chapter" }, verdict: (round) => (round < 2 ? "revise" : "approve") });
  const first = await h.start();
  await h.answer(recommended);
  await h.resume();
  const run = h.run(first.authorChoices.runId);
  assert.deepEqual([run.config.rounds.count, run.rounds.length], [2, 2]);
  assert.notEqual(run.status, "running");
  assert.equal(asked(h).filter((call) => call.label.endsWith("planning:1")).length, 1);
});

test("a verdict that approves before the last round is asked at the end of the loops; a choice makes the loop go on, within its rounds", async () => {
  const h = pilot({ squad: "complete", authorChoices: { planning: "chapter" }, verdict: () => "approve" });
  const first = await h.start();
  const set = first.authorChoices;
  const run = h.run(set.runId);
  assert.ok(set.round <= run.config.rounds.count);
  if (set.round < run.config.rounds.count) {
    await h.answer(bold);
    await h.resume();
    const after = h.run(set.runId);
    assert.equal(after.config.rounds.count, run.config.rounds.count, "a round was left: no extra one");
    assert.ok(after.rounds.length > set.round);
  }
});

// ─── The three stages ───────────────────────────────────────────────────────

test("scripting: the loop of a chapter's Scripts stops with the chapter and the stage named", async () => {
  const h = pilot({ preset: "auto-scripts", off: ["design-create", "design-validate"], authorChoices: { scripting: "loop" }, chapters: [1] });
  const state = await h.start();
  assert.equal(state.status, "waiting-author", state.lastError?.message);
  const set = state.authorChoices;
  assert.deepEqual([set.stage, set.trigger, set.chapterNumber, set.unit], ["scripting", "loop", 1, "The Scripts of chapter 1"]);
  assert.equal(asked(h)[0].label, "autopilot:author-choices:scripting:1");
  assert.match(state.message, /about The Scripts of chapter 1/);
  const unit = state.editorial.selection.units.find((entry) => entry.runIds?.includes(set.runId));
  assert.equal(unit.stage, "scripting-create");
});

test("writing: the loop of a chapter's prose stops with the chapter and the stage named; a choice makes another round of its prose", async () => {
  const h = pilot({ preset: "auto-book", off: ["design-create", "design-validate", "scripting-create", "scripting-validate"], authorChoices: { writing: "loop" }, chapters: [1] });
  const state = await h.start();
  assert.equal(state.status, "waiting-author", state.lastError?.message);
  const set = state.authorChoices;
  assert.deepEqual([set.stage, set.trigger, set.chapterNumber], ["writing", "loop", 1]);
  assert.match(set.unit, /^The prose of chapter 1/);
  assert.equal(asked(h)[0].label, "autopilot:author-choices:writing:1");
  await h.answer(bold);
  await h.resume();
  assert.equal(h.run(set.runId).config.rounds.count, 2);
  assert.match(h.run(set.runId).rounds[0].decision.instructions.join(" "), CHOICE);
});

test("each stage has its own mode: only the stages that are on ask, in the order of the pilot", async () => {
  const h = pilot({ preset: "auto-book", authorChoices: { scripting: "chapter" } });
  const first = await h.start();
  assert.equal(first.authorChoices.stage, "scripting", "the design ran without asking");
  assert.ok(asked(h).every((call) => call.label.startsWith("autopilot:author-choices:scripting")));
  const all = pilot({ preset: "auto-book", authorChoices: { planning: "chapter", scripting: "chapter", writing: "chapter" } });
  await all.start();
  const { sets } = await drain(all, recommended, 30);
  const stages = [stateOf(all.store).authorChoiceHistory, []].flat().map((entry) => entry.stage);
  assert.ok(new Set(stages).has("planning") && new Set(stages).has("scripting") && new Set(stages).has("writing"), `stages asked: ${stages}`);
  assert.ok(sets.length >= 2);
});

test("the validation of the Synopsis is one run for the book: it is asked too, with the Synopsis as its unit and no chapter", async () => {
  const h = pilot({ authorChoices: { planning: "loop" }, off: ["design-create"], empty: false });
  const state = await h.start();
  assert.equal(state.status, "waiting-author", state.lastError?.message);
  assert.deepEqual([state.authorChoices.unit, state.authorChoices.chapterNumber], ["The Synopsis", undefined]);
  assert.equal(asked(h)[0].label, "autopilot:author-choices:planning");
  const unit = state.editorial.selection.units.find((entry) => entry.runIds?.includes(state.authorChoices.runId));
  assert.equal(unit.stage, "design-validate");
});

// ─── Off, and not blocking ──────────────────────────────────────────────────

test("with the option off, or with no stage on, the run never asks, never stops and never calls the director for it", async () => {
  for (const modes of [undefined, { planning: "off", scripting: "off", writing: "off" }]) {
    const h = pilot({ authorChoices: modes });
    const state = await h.start();
    assert.notEqual(state.status, "waiting-author", state.lastError?.message);
    assert.equal(asked(h).length, 0);
    assert.equal(state.authorChoices, undefined);
    assert.equal(state.authorChoiceDone, undefined);
    assert.ok(!ended(h).includes("authorChoices"));
  }
});

test("a reply with no question leaves the run going, and the checkpoint is not asked again", async () => {
  const h = pilot({ authorChoices: { planning: "loop" }, choices: () => ({ questions: [] }) });
  const state = await h.start();
  assert.notEqual(state.status, "waiting-author", state.lastError?.message);
  assert.equal(state.authorChoices, undefined);
  assert.ok(state.authorChoiceDone.some((key) => key.startsWith("planning:loop:")), "handled");
  const calls = asked(h).length;
  assert.ok(calls >= 1);
  await h.resume();
  assert.equal(asked(h).length, calls, "never twice");
});

test("a malformed reply is asked again once, and a reply that stays malformed skips the checkpoint without blocking the run", async () => {
  const h = pilot({ authorChoices: { planning: "loop" }, choices: () => ({ questions: [{ question: "Broken?", options: [option("only", "recommended")] }] }) });
  const state = await h.start();
  assert.notEqual(state.status, "waiting-author", state.lastError?.message);
  assert.equal(state.authorChoices, undefined);
  assert.ok(state.authorChoiceDone.some((key) => key.startsWith("planning:loop:")), "skipped means handled");
  assert.equal(asked(h).length % 2, 0, "two tries for each checkpoint");
  const skipped = h.events.filter((event) => event.type === "insight" && event.code === "authorChoicesSkipped");
  assert.ok(skipped.length >= 1);
  assert.equal(skipped[0].tone, "warning");
});

test("a reply of nine questions is asked whole, and answered with nine answers", async () => {
  const h = pilot({ authorChoices: { planning: "loop" }, choices: () => ({ questions: Array.from({ length: 9 }, (_, index) => question(`Fork ${index + 1}?`)) }) });
  const state = await h.start();
  assert.equal(state.status, "waiting-author", state.lastError?.message);
  assert.equal(state.authorChoices.questions.length, 9);
  assert.ok(asked(h)[0].maxOutputTokens >= 9000, "the budget of the call fits many questions");
  const next = await h.answer((entry) => (Number(entry.id.slice(1)) % 2 ? bold(entry) : recommended(entry)));
  assert.equal(next.authorChoiceHistory.at(-1).answers.length, 9);
  assert.equal(next.authorChoiceEffect.instructions.length, 5);
});

test("a reply of twenty-five questions is cut to twenty", async () => {
  const h = pilot({ authorChoices: { planning: "loop" }, choices: () => ({ questions: Array.from({ length: 25 }, (_, index) => question(`Fork ${index + 1}?`)) }) });
  const state = await h.start();
  assert.equal(state.authorChoices.questions.length, AUTHOR_CHOICE_MAX_QUESTIONS);
  const next = await h.answer((entry) => bold(entry));
  assert.equal(next.authorChoiceEffect.instructions.length, AUTHOR_CHOICE_INSTRUCTIONS_MAX, "twenty bold answers are twenty instructions: the cap of the instructions is its own");
});

test("a reply cut by the output limit is asked again once, shorter, and the questions are not lost", async () => {
  const cut = () => Object.assign(new Error("The reply was cut by the output token limit."), { truncated: true });
  let calls = 0;
  const h = pilot({ authorChoices: { planning: "loop" }, answer: (request) => {
    if (request.json?.name !== "author_choices") return undefined;
    calls += 1;
    if (calls === 1) throw cut();
    return { questions: [question("Short one?"), question("Short two?")] };
  } });
  const state = await h.start();
  assert.equal(state.status, "waiting-author", state.lastError?.message);
  assert.equal(state.authorChoices.questions.length, 2);
  assert.equal(asked(h).length, 2);
  assert.match(asked(h)[1].user, /cut because it was too long[\s\S]*only the most decisive forks/);
  assert.match(asked(h)[1].label, /:shorter$/);
});

test("a reply that is cut twice skips the checkpoint, says so, and does not block the run", async () => {
  const h = pilot({ authorChoices: { planning: "loop" }, answer: (request) => {
    if (request.json?.name === "author_choices") throw Object.assign(new Error("cut"), { truncated: true });
    return undefined;
  } });
  const state = await h.start();
  assert.notEqual(state.status, "waiting-author", state.lastError?.message);
  assert.ok(state.authorChoiceDone.some((key) => key.startsWith("planning:loop:")), "skipped means handled");
  assert.ok(h.events.some((event) => event.type === "insight" && event.code === "authorChoicesSkipped"));
});

test("a reply that is not cut and fails otherwise is not retried as a cut one", async () => {
  let calls = 0;
  const h = pilot({ authorChoices: { planning: "loop" }, answer: (request) => {
    if (request.json?.name === "author_choices") { calls += 1; throw new Error("boom"); }
    return undefined;
  } });
  await h.start();
  assert.equal(asked(h).filter((call) => /:shorter$/.test(call.label)).length, 0);
  assert.ok(calls >= 1);
});

test("a malformed reply that the retry repairs is asked", async () => {
  const h = pilot({ authorChoices: { planning: "loop" }, choices: (_request, count) => (count === 1 ? { questions: [{ question: "Broken?", options: [] }] } : { questions: [question()] }) });
  const state = await h.start();
  assert.equal(state.status, "waiting-author", state.lastError?.message);
  assert.equal(state.authorChoices.questions.length, 1);
  assert.equal(asked(h).length, 2);
  assert.match(asked(h)[1].user, /previous reply to this request was rejected/);
});

test("the questions are repaired on the way in: two recommended and an unmarked one still make a valid set", async () => {
  const h = pilot({ authorChoices: { planning: "loop" }, choices: () => ({ questions: [question("One?", [option("A", "recommended"), option("B", "recommended"), option("C", "valid")]), question("Two?", [option("A", "valid"), option("B", "bold"), option("C", "valid")])] }) });
  const state = await h.start();
  for (const entry of state.authorChoices.questions) assert.equal(entry.options.filter((candidate) => candidate.kind === "recommended").length, 1);
  assert.deepEqual(state.authorChoices.questions.map((entry) => entry.id), ["q1", "q2"]);
});

test("the questions of a book in Italian are asked in its language", async () => {
  const h = pilot({ authorChoices: { planning: "loop" }, language: "it" });
  const state = await h.start();
  assert.equal(state.status, "waiting-author", state.lastError?.message);
  assert.match(asked(h)[0].system, /Italian/);
  assert.match(state.message, /Il direttore ha una scelta per te su /);
  assert.match(asked(h)[0].user, /Write everything in Italian/);
});

// ─── The stop: waiting, restart, holds ──────────────────────────────────────

test("the run stays waiting and a restart neither asks again nor loses the questions; after the answer a restart does not ask the checkpoint twice", async () => {
  const h = pilot({ squad: "complete", authorChoices: { planning: "loop" }, verdict: (round) => (round < 2 ? "revise" : "approve") });
  const first = await h.start();
  const id = first.authorChoices.id;
  const calls = h.ai.calls.length;
  const again = await h.resume();
  assert.equal(again.status, "waiting-author");
  assert.equal(again.authorChoices.id, id);
  assert.equal(h.ai.calls.length, calls, "no call was made");
  const other = new TestingAutopilotSession({ bookId: "book", store: h.store, ai: h.ai, host: "browser", hostLabel: "restarted", retryDelayMs: 0, now: () => new Date(NOW.getTime() + 500_000) });
  await other.start();
  await other.waitForIdle();
  assert.equal(stateOf(h.store).authorChoices.id, id);
  assert.equal(h.ai.calls.length, calls);
  await other.answerChoices({ setId: id, answers: [recommended(first.authorChoices.questions[0])] });
  await other.start();
  await other.waitForIdle();
  const keys = stateOf(h.store).authorChoiceDone;
  assert.equal(new Set(keys).size, keys.length);
  const ofRun = keys.filter((key) => key.startsWith(`planning:loop:${first.authorChoices.runId}:`));
  assert.equal(asked(h).filter((call) => call.label === "autopilot:author-choices:planning:1").length, ofRun.length, "one call for each checkpoint of the run, restarts or not");
  assert.equal(h.run(first.authorChoices.runId).rounds.length >= 2, true, "the run went on where it stopped");
});

test("a pause, a stop and a cancel while the run waits behave as with a question: the run is not running and the questions stay", async () => {
  const h = pilot({ authorChoices: { planning: "loop" } });
  const waitingState = await h.start();
  assert.equal(h.host.running, false);
  await h.host.pause("now");
  await h.host.pause("cancel");
  const after = stateOf(h.store);
  assert.equal(after.authorChoices.id, waitingState.authorChoices.id);
  assert.notEqual(after.status, "running");
});

test("a stop for the author's choices and a hold of the stage are different things: the choices stop first, the stage-end pause comes after them, and the pilot resumes where it stopped", async () => {
  const h = pilot({ authorChoices: { planning: "loop" }, plan: { confirmEach: true } });
  const first = await h.start();
  assert.equal(first.status, "waiting-author");
  assert.equal(first.editorial.selection.hold, undefined, "no hold: the stage is still running");
  assert.equal(ended(h).at(-1), "authorChoices");
  await h.answer(recommended);
  const second = await h.resume();
  assert.equal(second.status, "paused");
  assert.equal(ended(h).at(-1), "stageEnd");
  assert.deepEqual(second.editorial.selection.hold, { stage: "design-create", kind: "stage-end" });
  assert.equal(second.authorChoices, undefined);
});

test("answering choices that are not open is refused, and so is answering twice", async () => {
  const h = pilot({ authorChoices: { planning: "loop" } });
  const state = await h.start();
  await assert.rejects(h.host.answerChoices({ setId: "stale", answers: [] }), /no longer open/);
  await h.host.answerChoices({ setId: state.authorChoices.id, answers: [] });
  await assert.rejects(h.host.answerChoices({ setId: state.authorChoices.id, answers: [] }), /no longer open/);
});

// ─── A live option ──────────────────────────────────────────────────────────

test("the option changes while a run goes on: the next checkpoint follows it", async () => {
  const h = pilot({ authorChoices: undefined });
  let changed = false;
  h.host.subscribe((event) => {
    if (changed || event.type !== "task-finished") return;
    changed = true;
    void h.host.updateOptions({ authorChoices: { planning: "loop" } });
  });
  const state = await h.start();
  assert.equal(state.options.authorChoices.planning, "loop", "saved at once, also with the run going");
  assert.equal(state.status, "waiting-author", state.lastError?.message);
  assert.match(state.authorChoices.checkpoint, /^planning:loop:run-/);
});

test("the option is saved by updateOptions with no run, merged by stage, and a stage turned off stops asking", async () => {
  const h = pilot();
  await h.host.updateOptions({ authorChoices: { planning: "loop", writing: "chapter" } });
  await h.host.updateOptions({ authorChoices: { writing: "off" } });
  assert.deepEqual(stateOf(h.store).options.authorChoices, { planning: "loop", scripting: "off", writing: "off" });
  await h.host.updateOptions({ authorChoices: null });
  assert.equal(stateOf(h.store).options.authorChoices, undefined);
});
