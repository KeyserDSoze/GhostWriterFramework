import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { PILOT_CAPABILITIES } from "../dist/autopilot/pilot-types.js";
import { writingStageDriver, resolveWritingProposals } from "../dist/autopilot/pilot-writing.js";
import { freezeApprovedChapter, laterChaptersInsights } from "../dist/autopilot/pilot-freeze.js";
import { MemoryBookStore, createFakeAutopilotAi, pilotFixturePlan, seedBookFiles } from "../dist/testing/index.js";

// WP2b-1 (docs-internal/autopilot-squads-spec.md §2.2, §5.4 «Risk and fallback»): the writing family of the pilot with `writingCreateRoom` off. Create: the Ghostwriter's own
// request, the fill (an empty chapter gets its first text, working, not consolidated) and the maintenance refresh before the next chapter. Validate: a
// `chapter-writing` review run of the validate lineup, then consolidation (`pilot:writing-validate`) and the freeze of the approved chapter.

// The fallback driver (the capability off); the room is tested in pilot-writing-room.test.mjs (each test file is its own process).
PILOT_CAPABILITIES.writingCreateRoom = false;

const NOW = new Date("2026-12-02T10:00:00.000Z");
const draftFile = (chapter, slot, number, title, body) => `---\ntype: paragraph-draft\nid: draft:paragraph:${chapter}:${slot}\nparagraph: paragraph:${chapter}:${slot}\nchapter: chapter:${chapter}\nnumber: ${number}\ntitle: ${title}\ncanon: draft\n---\n\n${body}\n`;

function book(extra = {}) {
  return new MemoryBookStore({
    ...seedBookFiles({ chapters: 3 }),
    "drafts/001-one/001-a.md": draftFile("001-one", "001-a", 1, "A", "Mira opens the door"),
    "drafts/002-two/001-b.md": draftFile("002-two", "001-b", 1, "B", "Orrin lies about the wall"),
    ...extra,
  });
}

const ghostwriter = (request) => {
  const slot = /writing:ghostwriter:[^:]+:([^:]+)$/.exec(request.label)?.[1] ?? "scene";
  return { prose: `Prose of ${slot}. The water rose.`, summary: `Summary of ${slot}.` };
};

function aiOf(extra = {}) {
  return createFakeAutopilotAi({
    answer: (request) => {
      if (request.json?.name === "ghostwriter_scene") return ghostwriter(request);
      if (request.json?.name === "scene_summary") return { summary: "FRESH-SCENE-SUMMARY" };
      if (request.json?.name === "chapter_summary") return { summary: "FRESH-CHAPTER-SUMMARY of the chapter." };
      return extra.answer?.(request);
    },
  });
}

const planOf = (overrides = {}) => pilotFixturePlan({ gating: "skip", confirmEach: false, ...overrides });
const contextOf = (store, stage, ai, overrides = {}) => {
  const plan = planOf(overrides);
  return { store, plan, resolved: plan.resolved[stage], language: "en", now: () => NOW, ...(ai ? { ai: (request) => ai.complete(request) } : {}) };
};

test("the plan lists the chapters of the book in order with what happens to each, and holds the ones with nothing to write from (§2.2)", async () => {
  const store = book();
  const { units, held } = await writingStageDriver.plan(contextOf(store, "writing-create"), "writing-create");
  assert.deepEqual(units.map((unit) => [unit.chapter, unit.action]), [[1, "create"], [2, "create"]]);
  assert.deepEqual(held.map((entry) => [entry.unit.chapter, entry.reason]), [[3, "unavailable"]], "an entry of the Synopsis alone has nothing to write from");
  assert.ok(units.every((unit) => unit.stage === "writing-create" && /^chapter:/.test(unit.ref)));
  const chosen = await writingStageDriver.plan(contextOf(store, "writing-create", null, { chapters: [2] }), "writing-create");
  assert.deepEqual(chosen.units.map((unit) => unit.chapter), [2]);
});

