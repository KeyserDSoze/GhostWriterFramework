import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as engine from "../dist/index.js";
import * as editorial from "../dist/editorial/index.js";
import { ENVIRONMENT_PHASES } from "../dist/autopilot/environment-runs.js";
import { MemoryBookStore, pilotFixtureRoster, pilotFixturePlan, PILOT_FIXTURES } from "../dist/testing/index.js";

// Squads (docs-internal/autopilot-squads-spec.md §3): the types and pure functions every package codes against.

const NOW = new Date("2026-12-03T10:00:00.000Z");
const GOLDEN = fileURLToPath(new URL("./fixtures/squads-describe.golden.json", import.meta.url));
const FAMILIES = engine.SQUAD_FAMILIES;
const stages = engine.PILOT_STAGES;

const lineupOf = (squad, stage) => squad[engine.splitStage(stage).kind];
const custom = (over = {}) => ({ ...structuredClone(engine.builtinSquad("builtin-writing-complete")), id: "sq-0a1b2c3d", name: "Mine", description: "", builtin: undefined, ...over });

test("stages: six stages, the families are the autopilot's environment phases, stageOf and splitStage invert each other", () => {
  assert.deepEqual([...engine.SQUAD_FAMILIES], [...ENVIRONMENT_PHASES]);
  assert.deepEqual([...engine.PILOT_STAGES], ["design-create", "design-validate", "scripting-create", "scripting-validate", "writing-create", "writing-validate"]);
  for (const family of FAMILIES) for (const kind of engine.STAGE_KINDS) assert.deepEqual(engine.splitStage(engine.stageOf(family, kind)), { family, kind });
  assert.throws(() => engine.splitStage("design-ship"));
});

test("built-ins: nine squads (Complete, Light, Minimal per family), in both languages, every one passing at 9 / 9", () => {
  for (const language of ["en", "it"]) {
    const squads = engine.builtinSquads(language);
    assert.equal(squads.length, 9);
    assert.deepEqual(squads.map((squad) => squad.id), FAMILIES.flatMap((family) => ["complete", "light", "minimal"].map((level) => `builtin-${family}-${level}`)));
    assert.deepEqual([...new Set(squads.map((squad) => squad.name))], language === "en" ? ["Complete", "Light", "Minimal"] : ["Completa", "Leggera", "Minima"]);
    for (const squad of squads) {
      assert.equal(squad.builtin, true);
      assert.equal(squad.version, 1);
      assert.ok(squad.description.length > 20 && squad.description.length <= engine.SQUAD_DESCRIPTION_MAX);
      for (const kind of engine.STAGE_KINDS) {
        const lineup = squad[kind];
        assert.equal(lineup.round.target.director, 9, `${squad.id} ${kind}: the Director's score is 9`);
        if (lineup.round.target.readers) assert.equal(lineup.round.target.readers.average, 9, `${squad.id} ${kind}: the readers' average is 9`);
        assert.equal(lineup.director, "director:main");
      }
      assert.equal(squad.create.decider, undefined, "a create lineup never decides");
      assert.deepEqual([squad.validate.decider, squad.validate.onShortfall], ["director", "stop"]);
    }
  }
  const byId = Object.fromEntries(engine.builtinSquads("en").map((squad) => [squad.id, squad]));
  for (const family of FAMILIES) {
    const complete = byId[`builtin-${family}-complete`];
    assert.deepEqual(complete.create.readers, { mode: "auto", count: 3 });
    assert.deepEqual(complete.create.round.target.readers, { average: 9, minVotes: 3 });
    assert.deepEqual(complete.create.provocateurs, ["devils-advocate", "cliche-hunter"]);
    assert.deepEqual(complete.create.guardians, ["authors-advocate", "weaver"]);
    assert.equal(complete.create.autoAuditors, 4);
    assert.deepEqual([complete.create.round.count, complete.create.round.mode, complete.create.round.readerRounds], [2, "up-to", 1]);
    assert.equal(complete.validate.brainstormer, family === "design" ? "brainstormer:main" : null, "the validation fixes with the Brainstormer in a design, the Ghostwriter elsewhere");

    const light = byId[`builtin-${family}-light`];
    assert.deepEqual(light.create.readers, { mode: "chosen", personas: ["standard-general", "standard-plot"] });
    assert.deepEqual([light.create.provocateurs, light.create.guardians, light.create.auditors, light.create.researcher], [[], [], [], false]);
    assert.deepEqual([light.validate.round.count, light.validate.round.mode], [1, "exact"]);

    const minimal = byId[`builtin-${family}-minimal`];
    for (const kind of engine.STAGE_KINDS) {
      assert.deepEqual(minimal[kind].readers, { mode: "auto", count: 0 }, "zero readers");
      assert.deepEqual([minimal[kind].auditors, minimal[kind].autoAuditors], [[], undefined], "zero auditors");
      assert.equal(minimal[kind].round.target.readers, undefined, "no readers' gate");
    }
    assert.deepEqual([minimal.validate.round.count, minimal.validate.round.mode], [1, "exact"]);
    assert.ok(engine.isBuiltinSquadId(minimal.id) && !engine.isBuiltinSquadId("sq-0a1b2c3d"));
  }
});

