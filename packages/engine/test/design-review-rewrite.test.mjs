import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles, TestingAutopilotSession } from "../dist/testing/index.js";

// #131, Phase 3: a review of the design on request with a target and rounds, that writes again the chapters it judges under the target, from the version it starts from and
// the entry now. The autopilot's entries are rewritten in place and judged again; the author's are never rewritten: their version waits for her in «Before and after».
// Nothing is planned, nothing of the book is written.

const {
  AutopilotDesignError,
  AutopilotSession,
  OUTLINE_CHANGES_FILE,
  REVIEW_REWRITE_DEFAULT_ROUNDS,
  SERVER_FEATURE_DESIGN_REVIEW_REWRITE,
  designSnapshotChange,
  estimateDesignReview,
  nextReviewRewrite,
  readReviewRewrite,
  normalizeAutopilotState,
  normalizeDesignStart,
  outlineReviewVersionChanges,
  outlineReviewVersionPath,
  outlineReviewVersionState,
  parseAutopilotState,
  parseOutline,
  parseOutlineJournal,
  readOutlineReviewVersion,
  serializeAutopilotState,
  serializeOutlineChapter,
  writeOutlineBrief,
} = engine;

const IDEA = "A harbor town built on glass hides a lie that the tide will tell.";
const STATE = "autopilot/state.json";
const DESIGN = { design: { chapters: 6, workflow: { rubric: true, chapterReview: true, coherence: true } }, options: { readersOnPlan: false, pauseAfterPlan: false } };

const refused = (call, code = "invalid_request") => assert.throws(call, (error) => error instanceof AutopilotDesignError && error.code === code, JSON.stringify(code));

function clock(start = "2026-11-28T09:00:00.000Z") {
  let tick = Date.parse(start);
  return () => new Date((tick += 1000));
}

function makeSession(store, ai, now) {
  const events = [];
  const session = new TestingAutopilotSession({ bookId: "book", store, ai, host: "browser", hostLabel: "test", retryDelayMs: 0, now });
  session.subscribe((event) => events.push(event));
  return { session, events, state: () => parseAutopilotState(store.files.get(STATE)) };
}

async function run(store, ai, start, now) {
  const made = makeSession(store, ai, now);
  await made.session.start(start);
  await made.session.waitForIdle();
  return { ...made, state: made.state() };
}

const names = (ai) => ai.calls.map((call) => call.json?.name);
const ended = (events) => events.filter((event) => event.type === "run-ended").at(-1)?.code;
const sceneFiles = (store) => [...store.files.keys()].filter((path) => /^chapters\/[^/]+\/[^/]+\.md$/.test(path) && !path.endsWith("/chapter.md"));
const entries = async (store) => (await parseOutline([...store.files].filter(([path]) => path.startsWith("outline/")).map(([path, content]) => ({ path, content })))).chapters;
const entryOf = async (store, number) => (await entries(store)).find((entry) => entry.number === number);
const runVersions = (store) => [...store.files.keys()].filter((path) => /^history\/design\/.+-run\.json$/.test(path)).sort();

/** A book the autopilot designed (its six entries are its own), with a clock that moves. */
async function designed(now) {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0, title: "The Glass Harbor" }));
  await writeOutlineBrief(store, { idea: IDEA, genre: "mystery", audience: "adults", wordsPerScene: 200 });
  const first = await run(store, createFakeAutopilotAi(), DESIGN, now);
  assert.equal(first.state.design.outcome, "target", first.state.lastError?.message);
  return { store, first };
}

/** The panel judges a chapter `weak` (5) until the review wrote it again, `strong` (8.5) after. */
const judged = (weak, { strong = 8.5, always = false } = {}) => (chapter, _round, entry) => (weak.includes(chapter) && (always || !entry.includes("written again by the review")) ? 5 : strong);