test("the create of a first text is the Ghostwriter's own request, filled as the working text and refreshed before the next chapter (§2.1, §5.4)", async () => {
  const store = book();
  const ai = aiOf();
  const ctx = contextOf(store, "writing-create", ai);
  const { units } = await writingStageDriver.plan(ctx, "writing-create");
  assert.equal(writingStageDriver.isDirect(units[0]), true);
  await assert.rejects(() => writingStageDriver.create(ctx, units[0]), /createDirect/);

  const made = await writingStageDriver.createDirect(ctx, units[0]);
  assert.equal(made.status, "completed_proposed", made.error);
  assert.ok(made.runId);
  assert.equal(store.files.has("chapters/001-one/chapter.md"), false, "nothing written over the book before the fill");
  const filled = await writingStageDriver.afterCreate(ctx, units[0], made);
  assert.equal(filled.status, "filled", filled.reason);
  assert.match(store.files.get("chapters/001-one/001-a.md"), /Prose of 001-a/);
  assert.match(store.files.get("chapters/001-one/001-a.md"), /^summary: Summary of 001-a\.$/m);
  assert.match(store.files.get("resumes/chapters/001-one.md"), /FRESH-CHAPTER-SUMMARY/, "the maintenance refresh ran");
  const states = await engine.writingUnitStates(store);
  assert.notEqual(states.find((state) => state.ref.startsWith("chapter:"))?.phase, "consolidated", "the fill never consolidates");
  assert.equal(store.files.get("editorial/consolidation/writing.yml"), undefined);

  // Chapter 2 is written from the refreshed summary of chapter 1.
  const second = await writingStageDriver.createDirect(ctx, units[1]);
  assert.equal(second.status, "completed_proposed", second.error);
  const request = ai.calls.filter((call) => call.json?.name === "ghostwriter_scene").at(-1);
  assert.match(request.user, /FRESH-CHAPTER-SUMMARY of the chapter\./);
});

test("a chapter that became written meanwhile is not filled: the proposal waits (§2.1)", async () => {
  const store = book();
  const ai = aiOf();
  const ctx = contextOf(store, "writing-create", ai);
  const { units } = await writingStageDriver.plan(ctx, "writing-create");
  const made = await writingStageDriver.createDirect(ctx, units[0]);
  await store.commit([{ path: "chapters/001-one/chapter.md", content: "---\ntype: chapter\nid: chapter:001-one\nnumber: 1\ntitle: One\n---\n\n# One\n", expectedHash: null }, { path: "chapters/001-one/001-a.md", content: "---\ntype: paragraph\nid: paragraph:001-one:001-a\nchapter: chapter:001-one\nnumber: 1\ntitle: A\n---\n\nThe author wrote this.\n", expectedHash: null }], "the author writes");
  const outcome = await writingStageDriver.afterCreate(ctx, units[0], made);
  assert.equal(outcome.status, "proposal");
  assert.match(store.files.get("chapters/001-one/001-a.md"), /The author wrote this/);
});

test("a stopped Ghostwriter is refused with why, and the next create goes on from the scenes it has", async () => {
  const store = book();
  const ai = aiOf();
  const ctx = contextOf(store, "writing-create", ai);
  const { units } = await writingStageDriver.plan(ctx, "writing-create");
  const failing = createFakeAutopilotAi({ failOn: { call: 1, error: new Error("provider down") }, answer: (request) => (request.json?.name === "ghostwriter_scene" ? ghostwriter(request) : undefined) });
  const stopped = await writingStageDriver.createDirect({ ...ctx, ai: (request) => failing.complete(request) }, units[0]);
  assert.equal(stopped.status, "failed");
  const outcome = await writingStageDriver.afterCreate(ctx, units[0], stopped);
  assert.equal(outcome.status, "refused");
  assert.ok(outcome.reason);
  const again = await writingStageDriver.createDirect(ctx, units[0]);
  assert.equal(again.status, "completed_proposed", again.error);
});

