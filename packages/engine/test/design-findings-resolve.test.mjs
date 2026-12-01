import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, TestingAutopilotSession, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// #134, Phase 2: findings of the analysis of a design resolved together, in one start: each is to be fixed with the solution that stands for it, and a design run has the
// Brainstormer rewrite the chapters they revise and the director judge them again, with the design's target and rounds (or the ones the start gives) and the room of the
// wildcards as the review policy says. A finding the next analysis no longer finds is fixed, and keeps what was proposed, what was chosen and the run that applied it.

const {
  AutopilotDesignError,
  SERVER_FEATURE_DESIGN_FINDINGS_RESOLVE,
  decideFinding,
  parseAutopilotState,
  readFindingSolving,
  readResolveStart,
  resolvingFindings,
  serializeAutopilotState,
  serverSupportsFindingsResolve,
  standingSolution,
  writeOutlineBrief,
} = engine;

const IDEA = "A harbor town built on glass hides a lie that the tide will tell.";
const STATE = "autopilot/state.json";
const FERRY = { severity: "major", kind: "timeline", chapters: [4, 5], requires: [5], text: "The ferry runs on a closed day.", proposal: "Move it a day." };
const ORRIN = { severity: "minor", kind: "character", chapters: [2], requires: [2], text: "Orrin is kind for no reason." };
const OWN = "Give Orrin a debt to Mira's father, in chapter 2.";

function clock(start = "2026-11-29T09:00:00.000Z") {
  let tick = Date.parse(start);
  return () => new Date((tick += 1000));
}

async function run(store, ai, start, now) {
  const events = [];
  const session = new TestingAutopilotSession({ bookId: "book", store, ai, host: "browser", hostLabel: "test", retryDelayMs: 0, now, manualPlanning: true });
  session.subscribe((event) => events.push(event));
  await session.start(start);
  await session.waitForIdle();
  return { events, state: parseAutopilotState(store.files.get(STATE)) };
}

const names = (ai) => ai.calls.map((call) => call.json?.name ?? call.label);
const findingOf = (state, text) => state.design.coherence.findings.find((finding) => finding.text === text);
// The analysis finds the problems until the chapters are written again: the first analysis of a run finds them, the ones after the rewrite do not.
const untilRewritten = (findings) => (call) => (call === 1 ? { findings, summary: "Some things." } : { findings: [], summary: "The structure holds together." });

/** A designed book whose analysis found the ferry and Orrin, with the author's own solution chosen for Orrin. */
async function designed(now, { readers = false } = {}) {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0, title: "The Glass Harbor" }));
  await writeOutlineBrief(store, { idea: IDEA, genre: "mystery", audience: "adults", wordsPerScene: 200 });
  const first = await run(store, createFakeAutopilotAi({ coherence: () => ({ findings: [FERRY, ORRIN], summary: "Some things." }) }), { design: { chapters: 6, workflow: { rubric: true, chapterReview: true, coherence: true } }, options: { readersOnPlan: readers, pauseAfterPlan: false } }, now);
  assert.equal(first.state.design.outcome, "target", first.state.lastError?.message);
  const orrin = findingOf(first.state, ORRIN.text);
  const chosen = decideFinding(first.state, { id: orrin.id, action: "choose", text: OWN }, now().toISOString());
  await store.commit([{ path: STATE, content: serializeAutopilotState(chosen), expectedHash: (await store.read(STATE)).hash }], "The author's own solution for Orrin");
  return { store, state: chosen };
}

const revise = { verdict: "revise", score: 6, summary: "Not yet.", strengths: [], changes: [], guidance: [], critical: [] };
const approve = { verdict: "approve", score: 8.5, summary: "Fine.", strengths: [], changes: [], guidance: [], critical: [] };