test("a review on request takes a target, rounds and a rewrite, from a version, and nothing else", () => {
  const from = "history/design/2026-11-27T09-00-00-000Z-run.json";
  assert.deepEqual(normalizeDesignStart({ reviewOnly: { rewrite: true, review: { targetScore: 7.86, maxRounds: 3, forceFinalDecision: true }, from, chapters: [3, 2] } }), { reviewOnly: { chapters: [2, 3], rewrite: true, review: { targetScore: 7.9, maxRounds: 3, forceFinalDecision: true }, from } });
  assert.deepEqual(normalizeDesignStart({ reviewOnly: { review: { targetScore: 8 } } }), { reviewOnly: { review: { targetScore: 8 } } }, "a target alone says which chapters fall short");
  assert.deepEqual(normalizeDesignStart({ reviewOnly: { review: { maxRounds: 1 } } }), { reviewOnly: { review: { maxRounds: 1 } } });
  for (const bad of [
    { reviewOnly: { review: { maxRounds: 2 } } },
    { reviewOnly: { review: { forceFinalDecision: true } } },
    { reviewOnly: { from } },
    { reviewOnly: { rewrite: true, from: "outline/book.md" } },
    { reviewOnly: { rewrite: false } },
    { reviewOnly: { rewrite: "yes" } },
    { reviewOnly: { rewrite: true, review: { targetScore: 0 } } },
    { reviewOnly: { rewrite: true, review: { targetScore: 11 } } },
    { reviewOnly: { rewrite: true, review: { targetScore: "8" } } },
    { reviewOnly: { rewrite: true, review: { maxRounds: 0 } } },
    { reviewOnly: { rewrite: true, review: { maxRounds: 11 } } },
    { reviewOnly: { rewrite: true, review: { maxRounds: 1.5 } } },
    { reviewOnly: { rewrite: true, review: { readerRounds: 2 } } },
    { reviewOnly: { rewrite: true, review: [] } },
    { reviewOnly: { rewrite: true, rounds: 3 } },
  ]) refused(() => normalizeDesignStart(bad));
  assert.equal(REVIEW_REWRITE_DEFAULT_ROUNDS, 2);
});

test("what a review that rewrites keeps is read back from the state as it was saved, and what is not of its shape is left out where it is read", () => {
  const base = JSON.parse(serializeAutopilotState(engine.createAutopilotState(new Date("2026-11-28T09:00:00.000Z"), { idea: IDEA })));
  const rewrite = { targetScore: 8, maxRounds: 3, forceFinalDecision: true, from: "history/design/2026-11-27T09-00-00-000Z-run.json", rewrites: { 3: 2 }, proposed: [2] };
  const reviewing = { startedAt: "2026-11-28T09:00:00.000Z", chapters: [2, 3], version: "history/design/2026-11-28T09-00-00-000Z-run.json", rewrite, endedAt: "2026-11-28T10:00:00.000Z" };
  const lastReview = { chapters: [2, 3], review: { targetScore: 8, maxRounds: 3, forceFinalDecision: true }, rewrite: true };
  const design = { startedAt: "2026-11-27T09:00:00.000Z", chapters: 6, rounds: [], endedAt: "2026-11-27T10:00:00.000Z", outcome: "target", reviewing, lastReview };
  const read = normalizeAutopilotState({ ...base, design });
  assert.deepEqual(read.design.reviewing, reviewing);
  assert.deepEqual(read.design.lastReview, lastReview);
  assert.deepEqual(readReviewRewrite(read.design.reviewing.rewrite), rewrite);
  const odd = normalizeAutopilotState({ ...base, design: { ...design, lastReview: "again", reviewing: { ...reviewing, version: 7, endedAt: "never", rewrite: "yes" } } });
  assert.deepEqual(odd.design.reviewing, { startedAt: reviewing.startedAt, chapters: [2, 3] });
  assert.equal(odd.design.lastReview, undefined);
  assert.equal(readReviewRewrite({ ...rewrite, targetScore: 42 }), undefined, "no target, no review that rewrites");
  assert.deepEqual(readReviewRewrite({ targetScore: 8, maxRounds: 20, from: "elsewhere.json", rewrites: { x: 1, 4: 0, 5: 2.5, 6: 1 }, proposed: ["2", 0, 3] }), { targetScore: 8, maxRounds: REVIEW_REWRITE_DEFAULT_ROUNDS, rewrites: { 6: 1 }, proposed: [3] });
});

