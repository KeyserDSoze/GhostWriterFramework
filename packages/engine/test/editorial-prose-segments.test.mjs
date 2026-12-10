import test from "node:test";
import assert from "node:assert/strict";
import * as editorial from "../dist/editorial/index.js";
import { listProseCandidates, loadProseCandidate } from "../dist/editorial/versions/prose.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// WP2b-2 (docs-internal/autopilot-squads-spec.md §5.4 items 1-2): the Script as the source of the prose and the segmented materialize. A `chapter-writing` run on a chapter that
// exists only as Scripts writes its first version SCENE BY SCENE in round 1 (one Ghostwriter call per scene, each seeing the scenes already written), the scene
// skeleton being the Scripts' scenes; later rounds edit the whole version; a written chapter, a review and the final materialization are the single call they always were.

const NOW = new Date("2026-12-09T10:00:00.000Z");
const CHAPTER = "001-the-harbour";
const entry = `---\ntype: outline-chapter\nid: outline-chapter:001\nnumber: 1\ntitle: The Harbour\nuid: ch-harbour0001\norigin: author\n---\n\nMira returns to the harbour and finds her father's ledger.\n`;
const scriptFile = (slug, number, body) => `---\ntype: script\nid: script:${CHAPTER}:${slug}\nchapter: chapter:${CHAPTER}\nparagraph: paragraph:${CHAPTER}:${slug}\nnumber: ${number}\ntitle: Scene ${number}\n---\n\n${body}\n`;
const SECRET = "---\ntype: secret\nid: secret:the-ledger\ntitle: The ledger\nreveal_in: chapter:003\n---\n\nThe father smuggled glass.\n";
const slug = (number) => `${String(number).padStart(3, "0")}-scene-${number}`;

function book(scenes = 3, extra = {}) {
  const files = { ...seedBookFiles(), "outline/chapters/001.md": entry };
  for (let number = 1; number <= scenes; number += 1) files[`scripts/${CHAPTER}/${slug(number)}.md`] = scriptFile(slug(number), number, `[action id=b-${number}] SCRIPT-EVENT-${number} Mira walks along the quay.\n[must id=m-${number}] Mira keeps silent.`);
  return new MemoryBookStore({ ...files, ...extra });
}

async function run(store, ai, request = {}) {
  const created = await editorial.createEditorialRun({ store, now: () => NOW }, {
    preset: "chapter-writing",
    mode: "create",
    apply: "ask",
    scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1: The Harbour" },
    rounds: { count: 2, mode: "up-to" },
    participants: { brainstormer: "brainstormer:main", provocateurs: ["devils-advocate"], guardians: ["authors-advocate"], readers: ["standard-general"], auditors: [] },
    ...request,
  }, { createdBy: "author" });
  assert.deepEqual(created.problems, []);
  const state = await editorial.driveEditorialRun({ store, ai: (call) => ai.complete(call), now: () => NOW }, created.state.config.runId);
  return state;
}

const sceneCalls = (ai) => ai.calls.filter((call) => call.json?.name === "ghostwriter_scene");

test("round 1 writes the chapter scene by scene from the Scripts: one Ghostwriter call each, in order, each seeing what was written; the skeleton is the Scripts' scenes", async () => {
  const store = book(3);
  const ai = createFakeAutopilotAi();
  const state = await run(store, ai);
  assert.ok(["approved", "completed_proposed"].includes(state.status), `${state.status} ${state.stop?.message ?? ""}`);
  const calls = sceneCalls(ai);
  assert.deepEqual(calls.slice(0, 3).map((call) => call.label), [1, 2, 3].map((number) => `editorial:chapter-writing:materialize:${slug(number)}`));
  assert.equal(calls.slice(0, 3).every((call) => call.capability === "ghostwriter"), true);
  assert.match(calls[0].user, /SCRIPT-EVENT-1/);
  const own = (call) => /THE SCRIPT OF THE SCENE[^\n]*\n([\s\S]*?)<\/repository_content>/.exec(call.user)?.[1] ?? "";
  assert.match(own(calls[0]), /SCRIPT-EVENT-1/);
  assert.doesNotMatch(own(calls[0]), /SCRIPT-EVENT-2/, "a scene is asked its own Script");
  assert.match(own(calls[1]), /SCRIPT-EVENT-2/);
  assert.doesNotMatch(calls[0].user, /THE SCENES ALREADY WRITTEN/, "the first scene has nothing before it");
  assert.match(calls[1].user, /THE SCENES ALREADY WRITTEN IN THIS VERSION[\s\S]*Scene 1 «Scene 1»: Summary of 001-scene-1\./);
  assert.match(calls[1].user, /THE END OF THE PREVIOUS SCENE/);
  assert.match(calls[2].user, /Scene 2 «Scene 2»/);
  assert.match(calls[2].user, /SCRIPT-EVENT-3/);
  assert.match(calls[0].user, /THE PLAN OF THIS CHAPTER|Mira returns to the harbour/, "the room's material is around the scene");
  assert.equal(ai.calls.filter((call) => call.label === "editorial:chapter-writing:materialize").length, 1, "round 2 is the single whole-version call, round 1 made none");
  const round1 = state.candidates.find((candidate) => candidate.id === "cand-r1");
  const payload = (await editorial.loadEditorialPayloads(store, state)).get(round1.id);
  assert.equal(payload.kind, "prose");
  assert.deepEqual(payload.scenes.map((scene) => [scene.key, scene.number]), [1, 2, 3].map((number) => [slug(number), number]));
  assert.ok(payload.scenes.every((scene) => scene.text && scene.summary), "each scene has its prose and the summary the same call gave");
  assert.match(round1.rationale, /scene by scene/);
  // the whole room took part: the discussion is not a segment, the review is the review of the whole version
  const phases = state.steps.filter((step) => step.round === 1 && step.status === "done").map((step) => `${step.phase}:${step.role}`);
  assert.deepEqual(phases, ["materialize:ghostwriter", "review:provocateur", "review:brainstormer", "review:guardian", "review:reader", "decide:director"]);
});

