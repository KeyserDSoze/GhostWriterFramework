import test from "node:test";
import assert from "node:assert/strict";
import * as editorial from "../dist/editorial/index.js";
import { builtinReaderPersonas } from "../dist/profiles/readers.js";

const NOW = "2026-12-01T10:00:00.000Z";

function resolve(template, preset) {
  const request = editorial.editorialTemplateRequest(template, preset, editorial.placeholderEditorialScope(preset));
  return editorial.resolveEditorialConfig({ request, runId: "run-test0000001", now: NOW, createdBy: "author" });
}

const user = (over = {}) => ({ id: "tpl-one", name: "Mine", description: "", kinds: ["chapter-design"], request: {}, ...over });

test("every built-in template, in both languages, is valid and resolves for every kind it declares", () => {
  for (const language of ["en", "it"]) {
    const templates = editorial.builtinEditorialTemplates(language);
    assert.deepEqual(templates.map((template) => template.id), ["builtin-full", "builtin-light", "builtin-minimal"]);
    for (const template of templates) {
      assert.equal(template.builtin, true);
      assert.ok(template.name && template.description);
      assert.deepEqual(editorial.validateEditorialTemplate(template), [], `${template.id} (${language})`);
      for (const kind of template.kinds) assert.deepEqual(resolve(template, kind).problems, [], `${template.id} for ${kind}`);
    }
  }
  const [en, it] = [editorial.builtinEditorialTemplates("en"), editorial.builtinEditorialTemplates("it")];
  assert.deepEqual(en.map((template) => template.name), ["Complete", "Light", "Minimal"]);
  assert.deepEqual(it.map((template) => template.name), ["Completa", "Leggera", "Minima"]);
});

test("the light readers are built-in personas", () => {
  const slugs = new Set(builtinReaderPersonas("en").map((persona) => persona.slug));
  for (const readers of Object.values(editorial.LIGHT_READERS)) {
    assert.equal(readers.length, 2);
    for (const slug of readers) assert.ok(slugs.has(slug), slug);
  }
});

test("Complete leaves the kind's defaults alone", () => {
  const [full] = editorial.builtinEditorialTemplates("en");
  for (const kind of full.kinds) {
    const bare = editorial.resolveEditorialConfig({ request: { preset: kind, scope: editorial.placeholderEditorialScope(kind) }, runId: "run-test0000001", now: NOW, createdBy: "author" });
    assert.deepEqual(resolve(full, kind).config, bare.config, kind);
  }
});

test("Light: two readers and the Director, no Provocateurs, Guardians, auditors or Researcher, one or two rounds", () => {
  const light = editorial.builtinEditorialTemplates("en")[1];
  assert.equal(light.kinds.includes("finding-resolution"), false);
  for (const kind of light.kinds) {
    const { config } = resolve(light, kind);
    const family = editorial.editorialTemplateFamily(kind);
    assert.deepEqual(config.participants.readers, [...editorial.LIGHT_READERS[family]], kind);
    assert.deepEqual([config.participants.provocateurs, config.participants.guardians, config.participants.auditors], [[], [], []], kind);
    assert.equal(config.participants.researcher, false);
    assert.equal(config.participants.director, "director:main");
    assert.ok(config.rounds.count >= 1 && config.rounds.count <= 2, kind);
    assert.equal(config.research.enabled, false);
  }
  assert.ok(resolve(light, "book-review").config.participants.readers.includes("standard-continuity"));
});

test("Minimal: no readers, the Director and the one who makes the version (the Brainstormer designs, the Ghostwriter writes), one round", () => {
  const minimal = editorial.builtinEditorialTemplates("en")[2];
  for (const kind of minimal.kinds) {
    const { config } = resolve(minimal, kind);
    const family = editorial.editorialTemplateFamily(kind);
    assert.equal(config.rounds.count, 1, kind);
    assert.deepEqual([config.participants.provocateurs, config.participants.guardians, config.participants.auditors], [[], [], []], kind);
    assert.equal(config.participants.readers.length, family === "review" ? 1 : 0, kind);
    if (family === "design") assert.equal(config.participants.brainstormer, "brainstormer:main", kind);
    if (family === "writing" || family === "scripting") assert.equal(config.participants.brainstormer, undefined, kind);
  }
});

test("the families of the kinds of work", () => {
  assert.equal(editorial.editorialTemplateFamily("chapter-design"), "design");
  assert.equal(editorial.editorialTemplateFamily("brainstorm"), "design");
  assert.equal(editorial.editorialTemplateFamily("chapter-writing"), "writing");
  assert.equal(editorial.editorialTemplateFamily("chapter-scripting"), "scripting");
  assert.equal(editorial.editorialTemplateFamily("book-review"), "review");
  assert.equal(editorial.editorialTemplateFamily("version-comparison"), "review");
});

test("a template is used only for the kinds it names, and for each the built-in ones are in the list", () => {
  const templates = [...editorial.builtinEditorialTemplates("en"), user({ kinds: ["chapter-writing"] })];
  const design = editorial.editorialTemplatesFor(templates, "chapter-design").map((template) => template.id);
  assert.deepEqual(design, ["builtin-full", "builtin-light", "builtin-minimal"]);
  assert.deepEqual(editorial.editorialTemplatesFor(templates, "chapter-writing").map((template) => template.id), ["builtin-full", "builtin-light", "builtin-minimal", "tpl-one"]);
  assert.deepEqual(editorial.editorialTemplatesFor(templates, "finding-resolution").map((template) => template.id), ["builtin-full"]);
});

