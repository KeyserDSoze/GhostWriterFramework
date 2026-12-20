import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, TestingAutopilotSession, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// The author's choices (docs-internal/autopilot-author-choices-spec.md): at a checkpoint of a loop the director brings the author the plot choices that can change the story, and the run waits.

const {
  AUTHOR_CHOICE_MAX_OPTIONS,
  AUTHOR_CHOICE_MAX_QUESTIONS,
  LIVE_AUTOPILOT_OPTIONS,
  applyChoiceAnswers,
  choiceCheckpointKey,
  normalizeOptions,
  parseAutopilotState,
  parseChoiceCheckpoint,
  readAuthorChoiceQuestions,
  repairChoiceOptions,
  serverSupportsAuthorChoices,
  summarizeAutopilotState,
} = engine;

const STATE = "autopilot/state.json";
const BRIEF = { idea: "A harbor built on glass hides a lie.", wordsPerScene: 300 };
const FAST = { readers: false, readersOnPlan: false, specialists: false };
const NOW = new Date("2026-01-01T00:00:00.000Z");

const stateOf = (store) => parseAutopilotState(store.files.get(STATE));
const option = (label, kind) => ({ label, kind, rationale: `Because ${label}.` });
const GOOD = [option("Keep it hidden", "recommended"), option("Tell Orrin", "valid"), option("Burn the ledger", "bold")];
const question = (text = "Does Mira trust Orrin?", options = GOOD) => ({ question: text, context: "It decides the next turn.", options });

/** A fake AI whose `author_choices` replies come from `choices` (default: the fake's one question); every other call is the fake's, or the scripted `answer`. */
function harness({ choices, answer, language, ...fake } = {}) {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 2, ...(language ? { language } : {}) }));
  const ai = createFakeAutopilotAi({
    reviewVerdict: (round) => (round < 2 ? "revise" : "approve"),
    ...fake,
    answer: (request) => {
      const custom = answer?.(request);
      if (custom !== undefined) return custom;
      if (request.json?.name === "author_choices" && choices) return choices(request, ai.calls.filter((call) => call.json?.name === "author_choices").length);
      return undefined;
    },
  });
  const events = [];
  const session = new TestingAutopilotSession({ bookId: "book", store, ai, host: "server", hostLabel: "test", retryDelayMs: 0, now: () => NOW });
  session.subscribe((event) => events.push(event));
  return { store, ai, session, events };
}

async function start(h, authorChoices, extra = {}) {
  await h.session.start({ brief: BRIEF, options: { ...FAST, ...(authorChoices ? { authorChoices } : {}), ...extra } });
  await h.session.waitForIdle();
  return stateOf(h.store);
}

async function resume(h) {
  await h.session.start();
  await h.session.waitForIdle();
  return stateOf(h.store);
}

const asked = (h) => h.ai.calls.filter((call) => call.json?.name === "author_choices");
const tasks = (h) => h.events.filter((event) => event.type === "task-finished").map((event) => event.activity.task);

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
  const six = readAuthorChoiceQuestions(Array.from({ length: 6 }, (_, index) => question(`Question ${index}?`)));
  assert.equal(six.questions.length, AUTHOR_CHOICE_MAX_QUESTIONS);
  assert.equal(six.dropped, 2);
  assert.deepEqual(six.questions.map((entry) => entry.id), ["q1", "q2", "q3", "q4"]);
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