test("a written chapter is made again by a chapter-writing rewrite run with the create lineup, and its result stays a proposal (§2.2)", async () => {
  const store = book({
    "chapters/001-one/chapter.md": "---\ntype: chapter\nid: chapter:001-one\nnumber: 1\ntitle: One\n---\n\n# One\n",
    "chapters/001-one/001-a.md": "---\ntype: paragraph\nid: paragraph:001-one:001-a\nchapter: chapter:001-one\nnumber: 1\ntitle: A\n---\n\nThe author wrote this.\n",
  });
  const ctx = contextOf(store, "writing-create", null, { includeConsolidated: true });
  const { units } = await writingStageDriver.plan(ctx, "writing-create");
  const first = units.find((unit) => unit.chapter === 1);
  assert.equal(first.action, "rewrite");
  assert.equal(writingStageDriver.isDirect(first), false);
  const request = await writingStageDriver.create(ctx, first);
  assert.equal(request.preset, "chapter-writing");
  assert.equal(request.mode, "rewrite");
  assert.equal(request.apply, "ask");
  assert.equal(request.scope.chapter, 1);
  assert.deepEqual(request.participants.readers.length > 0, true, "the create lineup's room is on the run");
  assert.deepEqual(await writingStageDriver.afterCreate(ctx, first, { runId: "run-x", status: "completed_proposed" }), { status: "proposal", reason: "The chapter was written already: the new version waits for a decision." });
  const keep = await writingStageDriver.plan(contextOf(store, "writing-create", null, { existing: { synopsis: "draft", prose: "keep" } }), "writing-create");
  assert.deepEqual(keep.held.filter((entry) => entry.unit.chapter === 1).map((entry) => entry.reason), ["keep"]);
});

async function twoWritten() {
  const store = book();
  const ai = aiOf();
  const ctx = contextOf(store, "writing-create", ai);
  const { units } = await writingStageDriver.plan(ctx, "writing-create");
  for (const unit of units) {
    const made = await writingStageDriver.createDirect(ctx, unit);
    assert.equal((await writingStageDriver.afterCreate(ctx, unit, made)).status, "filled");
  }
  return { store, ai };
}

test("validate is a chapter-writing review run of the validate lineup, delegated to the Director, naming the later chapters (§2.2, §5.2)", async () => {
  const { store } = await twoWritten();
  const ctx = contextOf(store, "writing-validate", null);
  const { units, held } = await writingStageDriver.plan(ctx, "writing-validate");
  assert.deepEqual(units.map((unit) => [unit.chapter, unit.action]), [[1, "review"], [2, "review"]]);
  assert.deepEqual(held.map((entry) => [entry.unit.chapter, entry.reason]), [[3, "unavailable"]]);
  const [request] = await writingStageDriver.validateUnit(ctx, units[0]);
  assert.equal(request.preset, "chapter-writing");
  assert.equal(request.mode, "review");
  assert.equal(request.apply, "delegate");
  assert.equal(request.scope.chapter, 1);
  assert.match(request.objective, /Chapters 2 are already written[\s\S]*preserve/);
  const [last] = await writingStageDriver.validateUnit(ctx, units[1]);
  assert.doesNotMatch(last.objective, /already written/);

  const author = contextOf(store, "writing-validate", null, { resolved: { "writing-validate": { ...ctx.resolved, lineup: { ...ctx.resolved.lineup, decider: "author" } } } });
  assert.equal((await writingStageDriver.validateUnit(author, units[0]))[0].apply, "ask");
});

test("consolidate approves what the run approved: chapter and scenes in the ledger by the Director, then frozen; below target stays as it is (§2.2)", async () => {
  const { store } = await twoWritten();
  const ctx = contextOf(store, "writing-validate", null);
  const { units } = await writingStageDriver.plan(ctx, "writing-validate");
  const result = await writingStageDriver.consolidate(ctx, [
    { unit: units[0], runId: "run-1", status: "applied" },
    { unit: units[1], runId: "run-2", status: "completed_proposed" },
  ]);
  assert.deepEqual(result.consolidated, [units[0].ref]);
  assert.deepEqual(result.held, [{ ref: units[1].ref, reason: "completed_proposed" }]);
  const ledger = store.files.get("editorial/consolidation/writing.yml");
  assert.match(ledger, /pilot:writing-validate/);
  assert.match(ledger, /by: director/);
  assert.match(store.files.get("chapters/001-one/chapter.md"), /^frozen:/m, "the approved chapter is frozen like the autopilot freezes it");
  assert.doesNotMatch(store.files.get("chapters/002-two/chapter.md"), /^frozen:/m);
  assert.deepEqual(result.insights, [{ kind: "laterChaptersMayDepend", chapters: [2], revised: 1 }], "an applied run revised chapter 1 after chapter 2 was written");
  const again = await writingStageDriver.plan(ctx, "writing-validate");
  assert.deepEqual(again.units.map((unit) => unit.chapter), [2], "an approved chapter is not validated again");
  assert.deepEqual(again.held.filter((entry) => entry.unit.chapter === 1).map((entry) => entry.reason), ["consolidated"]);
});