test("a review that rewrites writes again, in place, the autopilot's chapter it judged under the target, judges it again with the chapters beside it, then analyses the structure once, and writes nothing of the book", async () => {
  const now = clock();
  const { store, first } = await designed(now);
  const before = await entryOf(store, 3);
  assert.equal(before.intact, true, "the design's own entry");
  const ai = createFakeAutopilotAi({ chapterRubric: judged([3]) });
  const made = await run(store, ai, { design: { reviewOnly: { rewrite: true, review: { targetScore: 8 } } } }, now);
  assert.equal(made.state.status, "paused", made.state.lastError?.message);
  assert.equal(ended(made.events), "designReviewed");
  assert.deepEqual(names(ai), ["design_chapter_review", "design_review_rewrite", "design_chapter_review", "design_chapter_review", "design_coherence", "design_finding_solutions"], "chapter 3 written again as soon as it is judged under the target, judged again with its neighbours, the structure once, at the end (and its finding gets a solution, #134)");
  const asked = ai.calls.filter((call) => call.json?.name === "design_chapter_review").map((call) => [...call.user.slice(call.user.indexOf("CHAPTERS UNDER REVIEW:")).matchAll(/^Chapter (\d+)[^\n]*:$/gm)].map((match) => Number(match[1])));
  assert.deepEqual(asked, [[1, 2, 3, 4], [2, 3, 4, 5], [6]]);
  const after = await entryOf(store, 3);
  assert.match(after.body, /written again by the review/);
  assert.equal(after.origin, "autopilot");
  assert.equal(after.intact, true, "still the autopilot's: its digest is the one of what it wrote");
  assert.equal(after.design.goal, "The goal of chapter 3, sharper.");
  const journal = parseOutlineJournal(store.files.get(OUTLINE_CHANGES_FILE));
  const series = journal.series.at(-1);
  assert.equal(series.by, "autopilot");
  assert.match(series.note, /chapter 3 written again under the target 8/);
  assert.deepEqual(made.state.design.reviewing.rewrite.rewrites, { 3: 1 });
  assert.equal(made.state.design.reviewed["3"].overall >= 8, true, "it reached the target");
  assert.equal(made.state.message, "Review of the design done: 6 of 6 chapters at the target 8, 1 written again, one open finding.", "the analysis of the structure, at the end, found one");
  // What the review asked, and what it kept.
  assert.deepEqual([made.state.design.reviewing.rewrite.targetScore, made.state.design.reviewing.rewrite.maxRounds], [8, 2]);
  assert.deepEqual(made.state.design.lastReview, { rewrite: true, review: { targetScore: 8 } }, "as the author asked it: «Review again» asks the same");
  assert.equal(made.state.design.reviewing.rewrite.from, runVersions(store)[0], "it starts from the version kept when the design began");
  assert.equal(made.state.design.reviewing.version, runVersions(store)[1], "and kept its own");
  assert.ok(made.state.design.reviewing.endedAt, "it says it is done");
  // Nothing of the book.
  assert.deepEqual(made.state.plan, first.state.plan, "the plan is as it was: a review is not the go-ahead to write");
  assert.deepEqual(sceneFiles(store), []);
  assert.equal(made.state.design.outcome, "target");
});

test("a chapter that never reaches the target is written again as many times as the rounds allow, and the stop says so; without rewrite nothing is written again", async () => {
  const now = clock();
  const { store } = await designed(now);
  const ai = createFakeAutopilotAi({ chapterRubric: judged([3], { always: true }) });
  const made = await run(store, ai, { design: { reviewOnly: { chapters: [3], rewrite: true, review: { targetScore: 8, maxRounds: 3 } } } }, now);
  assert.equal(ended(made.events), "designReviewed", made.state.lastError?.message);
  assert.deepEqual(names(ai), ["design_chapter_review", "design_review_rewrite", "design_chapter_review", "design_review_rewrite", "design_chapter_review"], "judged three times, written again twice, no analysis of the structure for a chapter");
  assert.deepEqual(made.state.design.reviewing.rewrite.rewrites, { 3: 2 });
  assert.equal(made.state.message, "Review of the design done: 0 of 1 chapter at the target 8, 1 written again.");

  const plain = createFakeAutopilotAi({ chapterRubric: judged([3], { always: true }) });
  const only = await run(store, plain, { design: { reviewOnly: { chapters: [3], review: { targetScore: 8 } } } }, now);
  assert.deepEqual(names(plain), ["design_chapter_review"], "a review that does not rewrite judges, and stops");
  assert.equal(only.state.design.reviewing.rewrite, undefined);
});

