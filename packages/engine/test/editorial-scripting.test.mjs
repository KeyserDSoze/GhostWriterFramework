import test from "node:test";
import assert from "node:assert/strict";
import * as editorial from "../dist/editorial/index.js";
import * as script from "../dist/script/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// B13/B14/B16: the Scripting presets of the one editorial engine. A round of `chapter-scripting` is Brainstormer → each Provocateur → each Guardian (with
// what was proposed) → the Ghostwriter (a valid Script, through the router's `script` task, integrating the round's proposals and the previous decisions) →
// the readers (the Script's rubric: they do not penalise the missing prose) and the auditors (the `script` content type, with the deterministic checks of the
// syntax anchored to their blocks) → the Director. Exact or up-to N rounds; the forced final decision inside the last round, never a round N+1. The end of a
// run is a proposal of Scripts, never a Script overwritten.

const NOW = new Date("2026-12-02T10:00:00.000Z");
const CHAPTER = "001-the-harbour";
const entry = `---\ntype: outline-chapter\nid: outline-chapter:001\nnumber: 1\ntitle: The Harbour\nuid: ch-harbour0001\norigin: author\ndesign:\n  goal: Mira finds the ledger.\n  contract:\n    must:\n      - Mira finds the ledger\n---\n\nMira returns to the harbour and finds her father's ledger.\n`;
const scriptFile = (slug, number, uid, body) => `---\ntype: script\nid: script:${CHAPTER}:${slug}\nchapter: chapter:${CHAPTER}\nparagraph: paragraph:${CHAPTER}:${slug}\nnumber: ${number}\ntitle: Scene ${number}\nscene_uid: ${uid}\n---\n\n${body}\n`;
const SECRET = "---\ntype: secret\nid: secret:the-ledger\ntitle: The ledger\nreveal_in: chapter:003\n---\n\nThe father smuggled glass.\n";

function book() {
  return new MemoryBookStore({
    ...seedBookFiles(),
    "outline/chapters/001.md": entry,
    "secrets/the-ledger.md": SECRET,
    [`chapters/${CHAPTER}/chapter.md`]: `---\ntype: chapter\nid: chapter:${CHAPTER}\nnumber: 1\ntitle: The Harbour\nuid: ch-harbour0001\n---\n`,
    [`chapters/${CHAPTER}/001-the-door.md`]: `---\ntype: paragraph\nid: paragraph:${CHAPTER}:001-the-door\nchapter: chapter:${CHAPTER}\nnumber: 1\ntitle: The door\nuid: sc-door000001\n---\n\nThe door creaked.\n`,
    [`chapters/${CHAPTER}/002-the-stairs.md`]: `---\ntype: paragraph\nid: paragraph:${CHAPTER}:002-the-stairs\nchapter: chapter:${CHAPTER}\nnumber: 2\ntitle: The stairs\nuid: sc-stairs00001\n---\n\nShe climbed.\n`,
    [`scripts/${CHAPTER}/001-the-door.md`]: scriptFile("001-the-door", 1, "sc-door000001", "{secret ref=secret:the-ledger mode=protect\n  [surface] The ledger is heavy.\n  [truth] SECRET-TRUTH-55 the father smuggled glass.\n  [forbidden] smuggled\n}\n[action id=b-open] Mira opens the door."),
  });
}

async function run(store, ai, request) {
  const created = await editorial.createEditorialRun({ store, now: () => NOW }, {
    preset: "chapter-scripting",
    scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1: The Harbour" },
    objective: "Scenes that build the cold of the harbour.",
    participants: { brainstormer: "brainstormer:main", provocateurs: ["devils-advocate"], guardians: ["authors-advocate"], readers: ["standard-general"], auditors: ["continuity-keeper"] },
    ...request,
  }, { createdBy: "author" });
  assert.deepEqual(created.problems, []);
  const state = await editorial.driveEditorialRun({ store, ai: (call) => ai.complete(call), now: () => NOW }, created.state.config.runId);
  return state;
}

test("B13: Brainstormer → Provocateurs → Guardians → Ghostwriter → readers and auditors → Director, each a call of its own, in this order", async () => {
  const store = book();
  const ai = createFakeAutopilotAi();
  const state = await run(store, ai, { rounds: { count: 1, mode: "exact" } });
  const round1 = state.steps.filter((entry) => entry.round === 1 && entry.status === "done").map((entry) => `${entry.phase}:${entry.role}`);
  assert.deepEqual(round1, ["ideate:brainstormer", "provoke:provocateur", "guard:guardian", "materialize:ghostwriter", "review:reader", "review:auditor", "decide:director"]);
  const labels = ai.calls.map((call) => call.label);
  const at = (prefix) => labels.findIndex((label) => label.startsWith(prefix));
  assert.ok(at("editorial:brainstormer:ideate") < at("editorial:provocateur:") && at("editorial:provocateur:") < at("editorial:guardian:") && at("editorial:guardian:") < at("editorial:chapter-scripting:materialize"));
  const make = ai.calls.find((call) => call.label === "editorial:chapter-scripting:materialize");
  assert.equal(make.capability, "script", "the Ghostwriter writes Scripts through the router's script task");
  assert.match(make.user, /THE PROPOSALS OF THIS ROUND, made before your version/);
  assert.match(make.user, /The Narrarium Script format 4/, "the Script syntax is in the material");
  assert.match(make.user, /Mira finds the ledger/, "the entry of the Synopsis, with its contract");
  const guard = ai.calls.find((call) => call.label.startsWith("editorial:guardian:"));
  assert.match(guard.user, /THE VERSION THE ROUND STARTS FROM/);
  const candidate = state.candidates.find((entry) => entry.origin === "round");
  const payload = (await editorial.loadEditorialPayloads(store, state)).get(candidate.id);
  assert.equal(payload.kind, "script");
  assert.deepEqual(payload.scenes.map((scene) => scene.key), ["001-the-door", "002-the-stairs"]);
  for (const scene of payload.scenes) assert.deepEqual(script.scriptBodyProblems(scene.body), [], `${scene.key} is a valid Script`);
});

