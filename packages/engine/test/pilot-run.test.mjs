import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import * as script from "../dist/script/index.js";
import { MemoryBookStore, TestingAutopilotSession, createFakeAutopilotAi, pilotFixturePlan, pilotFixtureRoster, seedBookFiles } from "../dist/testing/index.js";
import { writingStageDriver } from "../dist/autopilot/pilot-writing.js";

// WP2a: the pilot's campaign (docs-internal/autopilot-squads-spec.md §2.1, §4.4, §5.2): stages instead of phases, each unit's run created when its turn comes, the fill of a created
// unit, the validation (one book-wide run for the Synopsis, one run a chapter for the Scripts), the consolidation of what the Director approved, the stop at the end of a
// stage, the consent, and the plan edited between units.

const NOW = new Date("2026-12-09T10:00:00.000Z");
function ticking() {
  let tick = 0;
  return () => new Date(NOW.getTime() + 1000 * tick++);
}
const ROSTER = pilotFixtureRoster("en");
const uidOf = (number) => `ch-${String(number).repeat(12)}`;
const STATE = "autopilot/state.json";
const stateOf = (store) => engine.parseAutopilotState(store.files.get(STATE));

function bookFiles(chapters = 3, body = "") {
  const files = { ...seedBookFiles(), "outline/book.md": engine.serializeOutlineBook({ title: "Glass", body: "A harbour built on glass." }) };
  for (let number = 1; number <= chapters; number += 1) files[engine.outlineChapterPath(number)] = engine.serializeOutlineChapter({ number, title: body ? `Chapter ${number}` : "", body: body ? `${body} ${number}.` : "", frontmatter: { uid: uidOf(number) } });
  return files;
}

/** The Director approves at 9.5 (the built-ins pass at 9); the version of a design is the fake's own. */
function approving(extra = {}) {
  return createFakeAutopilotAi({
    editorialDecision: () => ({ verdict: "approve", score: 9.5, summary: "It holds.", decisions: [], instructions: [], preserve: [] }),
    ...extra,
  });
}

function planOf(preset, change = {}) {
  const plan = engine.pilotPreset(preset, { roster: ROSTER, gating: "skip", ...(change.input ?? {}) });
  for (const stage of engine.PILOT_STAGES) plan.stages[stage].squad = `builtin-${engine.splitStage(stage).family}-minimal`;
  Object.assign(plan, { directorMayApprove: true, ...(change.plan ?? {}) });
  return plan;
}

async function start(store, plan, ai, session = null) {
  const prepared = await engine.preparePilotRuns(store, plan, { now: NOW });
  const host = session ?? new TestingAutopilotSession({ bookId: "book", store, ai, host: "browser", hostLabel: "test", retryDelayMs: 0, now: ticking() });
  await host.start({ options: prepared.options, editorial: { runs: prepared.runs, purpose: "campaign", selection: prepared.selection } });
  await host.waitForIdle();
  return { host, prepared, state: stateOf(store) };
}

const unitRows = (state, stage) => state.editorial.selection.units.filter((unit) => !stage || unit.stage === stage).map((unit) => [unit.stage, unit.chapter ?? unit.ref, unit.status]);
const consolidated = async (store, level) => (await engine.loadConsolidationLedger(store, level)).ledger.records.filter((record) => record.status === "consolidated");