test("every built-in resolves for its stages and every kind of work of its family to a request the engine accepts, with no problem", () => {
  const roster = pilotFixtureRoster("en");
  let resolved = 0;
  for (const squad of engine.builtinSquads("en")) {
    assert.deepEqual(engine.validateSquad(squad, roster).filter((problem) => problem.severity === "error"), [], squad.id);
    for (const kind of engine.STAGE_KINDS) {
      const stage = engine.stageOf(squad.family, kind);
      const lineup = engine.resolveSquadLineup(squad, stage, roster);
      for (const preset of engine.SQUAD_FAMILY_PRESETS[squad.family][kind]) {
        const request = engine.lineupToEditorialRequest(lineup, { preset, scope: engine.placeholderEditorialScope(preset), language: "en" });
        const { config, problems } = editorial.resolveEditorialConfig({ request, runId: "run-test0000001", now: NOW.toISOString(), createdBy: "author" });
        assert.deepEqual(problems, [], `${squad.id} ${stage} ${preset}`);
        assert.equal(config.targets.score, 9);
        assert.equal(config.apply, kind === "create" ? "ask" : "delegate");
        if (kind === "validate") assert.equal(config.mode, "review");
        const readers = config.participants.readers.length;
        assert.equal(config.targets.readers?.average, readers ? 9 : undefined, "the readers' gate is 9 when readers vote, and absent without them");
        resolved += 1;
      }
    }
  }
  // design: 2 + 3 kinds of work, scripting and writing: 1 + 1 each, over three squads each
  assert.equal(resolved, 3 * (2 + 3) + 3 * 2 + 3 * 2);
});

test("resolution: `auto` readers are the first enabled personas, missing and switched-off profiles are skipped and said, never invented", () => {
  const roster = pilotFixtureRoster("en");
  roster.readers[0].enabled = false;
  roster.provocateurs[1].enabled = false;
  roster.guardians = roster.guardians.filter((entry) => entry.id !== "weaver");
  roster.auditors = [roster.auditors[0]];
  const resolved = engine.resolveSquadLineup(engine.builtinSquad("builtin-scripting-complete"), "scripting-create", roster);
  assert.deepEqual(resolved.lineup.readers, { mode: "chosen", personas: ["standard-plot", "standard-emotional"] });
  assert.deepEqual(resolved.shortages, [{ role: "reader", wanted: 3, found: 2 }, { role: "auditor", wanted: 4, found: 1 }]);
  assert.deepEqual(resolved.lineup.provocateurs, ["devils-advocate"]);
  assert.deepEqual(resolved.lineup.guardians, ["authors-advocate"]);
  assert.deepEqual(resolved.lineup.auditors, ["auditor:continuity-keeper"]);
  assert.equal(resolved.lineup.autoAuditors, undefined);
  assert.deepEqual(resolved.skipped, [{ role: "provocateur", id: "cliche-hunter", reason: "disabled" }, { role: "guardian", id: "weaver", reason: "missing" }]);
  assert.deepEqual(resolved.lineup.round.target.readers, { average: 9, minVotes: 2 }, "minVotes never exceeds the readers that are left");
  assert.equal(resolved.squadId, "builtin-scripting-complete");
  assert.equal(resolved.stage, "scripting-create");

  const chosen = engine.resolveSquadLineup(engine.builtinSquad("builtin-design-light"), "design-validate", { ...roster, readers: [] });
  assert.deepEqual(chosen.lineup.readers, { mode: "chosen", personas: [] });
  assert.equal(chosen.lineup.round.target.readers, undefined, "no readers left: no readers' gate");
  assert.deepEqual(chosen.skipped.map((entry) => [entry.role, entry.id, entry.reason]), [["reader", "standard-general", "missing"], ["reader", "standard-plot", "missing"]]);

  assert.throws(() => engine.resolveSquadLineup(engine.builtinSquad("builtin-design-complete"), "writing-create", roster), /is for design/);
  const none = engine.resolveSquadLineup({ ...custom(), create: { ...custom().create, brainstormer: "brainstormer:gone", ghostwriter: "nobody", researcher: true } }, "writing-create", { ...roster, brainstormers: [], researchers: [] });
  assert.equal(none.lineup.brainstormer, null);
  assert.equal(none.lineup.ghostwriter, null);
  assert.equal(none.lineup.researcher, false);
  assert.deepEqual(none.skipped.filter((entry) => ["brainstormer", "ghostwriter", "researcher"].includes(entry.role)).map((entry) => entry.role), ["brainstormer", "ghostwriter", "researcher"]);
});

