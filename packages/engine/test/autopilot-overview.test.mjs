import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, TestingAutopilotSession, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// A start on a book that has no description (§9.1, A09/A10): the autopilot begins with the overview of the work, an editorial run of the room
// (book-overview), never written over the author's files. The author chooses it in the Studio; when the author delegated the first steps, the
// Director chooses, and once it is applied the same run goes on with the ordinary planning.

const { AutopilotStartError, parseAutopilotState, parseMarkdown, readEditorialRun, readOutlineChapter, writeOutlineBrief } = engine;

const STATE = "autopilot/state.json";
const clock = () => new Date("2026-12-02T09:00:00.000Z");
const stateOf = (store) => parseAutopilotState(store.files.get(STATE));
const insights = (events, code) => events.filter((event) => event.type === "insight" && event.code === code);
const ended = (events) => events.filter((event) => event.type === "run-ended").at(-1);
const PROSE = /^chapters\/[^/]+\/(?!chapter\.md$)[^/]+\.md$/;
const outlineOf = (store) => Object.fromEntries([...store.files.entries()].filter(([path]) => path.startsWith("outline/")));

async function run(store, ai, start, config = {}) {
  const events = [];
  const session = new TestingAutopilotSession({ bookId: "book", store, ai, host: "browser", hostLabel: "test", retryDelayMs: 0, now: clock, manualPlanning: true, ...config });
  session.subscribe((event) => events.push(event));
  await session.start(start);
  await session.waitForIdle();
  return { session, events, state: stateOf(store) };
}

/** The fake AI whose Director prefers the version that says something (the overview), whatever label the blind order gave it. */
function overviewAi() {
  return createFakeAutopilotAi({
    versionChoice: (request) => {
      const a = /VERSION A:\n([\s\S]*?)(?:\nVERSION B:|$)/.exec(request.user)?.[1] ?? "";
      return { choice: /glassmakers/.test(a) ? "A" : "B", rationale: "The overview gives the book a direction.", strengths: { A: [], B: [] }, weaknesses: { A: [], B: [] }, risks: [], evidence: [], decision_applicable: true };
    },
  });
}

test("a start on a book with no description begins with the overview the room proposes, stops for the author's choice, and leaves the author's files as they are (A09)", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0 }));
  const before = { book: store.files.get("book.md"), outline: outlineOf(store) };
  const ai = createFakeAutopilotAi();
  const { state, events } = await run(store, ai, { options: { readersOnPlan: false } });
  assert.equal(state.lastError, null, state.lastError?.message);
  assert.equal(state.status, "paused");
  assert.equal(ended(events).code, "editorialReady");
  assert.equal(state.editorial.purpose, "overview");
  assert.equal(state.editorial.continuePlanning, undefined, "the author did not delegate the first steps: the choice is the author's");
  const runId = state.editorial.done[0].runId;
  const overview = readEditorialRun(store.files.get(`editorial/runs/${runId}/run.json`));
  assert.equal(overview.config.preset, "book-overview");
  assert.equal(overview.config.mode, "create");
  assert.equal(overview.config.apply, "ask");
  assert.equal(store.files.get("book.md"), before.book, "book.md untouched");
  assert.deepEqual(outlineOf(store), before.outline, "the description is a proposal, not written");
  assert.equal(state.plan, null, "nothing is planned before the author adopts a description");
  assert.equal(state.concept.done, false);
  assert.equal(ai.calls.some((call) => call.label.startsWith("autopilot:concept") || call.label.startsWith("autopilot:plan")), false);
});

test("a book with no description whose author delegated the first steps: the Director adopts the overview and the same run goes on with the ordinary planning (§9.1, A10)", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0 }));
  const ai = overviewAi();
  const { state, events } = await run(store, ai, { options: { readersOnPlan: false, existing: { synopsis: "delegate", prose: "draft" } } });
  assert.notEqual(state.status, "error", state.lastError?.message);
  const book = parseMarkdown(store.files.get("outline/book.md") ?? "");
  assert.match(book.body, /harbour town of glassmakers/i, "the description the Director adopted is the book's");
  assert.equal(state.editorial, undefined, "the overview is over");
  assert.equal(state.brief.idea.length > 0, true, "the brief is read again: its idea is the adopted description");
  assert.equal(insights(events, "planningContinued").length, 1);
  // The outline had no entry: the book gets the default number of empty entries, the autopilot's, and the plan fills them.
  assert.equal(engine.DEFAULT_PLAN_CHAPTERS, 12);
  const entries = [...store.files.keys()].filter((path) => /^outline\/chapters\/\d+\.md$/.test(path)).sort();
  assert.equal(entries.length, 12);
  const { entry } = await readOutlineChapter(entries[11], 12, store.files.get(entries[11]));
  assert.equal(entry.number, 12);
  // The ordinary planning: the concept, the plan of every chapter and its review, then the planning gates wait for the author.
  assert.ok(ai.calls.some((call) => call.json?.name === "book_concept"), "the concept of a run that writes");
  assert.ok(ai.calls.some((call) => call.json?.name === "chapter_plan"), "the plan of a run that writes");
  assert.equal(state.plan.approved, true);
  assert.equal(state.plan.chapters.length, 12);
  assert.equal(ended(events).code, "planningGate");
  assert.equal(state.planning.gates["synopsis-consolidated"].status, "waiting-author");
  assert.deepEqual([...store.files.keys()].filter((path) => PROSE.test(path)), [], "nothing is written before the author crosses the gates");
});