test("design, validate at the end: every entry is created in order and filled as working text, then the Synopsis is validated once and consolidated by the Director", async () => {
  const store = new MemoryBookStore(bookFiles());
  const seen = [];
  const ai = approving({ answer: (request) => {
    // What chapter k+1 is built on: the entries 1..k are filled already, and none is consolidated before the validation.
    if (request.json?.name === "editorial_version") seen.push({ prompt: request.user, working: [1, 2, 3].filter((number) => /origin: autopilot/.test(store.files.get(engine.outlineChapterPath(number)))).length, approved: (store.files.get("editorial/consolidation/design.yml") ?? "").match(/ref: /g)?.length ?? 0 });
    return undefined;
  } });
  const { state, prepared } = await start(store, planOf("auto-design"), ai);
  assert.equal(state.lastError, null, state.lastError?.message);
  assert.deepEqual(prepared.runs, [], "no run is made at the start: each unit's run is created when its turn comes");
  assert.equal(stateOf(store).options.pilot.preset, "auto-design", "the plan is saved with the state");
  assert.deepEqual(unitRows(state, "design-create"), [["design-create", 1, "created"], ["design-create", 2, "created"], ["design-create", 3, "created"], ["design-create", "outline:book", "held"]]);
  assert.deepEqual(state.editorial.selection.units.filter((unit) => unit.stage === "design-create" && unit.chapter).map((unit) => unit.fill), ["filled", "filled", "filled"]);
  assert.deepEqual(seen.map((entry) => entry.working), [0, 1, 2, 3], "unit k+1 is created after unit k was filled (the three create runs, then the validation)");
  assert.ok(seen.every((entry) => entry.approved === 0), "nothing is consolidated while the units are created");
  assert.deepEqual(unitRows(state, "design-validate"), [["design-validate", "synopsis:book", "validated"]], "one book-wide validation");
  const records = await consolidated(store, "design");
  assert.deepEqual(records.map((record) => [record.by, record.via]).filter((row, index, all) => all.findIndex((other) => other.join() === row.join()) === index), [["director", "pilot:design-validate"]]);
  assert.equal(records.filter((record) => record.ref.startsWith("chapter:")).length, 3);
});

test("the pilot's summary says the same as pilotNext: after the Synopsis is approved every stage of the plan is done", async () => {
  const store = new MemoryBookStore(bookFiles());
  const { host, state } = await start(store, planOf("auto-design"), approving());
  assert.equal(state.lastError, null, state.lastError?.message);
  const snapshot = await host.snapshot();
  const pilot = snapshot.summary.pilot;
  assert.equal(pilot.next.primary.id, "finished-plan", "every stage that is on is done");
  assert.equal(pilot.progress["design-create"].state, "done");
  assert.deepEqual([pilot.progress["design-validate"].state, pilot.progress["design-validate"].done], ["done", 4]);
  assert.equal(pilot.plan.preset, "auto-design");
});

test("with validate: each a unit is validated and consolidated right after it is created, before the next unit is made", async () => {
  const store = new MemoryBookStore(bookFiles());
  const ledger = () => (store.files.get("editorial/consolidation/design.yml") ?? "").match(/ref: chapter:/g)?.length ?? 0;
  const creates = [];
  const ai = approving({ answer: (request) => {
    if (request.json?.name === "editorial_version" && /chapter|description/i.test(request.user)) creates.push({ approved: ledger(), review: /Validate the design for approval/.test(request.user) });
    return undefined;
  } });
  const plan = planOf("auto-design", { plan: { validate: "each" } });
  const { state } = await start(store, plan, ai);
  assert.equal(state.lastError, null, state.lastError?.message);
  assert.deepEqual(unitRows(state).map(([stage, , status]) => `${stage}:${status}`), ["design-create:created", "design-validate:validated", "design-create:created", "design-validate:validated", "design-create:created", "design-validate:validated", "design-create:held"], "the units are interleaved: create 1, validate 1, create 2…");
  const makes = creates.filter((entry) => !entry.review).map((entry) => entry.approved);
  assert.deepEqual(makes, [0, 1, 2], "chapter k is approved before chapter k+1 is made");
  assert.equal(await consolidated(store, "design").then((records) => records.filter((record) => record.ref.startsWith("chapter:")).length), 3);
});