test("resolution carries the account's profile texts of the voices it uses (for a server)", () => {
  const roster = { ...pilotFixtureRoster("en"), teamAccount: [{ id: "provocateur:devils-advocate", slug: "devils-advocate", text: "TEXT-A" }, { id: "guardian:unused", slug: "unused", text: "TEXT-B" }] };
  const resolved = engine.resolveSquadLineup(engine.builtinSquad("builtin-writing-complete"), "writing-validate", roster);
  assert.deepEqual(resolved.teamAccount, undefined, "the validation has no Provocateurs: nothing is carried");
  const create = engine.resolveSquadLineup(engine.builtinSquad("builtin-writing-complete"), "writing-create", roster);
  assert.deepEqual(create.teamAccount, [{ id: "provocateur:devils-advocate", slug: "devils-advocate", text: "TEXT-A" }]);
});

test("lineupToEditorialRequest: create asks, a Director-decided validation delegates, an author-decided one asks; rounds, participants, targets and limits come from the lineup", () => {
  const roster = pilotFixtureRoster("en");
  const squad = custom({ validate: { ...custom().validate, decider: "author", limits: { maxCalls: null, maxCost: 5, currency: "EUR", maxMinutes: 30 }, objective: "Keep the voice.", guardianDialogue: true, researcher: true, round: { count: 3, mode: "exact", readerRounds: 2, target: { director: 9.5, readers: { average: 9.2, minVotes: 2 }, criteria: { voice: 8 } } } } });
  const request = engine.lineupToEditorialRequest(engine.resolveSquadLineup(squad, "writing-validate", roster), { preset: "chapter-writing", scope: engine.placeholderEditorialScope("chapter-writing"), language: "it", assumes: ["d1"] });
  assert.equal(request.apply, "ask");
  assert.equal(request.mode, "review");
  assert.equal(request.objective, "Keep the voice.");
  assert.deepEqual(request.rounds, { count: 3, mode: "exact", readerRounds: 2 });
  assert.deepEqual(request.targets, { score: 9.5, readers: { average: 9.2, minVotes: 2 }, criteria: { voice: 8 } });
  assert.deepEqual(request.limits, { maxCalls: null, maxCost: 5, currency: "EUR", maxMinutes: 30 });
  assert.equal(request.participants.guardianDialogue, true);
  assert.equal(request.participants.researcher, true);
  assert.equal(request.language, "it");
  assert.deepEqual(request.assumes, ["d1"]);
  assert.equal(editorial.resolveEditorialConfig({ request, runId: "run-test0000001", now: NOW.toISOString(), createdBy: "author" }).problems.length, 0);
  const created = engine.lineupToEditorialRequest(engine.resolveSquadLineup(squad, "writing-create", roster), { preset: "chapter-writing", scope: engine.placeholderEditorialScope("chapter-writing"), language: "en", objective: "Only this chapter." });
  assert.equal(created.apply, "ask");
  assert.equal(created.mode, undefined);
  assert.equal(created.objective, "Only this chapter.", "the input's objective wins");
  const direct = engine.lineupToEditorialRequest(engine.resolveSquadLineup(engine.builtinSquad("builtin-writing-light"), "writing-validate", roster), { preset: "chapter-writing", scope: engine.placeholderEditorialScope("chapter-writing"), language: "en" });
  assert.equal(direct.apply, "delegate");
  // A design with no Brainstormer in the lineup still has the book's (the engine adds it for a version it makes).
  const design = engine.lineupToEditorialRequest(engine.resolveSquadLineup(engine.builtinSquad("builtin-design-minimal"), "design-create", roster), { preset: "chapter-design", scope: engine.placeholderEditorialScope("chapter-design"), language: "en" });
  assert.equal(editorial.resolveEditorialConfig({ request: design, runId: "run-test0000001", now: NOW.toISOString(), createdBy: "author" }).config.participants.brainstormer, "brainstormer:main");
});

