import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";
import { FAST, finishedBook, insights, newSession, run as runReview } from "./review-fakes.mjs";
import { bookRoundAi } from "./book-round-fakes.mjs";

// The voices of the editorial team in the autopilot (#127, `ReviewPolicy.wildcards`, the stall room): consulted when a review of the book stalls (the plateau breaker the
// host registers). The director triages what they give; only the ideas it accepts go on, into the corrections of the whole book, and the journal of the ideas keeps the
// consultation with every decision. Off by default. The author's account profiles recorded with the run are asked as in the web app (B36).

const {
  IDEAS_JOURNAL_FILE, normalizeReviewPolicy, parseIdeasJournal, plateauBreakers, registerWildcardsPlateauBreaker, reviewWildcards, wildcardsPlateauBreaker,
  wildcardsTakePlateau,
} = engine;

const clock = () => new Date("2026-11-27T09:00:00.000Z");
const journalOf = (store) => parseIdeasJournal(store.files.get(IDEAS_JOURNAL_FILE));
const asked = (ai, name) => ai.calls.filter((call) => call.json?.name === name);

test("the room in the review policy: off unless turned on, each number in its range, given whole, and `null` takes it back", () => {
  assert.deepEqual(reviewWildcards({ options: {} }), { plateau: false, voices: 4, rounds: 1, moneyCap: 0 });
  const policy = normalizeReviewPolicy({ targetScore: 8, wildcards: { plateau: true, voices: 12, rounds: 9, moneyCap: 0.5, extra: "kept out" } });
  assert.deepEqual(policy, { targetScore: 8, wildcards: { plateau: true, voices: 8, rounds: 3, moneyCap: 0.5 } });
  assert.deepEqual(reviewWildcards({ options: { review: policy } }), { plateau: true, voices: 8, rounds: 3, moneyCap: 0.5 });
  assert.deepEqual(normalizeReviewPolicy({ wildcards: { voices: 0, rounds: 0, moneyCap: -2, plateau: "yes" } }), { wildcards: { voices: 1, rounds: 1 } }, "a switch is on only when it is true; a cap of 0 or less is none");
  assert.deepEqual(normalizeReviewPolicy({ wildcards: { design: true, pitches: true, designPlateau: true, review: true, complete: true } }), undefined, "the switches of the old design flows are no switches");
  assert.deepEqual(normalizeReviewPolicy({ wildcards: { plateau: true } }, policy), { targetScore: 8, wildcards: { plateau: true } }, "given whole: it replaces what the policy had");
  assert.deepEqual(normalizeReviewPolicy({ wildcards: "sometimes" }, policy), policy, "what is not a mapping leaves what there was");
  assert.deepEqual(normalizeReviewPolicy({ wildcards: null }, policy), { targetScore: 8 }, "null takes it back");
  assert.equal(normalizeReviewPolicy({ wildcards: {} }), undefined, "an empty room is no room");
});

// ─── At a plateau of a review of the book ──────────────────────────────────────────────────────

const chapterRef = (number) => `chapter:${String(number).padStart(3, "0")}-ch`;
const secretFile = (name, reveal) => `---\ntype: secret\nid: secret:${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}\ntitle: ${name}\nreveal_in: ${chapterRef(reveal)}\n---\n\n# ${name}\n\nThe truth of ${name}.\n`;
const chapterFile = (number, title) => `---\ntype: chapter\nid: chapter:${String(number).padStart(3, "0")}-ch\nnumber: ${number}\ntitle: ${title}\nsummary: Summary of ${title}.\n---\n\n# ${title}\n`;
const sceneFile = (title, body) => `---\ntype: paragraph\nnumber: 1\ntitle: ${title}\n---\n\n${body}\n`;

function plateauBook() {
  return new MemoryBookStore({
    ...seedBookFiles({ title: "The Glass Harbor" }),
    "secrets/the-debt.md": secretFile("The Debt", 1),
    "secrets/the-wall.md": secretFile("The Wall Is Failing", 9),
    "chapters/001-ch/chapter.md": chapterFile(1, "Arrival"),
    "chapters/001-ch/001-quay.md": sceneFile("The Quay", "Mira stepped on the quay."),
    "chapters/002-ch/chapter.md": chapterFile(2, "The Harbour"),
    "chapters/002-ch/001-office.md": sceneFile("The Office", "Orrin smiled behind his desk."),
    "bible/decisions.md": "---\ntype: bible\nid: bible:decisions\ndecisions:\n  - id: d-001\n    date: 2026-11-20\n    decision: Orrin never confesses.\n    by: author\n    status: locked\n---\n",
  });
}

const plateau = { campaignId: "campaign-1", round: 2, target: 7.5, votes: { lowest: 8, book: 6, below: 0 }, history: [], kind: "book", broken: 0, language: "en" };

