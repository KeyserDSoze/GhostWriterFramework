import test from "node:test";
import assert from "node:assert/strict";
import * as script from "../dist/script/index.js";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// B11/B12: «Generate scene scripts» next to a consolidated Synopsis entry — for one scene, one chapter or a selection — is ONE request to the Ghostwriter
// per chapter (the router's `script` task), with the Script syntax and the global context (the Synopsis, the entry's obligations, the canon, the author's
// instructions, the Constitution, the safe secret rules); its reply is read with the lossless parser (an invalid one is asked again, never saved broken)
// and becomes a PROPOSAL (editorial/candidates/script/…): no Script is overwritten and no prose is written.

const entry = (number, title, body, extra = "") => [`outline/chapters/${String(number).padStart(3, "0")}.md`, `---\ntype: outline-chapter\nid: outline-chapter:${String(number).padStart(3, "0")}\nnumber: ${number}\ntitle: ${title}\nuid: ch-chapter000${number}\norigin: author\n${extra}---\n\n${body}\n`];
const CONTRACT = "design:\n  goal: Mira finds the ledger.\n  contract:\n    must:\n      - Mira finds the ledger under the stairs\n    must_not:\n      - Reveal what the ledger says\n";

function book() {
  return new MemoryBookStore(Object.fromEntries([
    ...Object.entries(seedBookFiles()),
    entry(1, "The Harbour", "Mira returns to the harbour and finds her father's ledger.", CONTRACT),
    entry(2, "The Council", "The council questions Mira about the ledger."),
    ["chapters/001-the-harbour/chapter.md", "---\ntype: chapter\nid: chapter:001-the-harbour\nnumber: 1\ntitle: The Harbour\nuid: ch-chapter0001\n---\n"],
    ["chapters/001-the-harbour/001-the-door.md", "---\ntype: paragraph\nid: paragraph:001-the-harbour:001-the-door\nchapter: chapter:001-the-harbour\nnumber: 1\ntitle: The door\nuid: sc-door000001\n---\n\nThe door creaked.\n"],
    ["chapters/001-the-harbour/002-the-stairs.md", "---\ntype: paragraph\nid: paragraph:001-the-harbour:002-the-stairs\nchapter: chapter:001-the-harbour\nnumber: 2\ntitle: The stairs\nuid: sc-stairs00001\n---\n\nShe climbed.\n"],
    ["drafts/001-the-harbour/001-the-door.md", "---\ntype: paragraph-draft\ntitle: The door\n---\n\nA draft.\n"],
    ["scripts/001-the-harbour/001-the-door.md", "---\ntype: script\nid: script:001-the-harbour:001-the-door\nchapter: chapter:001-the-harbour\nparagraph: paragraph:001-the-harbour:001-the-door\nnumber: 1\ntitle: The door\nscene_uid: sc-door000001\n---\n\n[action id=b-open] Mira opens the door.\n[must locked=true id=b-lock] Mira does not cry.\n"],
    ["secrets/the-ledger.md", "---\ntype: secret\nid: secret:the-ledger\ntitle: The ledger\nreveal_in: chapter:003-the-truth\n---\n\nTRUTH-OF-THE-LEDGER the father smuggled glass.\n"],
  ]));
}

async function withInstruction(store) {
  const saved = await engine.saveInstruction(store, { scope: "script", target: "chapter:ch-chapter0001", text: "INSTRUCTION-KEEP-IT-COLD Keep every scene cold and quiet.", now: new Date("2026-12-01T10:00:00Z") });
  assert.equal(saved.status, "saved");
  return store;
}

const SCRIPT_OF = (title) => `{section title="${title}" id=b-${title.toLowerCase().replace(/\s+/g, "-")}\n  [action] Mira moves through ${title.toLowerCase()}.\n  [emotion] cold\n}`;

function aiAnswering(reply) {
  return createFakeAutopilotAi({ answer: (request) => (request.json?.name === "script_scenes" ? reply(request) : undefined) });
}