test("a shortfall accepted by the squad is recorded as such, and the author's squad is the one that decides when she decides", async () => {
  const { store } = await twoWritten();
  const base = contextOf(store, "writing-validate", null);
  const ctx = contextOf(store, "writing-validate", null, { resolved: { "writing-validate": { ...base.resolved, lineup: { ...base.resolved.lineup, decider: "author" } } } });
  const { units } = await writingStageDriver.plan(ctx, "writing-validate");
  await writingStageDriver.consolidate(ctx, [{ unit: units[1], runId: "run-9", status: "approved", shortfall: true }]);
  const ledger = store.files.get("editorial/consolidation/writing.yml");
  assert.match(ledger, /by: author/);
  assert.match(ledger, /below the target/);
});

test("the freeze keeps an author's record and skips a chapter that is gone; the insight lists the written chapters after a revised one", async () => {
  const { store } = await twoWritten();
  assert.deepEqual(await freezeApprovedChapter(store, "009-none", { now: NOW }), { status: "skipped", reason: "The chapter 009-none is gone." });
  assert.deepEqual(await freezeApprovedChapter(store, "001-one", { now: NOW }), { status: "frozen" });
  assert.deepEqual(await freezeApprovedChapter(store, "001-one", { now: NOW }), { status: "already" });
  assert.deepEqual(await laterChaptersInsights(store, [1, 1, 2]), [{ kind: "laterChaptersMayDepend", chapters: [2], revised: 1 }]);
  assert.deepEqual(await laterChaptersInsights(store, []), []);
});

test("the Director chooses among a chapter's proposals: the better one is used with the author's checks, the other kept away (§5.3)", async () => {
  const { store } = await twoWritten();
  const write = await engine.writeProseCandidate({ read: (path) => store.read(path), chapter: { slug: "001-one", number: 1, title: "One" }, scenes: [{ slug: "001-a", number: 1, title: "A", body: "NEWTEXT the better version of the scene." }], origin: "editorial", now: NOW });
  await store.commit(write.changes, "proposal");
  const wants = (label) => (request) => {
    if (request.json?.name !== "director_version_choice") return undefined;
    const [first] = request.user.split("VERSION B");
    const proposed = first.includes("NEWTEXT") ? "A" : "B";
    return { choice: label === "proposal" ? proposed : proposed === "A" ? "B" : "A", rationale: "Because.", strengths: { A: [], B: [] }, weaknesses: { A: [], B: [] }, risks: [], evidence: [], decision_applicable: true };
  };
  const kept = aiOf({ answer: wants("current") });
  const keptOutcome = await resolveWritingProposals({ store, ai: (request) => kept.complete(request), now: () => NOW, language: "en" });
  assert.deepEqual(keptOutcome.map((entry) => [entry.chapter, entry.outcome]), [[1, "kept"]]);
  assert.match(store.files.get("chapters/001-one/001-a.md"), /Prose of 001-a/);

  const again = await engine.writeProseCandidate({ read: (path) => store.read(path), chapter: { slug: "001-one", number: 1, title: "One" }, scenes: [{ slug: "001-a", number: 1, title: "A", body: "NEWTEXT the second try." }], origin: "editorial", now: NOW });
  await store.commit(again.changes, "proposal 2");
  const used = aiOf({ answer: wants("proposal") });
  const usedOutcome = await resolveWritingProposals({ store, ai: (request) => used.complete(request), now: () => NOW, language: "en" }, { chapters: [1] });
  assert.deepEqual(usedOutcome.map((entry) => [entry.chapter, entry.outcome]), [[1, "used"]]);
  assert.match(store.files.get("chapters/001-one/001-a.md"), /NEWTEXT the second try/);
});

test("without an AI client nothing is called: the create says so and the fill leaves the summaries for later", async () => {
  const store = book();
  const ctx = contextOf(store, "writing-create", null);
  const { units } = await writingStageDriver.plan(ctx, "writing-create");
  const made = await writingStageDriver.createDirect(ctx, units[0]);
  assert.equal(made.status, "failed");
  assert.match(made.error, /no AI client/);
});