test("a stage that ends with a stop (the plan asks before each stage) pauses with the stage-end code, says what finished, and resuming goes on with the next stage", async () => {
  const store = new MemoryBookStore(bookFiles());
  const plan = planOf("step-by-step");
  const events = [];
  const host = new TestingAutopilotSession({ bookId: "book", store, ai: approving(), host: "browser", hostLabel: "test", retryDelayMs: 0, now: ticking() });
  host.subscribe((event) => events.push(event));
  const first = await start(store, plan, null, host);
  assert.equal(first.state.status, "paused");
  assert.equal(events.filter((event) => event.type === "run-ended").at(-1).code, "stageEnd");
  assert.deepEqual(first.state.editorial.selection.hold, { stage: "design-create", kind: "stage-end" });
  assert.equal(first.state.editorial.selection.stoppedAt.stage, "design-create");
  assert.deepEqual(unitRows(first.state, "design-validate"), [], "the next stage has not begun");
  const snapshot = await host.snapshot();
  assert.equal(snapshot.summary.pilot.next.primary.id, "validate-design", "design is created: the primary is the click that confirms the validation");
  assert.deepEqual(snapshot.summary.pilot.stoppedAt.stage, "design-create");
  assert.deepEqual([snapshot.summary.pilot.stoppedAt.counts.done, snapshot.summary.pilot.stoppedAt.counts.total], [4, 4]);
  await host.start();
  await host.waitForIdle();
  const second = stateOf(store);
  assert.deepEqual(unitRows(second, "design-validate"), [["design-validate", "synopsis:book", "validated"]]);
  assert.deepEqual(second.editorial.selection.hold, { stage: "design-validate", kind: "stage-end" }, "it stops again before the Scripts");
  assert.equal(snapshot.summary.pilot.next.primary.stage, "design-validate");
});

test("the Director approves in the author's name only with the author's consent: without it the pilot stops before the validation, and consenting resumes it", async () => {
  const store = new MemoryBookStore(bookFiles());
  const plan = planOf("auto-scripts", { plan: { directorMayApprove: false, stopAfter: null } });
  const host = new TestingAutopilotSession({ bookId: "book", store, ai: approving(), host: "browser", hostLabel: "test", retryDelayMs: 0, now: ticking() });
  const prepared = await engine.preparePilotRuns(store, plan, { now: NOW });
  assert.equal(prepared.needsConsent, true);
  assert.equal(prepared.invasive, true);
  const first = await start(store, plan, null, host);
  assert.deepEqual(first.state.editorial.selection.hold, { stage: "design-validate", kind: "consent" });
  assert.equal((await consolidated(store, "design")).length, 0, "nothing is approved without the consent");
  assert.match(first.state.message, /consent/);
  const edited = await host.updatePilot({ directorMayApprove: true });
  assert.equal(edited.plan.directorMayApprove, true);
  assert.deepEqual(edited.problems, []);
  await host.start();
  await host.waitForIdle();
  const second = stateOf(store);
  assert.equal(second.lastError, null, second.lastError?.message);
  assert.ok((await consolidated(store, "design")).length >= 3, "consented: the Director approved the Synopsis");
  assert.ok(unitRows(second, "scripting-create").length > 0, "and the pilot went on to the Scripts");
});

test("stop and resume with a changed plan: a squad changed while the pilot is stopped is used by the next unit and recorded on it, and the edit is saved with the state", async () => {
  const store = new MemoryBookStore(bookFiles());
  const plan = planOf("auto-design", { plan: { stopAfter: "design-create", confirmEach: false } });
  const host = new TestingAutopilotSession({ bookId: "book", store, ai: approving(), host: "browser", hostLabel: "test", retryDelayMs: 0, now: ticking() });
  const first = await start(store, plan, null, host);
  assert.deepEqual(first.state.editorial.selection.units.filter((unit) => unit.stage === "design-create" && unit.chapter).map((unit) => unit.squad), Array(3).fill("builtin-design-minimal"));
  const edit = await host.updatePilot({ stages: { "design-validate": { squad: "builtin-design-light" } }, stopAfter: "design-validate" });
  assert.deepEqual(edit.problems, []);
  assert.deepEqual(edit.effect, [{ stage: "design-validate", from: "next-stage" }]);
  assert.equal(stateOf(store).options.pilot.stages["design-validate"].squad, "builtin-design-light");
  assert.equal(stateOf(store).options.pilot.stopAfter, "design-validate");
  const refused = await host.updatePilot({ stages: { "design-create": { squad: "builtin-design-complete" } } });
  assert.deepEqual(refused.problems.map((problem) => problem.code), ["stage-done"], "a stage that is done is locked (the book says it is done)");
  await host.start();
  await host.waitForIdle();
  const second = stateOf(store);
  assert.equal(second.lastError, null, second.lastError?.message);
  assert.equal(second.editorial.selection.units.find((unit) => unit.stage === "design-validate").squad, "builtin-design-light", "the run page says which squad made each unit");
  assert.equal(second.options.pilot.resolved["design-validate"].squadId, "builtin-design-light");
  // The light squad's readers vote 7.5 and its gate is 9: the Director applied the version, but the run did not reach its targets, so nothing is consolidated.
  const validated = second.editorial.selection.units.find((unit) => unit.stage === "design-validate");
  assert.equal(validated.endStatus, "completed_proposed");
  assert.equal(validated.approved, undefined);
  assert.match(validated.message, /Below the target/);
  assert.equal((await consolidated(store, "design")).length, 0);
});