test("files: a squad round-trips with its version, unknown keys are kept and written back, and a squad is one file in the book", () => {
  const squad = custom({ create: { ...custom().create, extra: { futureKnob: { a: 1 } } }, extra: { note: "keep me" }, name: "Writing — easy", description: "Zero readers, zero auditors." });
  const [change] = engine.squadChanges(squad, { now: NOW, expectedHash: null });
  assert.equal(change.path, "editorial/squads/sq-0a1b2c3d.yml");
  assert.equal(change.expectedHash, null);
  assert.match(change.content, /^version: 1\n/);
  assert.match(change.content, /updated: 2026-12-03T10:00:00\.000Z/);
  const read = engine.parseSquad(change.content);
  assert.deepEqual(read.problems, []);
  assert.deepEqual(read.squad.extra, { note: "keep me" });
  assert.deepEqual(read.squad.create.extra, { futureKnob: { a: 1 } });
  assert.equal(read.squad.updated, "2026-12-03T10:00:00.000Z");
  assert.equal(read.squad.builtin, undefined);
  const { updated, ...rest } = read.squad;
  assert.deepEqual(rest, { ...squad, builtin: undefined, version: 1 } && Object.fromEntries(Object.entries({ ...squad }).filter(([, value]) => value !== undefined)));
  assert.equal(engine.serializeSquad(read.squad), change.content, "writing it back gives the same file");
  assert.deepEqual(engine.squadChanges(squad, { now: NOW, expectedHash: "abc" })[0].expectedHash, "abc");
  assert.deepEqual(engine.squadDeleteChanges("sq-0a1b2c3d"), [{ path: "editorial/squads/sq-0a1b2c3d.yml", content: null }]);
  assert.deepEqual(engine.squadDefaultsChanges({ writing: "sq-0a1b2c3d" }, { expectedHash: null }), [{ path: "editorial/squads/_defaults.yml", content: "version: 1\ndefaults:\n  writing: sq-0a1b2c3d\n", expectedHash: null }]);
  assert.throws(() => engine.squadChanges(engine.builtinSquad("builtin-writing-minimal"), { now: NOW, expectedHash: null }), /never written to the book/);
  assert.throws(() => engine.squadDeleteChanges("builtin-writing-minimal"), /cannot be deleted/);
  assert.match(engine.newSquadId(() => 0.5), /^sq-[0-9a-f]{8}$/);
  const copy = engine.duplicateSquad(engine.builtinSquad("builtin-writing-minimal"), { id: "sq-11111111", name: "Writing — mine" });
  assert.deepEqual([copy.id, copy.name, copy.builtin, copy.updated], ["sq-11111111", "Writing — mine", undefined, undefined]);
  assert.deepEqual(copy.create, engine.builtinSquad("builtin-writing-minimal").create);
});

test("normalizeSquad: reads what it knows with the types it expects, defaults what is absent, refuses what is no squad and a version that is not 1", () => {
  assert.equal(engine.normalizeSquad(null).squad, null);
  assert.deepEqual(engine.normalizeSquad({ version: 2, id: "x" }).problems, ["the editorial squad was written by a newer version of the app"]);
  assert.deepEqual(engine.normalizeSquad({ id: "sq-aaaaaaaa" }).problems, ["the editorial squad has no version 1"]);
  assert.deepEqual(engine.normalizeSquad({ version: 1, id: "bad id", family: "poems", create: {}, validate: null }).problems, ["the editorial squad has no valid id", "«poems» is not a family of work (design, scripting, writing)", "the validate lineup is missing"]);
  const minimal = engine.normalizeSquad({ version: 1, id: "sq-aaaaaaaa", name: "N", family: "design", create: { round: { count: "two" } }, validate: { decider: "author", readers: { mode: "chosen", personas: ["a", 3] } } });
  assert.deepEqual(minimal.problems, []);
  assert.equal(minimal.squad.create.round.count, 1, "a field of another type is left out and its default stands");
  assert.deepEqual(minimal.squad.create.round.target, { director: 9 });
  assert.equal(minimal.squad.create.decider, undefined);
  assert.deepEqual([minimal.squad.validate.decider, minimal.squad.validate.onShortfall, minimal.squad.validate.readers], ["author", "stop", { mode: "chosen", personas: ["a"] }]);
  assert.equal(engine.parseSquad("::: not yaml :::\n\t- [").squad, null);
});

function repo(files) {
  return new MemoryBookStore(files);
}