test("a forced final decision adds exactly one rewrite and one final judgement after the ordinary review rounds", async () => {
  const now = clock();
  const { store } = await designed(now);
  const ai = createFakeAutopilotAi({ chapterRubric: judged([3], { always: true }) });
  const made = await run(store, ai, { design: { reviewOnly: { chapters: [3], rewrite: true, review: { targetScore: 8, maxRounds: 2, forceFinalDecision: true } } } }, now);
  assert.equal(ended(made.events), "designReviewed", made.state.lastError?.message);
  assert.deepEqual(names(ai), ["design_chapter_review", "design_review_rewrite", "design_chapter_review", "design_review_rewrite", "design_chapter_review"]);
  assert.deepEqual(made.state.design.reviewing.rewrite.rewrites, { 3: 2 });
  const rewrites = ai.calls.filter((call) => call.json?.name === "design_review_rewrite");
  assert.match(rewrites[1].user, /one forced final decision round/);
  assert.match(ai.calls.filter((call) => call.json?.name === "design_chapter_review").at(-1).user, /one forced final decision review/);
});

test("an entry of the author's is never rewritten: the review's version waits for her in Before and after, made from the version it starts from and the entry now, until she uses it", async () => {
  const now = clock();
  const { store } = await designed(now);
  const mine = await entryOf(store, 2);
  await store.commit([{ path: mine.path, content: serializeOutlineChapter({ number: 2, title: "The key", body: "Mira finds the key under the sea wall.", origin: "author" }), expectedHash: mine.hash }], "The author writes chapter 2");
  // The version the review starts from: what the author had before.
  const older = designSnapshotChange([{ path: "outline/chapters/002.md", content: serializeOutlineChapter({ number: 2, title: "The old key", body: "Mira steals the key from Orrin.", origin: "author" }) }, { path: "outline/book.md", content: store.files.get("outline/book.md") }], { at: "2026-11-20T09:00:00.000Z", reason: "approved" });
  await store.commit([{ ...older, expectedHash: null }], "An older version");
  const written = await entryOf(store, 2);
  const ai = createFakeAutopilotAi({ chapterRubric: judged([2]) });
  const made = await run(store, ai, { design: { reviewOnly: { rewrite: true, review: { targetScore: 8 }, from: older.path } } }, now);
  assert.equal(ended(made.events), "designReviewed", made.state.lastError?.message);
  const rewrite = ai.calls.find((call) => call.json?.name === "design_review_rewrite");
  assert.match(rewrite.user, /THE VERSION BEFORE[^\n]*:\nTitle: The old key\nWhat happens:\nMira steals the key from Orrin\./, "it starts from the version asked");
  assert.match(rewrite.user, /THE VERSION NOW:\nTitle: The key\nWhat happens:\nMira finds the key under the sea wall\./, "and from the entry now");
  assert.match(rewrite.user, /THE REVIEW OF THE CHAPTER: 5\/10, the vote to reach 8\./);
  assert.equal((await entryOf(store, 2)).body, "Mira finds the key under the sea wall.", "the author's entry is as she wrote it");
  assert.equal(names(ai).filter((name) => name === "design_chapter_review").length, 2, "it is not judged again: the version waits for her");
  assert.deepEqual(made.state.design.reviewing.rewrite.proposed, [2]);
  assert.equal(made.state.message, "Review of the design done: 5 of 6 chapters at the target 8, none written again, one version waits for you in Before and after.");
  const version = made.state.design.reviewing.version;
  const kept = readOutlineReviewVersion(store.files.get(outlineReviewVersionPath(version, 2)));
  assert.equal(kept.title, "Chapter 2, written again");
  assert.equal(kept.overall, 5);
  assert.equal(kept.target, 8);
  assert.deepEqual(kept.from, { before: written.contentDigest, after: written.contentDigest });
  const difference = { number: 2, before: written, after: written };
  assert.equal(outlineReviewVersionState(difference, kept), "proposed");
  assert.equal(outlineReviewVersionState({ ...difference, after: { ...written, contentDigest: "changed0" } }, kept), "stale", "an entry she changed since");
  const changes = outlineReviewVersionChanges(difference, kept, { hash: "h-version" }, "2026-11-29T09:00:00.000Z");
  assert.equal(changes[0].path, written.path);
  assert.equal(changes[0].expectedHash, written.hash ?? null);
  assert.match(changes[0].content, /origin: author/);
  assert.match(changes[0].content, /written again by the review/);
  assert.equal(readOutlineReviewVersion(changes[1].content).applied, "2026-11-29T09:00:00.000Z");
  assert.equal(outlineReviewVersionChanges(difference, { ...kept, applied: "x" }, null, "now"), null, "used once");
});