test("a squad changed while a unit is being made is used by the next unit and never by the one in progress; a stage that runs cannot be switched off", async () => {
  const store = new MemoryBookStore(bookFiles());
  const base = approving();
  let host;
  let edited = null;
  const ai = {
    calls: base.calls,
    async complete(request) {
      if (!edited && request.json?.name === "editorial_version") {
        edited = await host.updatePilot({ stages: { "design-create": { squad: "builtin-design-light" }, "design-validate": { squad: "builtin-design-light" } } });
        edited.off = await host.updatePilot({ stages: { "design-create": { on: false } } });
      }
      return base.complete(request);
    },
  };
  host = new TestingAutopilotSession({ bookId: "book", store, ai, host: "browser", hostLabel: "test", retryDelayMs: 0, now: ticking() });
  const { state } = await start(store, planOf("auto-design"), ai, host);
  assert.equal(state.lastError, null, state.lastError?.message);
  assert.deepEqual(edited.effect.find((entry) => entry.stage === "design-create"), { stage: "design-create", from: "next-unit" });
  assert.deepEqual(edited.off.problems.map((problem) => problem.code), ["stage-running"]);
  assert.deepEqual(state.editorial.selection.units.filter((unit) => unit.stage === "design-create" && unit.chapter).map((unit) => unit.squad), ["builtin-design-minimal", "builtin-design-light", "builtin-design-light"]);
  assert.equal(state.options.pilot.stages["design-create"].on, true);
  assert.equal(state.options.pilot.stages["design-validate"].squad, "builtin-design-light");
});

test("the summary of the pilot rides on the events of the run, read again after a while", async () => {
  const store = new MemoryBookStore(bookFiles());
  const events = [];
  const host = new TestingAutopilotSession({ bookId: "book", store, ai: approving(), host: "browser", hostLabel: "test", retryDelayMs: 0, now: ticking() });
  host.subscribe((event) => events.push(event));
  await start(store, planOf("auto-design"), null, host);
  await new Promise((resolve) => setTimeout(resolve, 1900));
  const carried = events.filter((event) => event.type === "state" && event.state.pilot);
  assert.ok(carried.length > 0, "a state event says the pilot");
  assert.equal(carried.at(-1).state.pilot.next.primary.id, "finished-plan");
});

test("the plan's budget is the autopilot's own mechanism, and an old-shape selection or plan is refused cleanly", async () => {
  const store = new MemoryBookStore(bookFiles());
  const prepared = await engine.preparePilotRuns(store, planOf("auto-design", { plan: { budget: { maxCost: 2.5, currency: "USD", maxTokens: 5000 } } }), { now: NOW });
  assert.deepEqual([prepared.options.budgetLimit, prepared.options.budgetTokens], [2.5, 5000]);
  assert.deepEqual(prepared.stages, ["design-create", "design-validate"]);
  assert.ok(prepared.estimate.total.calls.max > 0);
  const old = { input: { phases: ["design"], chapters: [1], language: "en" }, next: [], runs: [], plans: {} };
  assert.equal(engine.normalizeEnvironmentSelection(old), null);
  assert.throws(() => engine.readEditorialStart({ runs: [], purpose: "campaign", selection: old }), /selection/);
  assert.equal(engine.normalizeEnvironmentSelection(prepared.selection).version, 2);
  assert.ok(engine.readEditorialStart({ runs: [], purpose: "campaign", selection: prepared.selection }).selection, "a pilot with no run yet is a start");
  const done = await engine.preparePilotRuns(store, planOf("auto-design", { plan: { chapters: [] , book: false} }), { now: NOW });
  assert.equal(done.problems.length, 1, "nothing to do: said");
});