test("loadSquads: built-ins first, then the book's; defaults per family; every unreadable file named, never offered and never written over", async () => {
  const mine = custom({ id: "sq-0a1b2c3d", family: "writing", name: "Writing — easy" });
  const other = custom({ id: "sq-0a1b2c3e", family: "writing", name: "Writing — full" });
  const store = repo({
    "editorial/squads/sq-0a1b2c3d.yml": engine.serializeSquad(mine),
    "editorial/squads/sq-0a1b2c3e.yml": engine.serializeSquad(other),
    "editorial/squads/_defaults.yml": engine.serializeSquadDefaults({ writing: "sq-0a1b2c3e", design: "sq-0a1b2c3d", scripting: "ghost" }),
    "editorial/squads/broken.yml": "version: 1\nid: [\n",
    "editorial/squads/future.yml": "version: 9\nid: sq-ffffffff\n",
    "editorial/squads/reserved.yml": engine.serializeSquad({ ...mine, id: "builtin-writing-light" }),
    "editorial/squads/dup.yml": engine.serializeSquad(mine),
    "chapters/x.md": "not a squad",
  });
  const loaded = await engine.loadSquads(store, { language: "it" });
  assert.deepEqual(loaded.squads.map((squad) => squad.id), [...engine.builtinSquads("it").map((squad) => squad.id), "sq-0a1b2c3d", "sq-0a1b2c3e"]);
  assert.equal(loaded.squads[0].name, "Completa");
  assert.deepEqual(loaded.defaults, { design: "builtin-design-complete", scripting: "builtin-scripting-complete", writing: "sq-0a1b2c3e" });
  assert.deepEqual(loaded.problems.map((problem) => `${problem.path.split("/").pop()}:${problem.code}`).sort(), ["_defaults.yml:default_missing", "_defaults.yml:default_wrong_family", "broken.yml:unreadable", "future.yml:newer_version", "reserved.yml:id_reserved", "sq-0a1b2c3d.yml:duplicate_id"]);
  assert.deepEqual(Object.keys(loaded.hashes).sort(), ["sq-0a1b2c3d", "sq-0a1b2c3e"]);
  assert.ok(loaded.defaultsHash);
  assert.ok(loaded.problems.every((problem) => problem.message.length > 20));
  assert.ok(loaded.problems.filter((problem) => problem.code === "unreadable").every((problem) => /non viene riscritto/.test(problem.message)));
  assert.ok((await engine.loadSquads(store, { language: "en" })).problems.filter((problem) => problem.code === "unreadable").every((problem) => /not written over/.test(problem.message)));
  assert.equal((await engine.loadSquads(repo({}), { language: "en" })).squads.length, 9, "a book with no squad has the nine built-ins");
  assert.deepEqual((await engine.loadSquads(repo({}), { language: "en" })).defaults, { design: "builtin-design-complete", scripting: "builtin-scripting-complete", writing: "builtin-writing-complete" });
});

test("validateSquad: every rule says what is wrong, in words; warnings never stop a squad", () => {
  const roster = pilotFixtureRoster("en");
  const problems = (squad) => engine.validateSquad(squad, roster);
  const errors = (squad) => engine.squadErrors(problems(squad)).map((problem) => `${problem.path}:${problem.code}`);
  assert.deepEqual(problems(custom()), [], "a squad made from Complete is valid");

  assert.deepEqual(errors(custom({ id: "x y", name: " ", family: "writing" })), ["id:id", "name:name"]);
  assert.deepEqual(errors(custom({ name: "x".repeat(81), description: "y".repeat(401) })), ["name:name_long", "description:description_long"]);
  assert.deepEqual(errors(custom({ family: "poems" })), ["family:family"]);
  assert.deepEqual(errors({ ...custom(), id: "builtin-writing-light" }), ["id:id_reserved"]);

  const withCreate = (over) => custom({ create: { ...custom().create, ...over } });
  const withValidate = (over) => custom({ validate: { ...custom().validate, ...over } });
  assert.deepEqual(errors(withCreate({ readers: { mode: "auto", count: 41 } })), ["create.readers:readers_count"]);
  assert.deepEqual(errors(withCreate({ provocateurs: Array.from({ length: 17 }, (_, i) => `p${i}`) })).includes("create.provocateurs:too_many"), true);
  assert.deepEqual(errors(withCreate({ round: { ...custom().create.round, count: 11 } })).includes("create.round.count:rounds_range"), true);
  assert.deepEqual(errors(withCreate({ round: { ...custom().create.round, target: { director: 11 } } })).includes("create.round.target.director:score_range"), true);
  assert.deepEqual(errors(withCreate({ round: { ...custom().create.round, target: { director: 9.55 } } })).includes("create.round.target.director:score_precision"), true);
  assert.deepEqual(errors(withCreate({ round: { ...custom().create.round, target: { director: 9, readers: { average: 9, minVotes: 5 } } } })), ["create.round.target.readers.minVotes:min_votes"]);
  assert.deepEqual(errors(withCreate({ decider: "director" })), ["create.decider:create_decides"]);
  assert.deepEqual(errors(withValidate({ decider: "author", readers: { mode: "auto", count: 0 }, round: { ...custom().validate.round, target: { director: 9 } } })), ["validate.readers:director-only"]);
  assert.deepEqual(errors(withValidate({ onShortfall: "shrug" })), ["validate.onShortfall:on_shortfall"]);

  // Zero readers and zero auditors are allowed; a readers' target without readers is a warning, never an error.
  const none = withCreate({ readers: { mode: "auto", count: 0 }, auditors: [], autoAuditors: 0, round: { ...custom().create.round, target: { director: 9, readers: { average: 9, minVotes: 1 } } } });
  assert.deepEqual(errors(none), []);
  assert.deepEqual(problems(none).filter((problem) => problem.code === "no-readers").map((problem) => [problem.path, problem.severity]), [["create.round.target.readers", "warning"]]);

  // The profiles that are not there are warnings.
  const missing = withCreate({ provocateurs: ["gone"], auditors: ["auditor:continuity-keeper", "ghost"], readers: { mode: "chosen", personas: ["standard-general", "nobody"] }, round: { ...custom().create.round, target: { director: 9, readers: { average: 9, minVotes: 1 } } } });
  assert.deepEqual(errors(missing), []);
  assert.deepEqual(problems(missing).filter((problem) => problem.code === "missing").map((problem) => problem.path), ["create.provocateurs", "create.auditors", "create.readers"]);
  const off = { ...roster, readers: roster.readers.map((entry) => ({ ...entry, enabled: false })) };
  assert.ok(engine.validateSquad(withCreate({ readers: { mode: "chosen", personas: ["standard-general"] } }), off).some((problem) => problem.code === "disabled" && /Anna is switched off/.test(problem.message)));

  // Every problem the engine finds in the request the lineup resolves to is surfaced (here: a Director that is no Director id, a limit out of range).
  const engineProblems = problems(withCreate({ director: "nora", limits: { maxCalls: 0 } })).filter((problem) => problem.code === "engine").map((problem) => problem.message);
  assert.deepEqual(engineProblems, ["participants.director «nora» is not a Director profile id", "limits.maxCalls must be a whole number from 1 to 5000"]);
});

