import test from "node:test";
import assert from "node:assert/strict";
import * as editorial from "../dist/editorial/index.js";
import * as script from "../dist/script/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// WP3 (spec §6): the readers vote every scene of a Script, the Director is told the scenes under the target, and the next round rewrites ONLY those scenes.

const NOW = new Date("2026-12-09T10:00:00.000Z");
const CHAPTER = "001-the-harbour";
const entry = `---\ntype: outline-chapter\nid: outline-chapter:001\nnumber: 1\ntitle: The Harbour\nuid: ch-harbour0001\norigin: author\ndesign:\n  goal: Mira finds the ledger.\n---\n\nMira returns to the harbour.\n`;
const paragraph = (slug, number, uid, title) => `---\ntype: paragraph\nid: paragraph:${CHAPTER}:${slug}\nchapter: chapter:${CHAPTER}\nnumber: ${number}\ntitle: ${title}\nuid: ${uid}\n---\n\nText.\n`;

function book() {
  return new MemoryBookStore({
    ...seedBookFiles(),
    "outline/chapters/001.md": entry,
    [`chapters/${CHAPTER}/chapter.md`]: `---\ntype: chapter\nid: chapter:${CHAPTER}\nnumber: 1\ntitle: The Harbour\nuid: ch-harbour0001\n---\n`,
    [`chapters/${CHAPTER}/001-the-door.md`]: paragraph("001-the-door", 1, "sc-door000001", "The door"),
    [`chapters/${CHAPTER}/002-the-stairs.md`]: paragraph("002-the-stairs", 2, "sc-stairs00001", "The stairs"),
    [`chapters/${CHAPTER}/003-the-roof.md`]: paragraph("003-the-roof", 3, "sc-roof0000001", "The roof"),
  });
}

const GOOD = { "001-the-door": 9.5, "002-the-stairs": 6, "003-the-roof": 9 };

/** A reader that votes each scene as the round says; a Director that revises in round 1 naming the weak scenes; a maker that obeys. */
function stub(options = {}) {
  const bodies = [];
  return createFakeAutopilotAi({
    answer(request) {
      if (request.json?.name === "editorial_script_reading") {
        const round = Math.max(1, ...[...request.user.matchAll(/Round (\d+): Mira/g)].map((match) => Number(match[1])));
        const keys = [...request.user.matchAll(/=== SCENE \d+ \[([^\]]+)\]/g)].map((match) => match[1]);
        const base = { score: round === 1 ? 7.5 : 9.2, reaction: "The scenes.", criteria: ["events", "staging", "coherence", "rhythm", "clarity", "tension", "dialogue_intent", "credibility", "emotional_progression"].map((criterion) => ({ criterion, score: 8, why: "x" })) };
        return { ...base, scenes: keys.map((key) => ({ key, score: round === 1 ? GOOD[key] ?? 8 : 9.2, ...(round === 1 && (GOOD[key] ?? 8) < 8 ? { weakness: "The staging is flat.", wish: "A clearer obstacle." } : {}) })) };
      }
      return undefined;
    },
    editorialDecision(request) {
      const round = Number(/Round (\d+) of/.exec(request.user)?.[1] ?? "1");
      if (round >= 2) return { verdict: "approve", score: 9.1, summary: "Approved.", decisions: [], instructions: [], preserve: [] };
      const weak = /THE SCENES UNDER THE TARGET \(\d+\): ([^.]+)\./.exec(request.user)?.[1]?.split(", ") ?? [];
      const strong = ["001-the-door", "002-the-stairs", "003-the-roof"].filter((key) => !weak.includes(key));
      return { verdict: "revise", score: 6.5, summary: "Fix the weak scenes.", decisions: [], instructions: weak.map((key) => `[scene ${key}] Give it a clear obstacle.`), preserve: strong.map((key) => `[scene ${key}] unchanged`) };
    },
    editorialVersion(request) {
      const round = Number(/Round (\d+) of/.exec(request.user)?.[1] ?? "1");
      bodies.push({ round, system: request.system, user: request.user });
      const scenes = [...new Map([...request.user.matchAll(/=== SCENE (\d+) \[([^\]]+)\]: ([^\n]*)/g)].map((match) => [match[2], { number: Number(match[1]), key: match[2], title: match[3] }])).values()];
      const asked = round >= 2 ? script.scenesToRewrite([...request.user.matchAll(/^\d+\. (.*)$/gm)].map((match) => match[1])) : null;
      return { unchanged: false, rationale: "Scripts.", version: { scenes: scenes.map((scene) => (asked && !asked.includes(scene.key)
        ? { key: scene.key, number: scene.number, title: scene.title, mode: "unchanged" }
        : { key: scene.key, number: scene.number, title: scene.title, mode: "rewrite", script: `[event id=b-${scene.number}] Round ${round}: Mira moves through ${scene.title}.\n[emotion] cold` })) } };
    },
    ...options,
  });
}