function plateauContext(store, snapshot, review, ai) {
  const told = [];
  return {
    told,
    context: {
      bookId: "book",
      state: { options: { review }, constraints: ["Never kill Mira."], finalReview: { points: ["major: The Wall Is Failing is never paid off", "next step: Tighten the middle chapters"] } },
      store,
      snapshot,
      signal: new AbortController().signal,
      ai: (request) => ai.complete(request),
      insight: (tone, title, detail, extra) => told.push({ tone, title, detail, ...extra }),
      now: clock,
    },
  };
}

test("the plateau breaker of the room: the creative room reads the book and the points of the director it may know, the director triages, and the accepted ideas are the material of the corrections", async () => {
  const store = plateauBook();
  const snapshot = await engine.loadBookSnapshot(store);
  const ai = createFakeAutopilotAi();
  const { context, told } = plateauContext(store, snapshot, { wildcards: { plateau: true, voices: 2 } }, ai);
  const answer = await wildcardsPlateauBreaker(plateau, context);
  assert.equal(answer.action, "continue");
  assert.match(answer.material, /^IDEAS ACCEPTED FROM THE PROVOCATEURS AND THE GUARDIANS/);
  const voices = asked(ai, "editorial_ideas");
  assert.deepEqual(voices.map((call) => /You are «([^»]+)»/.exec(call.user)?.[1]), ["The Subversive", "The Cliché Hunter"], "the creative room");
  for (const call of voices) {
    assert.equal(call.capability, "provocateurs");
    assert.match(call.user, /The director asks: The review of this book has stalled: every chapter has reached its target \(7\.5\/10\), and the book is still at 6\/10/);
    assert.match(call.user, /1\. Arrival — Summary of Arrival\.\n2\. The Harbour — Summary of The Harbour\./);
    assert.match(call.user, /WHAT THE DIRECTOR SAID OF THE WHOLE BOOK[^\n]*\n1\. next step: Tighten the middle chapters/);
    assert.doesNotMatch(call.user, /Wall Is Failing/, "a point that names a secret still hidden at the end of what is written is not told to the voices");
    assert.match(call.user, /The Debt: revealed in chapter 1/, "a secret already revealed is");
  }
  const triage = asked(ai, "team_triage");
  assert.equal(triage.length, 1);
  assert.match(triage[0].user, /The author's rules, which bind you[\s\S]*Never kill Mira\./, "the director weighs the author's rules, as instructions");
  assert.match(triage[0].user, /LOCKED DECISIONS[^\n]*\n- d-001: Orrin never confesses\./, "and the decisions the author locked in the Bible");
  for (const call of voices) assert.doesNotMatch(call.user, /Orrin never confesses/, "the voices propose freely: the director holds them to the decisions");
  assert.equal(answer.changes.length, 1);
  assert.equal(answer.changes[0].path, IDEAS_JOURNAL_FILE);
  assert.equal(answer.changes[0].expectedHash, null);
  const [entry] = parseIdeasJournal(answer.changes[0].content).entries;
  assert.deepEqual([entry.by, entry.target.kind, entry.at, entry.ideas.filter((idea) => idea.decision?.by === "director").length], ["autopilot", "book", clock().toISOString(), 2]);
  assert.deepEqual(told.map((entry) => [entry.code, entry.figures]), [["wildcardsTriaged", { voices: 2, ideas: 2, accepted: 2 }]]);

  // The same step tried again (the corrections failed after the room answered) does not pay the room twice: only the director triages again.
  const before = ai.calls.length;
  const again = await wildcardsPlateauBreaker(plateau, context);
  assert.equal(again.action, "continue");
  assert.deepEqual(ai.calls.slice(before).map((call) => call.json?.name), ["team_triage"]);
});

test("the plateau breaker stops when the director accepts nothing, keeping the rejections in the journal; and it is never asked for a book whose policy leaves the room off", async () => {
  const store = plateauBook();
  const snapshot = await engine.loadBookSnapshot(store);
  const ai = createFakeAutopilotAi({ wildcardTriage: (ids) => ({ decisions: ids.map((id) => ({ id, verdict: "rejected", reason: "Not for this book." })), summary: "Nothing." }) });
  const { context } = plateauContext(store, snapshot, { wildcards: { plateau: true, voices: 1 } }, ai);
  const answer = await wildcardsPlateauBreaker(plateau, context);
  assert.equal(answer.action, "stop");
  assert.deepEqual(parseIdeasJournal(answer.changes[0].content).entries[0].ideas.map((idea) => idea.decision.verdict), ["rejected"]);

  const off = plateauContext(store, snapshot, { bookRound: "apply" }, ai);
  const calls = ai.calls.length;
  assert.deepEqual(await wildcardsPlateauBreaker(plateau, off.context), { action: "stop" });
  assert.equal(ai.calls.length, calls, "nothing asked");
  assert.deepEqual(
    [
      wildcardsTakePlateau({ options: { review: { wildcards: { plateau: true } } } }),
      wildcardsTakePlateau({ options: { review: { wildcards: { plateau: true } } }, campaign: { review: { broken: 1 } } }),
      wildcardsTakePlateau({ options: { review: { wildcards: { plateau: true, rounds: 2 } } }, campaign: { review: { broken: 1 } } }),
      wildcardsTakePlateau({ options: { review: { wildcards: { voices: 2 } } } }),
      wildcardsTakePlateau({ options: {} }),
    ],
    [true, false, true, false, false],
    "as many consultations as the policy allows in one review, and none when it is off",
  );
});

test("registered by the host, the room takes on the plateau of a review that turns it on: the corrections of the book read what the director accepted, and the journal is written with them", async () => {
  const off = registerWildcardsPlateauBreaker();
  const twice = registerWildcardsPlateauBreaker();
  try {
    assert.equal(plateauBreakers().length, 1, "once, however many times a host asks");
    const ai = bookRoundAi({ chapters: { 1: [["approve", 8]], 2: [["approve", 8]] }, books: [6] });
    const store = await finishedBook(ai, 2);
    await newSession(store, ai).session.configure({ options: { ...FAST, review: { wildcards: { plateau: true, voices: 2 } } } });
    await newSession(store, ai).session.reviewBook({ targetScore: 7.5, bookRound: "apply" });
    const { events, state } = await runReview(store, ai);
    assert.equal(state.status, "completed", state.lastError?.message);
    assert.equal(asked(ai, "editorial_ideas").length, 2, "one consultation of two voices, at the plateau");
    assert.equal(asked(ai, "team_triage").length, 1);
    const withRoom = ai.asked.filter((entry) => /WHAT THE PROVOCATEURS AND THE GUARDIANS PROPOSED:\nIDEAS ACCEPTED FROM THE PROVOCATEURS AND THE GUARDIANS/.test(entry.user));
    assert.equal(withRoom.length, 1, "the corrections of the round the room made read its accepted ideas");
    assert.equal(insights(events, "plateauBroken").length, 1);
    assert.equal(insights(events, "wildcardsTriaged").length, 1);
    const journal = journalOf(store);
    assert.deepEqual(journal.entries.map((entry) => [entry.by, entry.target.kind, entry.preset]), [["autopilot", "book", "creative-room"]]);
    assert.deepEqual([state.reviews.at(-1).outcome, state.campaign], ["plateau", undefined], "one consultation (the policy's), then the plateau ends the review");
  } finally {
    off();
    assert.equal(plateauBreakers().length, 1, "still held by the other host");
    twice();
    off();
  }
  assert.equal(plateauBreakers().length, 0, "let go by every host: taken away");
});

test("registered, the room changes nothing for a review whose policy leaves it off: the plateau ends it as it always did", async () => {
  const off = registerWildcardsPlateauBreaker();
  try {
    const ai = bookRoundAi({ chapters: { 1: [["approve", 8]], 2: [["approve", 8]] }, books: [6] });
    const store = await finishedBook(ai, 2);
    await newSession(store, ai).session.reviewBook({ targetScore: 7.5, bookRound: "apply" });
    const { events, state } = await runReview(store, ai);
    assert.equal(state.status, "completed", state.lastError?.message);
    assert.equal(ai.asked.length, 2, "two rounds, then the stall ends it, as without a breaker");
    assert.equal(asked(ai, "editorial_ideas").length, 0);
    assert.equal(insights(events, "plateauBroken").length, 0);
    assert.deepEqual([state.reviews.at(-1).outcome, state.reviews.at(-1).rounds], ["plateau", 2]);
    assert.equal(store.files.has(IDEAS_JOURNAL_FILE), false);
  } finally {
    off();
  }
});

// ─── The personal server ────────────────────────────────────────────────────────────────────────

test("a policy that turns the room of the wildcards on at a plateau goes to a personal server as it was given, and taking it back too", async () => {
  const log = [];
  const client = new engine.NarrariumServerClient({
    baseUrl: "http://127.0.0.1:24242",
    token: "nrs_me",
    fetch: async (input, init = {}) => {
      const url = new URL(input);
      log.push({ path: url.pathname, body: init.body ? JSON.parse(init.body) : undefined });
      if (url.pathname === "/api/v1/info") return Response.json({ name: "narrarium-server", apiVersion: 1, serverId: "s", label: "Home", git: false, features: [] });
      return Response.json({ state: null });
    },
  });
  await client.startAutopilot("b", { options: { review: { wildcards: { plateau: true, voices: 3 } } } });
  await client.configureAutopilot("b", { options: { review: { wildcards: null } } });
  assert.deepEqual(log, [
    { path: "/api/v1/books/b/autopilot/start", body: { options: { review: { wildcards: { plateau: true, voices: 3 } } } } },
    { path: "/api/v1/books/b/autopilot/configure", body: { options: { review: { wildcards: null } } } },
  ], "every request as it was given, and nothing asked before it");
});