test("a server with no squad file runs the lineup the plan carries (the snapshot of the squad and the roster), and a squad edited in the book wins over the snapshot", async () => {
  const store = new MemoryBookStore(bookFiles());
  const plan = planOf("auto-design");
  const custom = structuredClone(engine.builtinSquads("en").find((squad) => squad.id === "builtin-design-minimal"));
  Object.assign(custom, { id: "sq-abcd1234", name: "Mine", builtin: undefined });
  plan.stages["design-create"].squad = "sq-abcd1234";
  plan.resolved["design-create"] = engine.resolveSquadLineup(custom, "design-create", plan.roster);
  plan.resolved["design-create"].lineup.round.count = 3;
  const snapshot = await engine.resolvePilotLineup(store, plan, "design-create", "en");
  assert.deepEqual([snapshot.squadId, snapshot.lineup.round.count], ["sq-abcd1234", 3], "no squad file: the plan's snapshot");
  await store.commit(engine.squadChanges(custom, { now: NOW, expectedHash: null }), "the squad");
  const fromBook = await engine.resolvePilotLineup(store, plan, "design-create", "en");
  assert.equal(fromBook.lineup.round.count, custom.create.round.count, "a squad edited in the book reaches the next unit");
  const author = structuredClone(plan);
  author.deciders = { "design-validate": "author" };
  assert.equal((await engine.resolvePilotLineup(store, author, "design-validate", "en")).lineup.decider, "author", "the plan's override of who decides");
});

test("a stage whose family has no driver is unavailable and does not crash the pilot", async () => {
  engine.unregisterFamilyDriver("writing");
  try {
    const store = new MemoryBookStore(bookFiles(2, "What happens in chapter"));
    const plan = planOf("auto-book", { plan: { stopAfter: null } });
    plan.stages["design-create"].on = false;
    plan.stages["design-validate"].on = false;
    plan.stages["scripting-create"].on = false;
    plan.stages["scripting-validate"].on = false;
    const { state } = await start(store, plan, approving());
    assert.equal(state.lastError, null, state.lastError?.message);
    assert.deepEqual(state.editorial.selection.units.map((unit) => [unit.stage, unit.status, unit.reason]), [["writing-create", "held", "unavailable"], ["writing-validate", "held", "unavailable"]]);
  } finally {
    engine.registerFamilyDriver(writingStageDriver);
  }
});

// ─── The fill ──────────────────────────────────────────────────────────────────────────────────

async function proposeEntry(store, number, id, run) {
  const outline = await engine.loadOutline(store, await engine.loadBookSnapshot(store));
  const entry = outline.chapters.find((item) => item.number === number);
  const change = engine.writeSynopsisCandidate({ id, target: { kind: "entry", number, uid: uidOf(number) }, op: "update", active: { hash: entry.hash, contentDigest: entry.contentDigest }, origin: "editorial", ...(run ? { run } : {}), now: NOW, title: `Chapter ${number}, again`, body: "Another plan for it." });
  await store.commit([change], `a proposal for chapter ${number}`);
}

