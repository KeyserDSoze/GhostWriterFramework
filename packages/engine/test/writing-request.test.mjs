import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// B21, B23, B24, B25: «Generate the consolidated from the draft» without the autopilot. The Ghostwriter alone (no Director, no reader), one call per scene
// through the router's `ghostwriter` task, from the author's hand-written draft (with the Synopsis entry, the profile, the constraints and the author's
// prompt), makes a PROPOSAL: the drafts and the chapter stay as they are until the author uses it. A Script is read only through the Scripting's safe
// context; a book without Scripts works.

const NOW = new Date("2026-12-02T10:00:00.000Z");
const later = (minutes) => new Date(NOW.getTime() + minutes * 60_000);
const draftFile = (chapter, slot, number, title, body, extra = "") => `---\ntype: paragraph-draft\nid: draft:paragraph:${chapter}:${slot}\nparagraph: paragraph:${chapter}:${slot}\nchapter: chapter:${chapter}\nnumber: ${number}\ntitle: ${title}\ncanon: draft\n${extra}---\n\n${body}\n`;

/** A book whose chapter 3 exists only as the author's hand-written drafts. */
function handWrittenBook(extra = {}) {
  const files = {
    ...seedBookFiles({ chapters: 3 }),
    "ghostwriters/noir.md": "---\ntype: ghostwriter\nid: ghostwriter:noir\nname: Noir\ntemperature: 0.35\n---\n\nShort sentences. Rain on everything.\n",
    "drafts/003-the-flood/chapter.md": "---\ntype: chapter-draft\nid: draft:chapter:003-the-flood\nchapter: chapter:003-the-flood\nnumber: 3\ntitle: The Flood\ncanon: draft\n---\n\nChapter notes.\n",
    "drafts/003-the-flood/001-water.md": draftFile("003-the-flood", "001-water", 1, "Water", "water comes in under the door, Mira wakes, grabs the ledger"),
    "drafts/003-the-flood/002-roof.md": draftFile("003-the-flood", "002-roof", 2, "Roof", "on the roof with Orrin, he lies about the wall"),
    ...extra,
  };
  files["outline/chapters/003.md"] = "---\ntype: outline-chapter\nid: outline-chapter:003\nnumber: 3\ntitle: The Flood\norigin: author\n---\n\nThe sea breaks the wall; Mira saves the ledger and learns that Orrin knew.\n";
  return new MemoryBookStore(files);
}

const scenes = (request) => {
  const slot = /writing:ghostwriter:[^:]+:([^:]+)$/.exec(request.label)?.[1] ?? "scene";
  return { prose: `The polished prose of ${slot}. The water rose and Mira ran.`, summary: `What happens in ${slot}.` };
};
const ghostwriterAi = (options = {}) => createFakeAutopilotAi({ answer: (request) => (request.json?.name === "ghostwriter_scene" ? (options.reply ?? scenes)(request) : undefined), ...options });
const snapshotOf = (store, prefix) => Object.fromEntries([...store.files.keys()].filter((path) => path.startsWith(prefix)).sort().map((path) => [path, store.files.get(path)]));
const ports = (store, ai, extra = {}) => ({ store, ai: (request) => ai.complete(request), now: () => NOW, ...extra });