test("what a start asks to resolve is checked, and the findings resolved are to be fixed with the solution that stands and the run that applies it", () => {
  assert.deepEqual(readResolveStart({ findings: ["a-0123abcd", "a-0123abcd", "c-89abcdef"] }), { findings: ["a-0123abcd", "c-89abcdef"] });
  assert.deepEqual(readResolveStart({ findings: ["a-0123abcd"], review: { targetScore: 8, maxRounds: 4 } }), { findings: ["a-0123abcd"], review: { targetScore: 8, maxRounds: 4 } });
  for (const bad of [null, [], {}, { findings: [] }, { findings: ["x"] }, { findings: ["a-0123abcd"], more: 1 }, { ids: ["a-0123abcd"] }, { findings: ["a-0123abcd"], review: 3 }, { findings: ["a-0123abcd"], review: { readerRounds: 2 } }]) {
    assert.throws(() => readResolveStart(bad), /resolve/, JSON.stringify(bad));
  }
  const at = "2026-11-29T10:00:00.000Z";
  const base = { source: "ai", kind: "timeline", severity: "major", chapters: [5], requires: [5], owner: "autopilot", status: "open", round: 1, seen: 1 };
  const [ferry, bare, other] = resolvingFindings([
    { ...base, id: "a-0123abcd", text: "Wrong.", proposal: "Fix it.", decision: { by: "director", reason: "x", at } },
    { ...base, id: "c-0123abcd", source: "check", text: "Incomplete." },
    { ...base, id: "a-89abcdef", text: "Other." },
  ], ["a-0123abcd", "c-0123abcd"], "2026-11-29T09:59:00.000Z", at);
  assert.equal(ferry.status, "fixing");
  assert.deepEqual(ferry.decision, { by: "author", at });
  assert.deepEqual(readFindingSolving(ferry.solving).applied, { run: "2026-11-29T09:59:00.000Z", at, solution: "proposal" });
  assert.deepEqual(readFindingSolving(bare.solving).applied, { run: "2026-11-29T09:59:00.000Z", at }, "a finding with no solution says the run, and no solution");
  assert.equal(other.status, "open", "the others are as they were");
  assert.equal(other.solving, undefined);
});

test("findings resolved together: a design run has the director read each with the solution that stands, the Brainstormer rewrite the chapters, and they are fixed with their history", async () => {
  const now = clock();
  const { store, state: before } = await designed(now);
  const ferry = findingOf(before, FERRY.text);
  const orrin = findingOf(before, ORRIN.text);
  const reviews = [];
  // The director approves whenever it may: what holds the design is the problems, until the analysis after the rewrite no longer finds them.
  const ai = createFakeAutopilotAi({ designReview: (round, user) => (reviews.push(user), approve), coherence: untilRewritten([FERRY, ORRIN]) });
  const made = await run(store, ai, { resolve: { findings: [ferry.id, orrin.id] } }, now);
  assert.equal(made.state.design.outcome, "target", made.state.lastError?.message);
  const run0 = made.state.design.startedAt;
  assert.notEqual(run0, before.design.startedAt, "a design run began");
  assert.match(reviews[0], /The ferry runs on a closed day\. → Move it a day\./, "the director reads the analysis' own solution");
  assert.match(reviews[0], new RegExp(`Orrin is kind for no reason\\. → ${OWN.replace(/[.]/g, "\\.")}`), "and the author's own, the one that stands");
  const rewrite = ai.calls.find((call) => call.json?.name === "chapter_design" && /Revise the design of chapters/.test(call.user));
  assert.ok(rewrite, names(ai).join(", "));
  assert.match(rewrite.user, /Critical — Chapter \d+: Orrin is kind for no reason\. → Give Orrin a debt/, "the Brainstormer rewrites with it");
  assert.ok(names(ai).indexOf("design_review") < names(ai).indexOf("chapter_design"), "the director first, then the Brainstormer");
  assert.equal(names(ai).filter((name) => name === "design_review").length, 2, "and the director judges again");
  for (const [text, solution] of [[FERRY.text, "proposal"], [ORRIN.text, standingSolution(orrin).id]]) {
    const after = findingOf(made.state, text);
    assert.equal(after.status, "fixed", text);
    assert.deepEqual(readFindingSolving(after.solving).applied, { run: run0, at: run0, solution }, `${text}: which run applied which solution`);
  }
  const kept = readFindingSolving(findingOf(made.state, ORRIN.text).solving);
  assert.equal(kept.solutions.at(-1).text, OWN, "what was proposed and chosen stays");
  assert.equal(kept.chosen, standingSolution(orrin).id);
  assert.equal(made.state.planning.gates["plan-approved"].status, "waiting-author", "the design waits for the author, as every design does");
});