test("B14: the readers read the Script as readers (no truth of a secret) with its rubric, and do not judge prose; the auditors check a script", async () => {
  const store = book();
  const ai = createFakeAutopilotAi();
  const state = await run(store, ai, { rounds: { count: 1, mode: "exact" } });
  const reading = ai.calls.find((call) => call.label.startsWith("editorial:reader:"));
  assert.equal(reading.json.name, "editorial_script_reading");
  assert.match(reading.system, /You are reading a SCRIPT, not a finished text/);
  assert.match(reading.system, /Never penalise the missing polish of prose/);
  assert.doesNotMatch(reading.user, /SECRET-TRUTH-55|secret:the-ledger/, "a reader never meets a secret");
  const judgement = state.rounds[0].judgements.find((entry) => entry.kind === "reading");
  assert.deepEqual(judgement.criteria.map((entry) => entry.criterion), ["events", "staging", "coherence", "rhythm", "clarity", "tension", "dialogue_intent", "credibility", "emotional_progression"]);
  const audit = ai.calls.find((call) => call.label.startsWith("editorial:auditor:"));
  assert.ok(audit, "the continuity keeper audits a Script (content type script)");
  const decide = ai.calls.find((call) => call.label === "editorial:director:decide");
  assert.match(decide.user, /events \d/, "the Director reads the readers' criteria");
  // A reader that skips a criterion is asked again: an unknown score is never invented.
  assert.throws(() => script.readScriptReadingReply({ score: 7, reaction: "Fine.", criteria: [{ criterion: "events", score: 7 }] }, { slug: "r", name: "R" }), /every criterion/);
});

test("B16: exact N rounds with the forced final decision inside the last round — never a round N+1; a Script reply that is invalid is asked again", async () => {
  const store = book();
  let broken = 1;
  const ai = createFakeAutopilotAi({
    editorialDecision: () => ({ verdict: "revise", score: 6, summary: "Sharper.", decisions: [], instructions: ["Make the stairs colder."], preserve: [] }),
    editorialVersion: (request) => {
      const keys = [...request.user.matchAll(/=== SCENE (\d+) \[([^\]]+)\]: ([^\n]*)/g)].map((match) => ({ number: Number(match[1]), key: match[2], title: match[3] }));
      const scenes = [...new Map(keys.map((scene) => [scene.key, scene])).values()];
      if (broken > 0) {
        broken -= 1;
        return { unchanged: false, rationale: "Prose.", version: { scenes: scenes.map((scene) => ({ key: scene.key, number: scene.number, title: scene.title, mode: "rewrite", script: "Mira walked down the stairs, cold." })) } };
      }
      return { unchanged: false, rationale: "Scripts.", version: { scenes: scenes.map((scene) => ({ key: scene.key, number: scene.number, title: scene.title, mode: "rewrite", script: `[event id=b-${scene.number}] Mira moves through ${scene.title}.\n[emotion] cold` })) } };
    },
  });
  const state = await run(store, ai, { rounds: { count: 2, mode: "exact", forceFinalDecision: true }, participants: { brainstormer: "brainstormer:main", provocateurs: [], guardians: [], readers: [], auditors: [] }, limits: { maxRetries: 1 } });
  assert.equal(Math.max(...state.steps.map((entry) => entry.round)), 2, "no round N+1");
  const last = state.steps.filter((entry) => entry.round === 2 && entry.status === "done").map((entry) => entry.phase);
  assert.deepEqual(last, ["ideate", "materialize", "decide", "final-materialize", "final-validate"]);
  const first = state.steps.find((entry) => entry.key === "r1:materialize:ghostwriter:ghostwriter");
  assert.equal(first.attempts, 2, "the prose reply was refused and asked again");
  assert.match(ai.calls.filter((call) => call.label === "editorial:chapter-scripting:materialize")[1].user, /rejected: .*prose, not a Script/);
});