function describeAll(language, capabilities) {
  const roster = pilotFixtureRoster(language);
  const out = {};
  for (const squad of engine.builtinSquads(language)) {
    for (const kind of engine.STAGE_KINDS) {
      const stage = engine.stageOf(squad.family, kind);
      const resolved = engine.resolveSquadLineup(squad, stage, roster);
      const description = engine.describeRound(resolved, roster, { family: squad.family, units: 3, language, estimate: { capabilities, secondsPerCall: 20, scenesPerUnit: 6 } });
      out[`${language}/${squad.id}/${stage}`] = description;
    }
  }
  return out;
}

test("describeRound: goldens in English and Italian for every built-in × stage (UPDATE_GOLDEN=1 rewrites them)", () => {
  const actual = { ...describeAll("en", { writingCreateRoom: false }), ...describeAll("it", { writingCreateRoom: false }) };
  for (const stage of ["builtin-writing-complete/writing-create", "builtin-writing-light/writing-create", "builtin-writing-minimal/writing-create"]) {
    for (const language of ["en", "it"]) actual[`${language}+room/${stage}`] = describeAll(language, { writingCreateRoom: true })[`${language}/${stage}`];
  }
  if (process.env.UPDATE_GOLDEN === "1" || !existsSync(GOLDEN)) writeFileSync(GOLDEN, `${JSON.stringify(actual, null, 2)}\n`);
  const golden = JSON.parse(readFileSync(GOLDEN, "utf8"));
  assert.deepEqual(Object.keys(actual), Object.keys(golden));
  for (const key of Object.keys(actual)) assert.deepEqual(actual[key], golden[key], key);
  assert.equal(Object.keys(actual).length, 2 * 18 + 6);
});