test("a version to start from that the book does not have is refused, and nothing is written", async () => {
  const now = clock();
  const { store } = await designed(now);
  const files = new Map(store.files);
  await assert.rejects(makeSession(store, createFakeAutopilotAi(), now).session.start({ design: { reviewOnly: { rewrite: true, from: "history/design/2020-01-01T00-00-00-000Z-run.json" } } }), (error) => error instanceof AutopilotDesignError && error.code === "invalid_request");
  assert.deepEqual(new Map(store.files), files);
});

test("#130 with a review that rewrites: cut short with a chapter to write again, it is finished by the next start, whoever makes it, and still writes nothing of the book", async () => {
  for (const resume of [{}, { afterRestart: true }]) {
    const now = clock();
    const { store, first } = await designed(now);
    const cut = makeSession(store, createFakeAutopilotAi({ chapterRubric: judged([3]) }), now);
    await cut.session.start({ design: { reviewOnly: { rewrite: true, review: { targetScore: 8 } }, }, limits: { steps: 1 } });
    await cut.session.waitForIdle();
    assert.ok(cut.state().design.reviewing, "cut short after the first judgement");
    const ai = createFakeAutopilotAi({ chapterRubric: judged([3]) });
    const resumed = await run(store, ai, resume, now);
    const label = JSON.stringify(resume);
    assert.equal(ended(resumed.events), "designReviewed", label);
    assert.deepEqual(names(ai), ["design_review_rewrite", "design_chapter_review", "design_chapter_review", "design_coherence", "design_finding_solutions"], `the rewrite first, then what is left (${label})`);
    assert.deepEqual(resumed.state.plan, first.state.plan);
    assert.deepEqual(sceneFiles(store), []);
  }
});

test("the next chapter to write again: judged as it is now, under the target, not the author's with a version that waits, rounds left", () => {
  const snapshot = { files: new Map([["outline/chapters/001.md", "a"], ["outline/chapters/002.md", "b"], ["outline/chapters/003.md", "c"]]), chapters: [], outline: null };
  const sig = (number) => engine.chapterReviewSignature(snapshot, number);
  const review = (number, overall) => ({ sig: sig(number), round: 1, at: "t", overall, verdict: "revise", summary: "" });
  const state = (rewrite, reviewed, chapters) => ({ design: { startedAt: "t", chapters: 3, rounds: [], reviewing: { startedAt: "t", ...(chapters ? { chapters } : {}), ...(rewrite === null ? {} : { rewrite: { targetScore: 8, maxRounds: 2, ...rewrite } }) }, reviewed } });
  assert.equal(nextReviewRewrite(state({}, { 1: review(1, 9), 2: review(2, 6), 3: review(3, 5) }), snapshot), 2);
  assert.equal(nextReviewRewrite(state({ proposed: [2] }, { 2: review(2, 6), 3: review(3, 5) }), snapshot), 3, "the author's chapter with a version waits for her");
  assert.equal(nextReviewRewrite(state({ rewrites: { 2: 1 } }, { 2: review(2, 6) }), snapshot), undefined, "its rounds are used");
  assert.equal(nextReviewRewrite(state({}, { 2: { ...review(2, 6), sig: "00000000" } }), snapshot), undefined, "judged as it was: it is judged again first");
  assert.equal(nextReviewRewrite(state({}, { 2: review(2, null) }), snapshot), undefined, "a neighbour that was not judged");
  assert.equal(nextReviewRewrite(state(null, { 2: review(2, 6) }), snapshot), undefined, "a review that does not rewrite");
  assert.equal(nextReviewRewrite(state({}, { 2: review(2, 6), 3: review(3, 7) }, [3]), snapshot), 3, "only the chapters asked");
});

