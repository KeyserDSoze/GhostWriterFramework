import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles, TestingAutopilotSession } from "../dist/testing/index.js";

// The room of the wildcards at the other points of a design (#132, `WildcardsPolicy.pitches`, `designPlateau`, `review`, `complete`): before the Brainstormer's pitches, at a stall
// of the reviews of a design, before a review on request and before «Review and complete». Each is its own switch, off by default; the director triages what the room gives, and
// only what it accepts goes on, into the step after it: the pitches, one more round of the design (the Brainstormer's rewrite), the review of the chapters, the proposals.

const {
  AutopilotSession, IDEAS_JOURNAL_FILE, asksDesignWildcards, designRoomPending, designRoomSection, keepDesignRoomIdeas, markDesignRoomAsked, normalizeDesignRoom,
  normalizeReviewPolicy, parseAutopilotState, parseIdeasJournal, reviewWildcards, serializeOutlineChapter, serverSupportsDesignWildcards, wildcardsTakeDesignPlateau, writeOutlineBrief,
} = engine;

const STATE = "autopilot/state.json";
const IDEA = "A harbor town built on glass hides a lie that the tide will tell.";
const stateOf = (store) => parseAutopilotState(store.files.get(STATE));
const journalOf = (store) => parseIdeasJournal(store.files.get(IDEAS_JOURNAL_FILE));
const asked = (ai, name) => ai.calls.filter((call) => call.json?.name === name);
const tasksOf = (events) => events.filter((event) => event.type === "task-started").map((event) => event.activity.task);
const entryPath = (number) => `outline/chapters/${String(number).padStart(3, "0")}.md`;

let minute = 0;
const clock = () => new Date(Date.UTC(2026, 10, 28, 9, minute, 0));

async function describedBook(entries = 0) {
  const files = { ...seedBookFiles({ chapters: 0, title: "The Glass Harbor" }) };
  for (let number = 1; number <= entries; number += 1) {
    files[entryPath(number)] = serializeOutlineChapter({ number, title: `The Tide ${number}`, body: `What happens in chapter ${number}: Mira follows the water.`, origin: "author" });
  }
  const store = new MemoryBookStore(files);
  await writeOutlineBrief(store, { idea: IDEA, genre: "mystery", audience: "adults", wordsPerScene: 200 });
  return store;
}

async function run(store, ai, start) {
  const events = [];
  const session = new TestingAutopilotSession({ bookId: "book", store, ai, host: "browser", hostLabel: "test", retryDelayMs: 0, now: clock });
  session.subscribe((event) => events.push(event));
  await session.start(start);
  await session.waitForIdle();
  return { events, state: stateOf(store) };
}

const OPTIONS = { readersOnPlan: false, pauseAfterPlan: false };
const room = (switches) => ({ ...OPTIONS, review: { wildcards: { voices: 1, ...switches } } });

// ─── The policy and the state ───────────────────────────────────────────────────────────────────

test("each point of a design is its own switch of the room, off by default", () => {
  const policy = normalizeReviewPolicy({ wildcards: { pitches: true, designPlateau: true, review: true, complete: "yes" } });
  assert.deepEqual(policy, { wildcards: { pitches: true, designPlateau: true, review: true } }, "a switch is on only when it is true");
  const read = reviewWildcards({ options: { review: policy } });
  assert.deepEqual([read.design, read.plateau, read.pitches, read.designPlateau, read.review, read.complete], [false, false, true, true, true, false]);
});

test("a design remembers where the room was asked and what the director accepted there, through a save; what is not readable is left out", () => {
  assert.deepEqual(normalizeDesignRoom({ room: { asked: { pitches: "t1", review: 3, other: "x" }, ideas: { pitches: "  IDEAS  ", complete: " " }, breaks: 2 } }), { room: { asked: { pitches: "t1" }, ideas: { pitches: "IDEAS" }, breaks: 2 } });
  assert.deepEqual(normalizeDesignRoom({ room: { breaks: 1.5 } }), {}, "nothing readable is no room");
  const state = parseAutopilotState(JSON.stringify({ ...engine.createAutopilotState(clock()), design: { startedAt: "2026-11-28T09:00:00.000Z", chapters: 3, rounds: [], room: { asked: { pitches: "2026-11-28T09:00:00.000Z" }, ideas: { pitches: "IDEAS ACCEPTED…" }, breaks: 1 } } }));
  assert.deepEqual(state.design.room, { asked: { pitches: "2026-11-28T09:00:00.000Z" }, ideas: { pitches: "IDEAS ACCEPTED…" }, breaks: 1 });
});