test("a user template resolves to exactly what it fixes, over the kind's defaults", () => {
  const template = user({
    kinds: ["chapter-design", "chapter-writing"],
    request: {
      mode: "refine",
      objective: "Tighten it",
      rounds: { count: 3, mode: "exact", forceFinalDecision: true, readerRounds: 2 },
      participants: { provocateurs: ["devils-advocate"], guardians: [], readers: ["standard-general"], readerIdeaReview: true, auditors: [], researcher: false },
      targets: { score: 9 },
      apply: "ask",
      limits: { maxCalls: null, maxCost: 2.5 },
    },
  });
  for (const kind of template.kinds) {
    const { config, problems } = resolve(template, kind);
    assert.deepEqual(problems, [], kind);
    assert.equal(config.mode, "refine");
    assert.equal(config.objective, "Tighten it");
    assert.deepEqual(config.rounds, { count: 3, mode: "exact", forceFinalDecision: true, readerRounds: 2 });
    assert.deepEqual(config.participants.provocateurs, ["devils-advocate"]);
    assert.deepEqual(config.participants.guardians, []);
    assert.deepEqual(config.participants.readers, ["standard-general"]);
    assert.equal(config.participants.readerIdeaReview, true);
    assert.equal(config.targets.score, 9);
    assert.equal(config.apply, "ask");
    assert.equal(config.limits.maxCalls, undefined);
    assert.equal(config.limits.maxCost, 2.5);
  }
});

test("a mode the kind does not work in is left to the kind", () => {
  const template = user({ kinds: ["chapter-design", "book-review"], request: { mode: "create" } });
  assert.equal(resolve(template, "chapter-design").config.mode, "create");
  assert.equal(resolve(template, "book-review").config.mode, "evaluate");
  assert.deepEqual(editorial.validateEditorialTemplate(template), []);
});

test("the scope, the project and the feedback of a run come from the run, never from the template", () => {
  const scope = { kind: "chapter", ref: "chapter:4", chapter: 4, label: "Chapter 4" };
  const request = editorial.editorialTemplateRequest(user({ request: { inputs: { annotations: true } } }), "chapter-design", scope, { project: { book: "self" }, language: "it", feedback: [{ text: "Slow." }] });
  assert.deepEqual(request.scope, scope);
  assert.equal(request.language, "it");
  assert.deepEqual(request.inputs, { annotations: true, feedback: [{ text: "Slow." }] });
  assert.equal("scope" in user().request, false);
});

test("validation says what is wrong, once", () => {
  assert.deepEqual(editorial.validateEditorialTemplate(user()), []);
  assert.ok(editorial.validateEditorialTemplate(user({ name: "  " })).includes("the template needs a name"));
  assert.ok(editorial.validateEditorialTemplate(user({ name: "x".repeat(81) })).some((problem) => /name is longer/.test(problem)));
  assert.ok(editorial.validateEditorialTemplate(user({ kinds: [] })).includes("the template needs at least one kind of work"));
  assert.ok(editorial.validateEditorialTemplate(user({ kinds: ["nope"] })).some((problem) => /not a kind of work/.test(problem)));
  assert.ok(editorial.validateEditorialTemplate(user({ id: "bad id" })).includes("the template has no valid id"));
  const rounds = editorial.validateEditorialTemplate(user({ kinds: ["chapter-design", "chapter-writing"], request: { rounds: { count: 99 } } }));
  assert.equal(rounds.filter((problem) => /rounds\.count/.test(problem)).length, 1);
  assert.ok(editorial.validateEditorialTemplate(user({ request: { limits: { maxCost: -1 } } })).some((problem) => /maxCost/.test(problem)));
  assert.ok(editorial.validateEditorialTemplate(user({ request: { targets: { score: 12 } } })).some((problem) => /targets\.score/.test(problem)));
  assert.ok(editorial.validateEditorialTemplate(user({ request: { participants: { readers: ["Not A Slug!"] } } })).some((problem) => /participants\.readers/.test(problem)));
  assert.ok(editorial.validateEditorialTemplate(user({ request: { objective: "x".repeat(5000) } })).some((problem) => /objective/.test(problem)));
});

test("a template of any kind validates, including the ones with special scopes", () => {
  for (const kind of editorial.EDITORIAL_PRESETS) assert.deepEqual(editorial.validateEditorialTemplate(user({ kinds: [kind] })), [], kind);
});

test("normalizing keeps what the template knows and drops what it does not", () => {
  const raw = {
    id: "tpl-x",
    name: "N",
    description: 4,
    kinds: ["chapter-design", "nope", "chapter-design"],
    extra: true,
    request: { mode: "nope", rounds: { count: 2, mode: "weird" }, participants: { readers: ["a", 4], provocateurs: "x" }, limits: { maxCalls: null, maxCost: "1" }, apply: "ask", inputs: { annotations: true, feedback: [{ text: "x" }] }, scope: { kind: "book" } },
  };
  const template = editorial.normalizeEditorialTemplate(raw);
  assert.deepEqual(template, { id: "tpl-x", name: "N", description: "", kinds: ["chapter-design"], request: { rounds: { count: 2 }, participants: { readers: ["a"] }, limits: { maxCalls: null }, apply: "ask", inputs: { annotations: true } } });
  assert.equal(editorial.normalizeEditorialTemplate(null), null);
  assert.equal(editorial.normalizeEditorialTemplate({ name: "no id" }), null);
  // Normalizing twice changes nothing.
  assert.deepEqual(editorial.normalizeEditorialTemplate(template), template);
});

test("the estimate of a lighter template is smaller than the complete one's", () => {
  const [full, light, minimal] = editorial.builtinEditorialTemplates("en");
  const calls = (template) => editorial.estimateEditorialCalls(resolve(template, "chapter-design").config).max;
  assert.ok(calls(light) < calls(full));
  assert.ok(calls(minimal) < calls(light));
});