test("a book with a description, or with an approved plan, is not given an overview: the start is the ordinary one", async () => {
  const described = new MemoryBookStore(seedBookFiles({ chapters: 1 }));
  await writeOutlineBrief(described, { idea: "A harbor town built on glass hides a lie that the tide will tell.", wordsPerScene: 200 });
  const ai = createFakeAutopilotAi();
  const { state } = await run(described, ai, { options: { readers: false, readersOnPlan: false, specialists: false } });
  assert.equal(state.editorial, undefined);
  assert.ok(ai.calls.some((call) => call.json?.name === "chapter_plan"));
  assert.equal(ai.calls.some((call) => call.json?.name === "editorial_version"), false);

  // The description is gone, but the plan is approved: the book goes on as it is.
  const bare = new MemoryBookStore(seedBookFiles({ chapters: 1 }));
  const planned = engine.createAutopilotState(clock(), { idea: "" });
  planned.concept = { done: true, generated: false, secrets: [] };
  planned.plan = { chapters: [{ number: 1, title: "One", slug: "001-one", summary: "One.", goal: "Arrive.", pov: [], keyEvents: [], reveals: [], status: "planned", scenes: [] }], approved: true, rounds: 0, revisionNotes: [], readerReactions: [], readersDone: true };
  bare.write(STATE, engine.serializeAutopilotState(planned));
  const later = createFakeAutopilotAi();
  const resumed = await run(bare, later, { options: { readers: false, specialists: false }, limits: { steps: 1 } });
  assert.equal(resumed.state.editorial, undefined, "no overview over an approved plan");
  assert.equal(later.calls.some((call) => call.json?.name === "editorial_version"), false);
});

test("a start the engine cannot take is refused before anything is written: editorial runs that are not ones, and an overview that cannot be prepared", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0 }));
  const before = new Map(store.files);
  const session = new TestingAutopilotSession({ bookId: "book", store, ai: createFakeAutopilotAi(), host: "browser", hostLabel: "test", retryDelayMs: 0, now: clock });
  const refused = async (start, code) => assert.rejects(session.start(start), (error) => error instanceof AutopilotStartError && error.code === code && error.name === "AutopilotStartError", JSON.stringify(start));
  await refused({ editorial: { runs: ["nope"] } }, "invalid_request");
  await refused({ editorial: { runs: ["run-000000000000"] } }, "invalid_request");
  await refused({ editorial: "yes" }, "invalid_request");
  assert.deepEqual(new Map(store.files), before, "nothing written");
  // The overview is asked with what the brief says: one that cannot be an editorial run (an objective too long) is the start refused, and nothing is written.
  store.write("outline/_brief.md", `---\ntype: outline-brief\nid: outline:brief\ngenre: ${"g".repeat(1500)}\n---\n\n${"The plot notes of the author. ".repeat(110)}\n`);
  const written = new Map(store.files);
  await refused({}, "no_description");
  assert.deepEqual(new Map(store.files), written, "nothing written");
});

test("a start while the description the room proposed still waits for the author's choice prepares no second overview: the run stops at once and says where the proposal is", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0 }));
  const first = await run(store, createFakeAutopilotAi(), { options: { readersOnPlan: false } });
  assert.equal(ended(first.events).code, "editorialReady");
  const runs = () => [...store.files.keys()].filter((path) => /^editorial\/runs\/[^/]+\/run\.json$/.test(path));
  assert.equal(runs().length, 1);

  // Started again without choosing: no call, no second run, the same stop.
  const again = createFakeAutopilotAi();
  const second = await run(store, again, { options: { readersOnPlan: false } });
  assert.equal(again.calls.length, 0, "nothing is asked again");
  assert.equal(runs().length, 1, "no second overview");
  assert.equal(ended(second.events).code, "editorialReady");
  assert.match(second.state.message, /Studio/);

  // Once the author kept the current (empty) description, a new start proposes a new overview.
  const candidates = [...store.files.keys()].filter((path) => path.startsWith("editorial/candidates/synopsis/"));
  assert.equal(candidates.length, 1);
  const candidate = engine.readSynopsisCandidate(store.files.get(candidates[0]), candidates[0]).value;
  for (const change of engine.keepCurrentChanges(candidate, "author", clock())) store.write(change.path, change.content);
  const third = await run(store, createFakeAutopilotAi(), { options: { readersOnPlan: false } });
  assert.equal(ended(third.events).code, "editorialReady");
  assert.equal(runs().length, 2, "a new overview for a description the author did not take");
});