async function run(store, ai, request = {}) {
  const created = await editorial.createEditorialRun({ store, now: () => NOW }, {
    preset: "chapter-scripting",
    scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1: The Harbour" },
    rounds: { count: 3, mode: "up-to" },
    targets: { score: 8, readers: { average: 8, minVotes: 1 } },
    participants: { brainstormer: "brainstormer:main", provocateurs: [], guardians: [], readers: ["standard-general", "standard-plot"], auditors: [] },
    ...request,
  }, { createdBy: "author" });
  assert.deepEqual(created.problems, []);
  return editorial.driveEditorialRun({ store, ai: (call) => ai.complete(call), now: () => NOW }, created.state.config.runId);
}

test("the Script reading tool carries scenes[], the readers see each scene by its key, and the hooks are registered for script", async () => {
  assert.ok("scenes" in script.EDITORIAL_SCRIPT_READING_TOOL.parameters.properties);
  const hooks = editorial.payloadHooks("script");
  assert.equal(typeof hooks.readerTool, "function");
  assert.equal(typeof hooks.readReader, "function");
  assert.equal(typeof hooks.directorBlock, "function");
  assert.equal(typeof hooks.materializerRules, "function");
  const bare = { name: "t", description: "d", parameters: { type: "object", properties: { score: { type: "number" } } } };
  assert.ok("scenes" in hooks.readerTool(bare).parameters.properties);
  const rendered = script.renderScriptPayload({ kind: "script", scope: "chapter", chapter: { number: 1, slug: CHAPTER, title: "T" }, scenes: [{ key: "001-the-door", number: 1, title: "The door", body: "[event] a\n" }] }, { forReaders: true });
  assert.match(rendered, /=== SCENE 1 \[001-the-door\]: The door/);
});

test("readScriptSceneVotes keeps only valid votes (never invents), readReader adds them to the judgement, sceneVotes averages per scene", () => {
  const votes = script.readScriptSceneVotes({ scenes: [{ key: "a", score: 7.44, weakness: " flat " }, { key: "a", score: 3 }, { key: "b", score: 11 }, { key: "", score: 5 }, { key: "c" }, { key: "d", score: 9, wish: "more" }] });
  assert.deepEqual(votes, [{ key: "a", score: 7.4, weakness: "flat" }, { key: "d", score: 9, wish: "more" }]);
  assert.equal(script.readScriptSceneVotes({}), undefined);
  const base = { reader: "r", name: "R", kind: "reading", score: 7, reaction: "x", notes: [] };
  assert.deepEqual(editorial.payloadHooks("script").readReader({}, { slug: "r", name: "R" }, base), base, "a reply with no scene votes stays as it is");
  assert.deepEqual(editorial.payloadHooks("script").readReader({ scenes: [{ key: "a", score: 8 }] }, { slug: "r", name: "R" }, base).scenes, [{ key: "a", score: 8 }]);
  const summary = script.sceneVotes([
    { kind: "reading", name: "Anna", scenes: [{ key: "a", score: 9 }, { key: "b", score: 6, weakness: "flat" }] },
    { kind: "reading", name: "Marco", scenes: [{ key: "a", score: 8 }, { key: "b", score: 7, wish: "an obstacle" }] },
    { kind: "ideas", name: "Luca", scenes: [{ key: "a", score: 1 }] },
  ]);
  assert.deepEqual(summary.map((scene) => [scene.key, scene.average, scene.votes]), [["a", 8.5, 2], ["b", 6.5, 2]]);
  assert.deepEqual(script.weakScenes(summary, 8).map((scene) => scene.key), ["b"]);
  assert.deepEqual(script.scenesToRewrite(["[scene b] fix", "[Scene c] fix", "[scene a] unchanged", "plain"]), ["b", "c"]);
});

