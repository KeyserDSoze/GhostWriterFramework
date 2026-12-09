import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import * as testing from "../dist/testing/index.js";

// WP2a: the pilot's pure logic (docs-internal/autopilot-squads-spec.md §4): `pilotNext` over every state of §4.2/§4.3 in both languages and both `validate` modes, the presets,
// the progress over a book and the edit of the plan.

const NOW = new Date("2026-12-09T10:00:00.000Z");

test("pilotNext gives the primary action and the stage of every fixture of the spec, with a label and a hint in both languages", () => {
  assert.ok(testing.PILOT_FIXTURES.length >= 22);
  for (const fixture of testing.PILOT_FIXTURES) {
    const next = engine.pilotNext(fixture.input);
    assert.equal(next.primary.id, fixture.primary, `${fixture.id}: primary`);
    assert.equal(next.primary.stage ?? null, fixture.stage, `${fixture.id}: stage`);
    assert.equal(next.stage ?? null, fixture.stage, `${fixture.id}: next.stage`);
    for (const text of [next.primary.label, next.primary.hint, next.headline]) {
      assert.ok(text.en.trim() && text.it.trim(), `${fixture.id}: both languages`);
      assert.notEqual(text.en, text.it);
    }
    assert.ok(next.secondary.length <= 3, `${fixture.id}: never more than three secondary actions`);
    assert.doesNotMatch(JSON.stringify(next), /Resume the autopilot/);
  }
});

test("the labels of the screenshots' state and of the counted actions are the spec's", () => {
  const byId = (id) => engine.pilotNext(testing.PILOT_FIXTURES.find((fixture) => fixture.id === id).input);
  const created = byId("design-created-37");
  assert.equal(created.primary.label.en, "Let the Director decide the project and the missing chapters");
  assert.equal(created.primary.label.it, "Lascia decidere al Direttore il progetto e i capitoli mancanti");
  assert.equal(created.headline.en, "Design created: 37/37 · waiting for validation");
  assert.equal(created.headline.it, "Progetto creato: 37/37 · in attesa di validazione");
  assert.equal(byId("design-partial").primary.label.en, "Complete the design (17 chapters left)");
  assert.equal(byId("design-partial").primary.label.it, "Completa il progetto (mancano 17 capitoli)");
  assert.equal(byId("design-created-drafts").primary.label.en, "Let the Director decide the design — 12 drafts");
  assert.equal(byId("scripts-todo").primary.label.en, "Start the Scripts (37 chapters)");
  assert.equal(byId("scripts-partial").primary.label.it, "Continua con gli Script (ne mancano 27)");
  assert.equal(byId("writing-partial").primary.label.en, "Continue writing (chapter 6 of 37)");
  assert.equal(byId("paused-by-author").primary.label.en, "Resume — Scripts · create");
  assert.equal(byId("paused-by-author").primary.label.it, "Riprendi — Script · crea");
  assert.equal(byId("writing-validate-todo").primary.label.en, "Validate the chapters");
});

test("with validate: each the create hint says each chapter is validated as it is made, and the validate stage has no separate sweep", () => {
  const each = engine.pilotNext(testing.PILOT_FIXTURES.find((fixture) => fixture.id === "each-design-partial").input);
  assert.equal(each.primary.id, "continue-design");
  assert.match(each.primary.hint.en, /validated as it is made/);
  assert.match(each.primary.hint.it, /validato appena fatto/);
  const end = engine.pilotNext(testing.PILOT_FIXTURES.find((fixture) => fixture.id === "design-partial").input);
  assert.doesNotMatch(end.primary.hint.en, /validated as it is made/);
});

test("an error or a question wins over everything, running offers to pause, and a pause the author made is resumed with the stage named", () => {
  const base = testing.pilotFixtureInput({ plan: { confirmEach: false }, progress: { "design-create": { state: "partial", done: 3 } } });
  const asked = { ...base, autopilot: { ...base.autopilot, error: true, running: true, question: true } };
  assert.equal(engine.pilotNext(asked).primary.id, "retry");
  assert.equal(engine.pilotNext({ ...asked, autopilot: { ...asked.autopilot, error: false } }).primary.id, "answer");
  assert.equal(engine.pilotNext({ ...base, autopilot: { ...base.autopilot, running: true } }).primary.id, "pause");
  assert.equal(engine.pilotNext({ ...base, autopilot: { ...base.autopilot, status: "paused", pausedBy: "budget" } }).primary.id, "resume-after-pause");
  assert.match(engine.pilotNext({ ...base, autopilot: { ...base.autopilot, status: "paused", pausedBy: "budget" } }).headline.en, /Stopped by the budget in Design · create/);
});