test("describeRound: names from the roster, the zero cases in words, the skipped profiles, the capability warning, the estimate", () => {
  const roster = pilotFixtureRoster("en");
  const describe = (id, stage, over = {}, units = 1, r = roster) => engine.describeRound(engine.resolveSquadLineup(engine.builtinSquad(id), stage, r), r, { family: engine.splitStage(stage).family, units, language: "en", estimate: over });
  const complete = describe("builtin-scripting-complete", "scripting-create");
  assert.equal(complete.title, "Scripts · create");
  assert.deepEqual(complete.lines.map((line) => line.role), ["makes", "discusses", "votes", "checks", "decides", "target", "rounds", "then"]);
  assert.match(complete.text, /Dante \(Ghostwriter\) writes the Scripts of the chapter\./);
  assert.match(complete.text, /Anna, Marco and Luca each vote from 1 to 10 on every scene\./);
  assert.match(complete.text, /Nora \(Director\) judges each round\./);
  assert.match(complete.text, /readers' average of 9 \(at least 3 votes\) and a Director's score of 9/);
  assert.match(complete.text, /About \d+–\d+ calls for this chapter\.$/);
  assert.equal(complete.estimate.units, 1);

  const minimal = describe("builtin-writing-minimal", "writing-validate");
  assert.ok(minimal.lines.some((line) => line.text === "No readers vote: only the Director's score of 9 decides."));
  assert.ok(minimal.lines.some((line) => line.text === "No auditors check it."));
  assert.deepEqual(minimal.warnings, ["No readers vote in this validation: the Director's score alone approves.", "No auditors check the work in this validation."]);

  const off = structuredClone(roster);
  off.readers[1].enabled = false;
  off.provocateurs = [];
  const skipped = describe("builtin-design-complete", "design-create", {}, 1, off);
  assert.ok(describe("builtin-design-light", "design-create", {}, 1, off).warnings.includes("Marco is switched off in this book: skipped."), "a reader chosen by name that is switched off is skipped and said");
  assert.ok(skipped.warnings.includes("«devils-advocate» does not exist in this book: skipped."));
  assert.ok(skipped.warnings.includes("The editorial squad asks for 3 readers but only 2 are switched on in this book."));

  const alone = describe("builtin-writing-complete", "writing-create", { capabilities: { writingCreateRoom: false } });
  assert.deepEqual(alone.warnings, ["In this version the chapters are first written by the Ghostwriter alone; the room reviews them in the validation."]);
  assert.deepEqual(alone.lines.map((line) => line.role), ["makes", "then"]);
  const room = describe("builtin-writing-complete", "writing-create", { capabilities: { writingCreateRoom: true } });
  assert.deepEqual(room.warnings.filter((warning) => /alone/.test(warning)), []);
  assert.ok(room.lines.some((line) => line.role === "votes"));
  assert.ok(room.estimate.calls.min > alone.estimate.calls.min, "the room is more calls than the Ghostwriter alone");

  const author = engine.builtinSquad("builtin-design-light");
  author.validate.decider = "author";
  const decided = engine.describeRound(engine.resolveSquadLineup(author, "design-validate", roster), roster, { family: "design", units: 37, language: "en" });
  assert.match(decided.text, /you give the approval: the pilot stops and leaves the choice to you/);
  assert.match(decided.text, /for the whole Synopsis\.$/, "the validation of a design is one book-wide run");
  assert.equal(decided.estimate.units, 37);

  const priced = describe("builtin-writing-complete", "writing-validate", { models: {}, currency: "USD" });
  assert.match(priced.text, /, not priced for this chapter\./, "a price that is not known is said");
  const price = { model: "m", pricing: { inputPerMTok: 1, outputPerMTok: 4 } };
  const models = { [engine.GHOSTWRITER_CAPABILITY]: price, [engine.BRAINSTORMER_CAPABILITY]: price, [engine.PROVOCATEURS_CAPABILITY]: price, [engine.GUARDIANS_CAPABILITY]: price, [engine.AI_CAPABILITIES.reader]: price, [engine.AUDITORS_CAPABILITY]: price, [engine.AI_CAPABILITIES.director]: price };
  const known = describe("builtin-writing-complete", "writing-validate", { models, currency: "USD", secondsPerCall: 30 });
  assert.ok(known.estimate.cost && known.estimate.cost.currency === "USD" && known.estimate.cost.max >= known.estimate.cost.min);
  assert.ok(known.estimate.minutes.max >= known.estimate.minutes.min);
  assert.equal(describe("builtin-writing-complete", "writing-validate", {}, 0).estimate.calls.max, 0);
  assert.doesNotMatch(describe("builtin-writing-complete", "writing-validate", {}, 0).text, /About/);

  const italian = engine.describeRound(engine.resolveSquadLineup(engine.builtinSquad("builtin-scripting-minimal", "it"), "scripting-validate", pilotFixtureRoster("it")), pilotFixtureRoster("it"), { family: "scripting", units: 2, language: "it" });
  assert.equal(italian.title, "Script · valida");
  assert.match(italian.text, /Nessun lettore vota: decide solo il voto del Direttore, 9\./);
  assert.match(italian.text, /Circa \d+–\d+ chiamate per 2 capitoli\.$/);
});

test("pilot fixtures: valid plans on the built-in squads and one input per state, every primary a known action", () => {
  const plan = pilotFixturePlan();
  assert.equal(plan.version, 1);
  assert.deepEqual(Object.keys(plan.stages), [...stages]);
  for (const stage of stages) {
    assert.equal(plan.stages[stage].on, true);
    assert.equal(plan.stages[stage].squad, `builtin-${engine.splitStage(stage).family}-complete`);
    assert.equal(plan.resolved[stage].stage, stage);
  }
  assert.equal(plan.confirmEach, true);
  assert.equal(plan.directorMayApprove, false, "the consent is never set by a preset");
  assert.deepEqual([...engine.PILOT_PRESETS], ["step-by-step", "director-design", "auto-design", "auto-scripts", "auto-book"]);
  assert.equal(engine.PILOT_CAPABILITIES.writingCreateRoom, true);
  assert.ok(PILOT_FIXTURES.length >= 20);
  assert.equal(new Set(PILOT_FIXTURES.map((fixture) => fixture.id)).size, PILOT_FIXTURES.length);
  for (const fixture of PILOT_FIXTURES) {
    assert.ok(engine.PILOT_ACTION_IDS.includes(fixture.primary), fixture.id);
    assert.deepEqual(Object.keys(fixture.input.progress), [...stages]);
    assert.ok(fixture.input.where === "browser" || fixture.input.where === "server");
  }
  assert.deepEqual(engine.pilotActionKeys("start-design"), { label: "pilot.action.start-design.label", hint: "pilot.action.start-design.hint", headline: "pilot.headline.start-design" });
  assert.equal(new Set(engine.PILOT_ACTION_IDS).size, engine.PILOT_ACTION_IDS.length);
  // Every stage of the plan names a squad of its own family: the squads of the fixture resolve.
  const italian = pilotFixturePlan({}, "it");
  assert.equal(italian.roster.language, "it");
});

