import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles, TestingAutopilotSession } from "../dist/testing/index.js";

// The locked decisions of a book (`bible/decisions.md`) bind the autopilot: every request carries them as the author's instructions, and a step whose result touches what
// one covers is not committed: it is repeated once with the reason, and then the run stops and says so. Open decisions and open questions bind nobody.

const { captureDecision, parseAutopilotState, serializeOutlineChapter, setDecisionStatus, writeOutlineBrief, BIBLE_DECISIONS_FILE } = engine;

const STATE = "autopilot/state.json";
const IDEA = "A harbor town built on glass hides a lie that the tide will tell.";
const clock = () => new Date("2026-11-28T09:00:00.000Z");
const stateOf = (store) => parseAutopilotState(store.files.get(STATE));
const NOW = new Date("2026-11-28T08:00:00.000Z");

/** A described book whose Synopsis has four empty entries of the autopilot's: the plan fills them. */
async function describedBook(decisions) {
  const entries = Object.fromEntries([1, 2, 3, 4].map((number) => [`outline/chapters/00${number}.md`, serializeOutlineChapter({ number, origin: "autopilot" })]));
  const store = new MemoryBookStore({ ...seedBookFiles({ chapters: 0, title: "The Glass Harbor" }), ...entries, ...(decisions ? { [BIBLE_DECISIONS_FILE]: decisions } : {}) });
  await writeOutlineBrief(store, { idea: IDEA, genre: "mystery", audience: "adults", wordsPerScene: 200 });
  return store;
}

async function run(store, ai, start) {
  const events = [];
  const session = new TestingAutopilotSession({ bookId: "book", store, ai, host: "browser", hostLabel: "test", retryDelayMs: 0, now: clock, manualPlanning: true });
  session.subscribe((event) => events.push(event));
  await session.start(start);
  await session.waitForIdle();
  return { events, state: stateOf(store) };
}

const PLAN = { options: { readersOnPlan: false } };
const withDecision = (input, lock = true) => {
  const captured = captureDecision(null, { decision: "The sea is never named.", reason: "The author's choice of voice.", ...input }, NOW);
  return lock ? setDecisionStatus(captured.content, "d-001", "locked") : captured.content;
};

test("the locked decisions and the open questions are in every request of a run as the author's instructions; the open decisions are not", async () => {
  const locked = withDecision({ avoid: ["the Atlantic"] });
  const store = await describedBook(locked);
  const ai = createFakeAutopilotAi();
  const { state } = await run(store, ai, PLAN);
  assert.equal(state.status, "paused", state.lastError?.message);
  assert.equal(state.plan.approved, true);
  assert.ok(ai.calls.length >= 3);
  for (const call of ai.calls) assert.match(call.user + call.system, /LOCKED DECISIONS[\s\S]*d-001: The sea is never named\. \(why: The author's choice of voice\.\)[\s\S]*Never write: «the Atlantic»/, call.label);

  const open = await describedBook(withDecision({}, false));
  const openAi = createFakeAutopilotAi();
  await run(open, openAi, PLAN);
  for (const call of openAi.calls) assert.doesNotMatch(call.user + call.system, /LOCKED DECISIONS|d-001/, "an open decision binds nobody");
});

test("a result that touches what a locked decision covers is not committed: the step is repeated once, and when it comes back with the same, the run stops and says which decision", async () => {
  // Decision d-001 is about chapter 2's entry: the plan writes every empty entry of the autopilot's, so it is held.
  const store = await describedBook(withDecision({ chapters: [2] }));
  const ai = createFakeAutopilotAi();
  const { state, events } = await run(store, ai, PLAN);
  assert.notEqual(state.status, "running");
  assert.match(state.lastError?.message ?? "", /locked decision of the author and was not applied/);
  assert.equal(state.lastError?.errorKind, "locked_decision");
  assert.match(state.lastError?.message ?? "", /entry of chapter 2[\s\S]*locked decision d-001[\s\S]*The sea is never named/);
  assert.doesNotMatch(store.files.get("outline/chapters/002.md"), /Chapter Title 2/, "nothing of the held step was committed");
  const planCalls = ai.calls.filter((call) => call.json?.name === "chapter_plan");
  assert.ok(planCalls.length >= 2, "the step was repeated once");
  assert.match(planCalls.at(-1).user, /rejected because: The result goes against a locked decision/);
  assert.ok(events.some((event) => event.type === "task-finished" && event.activity.status === "failed"));
});

test("a locked decision that covers nothing the run writes lets it through, and the author's unlock lets the held step run again", async () => {
  const store = await describedBook(withDecision({ chapters: [2] }));
  const held = await run(store, createFakeAutopilotAi(), PLAN);
  assert.match(held.state.lastError?.message ?? "", /locked decision/);
  // The author opens the decision again in the Bible: the autopilot goes on and plans the book.
  store.files.set(BIBLE_DECISIONS_FILE, setDecisionStatus(store.files.get(BIBLE_DECISIONS_FILE), "d-001", "open"));
  const again = await run(store, createFakeAutopilotAi(), PLAN);
  assert.equal(again.state.status, "paused", again.state.lastError?.message);
  assert.equal(again.state.plan.approved, true);
  assert.match(store.files.get("outline/chapters/002.md"), /Chapter Title 2/);
});

test("the director's question about the story is an open question of the book, and it is closed with the author's answer once they have answered in the autopilot", async () => {
  const store = await describedBook();
  const question = "Orrin learns the wall cracked early: when did the council first tell him?";
  let reviews = 0;
  const ai = createFakeAutopilotAi({
    answer: (request) => {
      if (request.json?.name !== "plan_review") return undefined;
      reviews += 1;
      return reviews === 1
        ? { verdict: "revise", score: 7, summary: "One story decision is open.", strengths: [], changes: [{ chapterNumber: 3, instruction: "Set when Orrin learns about the wall." }], guidance: [], questionForAuthor: { question, options: ["After the first flood", "Before the story begins"] } }
        : { verdict: "approve", score: 9, summary: "The timing is settled.", strengths: [], changes: [], guidance: [] };
    },
  });
  const first = await run(store, ai, PLAN);
  assert.equal(first.state.status, "waiting-author", first.state.lastError?.message);
  const { value } = engine.readBibleDecisions(store.files.get(BIBLE_DECISIONS_FILE));
  assert.equal(value.questions.length, 1);
  assert.equal(value.questions[0].status, "open");
  assert.equal(value.questions[0].by, "director");
  assert.equal(value.questions[0].ref, first.state.question.id);
  assert.equal(value.questions[0].question, question);
  assert.equal(engine.decisionsBlock(value).includes("OPEN QUESTIONS"), true, "the agents are told it is not theirs to settle");

  const second = new TestingAutopilotSession({ bookId: "book", store, ai, host: "browser", hostLabel: "test", retryDelayMs: 0, now: clock, manualPlanning: true });
  await second.answer({ questionId: first.state.question.id, answer: "Let Orrin learn it in chapter 2.", accept: false });
  await second.start({});
  await second.waitForIdle();
  const closed = engine.readBibleDecisions(store.files.get(BIBLE_DECISIONS_FILE)).value;
  assert.deepEqual(closed.questions.map((question) => [question.status, question.answer]), [["answered", "Let Orrin learn it in chapter 2."]]);
  assert.equal(closed.questions.length, 1, "asked once, never twice");
});