test("the author deciding turns the decide button into a review of the drafts, for design, Scripts and prose", () => {
  const plan = testing.withAuthorDeciding({ confirmEach: false });
  const wait = (stage, id) => {
    const create = stage;
    const done = { state: "done", done: 37, total: 37 };
    const progress = { "design-create": done, "design-validate": done, "scripting-create": done, "scripting-validate": done };
    progress[create] = { state: "waiting-decision", done: 37, proposals: 5 };
    return engine.pilotNext(testing.pilotFixtureInput({ plan, progress })).primary.id === id;
  };
  assert.ok(wait("design-create", "review-design"));
  assert.ok(wait("scripting-create", "review-scripts"));
  assert.ok(wait("writing-create", "review-writing"));
});

test("presets build valid plans on the squads of the book; none ticks the consent; validate is at the end", () => {
  const roster = testing.pilotFixtureRoster("en");
  for (const id of engine.PILOT_PRESETS) {
    const plan = engine.pilotPreset(id, { roster });
    assert.equal(plan.preset, id);
    assert.equal(plan.validate, "end");
    assert.equal(plan.directorMayApprove, false, `${id}: the consent is only ever ticked in the plan dialog`);
    assert.equal(engine.normalizePilotPlan(JSON.parse(JSON.stringify(plan)))?.preset, id, `${id}: a plan survives its own state file`);
    for (const stage of engine.PILOT_STAGES) {
      const family = engine.splitStage(stage).family;
      assert.equal(plan.stages[stage].squad, `builtin-${family}-complete`, "the book's default squad of the family");
      assert.equal(Boolean(plan.resolved[stage]), plan.stages[stage].on, `${id}: the stages that are on are resolved`);
    }
  }
  const on = (id) => engine.PILOT_STAGES.filter((stage) => engine.pilotPreset(id, { roster }).stages[stage].on);
  assert.deepEqual(on("auto-design"), ["design-create", "design-validate"]);
  assert.deepEqual(on("auto-scripts"), ["design-create", "design-validate", "scripting-create", "scripting-validate"]);
  assert.equal(on("auto-book").length, 6);
  assert.equal(engine.pilotPreset("step-by-step", { roster }).confirmEach, true);
  assert.equal(engine.pilotPreset("auto-book", { roster }).confirmEach, false);
  const direct = engine.pilotPreset("director-design", { roster });
  assert.equal(direct.stopAfter, "design-validate");
  assert.equal(engine.stageDecider(direct, "design-validate"), "director");
  assert.equal(engine.stageDecider(direct, "scripting-validate"), "author");
  assert.equal(engine.stageDecider(direct, "writing-validate"), "author");
  assert.equal(direct.resolved["writing-validate"].lineup.decider, "author", "the lineup says it too, for a reader of the resolved copy");
  // The default squad of a family is the book's choice.
  const squads = engine.builtinSquads("en");
  const light = engine.pilotPreset("auto-book", { roster, squads, defaults: { writing: "builtin-writing-light" } });
  assert.equal(light.stages["writing-create"].squad, "builtin-writing-light");
  assert.equal(light.stages["design-create"].squad, "builtin-design-complete");
});

test("an old plan, or one that is not a plan, is not read", () => {
  assert.equal(engine.normalizePilotPlan(null), null);
  assert.equal(engine.normalizePilotPlan({ version: 2, stages: {}, roster: {} }), null);
  assert.equal(engine.normalizePilotPlan({ version: 1, stages: {} }), null, "no roster");
  const plan = engine.normalizePilotPlan({ ...testing.pilotFixturePlan(), directorMayApprove: "yes", gating: "nonsense", chapters: [3, 1, "x", 3] });
  assert.equal(plan.directorMayApprove, false, "the consent is exactly true or nothing");
  assert.equal(plan.gating, "require-upstream");
  assert.deepEqual(plan.chapters, [1, 3]);
});

// ─── applyPilotEdit ────────────────────────────────────────────────────────────────

const edit = (plan, change, progress = {}, running = null) => engine.applyPilotEdit(plan, change, testing.pilotFixtureProgress(progress), running, engine.builtinSquads("en"));

