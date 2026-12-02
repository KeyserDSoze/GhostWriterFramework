import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// B25: «Generate a draft from the Script», «Generate the consolidated from the draft» and the direct «prose from the Script» when the author asks for it,
// all through the Scripting's safe brief (never the raw Script: a truth the scene may not know stays in the book), each one a PROPOSAL; a draft made from
// the Script lands in the drafts only when the author uses it, and never over a draft of hers without her saying so (the old one archived). A legacy book
// without Scripts keeps working from its drafts.

const NOW = new Date("2026-12-02T10:00:00.000Z");
const later = (minutes) => new Date(NOW.getTime() + minutes * 60_000);
const draftFile = (chapter, slot, number, title, body) => `---\ntype: paragraph-draft\nid: draft:paragraph:${chapter}:${slot}\nparagraph: paragraph:${chapter}:${slot}\nchapter: chapter:${chapter}\nnumber: ${number}\ntitle: ${title}\ncanon: draft\n---\n\n${body}\n`;
const SCRIPT_BODY = [
  "@scene_goal{Save the ledger}",
  "@pov{character:mira}",
  "{section title=\"The water\"",
  "  [action] The water comes in under the door.",
  "  [line speaker=character:mira exact=true] The ledger!",
  "  {secret ref=secret:the-sluice mode=protect",
  "    [surface] Orrin looks away.",
  "    [truth] SLUICE-TRUTH-4411 Orrin opened the sluice himself.",
  "  }",
  "}",
].join("\n");
const scriptFile = (body = SCRIPT_BODY) => `---\ntype: script\nid: script:003-the-flood:001-water\nchapter: chapter:003-the-flood\nnumber: 1\ntitle: Water\n---\n\n${body}\n`;
const SCRIPT_PATH = "scripts/003-the-flood/001-water.md";

/** Chapter 3 exists only as the author's drafts; its first scene has a Script, and a secret of the book hides the sluice until chapter 7. */
function scriptedBook(extra = {}) {
  return new MemoryBookStore({
    ...seedBookFiles({ chapters: 2 }),
    "characters/mira.md": "---\ntype: character\nid: character:mira\nname: Mira Vale\n---\n",
    "secrets/the-sluice.md": "---\ntype: secret\nid: secret:the-sluice\ntitle: The sluice\nreveal_in: 7\n---\n\nSECRET-FILE-9090 Orrin did it for the money.\n",
    "drafts/003-the-flood/chapter.md": "---\ntype: chapter-draft\nid: draft:chapter:003-the-flood\nchapter: chapter:003-the-flood\nnumber: 3\ntitle: The Flood\ncanon: draft\n---\n\nChapter notes.\n",
    "drafts/003-the-flood/001-water.md": draftFile("003-the-flood", "001-water", 1, "Water", "water under the door, Mira grabs the ledger"),
    "drafts/003-the-flood/002-roof.md": draftFile("003-the-flood", "002-roof", 2, "Roof", "on the roof with Orrin"),
    [SCRIPT_PATH]: scriptFile(),
    ...extra,
  });
}

const reply = (request) => {
  const slot = /writing:ghostwriter:[^:]+:([^:]+)$/.exec(request.label)?.[1] ?? "scene";
  return { prose: `Prose of ${slot} from its material. The water came in.`, summary: `What happens in ${slot}.` };
};
const ghostwriterAi = () => createFakeAutopilotAi({ answer: (request) => (request.json?.name === "ghostwriter_scene" ? reply(request) : undefined) });
const ports = (store, ai, extra = {}) => ({ store, ai: (request) => ai.complete(request), now: () => NOW, ...extra });
const under = (store, prefix) => Object.fromEntries([...store.files.keys()].filter((path) => path.startsWith(prefix)).sort().map((path) => [path, store.files.get(path)]));