test("the fill: an empty unit takes the created version as its working text; a unit that had content, or changed meanwhile, stays a proposal, and a refusal says why", async () => {
  const ports = (store) => ({ store, now: () => NOW, language: "en" });
  const filled = new MemoryBookStore(bookFiles());
  await proposeEntry(filled, 1, "cand-one", "run-one");
  assert.deepEqual(await engine.fillDesignUnit(ports(filled), { action: "create", ref: `chapter:${uidOf(1)}` }, { runId: "run-one" }), { status: "filled" });
  assert.match(filled.files.get(engine.outlineChapterPath(1)), /title: Chapter 1, again/);
  assert.match(filled.files.get(engine.outlineChapterPath(1)), /origin: autopilot/);
  assert.equal((await consolidated(filled, "design")).length, 0, "the fill never consolidates");

  const content = new MemoryBookStore(bookFiles(3, "What happens in chapter"));
  await proposeEntry(content, 2, "cand-two", "run-two");
  const proposal = await engine.fillDesignUnit(ports(content), { action: "refine", ref: `chapter:${uidOf(2)}` }, { runId: "run-two" });
  assert.equal(proposal.status, "proposal");
  assert.match(content.files.get(engine.outlineChapterPath(2)), /What happens in chapter 2/, "the entry is untouched");

  const moved = new MemoryBookStore(bookFiles());
  await proposeEntry(moved, 1, "cand-moved", "run-moved");
  await moved.commit([{ path: engine.outlineChapterPath(1), content: engine.serializeOutlineChapter({ number: 1, title: "The author wrote this meanwhile", body: "Mine.", frontmatter: { uid: uidOf(1) } }), expectedHash: (await moved.read(engine.outlineChapterPath(1))).hash }], "meanwhile");
  const stale = await engine.fillDesignUnit(ports(moved), { action: "create", ref: `chapter:${uidOf(1)}` }, { runId: "run-moved" });
  assert.equal(stale.status, "proposal");
  assert.match(moved.files.get(engine.outlineChapterPath(1)), /The author wrote this meanwhile/);

  const nothing = await engine.fillDesignUnit(ports(new MemoryBookStore(bookFiles())), { action: "create", ref: "x" }, { runId: "run-none" });
  assert.equal(nothing.status, "refused");
  assert.match(nothing.reason, /no version/);
});

// ─── consolidateApproved ───────────────────────────────────────────────────────────────────────

function designContext(store, change = {}) {
  const plan = pilotFixturePlan({ chapters: [1, 2], book: false, gating: "skip" });
  const resolved = structuredClone(plan.resolved["design-validate"]);
  Object.assign(resolved.lineup, change);
  return { store, plan, resolved, language: "en", now: () => NOW };
}
const wideUnit = { stage: "design-validate", ref: "synopsis:book", label: "The Synopsis", action: "review" };

test("consolidateApproved: an approved run consolidates by the Director with how pilot:<stage>; below the target nothing is consolidated; accept-best records the shortfall in the note; the author deciding approves nothing", async () => {
  const driver = engine.familyDriver("design");
  const filled = () => new MemoryBookStore(bookFiles(2, "A plan for chapter"));
  const approved = filled();
  const done = await driver.consolidate(designContext(approved), [{ unit: wideUnit, runId: "run-a", status: "approved" }]);
  assert.equal(done.consolidated.length, 2);
  const record = (await consolidated(approved, "design"))[0];
  assert.deepEqual([record.by, record.via], ["director", "pilot:design-validate"]);

  const below = filled();
  const held = await driver.consolidate(designContext(below), [{ unit: wideUnit, runId: "run-b", status: "completed_proposed" }]);
  assert.deepEqual([held.consolidated.length, held.held.length], [0, 2]);
  assert.equal((await consolidated(below, "design")).length, 0);

  const best = filled();
  const accepted = await driver.consolidate(designContext(best, { onShortfall: "accept-best" }), [{ unit: wideUnit, runId: "run-c", status: "completed_proposed" }]);
  assert.equal(accepted.consolidated.length, 2);
  const [bestRecord] = await consolidated(best, "design");
  assert.match(JSON.stringify(bestRecord), /shortfall/i, "never silent: the note says the best version was accepted below the target");

  const author = filled();
  const waiting = await driver.consolidate(designContext(author, { decider: "author" }), [{ unit: wideUnit, runId: "run-d", status: "approved" }]);
  assert.deepEqual([waiting.consolidated.length, waiting.held.length], [0, 2]);
  assert.equal((await consolidated(author, "design")).length, 0, "the pilot never consolidates without a verdict");

  // A unit with a draft that still waits for the author's decision is held even when the run approved.
  const proposed = filled();
  await proposeEntry(proposed, 1, "cand-wait");
  const partial = await driver.consolidate(designContext(proposed), [{ unit: wideUnit, runId: "run-e", status: "approved" }]);
  assert.deepEqual((await consolidated(proposed, "design")).map((entry) => entry.ref), [`chapter:${uidOf(2)}`]);
  assert.equal(partial.held.length, 1);
});