test("resolving together takes the target and the rounds the author gives, and keeps them as the design's", async () => {
  const now = clock();
  const { store, state: before } = await designed(now);
  // The problem is never solved: the run reviews the design as many times as the rounds say, then it is the author's.
  const ai = createFakeAutopilotAi({ designReview: () => approve, coherence: () => ({ findings: [FERRY], summary: "Still." }) });
  const made = await run(store, ai, { resolve: { findings: [findingOf(before, FERRY.text).id], review: { targetScore: 9, maxRounds: 2 } } }, now);
  assert.deepEqual(made.state.design.review, { ...(before.design.review ?? {}), targetScore: 9, maxRounds: 2 });
  assert.ok(names(ai).filter((name) => name === "design_review").length <= 2, names(ai).join(", "));
  assert.equal(findingOf(made.state, FERRY.text).status, "fixing", "a problem the run could not solve is still to be fixed");
  await assert.rejects(new TestingAutopilotSession({ bookId: "book", store, ai: createFakeAutopilotAi(), host: "browser", hostLabel: "test", retryDelayMs: 0, now }).start({ resolve: { findings: [findingOf(before, ORRIN.text).id], review: { readerRounds: 3 } } }), (error) => error instanceof AutopilotDesignError && error.code === "invalid_request");
});

test("resolving together asks the director at once (the readers do not read the design whose problems are known) and the room of the wildcards as the review policy says", async () => {
  const now = clock();
  const { store, state: before } = await designed(now, { readers: true });
  const ai = createFakeAutopilotAi({ designReview: () => approve, coherence: untilRewritten([FERRY]) });
  const made = await run(store, ai, { resolve: { findings: [findingOf(before, FERRY.text).id] }, options: { review: { wildcards: { design: true, voices: 1 } } } }, now);
  assert.equal(made.state.design.outcome, "target", made.state.lastError?.message);
  const order = names(ai);
  assert.equal(order.includes("design_reaction"), false, `no reader read it: ${order.join(", ")}`);
  const room = order.indexOf("wildcard_ideas");
  assert.ok(room >= 0, `the room was consulted: ${order.join(", ")}`);
  assert.ok(room < order.indexOf("design_review"), "before the director's review");
});

test("findings a review on request found are resolved in a design whose workflow has no analysis: the structure is analysed again after the rewrite, and says they are fixed", async () => {
  const now = clock();
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0, title: "The Glass Harbor" }));
  await writeOutlineBrief(store, { idea: IDEA, genre: "mystery", audience: "adults", wordsPerScene: 200 });
  const first = await run(store, createFakeAutopilotAi(), { design: { chapters: 6, workflow: { rubric: true } }, options: { readersOnPlan: false, pauseAfterPlan: false } }, now);
  assert.equal(first.state.design.outcome, "target", first.state.lastError?.message);
  const reviewed = await run(store, createFakeAutopilotAi({ coherence: () => ({ findings: [FERRY], summary: "One." }) }), { design: { reviewOnly: true } }, now);
  const ferry = findingOf(reviewed.state, FERRY.text);
  assert.equal(ferry.status, "open", reviewed.state.lastError?.message);
  assert.equal(reviewed.state.design.workflow?.coherence, undefined, "the design's own workflow has no analysis");
  const ai = createFakeAutopilotAi({ designReview: () => approve, coherence: () => ({ findings: [], summary: "The structure holds together." }) });
  const made = await run(store, ai, { resolve: { findings: [ferry.id] } }, now);
  const order = names(ai);
  assert.ok(order.lastIndexOf("design_coherence") > order.indexOf("chapter_design"), `analysed after the rewrite: ${order.join(", ")}`);
  assert.equal(findingOf(made.state, FERRY.text).status, "fixed");
  assert.equal(made.state.design.outcome, "target", made.state.lastError?.message);
  assert.equal(made.state.design.workflow?.coherence, undefined, "and its workflow is as it was");
});

test("a review on request of a chapter does not analyse the whole structure, even while findings wait to be fixed", async () => {
  const now = clock();
  const { store, state: before } = await designed(now);
  const fixing = decideFinding(before, { id: findingOf(before, FERRY.text).id, action: "fix" }, now().toISOString());
  await store.commit([{ path: STATE, content: serializeAutopilotState(fixing), expectedHash: (await store.read(STATE)).hash }], "A fix asked");
  const ai = createFakeAutopilotAi({ coherence: () => ({ findings: [FERRY], summary: "Still." }) });
  const made = await run(store, ai, { design: { reviewOnly: { chapters: [2] } } }, now);
  assert.equal(made.state.status, "paused", made.state.lastError?.message);
  assert.deepEqual([...new Set(names(ai))], ["design_chapter_review"], "the chapter asked, nothing else");
  assert.equal(findingOf(made.state, FERRY.text).status, "fixing", "and the decision holds");
});