test("a stage that is done cannot be switched or re-squadded; one not started takes any change from when it starts", () => {
  const plan = testing.pilotFixturePlan();
  const done = { "design-create": { state: "done", done: 37 } };
  const refused = edit(plan, { stages: { "design-create": { on: false, squad: "builtin-design-light" } } }, done);
  assert.deepEqual(refused.problems.map((problem) => [problem.path, problem.code]), [["stages.design-create.on", "stage-done"], ["stages.design-create.squad", "stage-done"]]);
  assert.deepEqual(refused.plan.stages["design-create"], plan.stages["design-create"]);
  const taken = edit(plan, { stages: { "scripting-create": { squad: "builtin-scripting-light" }, "writing-validate": { on: false } } }, done);
  assert.deepEqual(taken.problems, []);
  assert.equal(taken.plan.stages["scripting-create"].squad, "builtin-scripting-light");
  assert.equal(taken.plan.stages["writing-validate"].on, false);
  assert.equal(taken.plan.resolved["scripting-create"], undefined, "the lineup is resolved again when the stage starts");
  assert.deepEqual(taken.effect, [{ stage: "scripting-create", from: "next-stage" }, { stage: "writing-validate", from: "next-stage" }]);
});

test("the running stage takes a new squad from its next unit and cannot be switched off; a squad is checked for its family", () => {
  const plan = testing.pilotFixturePlan();
  const running = { "scripting-create": { state: "working", done: 4 } };
  const changed = edit(plan, { stages: { "scripting-create": { squad: "builtin-scripting-minimal" } } }, running, "scripting-create");
  assert.deepEqual(changed.problems, []);
  assert.deepEqual(changed.effect.find((entry) => entry.stage === "scripting-create"), { stage: "scripting-create", from: "next-unit" });
  const off = edit(plan, { stages: { "scripting-create": { on: false } } }, running, "scripting-create");
  assert.deepEqual(off.problems.map((problem) => problem.code), ["stage-running"]);
  assert.equal(off.plan.stages["scripting-create"].on, true);
  const wrong = edit(plan, { stages: { "scripting-create": { squad: "builtin-writing-light" }, "writing-create": { squad: "sq-nonexist" } } });
  assert.deepEqual(wrong.problems.map((problem) => problem.code), ["wrong-family", "unknown-squad"]);
});

test("stopAfter can be any stage not over, or none; validate switches both ways; chapters grow but a created chapter is not removed; the consent is the author's edit", () => {
  const plan = testing.pilotFixturePlan({ chapters: [1, 2, 3] });
  assert.equal(edit(plan, { stopAfter: "scripting-validate" }).plan.stopAfter, "scripting-validate");
  assert.equal(edit(edit(plan, { stopAfter: "writing-create" }).plan, { stopAfter: null }).plan.stopAfter, null);
  assert.deepEqual(edit(plan, { stopAfter: "design-create" }, { "design-create": { state: "done", done: 3, total: 3 } }).problems.map((problem) => problem.code), ["stage-done"]);
  assert.equal(edit(plan, { validate: "each" }).plan.validate, "each");
  assert.equal(edit(edit(plan, { validate: "each" }).plan, { validate: "end" }).plan.validate, "end");
  assert.deepEqual(edit(plan, { validate: "each" }, { "writing-validate": { state: "working" } }, "writing-validate").problems.map((problem) => problem.code), ["stage-running"]);
  assert.deepEqual(edit(plan, { chapters: [1, 2, 3, 4, 5] }, { "design-create": { done: 3 } }).plan.chapters, [1, 2, 3, 4, 5]);
  assert.equal(edit(plan, { chapters: "all" }, { "design-create": { done: 3 } }).plan.chapters, "all");
  const shrunk = edit(plan, { chapters: [1, 2] }, { "design-create": { done: 3 } });
  assert.deepEqual(shrunk.problems.map((problem) => problem.code), ["invalid"]);
  assert.deepEqual(shrunk.plan.chapters, [1, 2, 3]);
  assert.deepEqual(edit(plan, { chapters: [1, 2] }).plan.chapters, [1, 2], "nothing created: free to narrow");
  assert.equal(edit(plan, { directorMayApprove: true }).plan.directorMayApprove, true);
  assert.equal(edit(plan, { budget: { maxCost: 5, currency: "USD" } }).plan.budget.maxCost, 5);
  // A plan whose Director approves with no stop after it and no consent says so (the pilot holds there).
  const unsupervised = edit(testing.pilotFixturePlan({ confirmEach: false }), { stopAfter: null });
  assert.ok(unsupervised.problems.some((problem) => problem.code === "consent"));
  assert.ok(!edit(testing.pilotFixturePlan({ confirmEach: false }), { directorMayApprove: true }).problems.some((problem) => problem.code === "consent"));
});

// ─── pilotProgress over a book ─────────────────────────────────────────────────────