test("a proposal of the run carries each scene's summary, so that the refresh has less to ask", async () => {
  const store = book(2);
  const ai = createFakeAutopilotAi();
  const state = await run(store, ai, { rounds: { count: 1, mode: "exact" } });
  assert.ok(state.proposed, state.status);
  const files = [...store.files.entries()].map(([path, content]) => ({ path, content }));
  const [listed] = listProseCandidates(files).candidates.filter((candidate) => candidate.run === state.config.runId);
  assert.ok(listed, "the run's proposal is in the book");
  const { candidate: proposal } = await loadProseCandidate((path) => store.read(path), listed.id);
  assert.deepEqual(proposal.scenes.map((scene) => scene.slot), [slug(1), slug(2)]);
  assert.match(proposal.scenes[0].summary, /^Summary of /);
});

test("a long chapter is written without a cut reply: every scene is a call of its own with its own output budget", async () => {
  const store = book(14);
  const ai = createFakeAutopilotAi();
  const state = await run(store, ai, { rounds: { count: 1, mode: "exact" } });
  assert.ok(state.proposed, state.status);
  const calls = sceneCalls(ai);
  assert.equal(calls.length, 14);
  assert.ok(calls.every((call) => call.maxOutputTokens >= 2500 && call.maxOutputTokens <= 16000));
  const payload = (await editorial.loadEditorialPayloads(store, state)).get("cand-r1");
  assert.equal(payload.scenes.length, 14);
  assert.match(calls[13].user, /Scene 13 «Scene 13»/);
  assert.equal(state.usage.calls >= 14, true, "the segment calls count in the run's usage");
});

test("a scene whose prose uses a word its Script forbids is asked again with the reason; the last attempt stays and is said in the version", async () => {
  const secret = "{secret ref=secret:the-ledger mode=protect\n  [surface] The ledger is heavy.\n  [truth] The father smuggled glass.\n  [forbidden] smuggled\n}\n[action id=b-1] SCRIPT-EVENT-1 Mira opens the door.";
  const store = book(2, { "secrets/the-ledger.md": SECRET, [`scripts/${CHAPTER}/${slug(1)}.md`]: scriptFile(slug(1), 1, secret) });
  let asked = 0;
  const once = createFakeAutopilotAi({ answer: (request) => (request.json?.name === "ghostwriter_scene" && request.label.endsWith(slug(1)) ? { prose: ++asked === 1 ? "He had smuggled glass for years." : "The door gave way.", summary: "The door." } : undefined) });
  const first = await run(store, once, { rounds: { count: 1, mode: "exact" } });
  assert.ok(first.proposed, first.status);
  assert.equal(asked, 2, "asked again once");
  assert.match(sceneCalls(once)[1].user, /uses words its Script forbids \(smuggled\)/);
  const clean = (await editorial.loadEditorialPayloads(store, first)).get("cand-r1");
  assert.equal(clean.scenes[0].text, "The door gave way.");

  const stubborn = createFakeAutopilotAi({ answer: (request) => (request.json?.name === "ghostwriter_scene" && request.label.endsWith(slug(1)) ? { prose: "He had smuggled glass.", summary: "x" } : undefined) });
  const second = await run(book(2, { "secrets/the-ledger.md": SECRET, [`scripts/${CHAPTER}/${slug(1)}.md`]: scriptFile(slug(1), 1, secret) }), stubborn, { rounds: { count: 1, mode: "exact" } });
  const round = second.candidates.find((candidate) => candidate.id === "cand-r1");
  assert.match(round.rationale, /uses words its Script forbids: smuggled\. Check it/);
});

test("a scene the Ghostwriter cannot write fails the step with which scene it was", async () => {
  const store = book(3);
  const ai = createFakeAutopilotAi({ answer: (request) => (request.json?.name === "ghostwriter_scene" && request.label.endsWith(slug(2)) ? { prose: "", summary: "" } : undefined) });
  const state = await run(store, ai, { rounds: { count: 1, mode: "exact" } });
  assert.equal(state.status, "failed");
  assert.match(state.stop.message, /scene 2 of 3 \(«Scene 2»\)/);
});