test("consolidateApproved over a selection marks the units the Director approved", async () => {
  const store = new MemoryBookStore(bookFiles(2, "A plan for chapter"));
  const plan = pilotFixturePlan({ chapters: [1, 2], book: false, gating: "skip", confirmEach: false, directorMayApprove: true });
  const selection = { version: 2, input: { stages: ["design-validate"], chapters: [1, 2], gating: "skip", validate: "end", language: "en" }, next: [], units: [{ ...wideUnit, status: "validated", endStatus: "approved", runIds: ["run-x"] }] };
  const result = await engine.consolidateApproved(store, selection, [{ runId: "run-x", status: "approved" }], { now: NOW, plan, stage: "design-validate" });
  assert.equal(result.selection.units[0].approved, true);
  assert.equal((await consolidated(store, "design")).length, 2);
});

// ─── The Scripts ───────────────────────────────────────────────────────────────────────────────

test("scripts: each chapter's Scripts are created in order (the empty chapters' working text), then validated one run a chapter and consolidated by the Director", async () => {
  const store = new MemoryBookStore(bookFiles(2, "What happens in chapter"));
  const plan = planOf("auto-scripts", { plan: { stopAfter: null }, input: { chapters: [1, 2], book: false } });
  plan.stages["design-create"].on = false;
  plan.stages["design-validate"].on = false;
  const { state } = await start(store, plan, approving());
  assert.equal(state.lastError, null, state.lastError?.message);
  assert.deepEqual(unitRows(state, "scripting-create"), [["scripting-create", 1, "created"], ["scripting-create", 2, "created"]]);
  assert.deepEqual(state.editorial.selection.units.filter((unit) => unit.stage === "scripting-create").map((unit) => unit.fill), ["filled", "filled"]);
  assert.deepEqual(unitRows(state, "scripting-validate"), [["scripting-validate", 1, "validated"], ["scripting-validate", 2, "validated"]], "one validation run a chapter");
  assert.ok([...store.files.keys()].some((path) => path.startsWith("scripts/")), "the Scripts are the chapters' working text");
  const records = await consolidated(store, "scripting");
  assert.ok(records.length >= 2);
  assert.ok(records.every((record) => record.by === "director" && record.via === "pilot:scripting-validate"));
  assert.equal((await engine.loadConsolidationLedger(store, "writing")).ledger.records.length, 0, "the prose is not touched");
});

test("scripts need an approved design: with the default gating the chapters are held, and say why", async () => {
  const store = new MemoryBookStore(bookFiles(2, "What happens in chapter"));
  const plan = planOf("auto-scripts", { plan: { stopAfter: null }, input: { chapters: [1, 2], book: false, gating: "require-upstream" } });
  plan.stages["design-create"].on = false;
  plan.stages["design-validate"].on = false;
  const { state } = await start(store, plan, approving());
  assert.deepEqual(state.editorial.selection.units.filter((unit) => unit.stage === "scripting-create").map((unit) => [unit.chapter, unit.status, unit.reason]), [[1, "held", "upstream-open"], [2, "held", "upstream-open"]]);
});

// ─── resolveProposals ──────────────────────────────────────────────────────────────────────────