test("«Generate a draft from the Script»: the safe brief, never the raw Script; a proposal for the drafts that replaces the author's draft only when she says so (B25)", async () => {
  const store = scriptedBook();
  const ai = ghostwriterAi();
  const drafts = under(store, "drafts/");
  // No Script port given: the engine reads the Scripting's safe brief itself.
  const result = await engine.requestGhostwriterProposal(ports(store, ai), { chapter: "003-the-flood", source: "script", target: "draft" });
  assert.equal(result.status, "proposed", result.error);
  assert.deepEqual(result.written, ["001-water"], "only the scenes that have a Script");
  const prompt = ai.calls[0].user;
  for (const expected of ["The water comes in under the door.", "The ledger!", "Point of view: Mira Vale", "HIDDEN until chapter 7", "(not consolidated yet)"]) assert.ok(prompt.includes(expected), `${expected} missing:\n${prompt}`);
  assert.ok(!prompt.includes("SLUICE-TRUTH-4411"), "the truth the Script keeps for the author never reaches the Ghostwriter before its chapter");
  const { candidate } = await engine.loadProseCandidate((path) => store.read(path), result.candidateId);
  assert.equal(candidate.target, "draft");
  const scriptHash = (await store.read(SCRIPT_PATH)).hash;
  assert.ok(candidate.sources.some((source) => source.kind === "script" && source.path === SCRIPT_PATH && source.hash === scriptHash), JSON.stringify(candidate.sources));
  assert.deepEqual(under(store, "drafts/"), drafts, "nothing in the drafts until the author uses it");
  assert.deepEqual(under(store, "chapters/003-the-flood/"), {});

  // The scene has a draft of the author's: using the proposal over it needs her explicit word.
  const refused = await engine.promoteWritingProposal({ store, now: () => later(1) }, { candidateId: candidate.id, by: "author", expectedHash: engine.proseCandidateHash(candidate) });
  assert.equal(refused.status, "refused");
  assert.deepEqual(refused.refusal, { kind: "draft_exists", paths: ["drafts/003-the-flood/001-water.md"] });
  assert.deepEqual(under(store, "drafts/"), drafts, "a refusal writes nothing");
  const used = await engine.promoteWritingProposal({ store, now: () => later(2) }, { candidateId: candidate.id, by: "author", expectedHash: engine.proseCandidateHash(candidate), replaceDraft: true });
  assert.equal(used.status, "applied");
  assert.match(store.files.get("drafts/003-the-flood/001-water.md"), /Prose of 001-water from its material/);
  assert.match(store.files.get("drafts/003-the-flood/001-water.md"), /^type: paragraph-draft$/m, "the draft keeps its keys");
  const archived = Object.values(under(store, "history/drafts/003-the-flood/001-water/"));
  assert.deepEqual(archived, [drafts["drafts/003-the-flood/001-water.md"]], "the author's draft is archived, recoverable");
  assert.equal(store.files.get("drafts/003-the-flood/002-roof.md"), drafts["drafts/003-the-flood/002-roof.md"]);
  assert.deepEqual(under(store, "chapters/003-the-flood/"), {}, "a draft is not the consolidated text");
  assert.equal(store.files.has("plot.md") ? /Prose of 001-water/.test(store.files.get("plot.md")) : false, false, "nothing derived from a draft");

  // A scene without a draft takes the draft from the Script with no question.
  const fresh = scriptedBook();
  fresh.write("drafts/003-the-flood/001-water.md", null);
  const freshAi = ghostwriterAi();
  const made = await engine.requestGhostwriterProposal(ports(fresh, freshAi), { chapter: "003-the-flood", source: "script", target: "draft" });
  assert.equal(made.status, "proposed", made.error);
  const freshCandidate = (await engine.loadProseCandidate((path) => fresh.read(path), made.candidateId)).candidate;
  const placed = await engine.promoteWritingProposal({ store: fresh, now: () => later(3) }, { candidateId: freshCandidate.id, by: "author" });
  assert.equal(placed.status, "applied");
  assert.match(fresh.files.get("drafts/003-the-flood/001-water.md"), /Prose of 001-water from its material/);
});

