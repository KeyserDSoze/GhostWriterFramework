import test from "node:test";
import assert from "node:assert/strict";
import * as script from "../dist/script/index.js";
import { MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";

// B11/B18: proposed Scripts live in their own folder (editorial/candidates/script/<id>/), never over a Script; a broken Script is never written; the
// comparison pairs scenes by uid (added, removed, reordered said) and blocks by id; using a proposal goes through the one save path of the Scripts
// (the ledger in the same commit), archives the previous Script, keeps its frontmatter, and never touches the prose or the drafts.

const LEDGER = "state/script-ledger.md";
const CHAPTER = "001-the-harbour";
const chapterFile = `---\ntype: chapter\nid: chapter:${CHAPTER}\nnumber: 1\ntitle: The Harbour\nuid: ch-harbour0001\n---\n\n# The Harbour\n`;
const prose = (slug, number, uid, text) => [`chapters/${CHAPTER}/${slug}.md`, `---\ntype: paragraph\nid: paragraph:${CHAPTER}:${slug}\nchapter: chapter:${CHAPTER}\nnumber: ${number}\ntitle: Scene ${number}\nuid: ${uid}\n---\n\n${text}\n`];
const scriptOf = (slug, number, uid, body, extra = "") => [`scripts/${CHAPTER}/${slug}.md`, `---\ntype: script\nid: script:${CHAPTER}:${slug}\nchapter: chapter:${CHAPTER}\nparagraph: paragraph:${CHAPTER}:${slug}\nnumber: ${number}\ntitle: Scene ${number}\nscene_uid: ${uid}\n${extra}---\n\n${body}\n`];
const DOOR = "{section title=\"The door\" id=b-door\n  [action id=b-open] Mira opens the door.\n  [line speaker=character:mira id=b-call] Who is there?\n}\n[must locked=true id=b-lock] Mira does not cry.";
const BELL = "@scene_goal{Ring the bell}\n[action id=b-ring] Orrin rings the bell.";

function book(extra = {}) {
  return new MemoryBookStore(Object.fromEntries([
    ...Object.entries(seedBookFiles()),
    [`chapters/${CHAPTER}/chapter.md`, chapterFile],
    prose("001-the-door", 1, "sc-door000001", "The door creaked."),
    prose("002-the-bell", 2, "sc-bell000001", "The bell rang."),
    [`drafts/${CHAPTER}/001-the-door.md`, "---\ntype: paragraph-draft\ntitle: The door\n---\n\nA draft of the door.\n"],
    scriptOf("001-the-door", 1, "sc-door000001", DOOR, "author_note: keep me\n"),
    scriptOf("002-the-bell", 2, "sc-bell000001", BELL),
    ...Object.entries(extra),
  ]));
}

const read = (store) => async (path) => {
  const file = await store.read(path);
  return file ? { content: file.content, hash: file.hash } : null;
};

async function propose(store, scenes, extra = {}) {
  const written = await script.writeScriptCandidate({ read: read(store), chapter: { slug: CHAPTER, uid: "ch-harbour0001", number: 1, title: "The Harbour" }, scenes, origin: "ghostwriter", now: new Date("2026-12-02T10:00:00Z"), ...extra });
  await store.commit(written.changes, "A proposal");
  return written;
}

test("a candidate of the Scripts is written in its own folder only, and a body that is not a valid Script is never written", async () => {
  const store = book();
  const before = new Map(store.files);
  const written = await propose(store, [{ slug: "001-the-door", number: 1, title: "The door", sceneUid: "sc-door000001", body: DOOR.replace("Who is there?", "Who knocks?") }]);
  assert.ok(written.changes.every((change) => change.path.startsWith(`editorial/candidates/script/${written.id}/`)));
  for (const [path, content] of before) assert.equal(store.files.get(path), content, `${path} is untouched`);
  const loaded = await script.loadScriptCandidate(read(store), written.id);
  assert.equal(loaded.candidate.scenes[0].base_hash, (await store.read(`scripts/${CHAPTER}/001-the-door.md`)).hash);
  assert.equal(loaded.candidate.status, "proposed");

  await assert.rejects(script.writeScriptCandidate({ read: read(store), chapter: { slug: CHAPTER }, scenes: [{ number: 1, title: "Broken", body: "{section title=\"Open\"\n  [action] Never closed." }], origin: "ghostwriter", now: new Date() }), (error) => error.name === "EditorialVersionError" && /not valid/.test(error.message));
  await assert.rejects(script.writeScriptCandidate({ read: read(store), chapter: { slug: CHAPTER }, scenes: [{ number: 1, title: "Prose", body: "Mira opened the door and the wind came in, cold and salty." }], origin: "ghostwriter", now: new Date() }), /prose, not a Script/);
});

test("B18: the comparison pairs the scenes by uid, says which are added, removed and reordered, and pairs the blocks by id", async () => {
  const store = book();
  const written = await propose(store, [
    { slug: "001-the-bell", number: 1, title: "The bell", sceneUid: "sc-bell000001", body: BELL },
    { slug: "002-the-door", number: 2, title: "The door", sceneUid: "sc-door000001", body: "[must locked=true id=b-lock] Mira does not cry.\n{section title=\"The door\" id=b-door\n  [action id=b-open] Mira opens the door.\n  [line speaker=character:mira id=b-call] Who knocks?\n}\n[event id=b-new] The lamp goes out." },
    { slug: "003-the-tide", number: 3, title: "The tide", body: "[action] The tide comes in." },
  ]);
  const current = [...store.files].filter(([path]) => path.startsWith(`scripts/${CHAPTER}/`)).map(([path, content]) => ({ path, content }));
  const comparison = script.compareScriptCandidate({ current, candidate: written.candidate });
  assert.deepEqual(comparison.pairs.map((pair) => [pair.current.slot, pair.proposed.slot, pair.matchedBy]), [["002-the-bell", "001-the-bell", "uid"], ["001-the-door", "002-the-door", "uid"]]);
  assert.equal(comparison.reordered, true);
  assert.deepEqual(comparison.added.map((scene) => scene.slot), ["003-the-tide"]);
  assert.deepEqual(comparison.removed, []);
  const door = comparison.pairs.find((pair) => pair.current.slot === "001-the-door");
  const byId = (id) => door.blocks.find((block) => (block.current ?? block.proposed).id === id);
  assert.equal(byId("b-door").status, "changed");
  assert.equal(byId("b-door").matchedBy, "id");
  assert.equal(byId("b-lock").status, "moved");
  assert.equal(byId("b-new").status, "added");
  assert.equal(comparison.pairs.find((pair) => pair.current.slot === "002-the-bell").identical, true);
});

test("using a proposal: the Scripts and the ledger in one commit, the previous Script archived, its frontmatter kept; the prose and the drafts untouched", async () => {
  const store = book();
  const written = await propose(store, [
    { slug: "001-the-door", number: 1, title: "The door", sceneUid: "sc-door000001", body: DOOR.replace("Who is there?", "Who knocks?") },
    { slug: "003-the-tide", number: 3, title: "The tide", body: "[action] The tide comes in." },
  ], { sources: [{ kind: "synopsis", path: "outline/chapters/001.md", ref: "chapter:ch-harbour0001", fingerprint: "f-entry-1" }] });
  const prosePaths = [...store.files.keys()].filter((path) => path.startsWith("chapters/") || path.startsWith("drafts/"));
  const proseBefore = prosePaths.map((path) => store.files.get(path));
  const promotion = await script.promoteScriptCandidate({ store, candidateId: written.id, now: new Date("2026-12-02T11:00:00Z"), by: "author" });
  await store.commit(promotion.changes, "Use the proposal");
  assert.deepEqual(prosePaths.map((path) => store.files.get(path)), proseBefore, "the prose and the drafts are untouched");
  const door = store.files.get(`scripts/${CHAPTER}/001-the-door.md`);
  assert.match(door, /Who knocks\?/);
  assert.match(door, /author_note: keep me/, "the Script keeps its frontmatter");
  assert.match(door, /ref: chapter:ch-harbour0001/, "the Script records the Synopsis entry it was made from");
  const tide = store.files.get(`scripts/${CHAPTER}/003-the-tide.md`);
  assert.match(tide, /^type: script$/m);
  assert.match(tide, /^scene_uid: sc-/m);
  assert.deepEqual(promotion.created, [`scripts/${CHAPTER}/003-the-tide.md`]);
  assert.equal(promotion.archived.length, 1);
  assert.match(store.files.get(promotion.archived[0]), /Who is there\?/);
  assert.ok(promotion.changes.some((change) => change.path === LEDGER), "the ledger is in the same commit");
  const ledger = script.parseScriptLedgerData(store.files.get(LEDGER));
  assert.ok(ledger.scripts.some((entry) => entry.path === `scripts/${CHAPTER}/003-the-tide.md`));
  const after = await script.loadScriptCandidate(read(store), written.id);
  assert.equal(after.candidate.status, "applied");
  assert.equal(after.candidate.choice.action, "use_proposal");
});

test("a proposal made on a Script that changed since, or one that loses a locked block, is refused; «Keep current» changes only the candidate", async () => {
  const store = book();
  const written = await propose(store, [{ slug: "001-the-door", number: 1, title: "The door", sceneUid: "sc-door000001", body: DOOR.replace("[must locked=true id=b-lock] Mira does not cry.", "[must id=b-lock] Mira cries.") }]);
  await assert.rejects(script.promoteScriptCandidate({ store, candidateId: written.id, now: new Date(), by: "author" }), /locked/);
  const path = `scripts/${CHAPTER}/001-the-door.md`;
  const current = await store.read(path);
  await store.commit([{ path, content: current.content.replace("Mira opens", "Mira slams"), expectedHash: current.hash }], "The author edits");
  const fresh = await propose(store, [{ slug: "001-the-door", number: 1, title: "The door", body: DOOR }], { id: "cand-fresh" });
  const edited = await store.read(path);
  await store.commit([{ path, content: edited.content.replace("Mira slams", "Mira pushes"), expectedHash: edited.hash }], "The author edits again");
  await assert.rejects(script.promoteScriptCandidate({ store, candidateId: fresh.id, now: new Date(), by: "author" }), (error) => error.code === "stale");
  const loaded = await script.loadScriptCandidate(read(store), fresh.id);
  const before = new Map(store.files);
  const keep = script.keepCurrentScriptChanges(loaded.candidate, "author", new Date());
  assert.deepEqual(keep.map((change) => change.path), [script.scriptCandidateManifestPath(fresh.id)]);
  await store.commit(keep, "Keep current");
  for (const [file, content] of before) if (file !== script.scriptCandidateManifestPath(fresh.id)) assert.equal(store.files.get(file), content);
  assert.equal((await script.loadScriptCandidate(read(store), fresh.id)).candidate.status, "kept_current");
});

test("B18: a new scene is never paired with a left-out Script of the same number or name: the scenes are paired by uid, by number or name only when neither has one", () => {
  const file = (slot, number, uid, body) => ({ path: `scripts/${CHAPTER}/${slot}.md`, content: `---\ntype: script\nnumber: ${number}\ntitle: Scene ${number}\n${uid ? `scene_uid: ${uid}\n` : ""}---\n\n${body}\n` });
  const scene = (slot, number, body, sceneUid) => ({ slot, number, title: `Scene ${number}`, body, base_hash: null, path: `editorial/candidates/script/scr-x/${slot}.md`, ...(sceneUid ? { sceneUid } : {}) });
  const current = [
    file("001-the-door", 1, "sc-door000001", "[action id=b-open] Mira opens the door."),
    file("003-the-bell", 3, "sc-bell000001", "[action id=b-ring] Orrin rings the bell."),
    file("004-the-wall", 4, null, "[event id=b-wall] The wall cracks."),
    file("005-the-lamp", 5, null, "[action id=b-lamp] The lamp swings."),
  ];
  const comparison = script.compareScriptCandidate({ current, candidate: { scenes: [
    scene("001-the-door", 1, "[action id=b-open] Mira opens the door slowly.", "sc-door000001"),
    // New scenes (no uid) at the number of the bell, and with its name: the bell, which has a uid, is left out, not rewritten.
    scene("003-the-tide", 3, "[event id=b-tide] The tide rises."),
    scene("006-the-bell", 6, "[event id=b-bell2] Another bell."),
    // Scripts without a uid on either side: paired by number (a renamed scene) and by name (a scene moved).
    scene("004-the-breach", 4, "[event id=b-wall] The wall breaks."),
    scene("007-the-lamp", 7, "[action id=b-lamp] The lamp swings."),
  ] } });
  assert.deepEqual(comparison.pairs.map((pair) => [pair.current.slot, pair.proposed.slot, pair.matchedBy]), [
    ["001-the-door", "001-the-door", "uid"],
    ["004-the-wall", "004-the-breach", "number"],
    ["005-the-lamp", "007-the-lamp", "name"],
  ]);
  assert.deepEqual(comparison.added.map((entry) => entry.slot), ["003-the-tide", "006-the-bell"]);
  assert.deepEqual(comparison.removed.map((entry) => entry.slot), ["003-the-bell"]);
});