test("nothing of the old run presets is exported any more", () => {
  for (const name of ["builtinEditorialTemplates", "editorialTemplateRequest", "validateEditorialTemplate", "normalizeEditorialTemplate", "isBuiltinEditorialTemplate", "editorialTemplatesFor", "editorialTemplateFamily", "EDITORIAL_TEMPLATE_NAME_MAX", "LIGHT_READERS"]) assert.equal(name in engine, false, name);
  assert.equal(typeof engine.placeholderEditorialScope, "function", "the placeholder scope moved to squads/resolve.ts");
});

// Defect: the Italian interface showed English built-in texts. Everything the engine says about squads in Italian is scanned for English words.
const ENGLISH_WORDS = /\b(the|and|with|from|only|is|are|not|written|squad|squads|editorial|readers?|auditors?|Guardians?|Provocateurs?|rounds?|round|votes?|vote|score|average|each|check|checks|review|challenge|decides|built-in|lineup|stand|stands|file|id|name|description|longer|characters|most|least|skipped|switched|off|this|book|it|a|an|of|for|in|to|or|by|you)\b/i;
const ITALIAN_SAFE = /\b(a|id|file|Script|Brainstormer|Ghostwriter|round)\b/gi;
const leftovers = (text) => (text.replace(ITALIAN_SAFE, " ").replace(/\(.*?\)/g, " ").match(new RegExp(ENGLISH_WORDS.source, "gi")) ?? []).filter((word) => !["a", "in", "or", "it", "is", "id"].includes(word.toLowerCase()));

test("Italian: no English leftovers in built-ins, round descriptions, validation problems and file problems", async () => {
  const roster = { ...pilotFixtureRoster("it") };
  const texts = [];
  const squads = engine.builtinSquads("it");
  for (const squad of squads) {
    texts.push(["name", squad.name], ["description", squad.description]);
    for (const stage of stages) {
      if (engine.splitStage(stage).family !== squad.family) continue;
      const description = engine.describeRound(engine.resolveSquadLineup(squad, stage, roster), roster, { family: squad.family, units: 3, language: "it" });
      texts.push([`${squad.id} ${stage} title`, description.title], ...description.lines.map((line) => [`${squad.id} ${stage} ${line.role}`, line.text.replace(/\([^)]*\)/g, "")]), ...description.warnings.map((note) => [`${squad.id} ${stage} warning`, note]), [`${squad.id} ${stage} text`, description.text.replace(/\([^)]*\)/g, "")]);
    }
  }
  const broken = custom({ name: "", id: "builtin-writing-light" });
  broken.create.round.target.director = 11;
  broken.create.readers = { mode: "chosen", personas: ["ghost"] };
  broken.create.round.target.readers = { average: 9.55, minVotes: 9 };
  broken.validate.decider = "author";
  broken.validate.readers = { mode: "auto", count: 0 };
  broken.validate.provocateurs = ["provocateur:ghost"];
  for (const problem of engine.validateSquad(broken, roster)) if (problem.code !== "engine") texts.push([`problem ${problem.code}`, problem.message.replace(/«[^»]*»/g, "")]);
  const store = new MemoryBookStore({ "editorial/squads/a.yml": "version: 1\nid: [\n", "editorial/squads/b.yml": "version: 9\n", "editorial/squads/c.yml": "version: 1\nid: sq-0a1b2c3d\nfamily: nope\n", "editorial/squads/_defaults.yml": engine.serializeSquadDefaults({ writing: "ghost", design: "builtin-writing-light" }) });
  for (const problem of (await engine.loadSquads(store, { language: "it" })).problems) texts.push([`file ${problem.code}`, problem.message.replace(/editorial\/squads\/[\w_.-]+/g, "").replace(/\([^)]*\)/g, "")]);
  const found = texts.map(([label, text]) => [label, leftovers(String(text))]).filter(([, words]) => words.length);
  assert.deepEqual(found, []);
  assert.ok(texts.length > 100);
});