test("only the first version of a chapter not written yet is segmented: a written chapter, a review and a chapter with nothing to write from are the single call", async () => {
  const written = book(2, {
    [`chapters/${CHAPTER}/chapter.md`]: `---\ntype: chapter\nid: chapter:${CHAPTER}\nnumber: 1\ntitle: The Harbour\nuid: ch-harbour0001\n---\n`,
    [`chapters/${CHAPTER}/${slug(1)}.md`]: `---\ntype: paragraph\nid: paragraph:${CHAPTER}:${slug(1)}\nchapter: chapter:${CHAPTER}\nnumber: 1\ntitle: Scene 1\n---\n\nThe author wrote this.\n`,
  });
  const ai = createFakeAutopilotAi();
  await run(written, ai, { mode: "rewrite", rounds: { count: 1, mode: "exact" } });
  assert.equal(sceneCalls(ai).length, 0, "a written chapter rewritten is one whole-version call");
  assert.equal(ai.calls.filter((call) => call.label === "editorial:chapter-writing:materialize").length, 1);

  const review = createFakeAutopilotAi();
  await run(written, review, { mode: "review", rounds: { count: 1, mode: "exact" } });
  assert.equal(sceneCalls(review).length, 0);

  const empty = new MemoryBookStore({ ...seedBookFiles(), "outline/chapters/001.md": entry });
  const none = createFakeAutopilotAi();
  await run(empty, none, { rounds: { count: 1, mode: "exact" } });
  assert.equal(sceneCalls(none).length, 0, "no Script and no draft: nothing to segment");
});

test("a chapter with the author's drafts and some Scripts is written from the drafts, the Script as an aid; a scene with only a Script is written from it", async () => {
  const draft = `---\ntype: paragraph-draft\nid: draft:paragraph:${CHAPTER}:${slug(1)}\nparagraph: paragraph:${CHAPTER}:${slug(1)}\nchapter: chapter:${CHAPTER}\nnumber: 1\ntitle: Scene 1\ncanon: draft\n---\n\nDRAFT-LINE Mira rings the bell.\n`;
  const store = book(2, { [`drafts/${CHAPTER}/${slug(1)}.md`]: draft });
  const ai = createFakeAutopilotAi();
  const state = await run(store, ai, { rounds: { count: 1, mode: "exact" } });
  assert.ok(state.proposed, state.status);
  const [first, second] = sceneCalls(ai);
  assert.match(first.user, /THE WORKING DRAFT \(the author's\):\nDRAFT-LINE Mira rings the bell\./);
  assert.match(first.user, /Turn the author's working draft/);
  assert.match(second.user, /Write scene 2 .* from its Script/);
  assert.doesNotMatch(second.user, /THE WORKING DRAFT \(the author's\)/);
});

test("a step that fails in the middle is tried again from the scenes already written, not from the first", async () => {
  const store = book(4);
  let broken = true;
  const ai = createFakeAutopilotAi();
  const created = await editorial.createEditorialRun({ store, now: () => NOW }, {
    preset: "chapter-writing", mode: "create", apply: "ask", scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1: The Harbour" }, rounds: { count: 1, mode: "exact" },
    participants: { brainstormer: "brainstormer:main", provocateurs: [], guardians: [], readers: ["standard-general"], auditors: [] },
  }, { createdBy: "author" });
  assert.deepEqual(created.problems, []);
  const failures = [];
  const state = await editorial.driveEditorialRun({
    store, now: () => NOW,
    ai: async (call) => {
      if (broken && call.json?.name === "ghostwriter_scene" && call.label.endsWith(slug(3))) { broken = false; throw new Error("the connection dropped"); }
      return ai.complete(call);
    },
    onEvent: (event) => { if (event.type === "step-finished" && event.outcome.status === "failed") failures.push(event.outcome.reason); },
  }, created.state.config.runId);
  assert.equal(failures.length, 1);
  assert.match(failures[0], /connection dropped/);
  assert.ok(state.proposed, `${state.status} ${state.stop?.message ?? ""}`);
  const calls = sceneCalls(ai);
  for (const number of [1, 2, 4]) assert.equal(calls.filter((call) => call.label.endsWith(slug(number))).length, 1, `scene ${number} is written once, however many times the step ran`);
  assert.equal(calls.filter((call) => call.label.endsWith(slug(3))).length, 1, "scene 3 is made on the second try");
  const payload = (await editorial.loadEditorialPayloads(store, state)).get("cand-r1");
  assert.deepEqual(payload.scenes.map((scene) => scene.key), [1, 2, 3, 4].map(slug));
  assert.match(calls.find((call) => call.label.endsWith(slug(4))).user, /Scene 3 «Scene 3»/, "the scenes already written are still seen by the ones after them");
  assert.deepEqual([...store.files.keys()].filter((path) => path.includes("/segments/")), [], "the progress file goes with the step that finished");
});