function scenesAsked(user) {
  return [...user.matchAll(/^- \[([^\]]+)\] scene (\d+): ([^\n(]+?)(?: \(|$)/gm)].map((match) => ({ key: match[1], number: Number(match[2]), title: match[3].trim() }));
}

const goodReply = (request) => ({ rationale: "Two scenes of the harbour.", scenes: scenesAsked(request.user).map((scene) => ({ key: scene.key, number: scene.number, title: scene.title, mode: "rewrite", script: scene.key === "001-the-door" ? `[action id=b-open] Mira opens the door slowly.\n[must locked=true id=b-lock] Mira does not cry.` : SCRIPT_OF(scene.title) })) });

test("B11/B12: one chapter — one Script request with the syntax and the global context, a proposal written, no Script and no prose touched", async () => {
  const store = await withInstruction(book());
  const before = new Map(store.files);
  const ai = aiAnswering(goodReply);
  const result = await script.generateSceneScripts({ store, ai: (request) => ai.complete(request), now: () => new Date("2026-12-02T10:00:00Z") }, { chapters: [1], mode: "all" });
  assert.deepEqual(result.chapters.map((entry) => [entry.number, entry.status]), [[1, "proposed"]]);
  const calls = ai.calls.filter((request) => request.json?.name === "script_scenes");
  assert.equal(calls.length, 1);
  const [request] = calls;
  assert.equal(request.capability, "script");
  for (const needle of ["The Narrarium Script format 4", "Mira returns to the harbour and finds her father's ledger.", "Mira finds the ledger under the stairs", "Reveal what the ledger says", "INSTRUCTION-KEEP-IT-COLD", "secret:the-ledger"]) assert.ok(`${request.system}\n${request.user}`.includes(needle), `the request says ${needle}`);
  assert.deepEqual(scenesAsked(request.user).map((scene) => scene.key), ["001-the-door", "002-the-stairs"]);
  for (const [path, content] of before) assert.equal(store.files.get(path), content, `${path} is untouched`);
  const written = [...store.files.keys()].filter((path) => !before.has(path));
  assert.ok(written.length && written.every((path) => path.startsWith("editorial/candidates/script/")), written.join(", "));
  const loaded = await script.loadScriptCandidate(async (path) => store.read(path), result.chapters[0].candidateId);
  assert.deepEqual(loaded.candidate.scenes.map((scene) => [scene.slot, scene.sceneUid]), [["001-the-door", "sc-door000001"], ["002-the-stairs", "sc-stairs00001"]]);
  assert.equal(loaded.candidate.origin, "ghostwriter");
  const synopsis = loaded.candidate.sources.find((source) => source.kind === "synopsis");
  assert.equal(synopsis.ref, "chapter:ch-chapter0001");
  assert.ok(synopsis.fingerprint);
});

test("B11: one scene, and a selection of chapters (a chapter of the Synopsis only gets the scenes the Ghostwriter proposes)", async () => {
  const store = book();
  const ai = aiAnswering((request) => {
    const asked = scenesAsked(request.user);
    if (asked.length) return { rationale: "As asked.", scenes: asked.map((scene) => ({ key: scene.key, number: scene.number, title: scene.title, mode: "rewrite", script: scene.key === "001-the-door" ? "[action id=b-open] Mira opens the door.\n[must locked=true id=b-lock] Mira does not cry." : SCRIPT_OF(scene.title) })) };
    return { rationale: "The council in two scenes.", scenes: [{ key: "new-1", number: 1, title: "The hall", mode: "rewrite", script: SCRIPT_OF("The hall") }, { key: "new-2", number: 2, title: "The vote", mode: "rewrite", script: SCRIPT_OF("The vote") }] };
  });
  const one = await script.generateSceneScripts({ store, ai: (request) => ai.complete(request), now: () => new Date() }, { chapters: [1], scenes: ["002-the-stairs"] });
  const single = await script.loadScriptCandidate(async (path) => store.read(path), one.chapters[0].candidateId);
  assert.deepEqual(single.candidate.scenes.map((scene) => scene.slot), ["002-the-stairs"]);
  const both = await script.generateSceneScripts({ store, ai: (request) => ai.complete(request), now: () => new Date() }, { chapters: [1, 2], mode: "missing" });
  assert.deepEqual(both.chapters.map((entry) => [entry.number, entry.status]), [[1, "proposed"], [2, "proposed"]]);
  const council = await script.loadScriptCandidate(async (path) => store.read(path), both.chapters[1].candidateId);
  assert.equal(council.candidate.chapter.slug, "002-the-council");
  assert.deepEqual(council.candidate.scenes.map((scene) => scene.slot), ["001-the-hall", "002-the-vote"]);
  assert.ok(![...store.files.keys()].some((path) => path.startsWith("chapters/002") || path.startsWith("scripts/002") || path.startsWith("drafts/002")), "no folder of the chapter is made");
});

test("B12: a reply that is prose, or breaks the syntax, or loses a locked block, is asked again; a second bad reply writes nothing", async () => {
  const store = book();
  let calls = 0;
  const ai = aiAnswering((request) => {
    calls += 1;
    const asked = scenesAsked(request.user);
    if (calls === 1) return { rationale: "Prose.", scenes: asked.map((scene) => ({ key: scene.key, number: scene.number, title: scene.title, mode: "rewrite", script: "Mira opened the door and the wind came in." })) };
    return goodReply(request);
  });
  const repaired = await script.generateSceneScripts({ store, ai: (request) => ai.complete(request), now: () => new Date() }, { chapters: [1], mode: "all" });
  assert.equal(repaired.chapters[0].status, "proposed");
  assert.equal(calls, 2);
  assert.match(ai.calls.filter((request) => request.json?.name === "script_scenes")[1].user, /rejected: .*prose, not a Script/);

  const before = new Map(store.files);
  const broken = aiAnswering((request) => ({ rationale: "Broken.", scenes: scenesAsked(request.user).map((scene) => ({ key: scene.key, number: scene.number, title: scene.title, mode: "rewrite", script: scene.key === "001-the-door" ? "[action id=b-open] Mira opens the door." : "{section title=\"Never closed\"\n  [action] x" })) }));
  const failed = await script.generateSceneScripts({ store, ai: (request) => broken.complete(request), now: () => new Date() }, { chapters: [1], mode: "all" });
  assert.equal(failed.chapters[0].status, "failed");
  assert.match(failed.chapters[0].reason, /locked|never closes|unterminated/i);
  assert.deepEqual(new Map(store.files), before, "nothing is written for a chapter whose Scripts are not valid");
});