test("a hand-written draft becomes a proposal of the Ghostwriter alone: one call per scene, no Director, nothing written over the drafts (B21, B22)", async () => {
  const store = handWrittenBook();
  const ai = ghostwriterAi();
  const drafts = snapshotOf(store, "drafts/");
  const result = await engine.requestGhostwriterProposal(ports(store, ai), { chapter: "003-the-flood", source: "draft", ghostwriter: "noir", prompt: "Keep it tense, end on Orrin's lie." });
  assert.equal(result.status, "proposed", result.error);
  assert.deepEqual(result.written, ["001-water", "002-roof"]);
  assert.equal(ai.calls.length, 2, "one call per scene");
  assert.equal(result.calls, 2);
  assert.ok(ai.calls.every((request) => request.capability === engine.GHOSTWRITER_CAPABILITY && request.capability === "ghostwriter"), "through the router's ghostwriter task");
  assert.ok(ai.calls.every((request) => request.json?.name === "ghostwriter_scene"), "no Director, no reader, no other agent");
  const first = ai.calls[0];
  assert.match(first.user, /water comes in under the door, Mira wakes, grabs the ledger/, "the author's draft");
  assert.match(first.user, /The sea breaks the wall; Mira saves the ledger/, "the Synopsis entry");
  assert.match(first.user, /Keep it tense, end on Orrin&#39;s lie\.|Keep it tense, end on Orrin's lie\./, "the author's prompt");
  assert.match(first.user, /Short sentences\. Rain on everything\./, "the Ghostwriter profile");
  assert.equal(first.temperature, 0.35);
  assert.match(ai.calls[1].user, /The polished prose of 001-water/, "the next scene continues from the proposal of the one before");
  assert.deepEqual(snapshotOf(store, "drafts/"), drafts, "the working drafts are the author's, untouched");
  assert.deepEqual(snapshotOf(store, "chapters/"), {}, "no final written by the request");
  assert.equal(store.files.has("autopilot/state.json"), false, "the autopilot never started");
  const { candidate } = await engine.loadProseCandidate((path) => store.read(path), result.candidateId);
  assert.equal(candidate.status, "proposed");
  assert.equal(candidate.origin, "ghostwriter");
  assert.equal(candidate.prompt, "Keep it tense, end on Orrin's lie.");
  assert.deepEqual(candidate.ghostwriter, { slug: "noir", level: "request" });
  assert.deepEqual(candidate.scenes.map((scene) => [scene.slot, scene.summary, scene.base_hash]), [["001-water", "What happens in 001-water.", null], ["002-roof", "What happens in 002-roof.", null]]);
  const waterHash = await engine.sha256Hex(drafts["drafts/003-the-flood/001-water.md"]);
  assert.ok(candidate.sources.some((source) => source.kind === "draft" && source.path === "drafts/003-the-flood/001-water.md" && source.hash === waterHash));
  assert.ok(candidate.sources.some((source) => source.kind === "synopsis" && source.path === "outline/chapters/003.md"));
  assert.equal(store.commits.length, 2, "each reply is committed as it arrives");

  // The author uses it: the chapter that existed only as drafts gets its first final (B23), the drafts stay hers.
  const used = await engine.promoteWritingProposal({ store, now: () => later(5) }, { candidateId: result.candidateId, by: "author", expectedHash: engine.proseCandidateHash(candidate) });
  assert.equal(used.status, "applied");
  assert.ok(store.files.has("chapters/003-the-flood/chapter.md"));
  assert.match(store.files.get("chapters/003-the-flood/001-water.md"), /The polished prose of 001-water/);
  assert.match(store.files.get("chapters/003-the-flood/001-water.md"), /^summary: What happens in 001-water\.$/m);
  assert.deepEqual(snapshotOf(store, "drafts/"), drafts);
  assert.equal(ai.calls.length, 2, "using a proposal calls no AI");
});

test("the Ghostwriter is resolved by the shared order when the author picks none, scene by scene (B24)", async () => {
  const store = handWrittenBook({ "drafts/003-the-flood/002-roof.md": draftFile("003-the-flood", "002-roof", 2, "Roof", "on the roof with Orrin", "ghostwriter: noir\n") });
  const ai = ghostwriterAi();
  const result = await engine.requestGhostwriterProposal(ports(store, ai), { chapter: "003-the-flood", source: "draft" });
  assert.equal(result.status, "proposed");
  assert.deepEqual(result.ghostwriter, { slug: "default", level: "book" }, "the first scene has no Ghostwriter of its own: the book's");
  assert.match(ai.calls[0].user, /Write clean, professional narrative prose\./);
  assert.match(ai.calls[1].user, /Short sentences\. Rain on everything\./, "the second scene's draft names its own");
  const { candidate } = await engine.loadProseCandidate((path) => store.read(path), result.candidateId);
  assert.equal(candidate.scenes[1].ghostwriter, "noir");
  const unknown = await engine.requestGhostwriterProposal(ports(store, ghostwriterAi()), { chapter: "003-the-flood", scenes: ["001-water"], source: "draft", ghostwriter: "missing-one" });
  assert.ok(unknown.problems.some((problem) => /missing-one/.test(problem)), "a pick the book does not have is said");
});

test("from the Script only through the Scripting's safe context; a book without Scripts works from its drafts; a draft proposal is only for the drafts (B25)", async () => {
  const store = handWrittenBook({ "scripts/003-the-flood/001-water.md": "---\ntype: script\n---\n\n[action] The water comes in.\n{secret ref=secret:the-sluice mode=protect\n  [truth] Orrin opened the sluice himself.\n}\n" });
  // A host without a Script port of its own gets the engine's: the Scripting's safe brief, never the raw file (wave 2: it used to be refused).
  const safe = ghostwriterAi();
  const viaEngine = await engine.requestGhostwriterProposal(ports(store, safe), { chapter: "003-the-flood", source: "script", target: "draft" });
  assert.equal(viaEngine.status, "proposed", viaEngine.error);
  assert.match(safe.calls[0].user, /The water comes in\./);
  assert.doesNotMatch(safe.calls[0].user, /Orrin opened the sluice himself/);
  const script = async ({ chapter, scene }) => (scene === "001-water" ? { text: "{section pov=character:mira}\n[action] The water comes in.\n[line speaker=character:mira] «The ledger!»\n}", path: `scripts/${chapter}/${scene}.md`, hash: "script-hash", approved: true } : null);
  const ai = ghostwriterAi();
  const drafts = snapshotOf(store, "drafts/");
  const result = await engine.requestGhostwriterProposal(ports(store, ai, { script }), { chapter: "003-the-flood", source: "script", target: "draft" });
  assert.equal(result.status, "proposed");
  assert.deepEqual(result.written, ["001-water"], "only the scenes with a Script");
  assert.match(ai.calls[0].user, /«The ledger!»/);
  assert.doesNotMatch(ai.calls[0].user, /Orrin opened the sluice himself/, "the raw Script file (its writer-only truths) is never sent");
  const { candidate } = await engine.loadProseCandidate((path) => store.read(path), result.candidateId);
  assert.equal(candidate.target, "draft");
  assert.deepEqual(snapshotOf(store, "drafts/"), drafts, "nothing in the drafts until the author uses it");
  // The draft request reads an approved Script beside the draft.
  const withScript = ghostwriterAi();
  await engine.requestGhostwriterProposal(ports(store, withScript, { script }), { chapter: "003-the-flood", source: "draft" });
  assert.match(withScript.calls[0].user, /THE SCRIPT OF THE SCENE \(consolidated\)/);
  // No Script port, no Scripts in the book: the draft is enough.
  const plain = handWrittenBook();
  const plainAi = ghostwriterAi();
  assert.equal((await engine.requestGhostwriterProposal(ports(plain, plainAi), { chapter: "003-the-flood", source: "draft" })).status, "proposed");
  assert.doesNotMatch(plainAi.calls[0].user, /THE SCRIPT/);
});

test("a call that fails keeps what was written; the request goes on from the next scene without asking again what was paid for", async () => {
  const store = handWrittenBook();
  const failing = ghostwriterAi({ failOn: { call: 2, error: new Error("provider down") } });
  const stopped = await engine.requestGhostwriterProposal(ports(store, failing), { chapter: "003-the-flood", source: "draft" });
  assert.equal(stopped.status, "failed");
  assert.equal(stopped.error, "provider down");
  assert.deepEqual(stopped.written, ["001-water"]);
  const { candidate } = await engine.loadProseCandidate((path) => store.read(path), stopped.candidateId);
  assert.equal(candidate.status, "failed");
  assert.deepEqual(candidate.slots, ["001-water"]);
  await assert.rejects(engine.promoteWritingProposal({ store, now: () => later(1) }, { candidateId: stopped.candidateId, by: "author" }).then((result) => {
    if (result.status === "refused") throw Object.assign(new Error(result.refusal.kind), result.refusal);
    return result;
  }), { kind: "invalid" }, "an incomplete proposal is never used");
  const resumed = ghostwriterAi();
  const done = await engine.requestGhostwriterProposal(ports(store, resumed), { chapter: "003-the-flood", source: "draft", resume: stopped.candidateId });
  assert.equal(done.status, "proposed");
  assert.equal(done.candidateId, stopped.candidateId);
  assert.equal(resumed.calls.length, 1, "only the missing scene is asked");
  assert.match(resumed.calls[0].label, /002-roof$/);
  const { candidate: complete } = await engine.loadProseCandidate((path) => store.read(path), stopped.candidateId);
  assert.deepEqual(complete.slots, ["001-water", "002-roof"]);
  assert.equal(complete.status, "proposed");
});

test("the first call failing writes nothing; a chapter that does not exist, or has nothing to write from, is refused before any call", async () => {
  const store = handWrittenBook();
  const before = store.toObject();
  const failing = ghostwriterAi({ failOn: { call: 1, error: new Error("401 bad key") } });
  const result = await engine.requestGhostwriterProposal(ports(store, failing), { chapter: "003-the-flood", source: "draft" });
  assert.deepEqual([result.status, result.candidateId], ["failed", null]);
  assert.deepEqual(store.toObject(), before);
  await assert.rejects(engine.requestGhostwriterProposal(ports(store, ghostwriterAi()), { chapter: "009-nowhere", source: "draft" }), { code: "no_chapter" });
  await assert.rejects(engine.requestGhostwriterProposal(ports(store, ghostwriterAi()), { chapter: "003-the-flood", source: "final" }), { code: "no_source" });
});

test("regenerating with a prompt keeps the previous proposal, marked superseded once the new one is ready", async () => {
  const store = handWrittenBook();
  const first = await engine.requestGhostwriterProposal(ports(store, ghostwriterAi()), { chapter: "003-the-flood", scenes: ["001-water"], source: "draft" });
  const ai = ghostwriterAi();
  const second = await engine.requestGhostwriterProposal({ ...ports(store, ai), now: () => later(3) }, { chapter: "003-the-flood", scenes: ["001-water"], source: "draft", prompt: "Shorter.", replaces: first.candidateId });
  assert.equal(second.status, "proposed");
  assert.notEqual(second.candidateId, first.candidateId);
  const old = (await engine.loadProseCandidate((path) => store.read(path), first.candidateId)).candidate;
  assert.equal(old.status, "superseded");
  assert.ok(old.scenes.length, "its text is kept");
  const fresh = (await engine.loadProseCandidate((path) => store.read(path), second.candidateId)).candidate;
  assert.deepEqual(fresh.parents, [first.candidateId]);
  assert.equal(fresh.prompt, "Shorter.");
});

test("the author's persistent instructions reach the Ghostwriter: the book's in every scene, a scene's only in its own (§10, B32)", async () => {
  const store = handWrittenBook();
  assert.equal((await engine.saveInstruction(store, { scope: "book", text: "Never use the word suddenly.", now: NOW })).status, "saved");
  assert.equal((await engine.saveInstruction(store, { scope: "scene", target: engine.sceneRef({ chapter: "003-the-flood", slug: "002-roof" }), text: "Orrin speaks in questions only.", now: NOW })).status, "saved");
  const ai = ghostwriterAi();
  await engine.requestGhostwriterProposal(ports(store, ai), { chapter: "003-the-flood", source: "draft" });
  assert.match(ai.calls[0].user, /Never use the word suddenly\./);
  assert.match(ai.calls[1].user, /Never use the word suddenly\./);
  assert.doesNotMatch(ai.calls[0].user, /Orrin speaks in questions only\./);
  assert.match(ai.calls[1].user, /Orrin speaks in questions only\./);
});