test("a consolidated Script is followed as approved; once changed since, it is a suggestion again (B25, B24)", async () => {
  const store = scriptedBook();
  const before = await engine.writingScriptContext(store, { chapter: "003-the-flood", scene: "001-water" });
  assert.equal(before.approved, false);
  assert.ok(!before.text.includes("SLUICE-TRUTH-4411"));
  await engine.consolidateUnits(store, { level: "scripting", units: [{ level: "scripting", ref: "scene:003-the-flood#001-water", label: "Water", fingerprint: "scriptv0001", empty: false, path: SCRIPT_PATH, dependencies: [] }], now: NOW });
  const approved = await engine.writingScriptContext(store, { chapter: "003-the-flood", scene: "001-water" });
  assert.equal(approved.approved, true);
  assert.equal(approved.path, SCRIPT_PATH);
  const ai = ghostwriterAi();
  const result = await engine.requestGhostwriterProposal(ports(store, ai), { chapter: "003-the-flood", source: "draft" });
  assert.equal(result.status, "proposed", result.error);
  assert.match(ai.calls[0].user, /THE SCRIPT OF THE SCENE \(consolidated\)/);
  assert.match(ai.calls[0].user, /Follow the approved Script of the scene/);
  assert.doesNotMatch(ai.calls[1].user, /THE SCRIPT OF THE SCENE/, "the scene without a Script is written from its draft alone");
  // The Script changed after it was consolidated: what the author approved is not what it says now.
  await store.commit([{ path: SCRIPT_PATH, content: scriptFile(SCRIPT_BODY.replace("The ledger!", "The ledger, now!")), expectedHash: (await store.read(SCRIPT_PATH)).hash }], "edit the script");
  assert.equal((await engine.writingScriptContext(store, { chapter: "003-the-flood", scene: "001-water" })).approved, false);
  // Reopened: no longer approved either.
  await engine.consolidateUnits(store, { level: "scripting", units: [{ level: "scripting", ref: "scene:003-the-flood#001-water", label: "Water", fingerprint: "scriptv0002", empty: false, path: SCRIPT_PATH, dependencies: [] }], now: later(1) });
  assert.equal((await engine.writingScriptContext(store, { chapter: "003-the-flood", scene: "001-water" })).approved, true);
  await engine.reopenUnits(store, { level: "scripting", refs: ["scene:003-the-flood#001-water"], now: later(2) });
  assert.equal((await engine.writingScriptContext(store, { chapter: "003-the-flood", scene: "001-water" })).approved, false);
});

test("«Generate the consolidated from the Script», asked by the author: a proposal of the final, the draft untouched; used, it gives the scene its first final (B25, B23)", async () => {
  const store = scriptedBook();
  const ai = ghostwriterAi();
  const drafts = under(store, "drafts/");
  const result = await engine.requestGhostwriterProposal(ports(store, ai), { chapter: "003-the-flood", scenes: ["001-water"], source: "script", target: "final", prompt: "Cold, close to Mira." });
  assert.equal(result.status, "proposed", result.error);
  assert.match(ai.calls[0].user, /Write scene 1 «Water» of chapter 3 «The Flood» from its Script/);
  const { candidate } = await engine.loadProseCandidate((path) => store.read(path), result.candidateId);
  assert.equal(candidate.target, "final");
  const used = await engine.promoteWritingProposal({ store, now: () => later(1) }, { candidateId: candidate.id, by: "author", expectedHash: engine.proseCandidateHash(candidate) });
  assert.equal(used.status, "applied");
  assert.match(store.files.get("chapters/003-the-flood/001-water.md"), /Prose of 001-water from its material/);
  assert.ok(store.files.has("chapters/003-the-flood/chapter.md"), "the chapter gets its first final");
  assert.deepEqual(under(store, "drafts/"), drafts, "the author's drafts stay hers");
});

test("a legacy book without Scripts: nothing to write from a Script, everything from the drafts (B25)", async () => {
  const store = scriptedBook();
  store.write(SCRIPT_PATH, null);
  await assert.rejects(engine.requestGhostwriterProposal(ports(store, ghostwriterAi()), { chapter: "003-the-flood", source: "script" }), { name: "GhostwriterRequestError", code: "no_source" });
  assert.equal(await engine.writingScriptContext(store, { chapter: "003-the-flood", scene: "001-water" }), null);
  const ai = ghostwriterAi();
  const result = await engine.requestGhostwriterProposal(ports(store, ai), { chapter: "003-the-flood", source: "draft" });
  assert.equal(result.status, "proposed", result.error);
  assert.deepEqual(result.written, ["001-water", "002-roof"]);
  assert.ok(ai.calls.every((request) => !/THE SCRIPT/.test(request.user)));
});