test("resolving together is refused for a finding of the author's entries only, for one the design does not have, and with anything else", async () => {
  const now = clock();
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0, title: "The Glass Harbor" }));
  await writeOutlineBrief(store, { idea: IDEA, genre: "mystery", audience: "adults", wordsPerScene: 200 });
  const first = await run(store, createFakeAutopilotAi({ coherence: () => ({ findings: [FERRY], summary: "One." }) }), { design: { chapters: 6, workflow: { rubric: true, chapterReview: true, coherence: true } }, options: { readersOnPlan: false, pauseAfterPlan: false } }, now);
  const hers = { ...first.state.design.coherence.findings[0], id: "a-0000beef", text: "Chapter 6 ends twice.", owner: "author", solving: undefined };
  const state = { ...first.state, design: { ...first.state.design, coherence: { ...first.state.design.coherence, findings: [...first.state.design.coherence.findings, hers] } } };
  await store.commit([{ path: STATE, content: serializeAutopilotState(state), expectedHash: (await store.read(STATE)).hash }], "A finding of the author's");
  const files = new Map(store.files);
  const ferry = first.state.design.coherence.findings[0].id;
  const refused = async (start, code) => assert.rejects(new TestingAutopilotSession({ bookId: "book", store, ai: createFakeAutopilotAi(), host: "browser", hostLabel: "test", retryDelayMs: 0, now }).start(start), (error) => error instanceof AutopilotDesignError && error.code === code, JSON.stringify(start));
  await refused({ resolve: { findings: ["a-0000beef"] } }, "not_fixable");
  await refused({ resolve: { findings: [ferry, "a-0000beef"] } }, "not_fixable");
  await refused({ resolve: { findings: ["a-00000000"] } }, "unknown_finding");
  await refused({ resolve: { findings: [ferry] }, design: {} }, "invalid_request");
  await refused({ resolve: { findings: [ferry] }, solutions: { findings: [ferry] } }, "invalid_request");
  await refused({ resolve: { findings: [ferry] }, merge: { version: "history/design/2026-11-27T09-00-00-000Z-run.json", chapters: [1] } }, "invalid_request");
  await refused({ resolve: { findings: "all" } }, "invalid_request");
  assert.deepEqual(new Map(store.files), files, "nothing written");
});

test("the engine's client sends findings to resolve only to a personal server that announces autopilot-design-findings-resolve", async () => {
  assert.equal(SERVER_FEATURE_DESIGN_FINDINGS_RESOLVE, "autopilot-design-findings-resolve");
  assert.equal(serverSupportsFindingsResolve({ features: ["autopilot-design-findings-resolve"] }), true);
  assert.equal(serverSupportsFindingsResolve({ features: ["autopilot-design-findings-solutions"] }), false);
  assert.equal(serverSupportsFindingsResolve(null), false);
  const serverWith = (features) => {
    const log = [];
    const fetch = async (input, init = {}) => {
      const url = new URL(input);
      log.push({ path: url.pathname, body: init.body === undefined ? undefined : JSON.parse(init.body) });
      if (url.pathname === "/api/v1/info") return Response.json({ name: "narrarium-server", apiVersion: 1, serverVersion: "0.1.36", engineVersion: "0.1.44", serverId: "s", label: "Test", git: true, features, publicKey: "k", fingerprint: "f", supervised: false });
      return Response.json({ bookId: "b", state: null, summary: null, activities: [], live: null, running: true, host: "server" });
    };
    return { log, client: new engine.NarrariumServerClient({ baseUrl: "http://127.0.0.1:24242", token: "nrs_me", fetch }) };
  };
  const base = ["autopilot", "autopilot-outline-brief", "autopilot-design", "autopilot-design-review", "autopilot-design-findings-solutions"];
  const old = serverWith(base);
  const refusal = await old.client.startAutopilot("b", { resolve: { findings: ["a-0123abcd"] } }).then(() => null, (failure) => failure);
  assert.deepEqual([refusal?.status, refusal?.code], [501, "feature_unavailable"]);
  assert.deepEqual(old.log.filter((request) => request.path !== "/api/v1/info"), []);
  const current = serverWith([...base, "autopilot-design-findings-resolve"]);
  await current.client.startAutopilot("b", { resolve: { findings: ["a-0123abcd"], review: { maxRounds: 3 } }, options: { budgetLimit: 2 } });
  assert.deepEqual(current.log.at(-1).body, { resolve: { findings: ["a-0123abcd"], review: { maxRounds: 3 } }, options: { budgetLimit: 2 } });
});