test("the end of a run is a proposal of Scripts (never a Script overwritten); under `replace` it is used through the Scripts' one save path", async () => {
  const store = book();
  const scriptsBefore = Object.fromEntries([...store.files].filter(([path]) => path.startsWith("scripts/")));
  const ai = createFakeAutopilotAi();
  const proposed = await run(store, ai, { rounds: { count: 1, mode: "exact" }, participants: { brainstormer: "brainstormer:main", provocateurs: [], guardians: [], readers: [], auditors: [] } });
  assert.equal(proposed.status === "approved" || proposed.status === "completed_proposed", true, proposed.status);
  assert.deepEqual(Object.fromEntries([...store.files].filter(([path]) => path.startsWith("scripts/"))), scriptsBefore, "no Script is overwritten by a run that is not allowed to");
  const manifests = [...store.files.keys()].filter((path) => /^editorial\/candidates\/script\/[^/]+\/candidate\.md$/.test(path));
  assert.equal(manifests.length, 1);
  assert.match(store.files.get(manifests[0]), /origin: editorial/);

  const replaced = book();
  const applied = await run(replaced, createFakeAutopilotAi(), { rounds: { count: 1, mode: "exact" }, apply: "replace", participants: { brainstormer: "brainstormer:main", provocateurs: [], guardians: [], readers: [], auditors: [] } });
  assert.equal(applied.status, "applied");
  assert.match(replaced.files.get(`scripts/${CHAPTER}/001-the-door.md`), /Mira reaches the harbour/);
  assert.match(replaced.files.get(`scripts/${CHAPTER}/002-the-stairs.md`), /^type: script$/m, "a scene without a Script gets one");
  assert.ok(replaced.files.has("state/script-ledger.md"), "the ledger is written with the Scripts");
  assert.ok([...replaced.files.keys()].some((path) => path.startsWith("history/scripts/")), "the previous Script is archived");
  assert.equal(replaced.files.get(`chapters/${CHAPTER}/001-the-door.md`), book().files.get(`chapters/${CHAPTER}/001-the-door.md`), "the prose is untouched");
});

test("B15: «Ask the readers» and «Ask the Director» on a scene's Script: an evaluation run, judgements and decision kept with the run, nothing rewritten", async () => {
  const store = book();
  const before = new Map(store.files);
  const ai = createFakeAutopilotAi();
  const created = await editorial.createEditorialRun({ store, now: () => NOW }, {
    preset: "scene-scripting",
    mode: "evaluate",
    scope: { kind: "scene", ref: `scene:${CHAPTER}#001-the-door`, chapter: 1, label: "Chapter 1, scene 1: The door" },
    rounds: { count: 1, mode: "exact" },
    participants: { provocateurs: [], guardians: [], readers: ["standard-general", "standard-emotional"], auditors: [] },
  }, { createdBy: "author" });
  assert.deepEqual(created.problems, []);
  const state = await editorial.driveEditorialRun({ store, ai: (call) => ai.complete(call), now: () => NOW }, created.state.config.runId);
  assert.ok(!ai.calls.some((call) => call.json?.name === "editorial_version"), "no version is written");
  const readings = state.rounds[0].judgements.filter((entry) => entry.kind === "reading");
  assert.equal(readings.length, 2);
  assert.ok(readings.every((entry) => entry.criteria?.length === 9));
  assert.ok(state.rounds[0].decision, "the Director's opinion is kept");
  const saved = editorial.readEditorialRun(store.files.get(editorial.runStatePath(state.config.runId)));
  assert.equal(saved.rounds[0].judgements.length, 2, "the judgements are in the book (run.json)");
  for (const [path, content] of before) if (path.startsWith("scripts/") || path.startsWith("chapters/")) assert.equal(store.files.get(path), content, `${path} is untouched`);
  assert.ok(![...store.files.keys()].some((path) => path.startsWith("editorial/candidates/script/")), "no proposal is made");
});

test("the Scripting presets work in the Scripting workflow: a voice of the team that takes part in Scripting is called, one that takes part only in Design is skipped with its reason", async () => {
  for (const id of ["scene-scripting", "chapter-scripting"]) assert.equal(editorial.editorialPresetWorkflow(editorial.editorialPreset(id)), "scripting", id);
  const store = book();
  await store.commit([
    { path: "provocateurs/devils-advocate.md", content: "---\nworkflows: [scripting]\n---\n", expectedHash: null },
    { path: "guardians/authors-advocate.md", content: "---\nworkflows: [design, writing]\n---\n", expectedHash: null },
  ], "the voices of the team, by workflow");
  const ai = createFakeAutopilotAi();
  const state = await run(store, ai, { rounds: { count: 1, mode: "exact" } });
  const labels = ai.calls.map((call) => call.label);
  assert.ok(labels.includes("editorial:provocateur:devils-advocate"), labels.join(", "));
  assert.ok(!labels.some((label) => label.includes("authors-advocate")), "a voice that does not take part in Scripting is never called");
  const skipped = state.steps.find((entry) => entry.participant === "authors-advocate" && entry.status === "skipped");
  assert.match(skipped?.reason ?? "", /does not take part in the scripting workflow/);
});