test("the room is due once at each point, only where the design is and only when its switch is on", () => {
  const on = { review: { wildcards: { pitches: true, review: true, complete: true } } };
  const designing = { concept: { done: false }, options: on, design: { startedAt: "s1", chapters: 3, rounds: [], workflow: { alternatives: 2 } } };
  assert.equal(designRoomPending(designing), "pitches");
  assert.equal(designRoomPending({ ...designing, options: {} }), null, "off by default");
  assert.equal(designRoomPending({ ...designing, design: { ...designing.design, workflow: undefined } }), null, "no pitches, nothing to open up");
  assert.equal(designRoomPending({ ...designing, design: { ...designing.design, alternatives: { pitches: [{ id: "p1" }], evaluations: {} } } }), null, "the pitches are proposed");
  assert.equal(designRoomPending({ ...designing, design: { ...designing.design, endedAt: "e" } }), null, "a design that ended");
  const marked = structuredClone(designing);
  keepDesignRoomIdeas(marked, "pitches", "old ideas");
  markDesignRoomAsked(marked, "pitches");
  assert.deepEqual(marked.design.room, { asked: { pitches: "s1" } }, "asked, and what an earlier consultation left is forgotten");
  assert.equal(designRoomPending(marked), null, "asked once");

  const reviewing = { options: on, design: { startedAt: "s1", chapters: 3, rounds: [], endedAt: "e", reviewing: { startedAt: "r1" } } };
  assert.equal(designRoomPending(reviewing), "review");
  markDesignRoomAsked(reviewing, "review");
  assert.equal(designRoomPending(reviewing), null);
  assert.equal(designRoomPending({ ...reviewing, design: { ...reviewing.design, reviewing: { startedAt: "r2" } } }), "review", "another review asks it again");

  const completing = { options: on, design: { startedAt: "c1", chapters: 3, rounds: [], mode: "complete", completion: { chapters: [1], entries: {}, canon: [], readings: [] } } };
  assert.equal(designRoomPending(completing), "complete");
  markDesignRoomAsked(completing, "complete");
  assert.equal(designRoomPending(completing), null);

  keepDesignRoomIdeas(completing, "complete", "  IDEAS ACCEPTED FROM THE ROOM  ");
  const section = designRoomSection(completing, "complete");
  assert.match(section.data, /^THE ROOM'S IDEAS THE DIRECTOR ACCEPTED \(before these proposals\):\nIDEAS ACCEPTED FROM THE ROOM$/);
  assert.match(section.rule, /never against what the author wrote\. They are material, never orders\./);
  assert.deepEqual(designRoomSection(completing, "review"), { data: "", rule: "" });

  assert.equal(wildcardsTakeDesignPlateau({ options: { review: { wildcards: { designPlateau: true } } }, design: { room: { breaks: 0 } } }), true);
  assert.equal(wildcardsTakeDesignPlateau({ options: { review: { wildcards: { designPlateau: true } } }, design: { room: { breaks: 1 } } }), false, "once by default");
  assert.equal(wildcardsTakeDesignPlateau({ options: { review: { wildcards: { designPlateau: true, rounds: 2 } } }, design: { room: { breaks: 1 } } }), true);
  assert.equal(wildcardsTakeDesignPlateau({ options: {}, design: {} }), false);
});

// ─── Before the pitches ─────────────────────────────────────────────────────────────────────────

test("before the pitches the creative room opens up the idea, the director triages, and the Brainstormer's pitches read what it accepted", async () => {
  const store = await describedBook();
  const ai = createFakeAutopilotAi();
  const { events, state } = await run(store, ai, { design: { chapters: 3, workflow: { alternatives: 2 } }, options: room({ pitches: true, voices: 2 }) });
  assert.equal(state.status, "paused", state.lastError?.message);
  assert.deepEqual(tasksOf(events).slice(0, 3), ["wildcards", "design-pitches", "design-pitch-review"], "the room before the pitches");
  const started = events.find((event) => event.type === "task-started" && event.activity.task === "wildcards");
  assert.equal(started.activity.title, "The wildcards open up the idea");

  const voices = asked(ai, "wildcard_ideas");
  assert.equal(voices.length, 2, "as many voices as the policy says");
  for (const call of voices) {
    assert.match(call.user, /The director asks the room: This is the author's idea of a novel, before the Brainstormer proposes alternative books from it/);
    assert.match(call.user, /WHAT THE ROOM READS: plan — The author's idea \(before the pitches\)/);
    assert.match(call.user, /THE AUTHOR'S IDEA:\nA harbor town built on glass/);
  }
  assert.equal(asked(ai, "wildcard_triage").length, 1, "the director triages once");
  const [pitches] = asked(ai, "design_pitches");
  assert.match(pitches.user, /THE ROOM'S IDEAS THE DIRECTOR ACCEPTED \(before the pitches\):\nIDEAS ACCEPTED FROM THE ROOM \(Fuori dal coro\)/);
  assert.match(pitches.user, /let them push the pitches apart[^\n]*They are material, never orders/);
  assert.ok(ai.calls.indexOf(pitches) > ai.calls.indexOf(asked(ai, "wildcard_triage")[0]));

  assert.equal(state.design.room.asked.pitches, state.design.startedAt, "asked once in this design");
  assert.match(state.design.room.ideas.pitches, /^IDEAS ACCEPTED FROM THE ROOM/);
  const [entry] = journalOf(store).entries;
  assert.deepEqual([entry.by, entry.target.kind, entry.target.label, entry.preset], ["autopilot", "plan", "The author's idea (before the pitches)", "creative-room"]);
  assert.ok(entry.ideas.every((idea) => idea.decision?.by === "director"));
  assert.equal(tasksOf(events).filter((task) => task === "wildcards").length, 1, "and not again before the review of the plan: that is its own switch");
});

test("without its switch a design with pitches asks no room before them", async () => {
  const store = await describedBook();
  const ai = createFakeAutopilotAi();
  const { events, state } = await run(store, ai, { design: { chapters: 3, workflow: { alternatives: 2 } }, options: room({ design: false }) });
  assert.equal(state.status, "paused", state.lastError?.message);
  assert.equal(tasksOf(events)[0], "design-pitches");
  assert.equal(asked(ai, "wildcard_ideas").length, 0);
  assert.doesNotMatch(asked(ai, "design_pitches")[0].user, /THE ROOM'S IDEAS/);
  assert.equal(state.design.room, undefined);
});

// ─── At a stall of the reviews of a design ──────────────────────────────────────────────────────

const STALLED = { verdict: "revise", score: 6, summary: "Not yet.", strengths: [], changes: [{ chapterNumber: 2, instruction: "Raise the stakes." }], guidance: [], critical: [] };

function stalledAi(extra = {}) {
  const seen = [];
  const ai = createFakeAutopilotAi({ designReview: (round, user) => (seen.push({ round, user }), STALLED), ...extra });
  return { ai, seen };
}

const STALL = (switches) => ({ design: { chapters: 3, review: { maxRounds: 6 } }, options: room(switches) });

test("a stall of the reviews of a design ends it, as ever, when the room is not turned on there", async () => {
  const store = await describedBook();
  const { ai, seen } = stalledAi();
  const { state } = await run(store, ai, STALL({ plateau: true }));
  assert.equal(state.design.outcome, "plateau", state.lastError?.message);
  assert.equal(seen.length, 3, "two reviews in a row raised nothing");
  assert.equal(asked(ai, "wildcard_ideas").length, 0, "the plateau of a review of the book is another switch");
});

test("at a stall of the reviews the creative room reads the design, the director triages, and what it accepts is one more round, rewritten by the Brainstormer", async () => {
  const store = await describedBook();
  await store.commit([{ path: "secrets/the-lie.md", content: "---\ntype: secret\nid: secret:the-lie\nname: The Lie of the Wall\n---\n\nThe wall was never mended.\n", expectedHash: null }], "a secret");
  const { ai, seen } = stalledAi({ designReview: (round, user) => (seen.push({ round, user }), { ...STALLED, summary: round === 3 ? "The Lie of the Wall comes too late." : "Not yet." }) });
  const { events, state } = await run(store, ai, STALL({ designPlateau: true, voices: 2 }));
  assert.equal(state.status, "paused", state.lastError?.message);
  assert.equal(seen.length, 4, "the room took the stall on: one more round");
  assert.equal(state.design.outcome, "plateau", "and the stall that followed ended the design: one consultation, as the policy allows");
  assert.equal(state.design.room.breaks, 1);

  const voices = asked(ai, "wildcard_ideas");
  assert.equal(voices.length, 2);
  for (const call of voices) {
    assert.match(call.user, /The director asks the room: The reviews of this design have stalled: the director's vote is 6\/10 against a target of \d+(\.\d+)?\/10/);
    assert.match(call.user, /WHAT THE ROOM READS: plan — The design of the book \(the reviews stalled\)/);
    assert.match(call.user, /THE CHAPTER PLAN \(3 chapters\):/);
    assert.match(call.user, /WHAT THE DIRECTOR SAID IN ITS LAST REVIEW:\n1\. Chapter 2: Raise the stakes\./, "the points of the review the voices may read");
    assert.doesNotMatch(call.user, /The Lie of the Wall comes too late/, "never a point that names a secret");
  }
  // The round the room made: the Brainstormer rewrites the design with the accepted ideas, and the review after it reads them as changes asked.
  const planCalls = ai.calls.filter((call) => call.json?.name === "chapter_design");
  const rewrite = planCalls.at(-1);
  assert.match(rewrite.user, /Room \(The [^)]+\) — [^\n]*: Let the tide narrate the night of the flood\./, "the adopted idea, to the Brainstormer");
  assert.match(rewrite.user, /Room \(The [^)]+\) — [^\n]*: Keep the idea, in one paragraph only\./, "the adapted one in the director's version");
  const told = events.filter((event) => event.type === "insight" && event.code === "designRound").at(-1);
  assert.match(told.title, /^Design round 3: 6\/10 \(target [\d.]+\/10\), 3 changes$/, "the director's change and the two ideas it accepted");
  const [entry] = journalOf(store).entries;
  assert.deepEqual([entry.by, entry.target.label, entry.preset], ["autopilot", "The design of the book (the reviews stalled)", "creative-room"]);
});

test("a stall the room answers with nothing accepted ends the design there, as it would have", async () => {
  const store = await describedBook();
  const { ai, seen } = stalledAi({ wildcardTriage: (ids) => ({ decisions: ids.map((id) => ({ id, verdict: "rejected", reason: "Not this book." })), summary: "None." }) });
  const { state } = await run(store, ai, STALL({ designPlateau: true }));
  assert.equal(state.design.outcome, "plateau", state.lastError?.message);
  assert.equal(seen.length, 3, "no round more");
  assert.equal(state.design.room.breaks, 1);
  assert.equal(journalOf(store).entries.length, 1, "the consultation stays in the journal with the director's decisions");
});

// ─── Before a review on request ────────────────────────────────────────────────────────────────

test("before a review on request the room reads the design, and the review of the chapters reads what the director accepted; another review asks it again", async () => {
  const store = await describedBook(4);
  const ai = createFakeAutopilotAi();
  minute = 0;
  const first = await run(store, ai, { design: { reviewOnly: {} }, options: room({ review: true }) });
  assert.equal(first.state.status, "paused", first.state.lastError?.message);
  assert.equal(first.events.filter((event) => event.type === "run-ended").at(-1).code, "designReviewed");
  assert.deepEqual(tasksOf(first.events)[0], "wildcards");
  assert.equal(first.events.find((event) => event.type === "task-started").activity.title, "The wildcards read the design before the review");
  const [voice] = asked(ai, "wildcard_ideas");
  assert.match(voice.user, /This is the design of the book \(its Synopsis\), before the director reviews the whole design on the author's request/);
  assert.match(voice.user, /THE CHAPTERS OF THE SYNOPSIS \(4\):\n1\. The Tide 1 \(the author's\) — What happens in chapter 1/);
  assert.match(voice.user, /WHAT THE ROOM READS: plan — The design of the book \(review on request\)/);
  const reviews = asked(ai, "design_chapter_review");
  assert.ok(reviews.length >= 1);
  for (const call of reviews) {
    assert.match(call.user, /THE ROOM'S IDEAS THE DIRECTOR ACCEPTED \(before this review\):\nIDEAS ACCEPTED FROM THE ROOM/);
    assert.match(call.user, /They are advisory: they never decide a verdict or a score\./);
  }
  assert.equal(first.state.design.room.asked.review, first.state.design.reviewing.startedAt);

  minute = 30;
  const again = createFakeAutopilotAi();
  const second = await run(store, again, { design: { reviewOnly: { chapters: [2] } }, options: room({ review: true }) });
  assert.equal(second.state.status, "paused", second.state.lastError?.message);
  assert.equal(asked(again, "wildcard_ideas").length, 1, "a new review asks the room again");
  assert.match(asked(again, "wildcard_ideas")[0].user, /before the director reviews chapter 2 of the design \(CHAPTERS ASKED ABOUT\)/);
  assert.match(asked(again, "wildcard_ideas")[0].user, /CHAPTERS ASKED ABOUT:\nChapter 2 «The Tide 2»:/);
  assert.equal(journalOf(store).entries.length, 2);
});

test("a review on request without its switch asks no room", async () => {
  const store = await describedBook(4);
  const ai = createFakeAutopilotAi();
  const { state } = await run(store, ai, { design: { reviewOnly: {} }, options: room({ design: true, pitches: true }) });
  assert.equal(state.status, "paused", state.lastError?.message);
  assert.equal(asked(ai, "wildcard_ideas").length, 0);
  assert.doesNotMatch(asked(ai, "design_chapter_review")[0].user, /THE ROOM'S IDEAS/);
});

// ─── Before «Review and complete» ──────────────────────────────────────────────────────────────

test("before «Review and complete» the creative room reads the author's chapters, and the proposals for them read what the director accepted", async () => {
  const store = await describedBook(3);
  const ai = createFakeAutopilotAi();
  const { events, state } = await run(store, ai, { design: { mode: "complete" }, options: room({ complete: true }) });
  assert.equal(state.status, "paused", state.lastError?.message);
  assert.deepEqual(tasksOf(events).slice(0, 2), ["wildcards", "design-complete"]);
  assert.equal(events.find((event) => event.type === "task-started").activity.title, "The wildcards read your chapters");
  const [voice] = asked(ai, "wildcard_ideas");
  assert.match(voice.user, /These are the chapters the author wrote in the Synopsis \(chapters 1, 2, 3, the CHAPTERS ASKED ABOUT\)/);
  assert.match(voice.user, /WHAT THE ROOM READS: plan — The author's chapters \(Review and complete\)/);
  const [proposals] = asked(ai, "chapter_completion");
  assert.match(proposals.user, /THE ROOM'S IDEAS THE DIRECTOR ACCEPTED \(before these proposals\):\nIDEAS ACCEPTED FROM THE ROOM/);
  assert.match(proposals.user, /never against what the author wrote/);
  assert.equal(state.design.room.asked.complete, state.design.startedAt);
  assert.equal(journalOf(store).entries[0].preset, "creative-room");
});

// ─── The personal server ────────────────────────────────────────────────────────────────────────

test("a personal server is sent the room at the other points of a design only if it announces `autopilot-wildcards-design`", async () => {
  assert.equal(asksDesignWildcards({ wildcards: { complete: true } }), true);
  assert.equal(asksDesignWildcards({ wildcards: { design: true, plateau: true } }), false, "the pre-mortem and the plateau of the book are the feature they were");
  assert.equal(asksDesignWildcards({ wildcards: null }), false, "taking it back is sent anywhere");
  assert.equal(asksDesignWildcards("pitches"), false);
  assert.equal(serverSupportsDesignWildcards({ features: ["autopilot-wildcards"] }), false);
  assert.equal(serverSupportsDesignWildcards({ features: ["autopilot-wildcards", "autopilot-wildcards-design"] }), true);
  const log = [];
  const makeClient = (features) => new engine.NarrariumServerClient({
    baseUrl: "http://127.0.0.1:24242",
    token: "nrs_me",
    fetch: async (input, init = {}) => {
      const url = new URL(input);
      if (url.pathname === "/api/v1/info") return Response.json({ serverId: "s", name: "Home", version: "0.1.30", protocol: 1, features });
      log.push({ path: url.pathname, body: init.body ? JSON.parse(init.body) : undefined });
      return Response.json({ state: null });
    },
  });
  const older = ["autopilot", "autopilot-outline-brief", engine.SERVER_FEATURE_AUTOPILOT_REVIEW_POLICY, engine.SERVER_FEATURE_AUTOPILOT_DESIGN, engine.SERVER_FEATURE_AUTOPILOT_DESIGN_REVIEW, engine.SERVER_FEATURE_AUTOPILOT_WILDCARDS];
  assert.equal(engine.SERVER_FEATURE_AUTOPILOT_WILDCARDS_DESIGN, "autopilot-wildcards-design");
  await makeClient([...older, engine.SERVER_FEATURE_AUTOPILOT_WILDCARDS_DESIGN]).startAutopilot("b", { design: { reviewOnly: {} }, options: { review: { wildcards: { review: true, voices: 2 } } } });
  assert.deepEqual(log[0].body.options.review, { wildcards: { review: true, voices: 2 } });
  const client = makeClient(older);
  await client.configureAutopilot("b", { options: { review: { wildcards: { design: true } } } });
  const sent = log.length;
  const refusal = (error) => error.code === "feature_unavailable" && error.status === 501 && /autopilot-wildcards-design/.test(error.message);
  for (const wildcards of [{ pitches: true }, { designPlateau: true }, { review: true }, { complete: true, design: true }]) {
    await assert.rejects(client.configureAutopilot("b", { options: { review: { wildcards } } }), refusal, JSON.stringify(wildcards));
  }
  await assert.rejects(client.startAutopilot("b", { design: { mode: "complete" }, options: { review: { wildcards: { complete: true } } } }), refusal);
  assert.equal(log.length, sent, "nothing was sent to the server that would consult nobody there");
});