test("what a review costs: the chapters judged a few at a time and the structure once at the least, every chapter written again and judged again in every round at the most", () => {
  const priced = { pricing: { inputPerMTok: 3, outputPerMTok: 15 } };
  const chapters = Array.from({ length: 6 }, () => ({ chars: 2_000 }));
  const whole = estimateDesignReview({ chapters, whole: true, rewrite: true, maxRounds: 3, judge: priced, writer: priced, currency: "EUR" });
  assert.deepEqual(whole.calls, { min: 2 + 1, max: 2 + 1 + 6 * 2 + 6 * 2 });
  assert.ok(whole.cost.max > whole.cost.min && whole.cost.min > 0);
  assert.equal(whole.cost.currency, "EUR");
  const plain = estimateDesignReview({ chapters, whole: false, rewrite: false, maxRounds: 3, judge: priced });
  assert.deepEqual(plain.calls, { min: 2, max: 2 }, "a review that does not rewrite judges once");
  assert.equal(estimateDesignReview({ chapters, whole: true, rewrite: true, maxRounds: 2, judge: priced, writer: null }).cost, null, "a model without a price");
  assert.deepEqual(estimateDesignReview({ chapters: [], whole: true, rewrite: true, maxRounds: 2 }).cost, { min: 0, max: 0 });
});

test("the engine's client sends a review with a target, rounds or a rewrite only to a personal server that announces it", async () => {
  assert.equal(SERVER_FEATURE_DESIGN_REVIEW_REWRITE, "autopilot-design-review-rewrite");
  assert.equal(engine.asksReviewRewrite({ reviewOnly: {} }), false);
  assert.equal(engine.asksReviewRewrite({ reviewOnly: { chapters: [2] } }), false);
  assert.equal(engine.asksReviewRewrite({ reviewOnly: { rewrite: true } }), true);
  assert.equal(engine.asksReviewRewrite({ reviewOnly: { review: { targetScore: 8 } } }), true);
  const serverWith = (features) => {
    const log = [];
    const fetch = async (input, init = {}) => {
      const url = new URL(input);
      log.push({ method: init.method ?? "GET", path: url.pathname, body: init.body === undefined ? undefined : JSON.parse(init.body) });
      if (url.pathname === "/api/v1/info") return Response.json({ name: "narrarium-server", apiVersion: 1, serverVersion: "0.1.32", engineVersion: "0.1.39", serverId: "s", label: "Test", git: true, features, publicKey: "k", fingerprint: "f", supervised: false });
      return Response.json({ bookId: "b", state: null, summary: null, activities: [], live: null, running: true, host: "server" });
    };
    return { log, client: new engine.NarrariumServerClient({ baseUrl: "http://127.0.0.1:24242", token: "nrs_me", fetch }) };
  };
  const design = { reviewOnly: { rewrite: true, review: { targetScore: 8, maxRounds: 2 } } };
  const base = ["autopilot", "autopilot-outline-brief", "autopilot-design", "autopilot-design-review"];
  const old = serverWith(base);
  const refusal = await old.client.startAutopilot("b", { design }).then(() => null, (failure) => failure);
  assert.deepEqual([refusal?.status, refusal?.code], [501, "feature_unavailable"]);
  assert.deepEqual(old.log.filter((request) => request.path !== "/api/v1/info"), [], "nothing is sent");
  const plain = serverWith(base);
  await plain.client.startAutopilot("b", { design: { reviewOnly: {} } });
  assert.deepEqual(plain.log.at(-1).body, { design: { reviewOnly: {} } }, "a plain review still goes to it");
  const current = serverWith([...base, "autopilot-design-review-rewrite"]);
  await current.client.startAutopilot("b", { design });
  assert.deepEqual(current.log.at(-1), { method: "POST", path: "/api/v1/books/b/autopilot/start", body: { design } });
});

test("a review that is done is over: a start after it is the author's, even when the Synopsis changed since, while one cut short is finished first", async () => {
  const now = clock();
  const { store } = await designed(now);
  await run(store, createFakeAutopilotAi(), { design: { reviewOnly: true } }, now);
  const entry = await entryOf(store, 2);
  await store.commit([{ path: entry.path, content: serializeOutlineChapter({ number: 2, title: "The key", body: "Mira finds the key under the sea wall.", origin: "author" }), expectedHash: (await store.read(entry.path)).hash }], "The author changes chapter 2 after the review");
  const ai = createFakeAutopilotAi();
  const next = await run(store, ai, { limits: { steps: 1 } }, now);
  assert.equal(names(ai).includes("design_chapter_review"), false, "no review again: the review was done");
  assert.equal(next.state.design.reviewing, undefined, "the start left it");
});