test("a run: the readers vote the scenes, the Director is told those under target, and round 2 rewrites ONLY the weak scene (the others byte for byte)", async () => {
  const store = book();
  const ai = stub();
  const state = await run(store, ai);
  assert.equal(state.status === "approved" || state.status === "completed_proposed", true, state.status);
  assert.ok(state.rounds.length >= 2, "a second round was needed");
  const reading = state.rounds[0].judgements.find((entry) => entry.kind === "reading");
  assert.deepEqual(reading.scenes.map((scene) => scene.key), ["001-the-door", "002-the-stairs", "003-the-roof"]);
  const votes = script.scriptRoundSceneVotes(state, 1);
  assert.deepEqual(votes.weak.map((scene) => scene.key), ["002-the-stairs"]);
  assert.equal(votes.target, 8);
  const decide = ai.calls.find((call) => call.label === "editorial:director:decide");
  assert.match(decide.user, /THE READERS' VOTES PER SCENE \(round 1\)/);
  assert.match(decide.user, /Scene 002-the-stairs: 6 .*The staging is flat/);
  assert.match(decide.user, /THE SCENES UNDER THE TARGET \(8\): 002-the-stairs\./);
  const makers = ai.calls.filter((call) => call.label === "editorial:chapter-scripting:materialize");
  assert.doesNotMatch(makers[0].system, /THE SCENES TO REWRITE/, "round 1 writes every scene");
  assert.match(makers[1].system, /THE SCENES TO REWRITE/);
  assert.match(makers[1].user, /\[scene 002-the-stairs\] Give it a clear obstacle/);
  const payloads = await editorial.loadEditorialPayloads(store, state);
  const first = payloads.get("cand-r1");
  const second = payloads.get("cand-r2");
  const body = (payload, key) => payload.scenes.find((scene) => scene.key === key).body;
  assert.equal(body(second, "001-the-door"), body(first, "001-the-door"), "a scene not listed is carried byte for byte");
  assert.equal(body(second, "003-the-roof"), body(first, "003-the-roof"));
  assert.notEqual(body(second, "002-the-stairs"), body(first, "002-the-stairs"), "the weak scene is rewritten");
  assert.match(body(second, "002-the-stairs"), /Round 2/);
  // the maker was only given text to write for the weak scene in round 2
  assert.equal(ai.calls.filter((call) => call.label === "editorial:chapter-scripting:materialize").length, 2);
});

test("the scores of a run: per round and per scene, in the table and in the score", async () => {
  const state = await run(book(), stub());
  const table = script.scriptSceneTable(state);
  assert.deepEqual(table.keys, ["001-the-door", "002-the-stairs", "003-the-roof"]);
  assert.deepEqual(table.rounds[0].scenes, { "001-the-door": 9.5, "002-the-stairs": 6, "003-the-roof": 9 });
  assert.equal(table.rounds[1].scenes["002-the-stairs"], 9.2);
  assert.equal(table.rounds[0].readers, 7.5);
  assert.equal(table.rounds[0].director, 6.5);
  const score = script.scriptRunScore(state);
  assert.equal(score.readers.round, 2);
  assert.equal(score.readers.votes, 2);
  assert.equal(score.readers.target, 8);
  assert.equal(score.readers.average, 9.2);
  assert.equal(score.director, 9.1);
  assert.equal(script.scriptRunScore({ config: state.config, rounds: [] }), null);
});

test("the view: a proposal carries the vote of the run that made it, and the active Scripts the vote of the run that was used; the Ghostwriter alone has none", async () => {
  const proposed = book();
  await run(proposed, stub());
  const view = await script.loadScriptingChapterView(proposed, { number: 1 });
  assert.equal(view.score, null, "nothing was used yet");
  assert.equal(view.candidates.length, 1);
  assert.equal(view.candidates[0].score.readers.votes, 2);
  assert.equal(view.candidates[0].score.director, 9.1);
  assert.equal(view.candidates[0].score.scenes.length, 3);
  assert.equal(view.evaluations[0].sceneTable.keys.length, 3);
  assert.ok(view.evaluations[0].readers[0].scenes.length === 3);

  const used = book();
  await run(used, stub(), { apply: "replace" });
  const active = await script.loadScriptingChapterView(used, { number: 1 });
  assert.equal(active.score.readers.average, 9.2);
  assert.equal(active.score.director, 9.1);
  assert.deepEqual(active.scenes.map((scene) => scene.score?.average), [9.2, 9.2, 9.2]);

  const alone = book();
  const none = await script.loadScriptingChapterView(alone, { number: 1 });
  assert.equal(none.score, null);
  assert.ok(none.scenes.every((scene) => scene.score === null));
});

test("without readers nothing is added: no scene block, no rewrite-only rule", async () => {
  const ai = stub();
  const state = await run(book(), ai, { participants: { brainstormer: "brainstormer:main", provocateurs: [], guardians: [], readers: [], auditors: [] }, targets: { score: 8 } });
  assert.ok(state.rounds.length >= 1);
  assert.ok(!ai.calls.some((call) => /THE READERS' VOTES PER SCENE|THE SCENES TO REWRITE/.test(call.user + call.system)));
});