test("pilotProgress counts the units of the plan: the description and the chapters in design, the chapters elsewhere; empty entries are todo", async () => {
  const { MemoryBookStore, seedBookFiles } = await import("../dist/testing/index.js");
  const files = { ...seedBookFiles(), "outline/book.md": engine.serializeOutlineBook({ title: "Glass", body: "A harbour built on glass." }) };
  for (const number of [1, 2, 3]) files[engine.outlineChapterPath(number)] = engine.serializeOutlineChapter({ number, title: number === 1 ? "The gate" : "", body: number === 1 ? "What happens." : "", frontmatter: { uid: `ch-${String(number).repeat(12)}` } });
  const store = new MemoryBookStore(files);
  const view = await engine.loadEnvironmentView(store);
  const plan = engine.pilotPreset("auto-book", { roster: testing.pilotFixtureRoster("en") });
  const progress = engine.pilotProgress(view, plan);
  assert.deepEqual([progress["design-create"].total, progress["design-create"].done, progress["design-create"].state], [4, 2, "partial"], "the description and chapter 1 exist; chapters 2 and 3 are empty");
  assert.deepEqual([progress["design-validate"].done, progress["design-validate"].state], [0, "todo"]);
  assert.equal(progress["scripting-create"].state, "blocked", "no chapter has an approved design");
  assert.equal(progress["scripting-create"].reason, "upstream-open");
  assert.equal(engine.pilotProgress(view, { ...plan, gating: "skip" })["scripting-create"].state, "todo");
  // The units the author consolidated are done in the validate stage.
  const units = engine.designUnits(await engine.loadOutline(store, await engine.loadBookSnapshot(store))).filter((unit) => unit.chapter === 1 || unit.ref === engine.DESIGN_BOOK_REF);
  await engine.consolidateUnits(store, { level: "design", units, now: NOW });
  const after = engine.pilotProgress(await engine.loadEnvironmentView(store), plan);
  assert.deepEqual([after["design-validate"].done, after["design-validate"].state], [2, "partial"]);
  const off = engine.pilotProgress(await engine.loadEnvironmentView(store), engine.pilotPreset("auto-design", { roster: testing.pilotFixtureRoster("en") }));
  assert.equal(off["writing-create"].state, "off");
  // A plan on chosen chapters counts those only.
  const chosen = engine.pilotProgress(await engine.loadEnvironmentView(store), { ...plan, chapters: [2], book: false });
  assert.deepEqual([chosen["design-create"].total, chosen["design-create"].done], [1, 0]);
});

test("estimatePilot sums the round of every stage that is on over the units left, from the stage's resolved lineup", () => {
  const plan = engine.pilotPreset("auto-scripts", { roster: testing.pilotFixtureRoster("en") });
  const progress = testing.pilotFixtureProgress({}, 10);
  const estimate = engine.estimatePilot(plan, progress);
  assert.deepEqual(Object.keys(estimate.stages), ["design-create", "design-validate", "scripting-create", "scripting-validate"]);
  assert.ok(estimate.stages["design-create"].calls.min > 0);
  assert.equal(estimate.total.calls.min, Object.values(estimate.stages).reduce((sum, stage) => sum + stage.calls.min, 0));
  assert.equal(estimate.total.cost, null, "no price known: said, never invented");
  const done = engine.estimatePilot(plan, testing.pilotFixtureProgress({ "design-create": { state: "done", done: 10 }, "design-validate": { state: "done", done: 10 } }, 10));
  assert.deepEqual(Object.keys(done.stages), ["scripting-create", "scripting-validate"]);
});

test("a plan whose every stage is done is finished, whatever planning gate of the old pipeline is left waiting behind it (the end of a whole-book run)", () => {
  const allDone = Object.fromEntries(engine.PILOT_STAGES.map((stage) => [stage, { stage, total: 3, done: 3, proposals: 0, state: "done" }]));
  const next = engine.pilotNext(testing.pilotFixtureInput({ progress: allDone, total: 3, autopilot: { status: "waiting-author", planGate: "plan-approved" } }));
  assert.match(next.primary.id, /^finished-/);
  assert.doesNotMatch(next.headline.en, /waits for your approval/);
});

test("stopped at the end of a stage, the next stage is the primary action even when a planning gate of the old pipeline waits", () => {
  const next = engine.pilotNext(testing.pilotFixtureInput({ progress: { "design-create": { state: "done", done: 3, total: 3 }, "design-validate": { state: "done", done: 3, total: 3 } }, total: 3, autopilot: { status: "paused", pausedBy: "stage-end", planGate: "plan-approved" } }));
  assert.notEqual(next.primary.id, "approve-gate");
});