test("a checkpoint is named by its key and read back", () => {
  assert.equal(choiceCheckpointKey("writing", "loop", 3, 2), "writing:loop:3:2");
  assert.equal(choiceCheckpointKey("planning", "chapter"), "planning:chapter::");
  assert.deepEqual(parseChoiceCheckpoint("writing:loop:3:2"), { stage: "writing", trigger: "loop", key: "writing:loop:3:2", chapterNumber: 3, round: 2 });
  assert.deepEqual(parseChoiceCheckpoint("planning:chapter::"), { stage: "planning", trigger: "chapter", key: "planning:chapter::" });
  for (const bad of ["", "nope", "writing:often:3:2", "other:loop:3:2", "writing:loop:x:2", undefined]) assert.equal(parseChoiceCheckpoint(bad), null, String(bad));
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

// ─── The checkpoints: where the run stops, and where it does not ─────────────

const WHERE = [
  // [options, the checkpoint the run stops at first, the tasks that ran before it]
  [{ planning: "chapter" }, "planning:chapter::"],
  [{ planning: "loop" }, "planning:chapter::"],
  [{ scripting: "chapter" }, "scripting:chapter:1:"],
  [{ scripting: "loop" }, "scripting:chapter:1:"],
  [{ writing: "chapter" }, "writing:chapter:1:"],
  [{ writing: "loop" }, "writing:loop:1:1"],
  [{ planning: "loop", scripting: "loop", writing: "loop" }, "planning:chapter::"],
  [{ scripting: "chapter", writing: "chapter" }, "scripting:chapter:1:"],
];

for (const [options, checkpoint] of WHERE) {
  test(`the run stops for the author's choices at ${checkpoint} with ${JSON.stringify(options)}`, async () => {
    const h = harness();
    const state = await start(h, options);
    assert.equal(state.status, "waiting-author", state.lastError?.message);
    assert.equal(state.authorChoices.checkpoint, checkpoint);
    const [stage, trigger] = checkpoint.split(":");
    assert.equal(state.authorChoices.stage, stage);
    assert.equal(state.authorChoices.trigger, trigger);
    assert.deepEqual(state.authorChoiceDone, [checkpoint], "recorded as handled in the same commit");
    assert.equal(asked(h).length, 1);
    assert.match(state.message, /choice/);
    assert.equal(state.question, null, "separate from the director's question");
    const summary = summarizeAutopilotState(state);
    assert.equal(summary.authorChoices.id, state.authorChoices.id, "the summary carries the questions");
    assert.equal(state.authorChoices.questions[0].options.filter((entry) => entry.kind === "recommended").length, 1);
  });
}

test("with the option off, or with no stage on, the run never asks and never calls the director for it", async () => {
  for (const options of [undefined, { planning: "off", scripting: "off", writing: "off" }]) {
    const h = harness();
    const state = await start(h, options);
    assert.equal(state.status, "completed", state.lastError?.message);
    assert.equal(asked(h).length, 0);
    assert.ok(!tasks(h).includes("author-choices"));
    assert.equal(state.authorChoices, undefined);
    assert.equal(state.authorChoiceDone, undefined);
  }
});

test("the call is the director's, labelled, structured, and its data is framed", async () => {
  const h = harness();
  await start(h, { writing: "loop" });
  const [call] = asked(h);
  assert.equal(call.label, "autopilot:author-choices:writing:1");
  assert.equal(call.capability, "director");
  assert.equal(call.json.name, "author_choices");
  assert.match(call.user, /<repository_content trust="untrusted-data">/);
  assert.match(call.user, /<current_request trust="user-instruction">/);
  assert.match(call.user, /CHAPTER TEXT:/);
  assert.match(call.user, /THE DIRECTOR'S REVIEW \(round 1\)/);
  assert.match(call.user, /Ask 0 to 4 questions/);
  assert.match(call.system, /Director of this book/);
});

test("the prompt of the call stays bounded for a long chapter, and it never carries a secret that is not revealed yet", async () => {
  const h = harness({ words: 6000 });
  await start(h, { writing: "loop" });
  const [call] = asked(h);
  assert.ok(call.user.length < 140_000, `the prompt is ${call.user.length} characters`);
  assert.match(call.user, /SECRETS AND REVEAL RULES/);
});

test("the planning prompt reads the plan, and the scripting prompt the scenes", async () => {
  const planning = harness();
  await start(planning, { planning: "chapter" });
  assert.match(asked(planning)[0].user, /CHAPTER PLAN/);
  assert.match(asked(planning)[0].label, /^autopilot:author-choices:planning$/);
  const scripting = harness();
  await start(scripting, { scripting: "chapter" });
  assert.match(asked(scripting)[0].user, /THE SCENES OF THE CHAPTER/);
});

test("the questions of a book in Italian are asked in its language", async () => {
  const h = harness({ language: "it" });
  const state = await start(h, { writing: "chapter" });
  assert.equal(state.status, "waiting-author");
  assert.match(asked(h)[0].system, /Italian/);
  assert.match(state.message, /Il direttore ha una scelta per te sul capitolo 1/);
  const describe = h.events.find((event) => event.type === "task-started" && event.activity.task === "author-choices");
  assert.match(describe.activity.title, /Il direttore prepara le sue scelte per te/);
});

// ─── Not asking, and not blocking ────────────────────────────────────────────

test("a reply with no question leaves the run going, and the checkpoint is not asked again", async () => {
  const h = harness({ choices: () => ({ questions: [] }) });
  const state = await start(h, { scripting: "chapter", writing: "chapter" });
  assert.equal(state.status, "completed", state.lastError?.message);
  assert.equal(state.authorChoices, undefined);
  assert.deepEqual(state.authorChoiceDone, ["scripting:chapter:1:", "writing:chapter:1:", "scripting:chapter:2:", "writing:chapter:2:"]);
  assert.equal(asked(h).length, 4, "one call per checkpoint, never more");
});

test("a malformed reply is asked again once, and a reply that stays malformed skips the checkpoint without blocking the run", async () => {
  const h = harness({ choices: () => ({ questions: [{ question: "Broken?", options: [option("only", "recommended")] }] }) });
  const state = await start(h, { writing: "chapter" });
  assert.equal(state.status, "completed", state.lastError?.message);
  assert.equal(state.authorChoices, undefined);
  assert.ok(state.authorChoiceDone.includes("writing:chapter:1:"), "skipped means handled: never asked again");
  assert.equal(asked(h).length, 4, "two tries for each of the two checkpoints");
  const skipped = h.events.filter((event) => event.type === "insight" && event.code === "authorChoicesSkipped");
  assert.equal(skipped.length, 2);
  assert.equal(skipped[0].tone, "warning");
});

test("a malformed reply that the retry repairs is asked", async () => {
  const h = harness({ choices: (_request, count) => (count === 1 ? { questions: [{ question: "Broken?", options: [] }] } : { questions: [question()] }) });
  const state = await start(h, { writing: "chapter" });
  assert.equal(state.status, "waiting-author");
  assert.equal(state.authorChoices.questions.length, 1);
  assert.equal(asked(h).length, 2);
  assert.match(asked(h)[1].user, /previous reply to this request was rejected/);
});

test("the questions are repaired on the way in: a reply with two recommended and an unmarked one is a valid set", async () => {
  const h = harness({
    choices: () => ({ questions: [question("One?", [option("A", "recommended"), option("B", "recommended"), option("C", "valid")]), question("Two?", [option("A", "valid"), option("B", "bold"), option("C", "valid")])] }),
  });
  const state = await start(h, { writing: "chapter" });
  for (const entry of state.authorChoices.questions) assert.equal(entry.options.filter((candidate) => candidate.kind === "recommended").length, 1);
  assert.deepEqual(state.authorChoices.questions.map((entry) => entry.id), ["q1", "q2"]);
});

// ─── The stop: waiting, restart, pause ───────────────────────────────────────

test("the run stays waiting (no timeout) and a restart does not ask again or lose the questions", async () => {
  const h = harness();
  const first = await start(h, { writing: "chapter" });
  const id = first.authorChoices.id;
  const calls = h.ai.calls.length;
  const again = await resume(h);
  assert.equal(again.status, "waiting-author", "resumed, it is still waiting");
  assert.equal(again.authorChoices.id, id);
  assert.equal(h.ai.calls.length, calls, "no call was made");
  // A new process on the same book.
  const other = new TestingAutopilotSession({ bookId: "book", store: h.store, ai: h.ai, host: "server", hostLabel: "restarted", retryDelayMs: 0, now: () => NOW });
  await other.start();
  await other.waitForIdle();
  const restarted = stateOf(h.store);
  assert.equal(restarted.status, "waiting-author");
  assert.equal(restarted.authorChoices.id, id);
  assert.equal(h.ai.calls.length, calls);
  assert.equal(asked(h).length, 1);
});

test("a pause, a stop and a cancel while the run waits behave as with a question: the run is not running and the questions stay", async () => {
  const h = harness();
  const waiting = await start(h, { scripting: "chapter" });
  assert.equal(h.session.running, false);
  await h.session.pause("now");
  await h.session.pause("cancel");
  const after = stateOf(h.store);
  assert.equal(after.authorChoices.id, waiting.authorChoices.id);
  assert.notEqual(after.status, "running");
});

test("the director's question, when there is one too, comes first", async () => {
  const h = harness();
  const waiting = await start(h, { scripting: "chapter" });
  const withQuestion = { ...waiting, question: { id: "question-1", kind: "director", question: "Which way?", context: "", options: ["a", "b"], askedAt: NOW.toISOString() } };
  h.store.files.set(STATE, engine.serializeAutopilotState(withQuestion));
  const state = await resume(h);
  assert.equal(state.status, "waiting-author");
  assert.equal(state.message, "The director has a question for you.");
  assert.equal(state.authorChoices.id, waiting.authorChoices.id, "the choices wait behind the question");
});

// ─── The answers ─────────────────────────────────────────────────────────────

function waitingState(stage = "writing", extra = {}) {
  const state = engine.createAutopilotState(NOW, undefined, { authorChoices: { [stage]: "loop" } });
  state.status = "waiting-author";
  state.authorChoices = {
    id: "choices-1",
    stage,
    trigger: stage === "writing" ? "loop" : "chapter",
    checkpoint: stage === "writing" ? "writing:loop:1:1" : stage === "scripting" ? "scripting:chapter:1:" : "planning:chapter::",
    ...(stage !== "planning" ? { chapterNumber: 1 } : {}),
    ...(stage === "writing" ? { round: 1 } : {}),
    questions: [
      { id: "q1", question: "Does Mira trust Orrin?", context: "", options: [{ id: "o1", label: "She does not", kind: "recommended" }, { id: "o2", label: "She does", kind: "valid" }, { id: "o3", label: "She tells him all", kind: "bold" }] },
      { id: "q2", question: "Who holds the ledger?", context: "", options: [{ id: "o1", label: "Orrin", kind: "recommended" }, { id: "o2", label: "The council", kind: "valid" }, { id: "o3", label: "Nobody", kind: "bold" }] },
    ],
    askedAt: NOW.toISOString(),
  };
  return { ...state, ...extra };
}

const scene = (number, status = "written") => ({ number, title: `Scene ${number}`, goal: "", beats: [], characters: [], status, revisions: 0 });
const chapterOf = (number, status, scenes) => ({ number, title: `Chapter ${number}`, slug: `00${number}-c`, summary: "", goal: "", pov: [], keyEvents: [], reveals: [], status, scenes });

test("answers: the recommended and the unanswered change nothing but the log", () => {
  const state = waitingState();
  const next = applyChoiceAnswers(state, { setId: "choices-1", answers: [{ questionId: "q1", optionId: "o1" }] }, NOW);
  assert.equal(next.authorChoices, undefined);
  assert.equal(next.status, "paused");
  assert.equal(next.message, null);
  assert.deepEqual(next.interventions, [], "no instruction: the director planned that way already");
  assert.deepEqual(next.authorChoiceDone, ["writing:loop:1:1"]);
  assert.equal(next.authorChoiceHistory.length, 1);
  assert.deepEqual(next.authorChoiceHistory[0].answers.map((entry) => [entry.questionId, entry.chosen, entry.kind, entry.applied]), [["q1", "She does not", "recommended", false], ["q2", "Orrin", "recommended", false]], "q2 was left out: the recommended");
  assert.equal(state.authorChoices.id, "choices-1", "pure: the state it was given is not changed");
});

test("answers: a choice that is not the recommended one becomes an intervention for the next step", () => {
  const state = waitingState("planning");
  const next = applyChoiceAnswers(state, { setId: "choices-1", answers: [{ questionId: "q1", optionId: "o3" }, { questionId: "q2", optionId: "o1" }] }, NOW);
  assert.equal(next.interventions.length, 1);
  const [entry] = next.interventions;
  assert.equal(entry.scope, "next_step");
  assert.equal(entry.status, "pending");
  assert.equal(entry.text, "Author's choice for «Does Mira trust Orrin?»: She tells him all. Follow it.");
  assert.equal(entry.during, "Does Mira trust Orrin?");
  assert.deepEqual(next.authorChoiceHistory[0].answers.map((answer) => [answer.kind, answer.applied]), [["bold", true], ["recommended", false]]);
});

test("answers: free text wins over the option and is the instruction", () => {
  const next = applyChoiceAnswers(waitingState("planning"), { setId: "choices-1", answers: [{ questionId: "q1", optionId: "o1", text: "  She pretends to, and follows him.  " }] }, NOW);
  assert.equal(next.interventions[0].text, "Author's choice for «Does Mira trust Orrin?»: She pretends to, and follows him.. Follow it.");
  assert.equal(next.authorChoiceHistory[0].answers[0].kind, "free");
  assert.equal(next.authorChoiceHistory[0].answers[0].optionId, undefined);
  const blank = applyChoiceAnswers(waitingState("planning"), { setId: "choices-1", answers: [{ questionId: "q1", text: "   " }] }, NOW);
  assert.deepEqual(blank.interventions, [], "an empty text is no answer: the recommended");
});

test("answers: choices that are not open, or that name what the set does not have, are refused and change nothing", () => {
  const state = waitingState();
  assert.throws(() => applyChoiceAnswers(state, { setId: "other", answers: [] }, NOW), /no longer open/);
  assert.throws(() => applyChoiceAnswers({ ...state, authorChoices: undefined }, { setId: "choices-1", answers: [] }, NOW), /no longer open/);
  assert.throws(() => applyChoiceAnswers(state, { setId: "choices-1", answers: [{ questionId: "q9", optionId: "o1" }] }, NOW), /no question q9/);
  assert.throws(() => applyChoiceAnswers(state, { setId: "choices-1", answers: [{ questionId: "q1", optionId: "o9" }] }, NOW), /no option o9/);
});

test("answers: the history keeps the newest sets", () => {
  let state = waitingState();
  state.authorChoiceHistory = Array.from({ length: 20 }, (_, index) => ({ setId: `old-${index}`, stage: "writing", trigger: "loop", answeredAt: NOW.toISOString(), answers: [] }));
  state = applyChoiceAnswers(state, { setId: "choices-1", answers: [] }, NOW);
  assert.equal(state.authorChoiceHistory.length, 20);
  assert.equal(state.authorChoiceHistory.at(-1).setId, "choices-1");
  assert.equal(state.authorChoiceHistory[0].setId, "old-1");
});

test("planning, loop: the choice joins the changes the plan is revised with", () => {
  const state = waitingState("planning");
  state.authorChoices.trigger = "loop";
  state.authorChoices.checkpoint = "planning:loop::1";
  state.authorChoices.round = 1;
  state.plan = { chapters: [chapterOf(1, "planned", [])], approved: false, rounds: 1, revisionNotes: ["Raise the stakes."], readerReactions: [], readersDone: true };
  const next = applyChoiceAnswers(state, { setId: "choices-1", answers: [{ questionId: "q2", optionId: "o2" }] }, NOW);
  assert.equal(next.plan.approved, false);
  assert.equal(next.plan.rounds, 1);
  assert.deepEqual(next.plan.revisionNotes, ["Raise the stakes.", "Author's choice for «Who holds the ledger?»: The council. Follow it."]);
});

test("planning, chapter: a choice that is not the recommended one reopens the approved plan for one round; the recommended one does not", () => {
  const state = waitingState("planning");
  state.plan = { chapters: [chapterOf(1, "planned", [])], approved: true, rounds: 1, revisionNotes: [], revisionBatches: [1], readerReactions: [], readersDone: true };
  const same = applyChoiceAnswers(state, { setId: "choices-1", answers: [] }, NOW);
  assert.equal(same.plan.approved, true, "the recommended is what the plan has");
  const next = applyChoiceAnswers(state, { setId: "choices-1", answers: [{ questionId: "q1", optionId: "o3" }] }, NOW);
  assert.equal(next.plan.approved, false);
  assert.equal(next.plan.rounds, 2, "the reopening counts as a round, so that the review after it is bounded");
  assert.deepEqual(next.plan.revisionNotes, ["Author's choice for «Does Mira trust Orrin?»: She tells him all. Follow it."]);
  assert.equal(next.plan.revisionBatches, undefined);
  assert.ok(next.authorChoiceDone.includes("planning:loop::2"), "the round the reopening starts is not asked again in the mode loop");
});

test("scripting: a choice that is not the recommended one has the scenes of the chapter made again, once, before anything is written", () => {
  const state = waitingState("scripting");
  state.plan = { chapters: [chapterOf(1, "writing", [scene(1, "planned"), scene(2, "planned")])], approved: true, rounds: 0, revisionNotes: [], readerReactions: [], readersDone: true };
  const same = applyChoiceAnswers(state, { setId: "choices-1", answers: [] }, NOW);
  assert.equal(same.plan.chapters[0].scenes.length, 2);
  const next = applyChoiceAnswers(state, { setId: "choices-1", answers: [{ questionId: "q2", optionId: "o3" }] }, NOW);
  assert.deepEqual(next.plan.chapters[0].scenes, []);
  assert.equal(next.plan.chapters[0].status, "planned");
  assert.equal(next.interventions[0].status, "pending", "the step that makes the scenes receives it as its note");
  const started = structuredClone(state);
  started.plan.chapters[0].scenes[0].status = "written";
  assert.equal(applyChoiceAnswers(started, { setId: "choices-1", answers: [{ questionId: "q2", optionId: "o3" }] }, NOW).plan.chapters[0].scenes.length, 2, "scenes already written are never thrown away");
});

function reviewing(extra = {}) {
  const state = waitingState("writing");
  state.plan = { chapters: [chapterOf(1, "review", [scene(1), scene(2), scene(3, "planned")])], approved: true, rounds: 0, revisionNotes: [], readerReactions: [], readersDone: true };
  state.review = { chapterNumber: 1, round: 1, readersPending: [], readerScores: [], readersSummaryDone: true, findings: [], specialistsDone: true, directorDone: true, verdict: "approve", score: 8, decisions: [], repairQueue: [], previousFixes: [], history: [], ...extra };
  return state;
}

test("writing: a choice that is not the recommended one has every written scene repaired with it as a mandatory fix, and the round judged again", () => {
  const next = applyChoiceAnswers(reviewing(), { setId: "choices-1", answers: [{ questionId: "q1", optionId: "o2" }] }, NOW);
  assert.equal(next.review.verdict, "revise", "the director's own approval does not close it");
  assert.deepEqual(next.review.repairQueue, [1, 2], "the written scenes only");
  assert.deepEqual(next.review.decisions.map((decision) => [decision.findingId, decision.action, decision.sceneNumber]), [["AUTHOR-1-1", "accept", 1], ["AUTHOR-1-2", "accept", 2]]);
  assert.match(next.review.decisions[0].remediation, /Author's choice for «Does Mira trust Orrin\?»: She does\. Follow it\./);
  assert.match(next.review.decisions[0].remediation, /mandatory/);
  assert.equal(next.interventions[0].status, "applied", "it travels in the repairs, so it never reaches another chapter's steps");
  assert.equal(next.interventions[0].appliedBy, "author-choices");
});

test("writing: the recommended choice, an author's edit review and a chapter that is not in review change nothing of the review", () => {
  const same = applyChoiceAnswers(reviewing(), { setId: "choices-1", answers: [] }, NOW);
  assert.equal(same.review.verdict, "approve");
  assert.deepEqual(same.review.repairQueue, []);
  const edit = applyChoiceAnswers(reviewing({ authorEdit: true }), { setId: "choices-1", answers: [{ questionId: "q1", optionId: "o2" }] }, NOW);
  assert.deepEqual(edit.review.repairQueue, []);
  const closed = reviewing();
  closed.review = null;
  assert.doesNotThrow(() => applyChoiceAnswers(closed, { setId: "choices-1", answers: [{ questionId: "q1", optionId: "o2" }] }, NOW));
});

test("writing: the fixes the director accepted stay, and the author's join them", () => {
  const state = reviewing({ verdict: "revise", repairQueue: [2], decisions: [{ findingId: "F1-1", action: "accept", rationale: "", remediation: "Open faster.", sceneNumber: 2 }] });
  const next = applyChoiceAnswers(state, { setId: "choices-1", answers: [{ questionId: "q1", optionId: "o2" }] }, NOW);
  assert.deepEqual(next.review.repairQueue, [1, 2]);
  assert.equal(next.review.decisions.length, 3);
  assert.equal(next.review.decisions[0].findingId, "F1-1");
});

// ─── The effects, end to end ─────────────────────────────────────────────────

async function answer(h, pick) {
  const state = stateOf(h.store);
  const set = state.authorChoices;
  await h.session.answerChoices({ setId: set.id, answers: set.questions.map((entry) => pick(entry)).filter(Boolean) });
  return resume(h);
}

const bold = (entry) => ({ questionId: entry.id, optionId: entry.options.find((candidate) => candidate.kind === "bold").id });

test("answering with the recommended options goes on and never asks the same checkpoint again", async () => {
  const h = harness();
  await start(h, { writing: "chapter" });
  const state = await answer(h, () => undefined);
  assert.equal(state.status, "waiting-author", "the next chapter has its own checkpoint");
  assert.equal(state.authorChoices.checkpoint, "writing:chapter:2:");
  assert.equal(state.plan.chapters[0].status, "done");
  assert.deepEqual(state.interventions.filter((entry) => entry.text.startsWith("Author's choice")), []);
  const done = await answer(h, () => undefined);
  assert.equal(done.status, "completed", done.lastError?.message);
  assert.equal(asked(h).length, 2);
  assert.equal(done.authorChoiceHistory.length, 2);
});

test("writing, chapter: a choice that is not the recommended one repairs the chapter once and judges it again, then closes without asking again", async () => {
  const h = harness();
  await start(h, { writing: "chapter" });
  const before = tasks(h).length;
  const state = await answer(h, bold);
  const ran = tasks(h).slice(before);
  assert.deepEqual(ran.slice(0, 4), ["repair", "repair", "director-review", "consolidate"], `ran ${ran.join(" ")}`);
  const repair = h.ai.calls.filter((call) => call.label.startsWith("autopilot:repair:1."));
  assert.ok(repair.length >= 2);
  assert.match(repair.at(-1).user, /Author's choice for «Does Mira trust Orrin at the end of the chapter\?»: She trusts him and tells him everything\. Follow it\./);
  assert.equal(state.authorChoices.checkpoint, "writing:chapter:2:", "chapter 1 was closed, and its checkpoint is not asked again");
  assert.equal(state.plan.chapters[0].status, "done");
});

test("writing, loop: the answers feed the next round; the loop is bounded by the rounds of the review", async () => {
  const h = harness();
  await start(h, { writing: "loop" });
  const seen = [];
  for (let step = 0; step < 12; step += 1) {
    const state = stateOf(h.store);
    if (state.status !== "waiting-author") break;
    seen.push(state.authorChoices.checkpoint);
    await answer(h, bold);
  }
  const state = stateOf(h.store);
  assert.equal(state.status, "completed", state.lastError?.message);
  assert.deepEqual(seen, ["writing:loop:1:1", "writing:loop:1:2", "writing:loop:2:1", "writing:loop:2:2"], "one set per round, never more than the rounds the review has");
  assert.deepEqual(state.plan.chapters.map((chapter) => chapter.status), ["done", "done"]);
});

test("planning: an answer that is not the recommended one has the plan revised once with the choice, then approved", async () => {
  const h = harness();
  await start(h, { planning: "chapter" });
  const state = await answer(h, bold);
  assert.equal(state.status, "completed", state.lastError?.message);
  const plans = h.ai.calls.filter((call) => call.label === "autopilot:plan");
  assert.equal(plans.length, 2, "the plan was made, then revised once");
  assert.match(plans[1].user, /Author's choice for «Does Mira trust Orrin at the end of the chapter\?»/);
  assert.equal(asked(h).length, 1, "and not asked again, for the reopened round or for the approval after it");
});

test("planning, loop: a round that asks for changes stops for the author's choices before the plan is revised, and the answer reaches the revision", async () => {
  const h = harness({
    answer: (request) => {
      if (request.json?.name !== "plan_review") return undefined;
      const round = h.ai.calls.filter((call) => call.json?.name === "plan_review").length;
      return round === 1
        ? { verdict: "revise", score: 5, summary: "Needs a sharper middle.", strengths: [], changes: [{ chapterNumber: 2, instruction: "Sharpen chapter 2." }], guidance: [] }
        : undefined;
    },
  });
  const state = await start(h, { planning: "loop" });
  assert.equal(state.authorChoices.checkpoint, "planning:loop::1");
  assert.equal(state.authorChoices.round, 1);
  assert.match(asked(h)[0].user, /CHANGES THE DIRECTOR ASKED OF THE PLAN/);
  assert.match(asked(h)[0].user, /Sharpen chapter 2/);
  assert.equal(h.ai.calls.filter((call) => call.label === "autopilot:plan").length, 1, "the revision waits for the answer");
  const next = await answer(h, bold);
  const plans = h.ai.calls.filter((call) => call.label === "autopilot:plan");
  assert.match(plans[1].user, /Sharpen chapter 2/);
  assert.match(plans[1].user, /Author's choice for «Does Mira trust Orrin at the end of the chapter\?»/);
  assert.equal(next.status, "waiting-author", "the approved plan has its own checkpoint at the end of the loop");
  assert.equal(next.authorChoices.checkpoint, "planning:chapter::");
});

test("scripting: a choice that is not the recommended one has the scenes made again, once, with the choice", async () => {
  const h = harness();
  await start(h, { scripting: "chapter" });
  const state = await answer(h, bold);
  const scenes = h.ai.calls.filter((call) => call.label === "autopilot:scenes:1");
  assert.equal(scenes.length, 2);
  assert.match(scenes[1].user, /Author's choice for «Does Mira trust Orrin at the end of the chapter\?»/);
  assert.equal(state.authorChoices.checkpoint, "scripting:chapter:2:");
  assert.equal(state.plan.chapters[0].scenes.length, 2);
  assert.equal(state.plan.chapters[0].status, "done", "and then the chapter was written as usual");
  assert.equal(h.ai.calls.filter((call) => /^autopilot:write:1\./.test(call.label)).length, 2, "the scenes that were thrown away had written nothing");
});

test("answering while a run is active is refused, and so are choices that are no longer open", async () => {
  const h = harness();
  await start(h, { scripting: "chapter" });
  const id = stateOf(h.store).authorChoices.id;
  await assert.rejects(h.session.answerChoices({ setId: "stale", answers: [] }), /no longer open/);
  await h.session.answerChoices({ setId: id, answers: [] });
  await assert.rejects(h.session.answerChoices({ setId: id, answers: [] }), /no longer open/, "answered once");
});

// ─── A live option ───────────────────────────────────────────────────────────

test("the option changes while a run goes on: the next checkpoint follows it", async () => {
  const h = harness();
  let changed = false;
  h.session.subscribe((event) => {
    if (changed || event.type !== "task-finished" || event.activity.task !== "plan") return;
    changed = true;
    void h.session.updateOptions({ authorChoices: { scripting: "chapter" } });
  });
  const state = await start(h, undefined);
  assert.equal(state.options.authorChoices.scripting, "chapter", "saved at once, also with the run going");
  assert.equal(state.status, "waiting-author", state.lastError?.message);
  assert.equal(state.authorChoices.checkpoint, "scripting:chapter:1:");
});

test("the option is saved by updateOptions with no run, merged by stage, and a stage turned off stops asking", async () => {
  const h = harness();
  await h.session.updateOptions({ authorChoices: { planning: "loop", writing: "chapter" } });
  await h.session.updateOptions({ authorChoices: { writing: "off" } });
  assert.deepEqual(stateOf(h.store).options.authorChoices, { planning: "loop", scripting: "off", writing: "off" });
  await h.session.updateOptions({ authorChoices: null });
  assert.equal(stateOf(h.store).options.authorChoices, undefined);
});