test("resolveProposals for the Scripts: the Director chooses scene by scene, blind; the scenes it keeps stay as they are and the proposal is decided", async () => {
  const files = bookFiles(1, "What happens in chapter");
  files["scripts/001-chapter-1/001-first.md"] = "---\ntype: script\nid: script:001-chapter-1:001-first\nchapter: chapter:001-chapter-1\n---\n\n{section title=\"First\"\n  [action] CURRENT-ONE Mira counts the boats.\n}\n";
  files["scripts/001-chapter-1/002-second.md"] = "---\ntype: script\nid: script:001-chapter-1:002-second\nchapter: chapter:001-chapter-1\n---\n\n{section title=\"Second\"\n  [action] CURRENT-TWO The wall breaks.\n}\n";
  files["chapters/001-chapter-1/chapter.md"] = "---\ntype: chapter\nid: chapter:001-chapter-1\nnumber: 1\ntitle: Chapter 1\nuid: ch-111111111111\n---\n\n# Chapter 1\n";
  files["chapters/001-chapter-1/001-first.md"] = "---\ntype: paragraph\nid: paragraph:001-chapter-1:001-first\nchapter: chapter:001-chapter-1\nnumber: 1\ntitle: First\n---\n\nProse.\n";
  files["chapters/001-chapter-1/002-second.md"] = "---\ntype: paragraph\nid: paragraph:001-chapter-1:002-second\nchapter: chapter:001-chapter-1\nnumber: 2\ntitle: Second\n---\n\nProse.\n";
  const store = new MemoryBookStore(files);
  const base = createFakeAutopilotAi();
  await script.generateSceneScripts({ store, ai: (request) => base.complete(request), now: () => NOW }, { chapters: [1], mode: "all" });
  const manifests = () => [...store.files.keys()].filter((path) => path.endsWith("/candidate.md") && path.startsWith("editorial/candidates/script/"));
  assert.equal(manifests().length, 1);
  // The Director keeps the current Script of the second scene and takes the proposal for the first (the versions are blind: the current one carries CURRENT-…).
  const choose = (request) => {
    const first = /VERSION A:([^]*?)VERSION B:/.exec(request.user)?.[1] ?? "";
    const currentIsA = /CURRENT-/.test(first);
    const keep = /CURRENT-TWO/.test(request.user);
    const draft = !keep;
    return { choice: draft === currentIsA ? "B" : "A", rationale: draft ? "The proposal is better." : "The current one is better.", strengths: { A: [], B: [] }, weaknesses: { A: [], B: [] }, risks: [], evidence: [], decision_applicable: true };
  };
  const ai = createFakeAutopilotAi({ versionChoice: choose });
  const result = await engine.resolveProposals({ store, ai: (request) => ai.complete(request), now: () => NOW, language: "en" }, { level: "scripting", by: "director", adoptMode: "preapproved" });
  assert.equal(result.level, "scripting");
  assert.deepEqual(result.drafts.map((draft) => [draft.target, draft.outcome]), [["chapter 1", "used"]]);
  assert.doesNotMatch(store.files.get("scripts/001-chapter-1/001-first.md"), /CURRENT-ONE/, "the scene the Director chose is the proposal's");
  assert.match(store.files.get("scripts/001-chapter-1/002-second.md"), /CURRENT-TWO/, "the scene it kept is as it was");
  assert.equal(ai.calls.filter((call) => call.json?.name === "director_version_choice").length, 2, "one blind comparison a scene");
  const manifest = store.files.get(manifests()[0]);
  assert.doesNotMatch(manifest, /status: proposed/, "the proposal is decided: no longer waiting");
  // Reviewing only recommends: nothing is applied.
  const again = await engine.resolveProposals({ store, ai: (request) => ai.complete(request), now: () => NOW, language: "en" }, { level: "scripting", by: "director" });
  assert.deepEqual(again.drafts, [], "nothing waits any more");
  await assert.rejects(engine.resolveProposals({ store, ai: (request) => ai.complete(request), now: () => NOW, language: "en" }, { level: "writing", by: "director" }), /resolveWriting/);
});

test("resolveProposals for the design is the Synopsis' chooser, and the session takes a level", async () => {
  const store = new MemoryBookStore(bookFiles(2, "What happens in chapter"));
  await proposeEntry(store, 1, "cand-a");
  const session = new TestingAutopilotSession({ bookId: "book", store, ai: createFakeAutopilotAi(), host: "browser", hostLabel: "test", retryDelayMs: 0, now: ticking() });
  const result = await session.resolveProposals({ level: "design", by: "director", adoptMode: "preapproved" });
  assert.deepEqual(result.drafts.map((draft) => draft.target), ["chapter 1"]);
  const scripting = await session.resolveProposals({ level: "scripting", by: "director", adoptMode: "preapproved" });
  assert.deepEqual(scripting.drafts, []);
  const writing = await session.resolveProposals({ level: "writing", by: "director" });
  assert.deepEqual(writing.drafts, []);
});
