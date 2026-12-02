import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";

// D11: proposed prose lives outside drafts/. The three objects coexist (B22, A17): the author's working draft (drafts/), the current consolidated text
// (chapters/) and the proposed one (editorial/candidates/prose/<id>/). Using a proposal replaces the final (archived), keeps every key of the final, never
// touches the working draft, creates what a chapter written only as drafts lacks (B23), and refuses a final that changed (until compared again) or a
// proposal that changed since it was seen (A30). A chapter is used in one set of changes: a failing commit changes nothing (A29).

const NOW = new Date("2026-12-02T08:00:00.000Z");
const LATER = new Date("2026-12-02T09:00:00.000Z");
const CHAPTER = "---\ntype: chapter\nid: chapter:001-arrival\nnumber: 1\ntitle: Arrival\nuid: ch-cccccccc3333\nsummary: Mira arrives.\n---\n\n# Arrival\n";
const FINAL1 = "---\ntype: paragraph\nid: paragraph:001-arrival:001-the-door\nchapter: chapter:001-arrival\nnumber: 1\ntitle: The Door\nuid: sc-aaaaaaaa1111\nsummary: She knocks.\ntags: []\ncustom: keep me # a comment\n---\n\nShe knocked twice.\n";
const FINAL2 = "---\ntype: paragraph\nid: paragraph:001-arrival:002-the-lamp\nchapter: chapter:001-arrival\nnumber: 2\ntitle: The Lamp\nuid: sc-bbbbbbbb2222\n---\n\nThe lamp was out.\n";
const AUTHOR_DRAFT = "---\ntype: paragraph-draft\nid: draft:paragraph:001-arrival:001-the-door\nparagraph: paragraph:001-arrival:001-the-door\nchapter: chapter:001-arrival\nnumber: 1\ntitle: The Door\ncanon: draft\n---\n\nThe author's own try.\n";
const AUTHOR_CHAPTER_DRAFT = "---\ntype: chapter-draft\nid: draft:chapter:001-arrival\nchapter: chapter:001-arrival\nnumber: 1\ntitle: Arrival\ncanon: draft\n---\n\nNotes for the chapter.\n";
const SCENES = [
  { slug: "001-the-door", number: 1, title: "The Door", body: "She knocked once, and waited.", uid: "sc-aaaaaaaa1111", summary: "She knocks once and waits." },
  { slug: "002-the-lamp", number: 2, title: "The Lamp", body: "The lamp had been put out on purpose.", uid: "sc-bbbbbbbb2222" },
  { number: 3, title: "The Sea", body: "Beyond the wall, the sea.", summary: "The sea." },
];

function book(extra = {}) {
  return new MemoryBookStore({
    ...seedBookFiles(),
    "chapters/001-arrival/chapter.md": CHAPTER,
    "chapters/001-arrival/001-the-door.md": FINAL1,
    "chapters/001-arrival/002-the-lamp.md": FINAL2,
    "drafts/001-arrival/001-the-door.md": AUTHOR_DRAFT,
    "drafts/001-arrival/chapter.md": AUTHOR_CHAPTER_DRAFT,
    ...extra,
  });
}

const propose = (store, input = {}) => engine.writeProseCandidate({ read: (path) => store.read(path), id: "cand-dddddddd4444", chapter: { slug: "001-arrival", uid: "ch-cccccccc3333" }, scenes: SCENES, run: "run-abcdef123456", round: 3, origin: "editorial", now: NOW, ...input });
const read = (store) => (path) => store.read(path);
const under = (store, prefix) => [...store.files.keys()].filter((path) => path.startsWith(prefix)).sort();
const snapshotOf = (store, prefix) => Object.fromEntries(under(store, prefix).map((path) => [path, store.files.get(path)]));

test("a proposal lives in its own folder: the working draft and the final are untouched, and the three objects coexist (B22, A17, D11)", async () => {
  const store = book();
  const drafts = snapshotOf(store, "drafts/");
  const finals = snapshotOf(store, "chapters/");
  const written = await propose(store);
  assert.ok(written.changes.every((change) => change.path.startsWith("editorial/candidates/prose/cand-dddddddd4444/")), written.changes.map((change) => change.path).join(", "));
  await store.commit(written.changes, "proposal");
  assert.deepEqual(snapshotOf(store, "drafts/"), drafts, "the author's working draft stays where it is, as it is");
  assert.deepEqual(snapshotOf(store, "chapters/"), finals, "the current final stays");
  assert.deepEqual(under(store, "history/"), [], "nothing is archived to make room");
  const loaded = await engine.loadProseCandidate(read(store), "cand-dddddddd4444");
  assert.deepEqual(loaded.problems, []);
  const { candidate } = loaded;
  assert.equal(candidate.status, "proposed");
  assert.equal(candidate.target, "final");
  assert.equal(candidate.origin, "editorial");
  assert.equal(candidate.round, 3);
  assert.equal(candidate.chapter.slug, "001-arrival");
  assert.equal(candidate.chapter.uid, "ch-cccccccc3333");
  assert.deepEqual(candidate.slots, ["001-the-door", "002-the-lamp", "003-the-sea"]);
  assert.equal(candidate.scenes[0].base_hash, await engine.sha256Hex(FINAL1), "made on the final as it was");
  assert.equal(candidate.scenes[2].base_hash, null, "a new scene had no final");
  assert.equal(candidate.scenes[0].summary, "She knocks once and waits.");
  const listed = engine.listProseCandidates([...store.files].map(([path, content]) => ({ path, content })), "001-arrival");
  assert.deepEqual(listed.candidates.map((entry) => entry.id), ["cand-dddddddd4444"]);
  // Written again (a request that goes on scene by scene), it keeps the bases it had and archives nothing.
  const again = await propose(store, { existing: candidate, now: LATER });
  assert.equal(again.changes.some((change) => !change.path.startsWith("editorial/candidates/prose/")), false);
});

test("the comparison pairs the current scenes and the proposed ones by uid, slug, then number; what is new or left out is listed", async () => {
  const store = book();
  await store.commit((await propose(store)).changes, "proposal");
  const { candidate } = await engine.loadProseCandidate(read(store), "cand-dddddddd4444");
  const current = under(store, "chapters/001-arrival/").map((path) => ({ path, content: store.files.get(path) }));
  const comparison = engine.compareProseCandidate({ current, candidate });
  assert.deepEqual(comparison.pairs.map((pair) => [pair.current.slug, pair.proposed.slug, pair.matchedBy, pair.identical]), [["001-the-door", "001-the-door", "uid", false], ["002-the-lamp", "002-the-lamp", "uid", false]]);
  assert.deepEqual(comparison.added.map((scene) => scene.slug), ["003-the-sea"]);
  assert.deepEqual(comparison.removed, []);
  assert.equal(comparison.pairs[0].current.summary, "She knocks.");
  assert.equal(comparison.pairs[0].proposed.summary, "She knocks once and waits.");
});

test("using a proposal replaces the finals in one commit: every key kept, the proposed summary taken, the previous text archived, the draft untouched (B26, B27, F-W2)", async () => {
  const store = book();
  await store.commit((await propose(store)).changes, "proposal");
  const drafts = snapshotOf(store, "drafts/");
  const promotion = await engine.promoteProseCandidate({ read: read(store), candidateId: "cand-dddddddd4444", now: LATER, by: "author" });
  assert.equal(promotion.status, "applied");
  assert.deepEqual(promotion.promoted, ["chapters/001-arrival/001-the-door.md", "chapters/001-arrival/002-the-lamp.md"]);
  assert.deepEqual(promotion.created, ["chapters/001-arrival/003-the-sea.md"]);
  assert.deepEqual(promotion.summaries, { fresh: ["chapters/001-arrival/001-the-door.md", "chapters/001-arrival/003-the-sea.md"], stale: ["chapters/001-arrival/002-the-lamp.md"] });
  assert.equal(promotion.changes.some((change) => change.path.startsWith("drafts/")), false, "the working draft is never touched");
  const before = store.toObject();
  store.beforeCommit = () => {
    throw new Error("disk full");
  };
  await assert.rejects(store.commit(promotion.changes, "use"), /disk full/);
  assert.deepEqual(store.toObject(), before, "a failing commit changes nothing (A29)");
  store.beforeCommit = undefined;
  await store.commit(promotion.changes, "use");
  const door = store.files.get("chapters/001-arrival/001-the-door.md");
  assert.match(door, /^uid: sc-aaaaaaaa1111$/m, "the uid stays");
  assert.match(door, /^custom: keep me # a comment$/m, "the author's own key stays, as it is written");
  assert.match(door, /^summary: She knocks once and waits\.$/m, "the summary of the adopted text");
  assert.match(door, /She knocked once, and waited\.\n$/);
  assert.equal(store.files.get("chapters/001-arrival/002-the-lamp.md"), FINAL2.replace("The lamp was out.", "The lamp had been put out on purpose."), "every key of the final, exactly as it was written");
  const sea = engine.parseMarkdown(store.files.get("chapters/001-arrival/003-the-sea.md"));
  assert.equal(sea.frontmatter.type, "paragraph");
  assert.equal(sea.frontmatter.number, 3);
  assert.match(sea.frontmatter.uid, /^sc-/, "a new scene gets its stable uid when it is created (D16)");
  assert.equal(sea.frontmatter.summary, "The sea.");
  assert.deepEqual(snapshotOf(store, "drafts/"), drafts, "the working draft is the author's");
  assert.equal(store.files.get(under(store, "history/prose/001-arrival/001-the-door/")[0]), FINAL1, "the previous final is recoverable");
  const { candidate } = await engine.loadProseCandidate(read(store), "cand-dddddddd4444");
  assert.equal(candidate.status, "applied");
  assert.equal(candidate.choice.action, "use_proposal");
  assert.deepEqual(candidate.history.map((event) => [event.from, event.to]), [["proposed", "applied"]]);
  await assert.rejects(engine.promoteProseCandidate({ read: read(store), candidateId: "cand-dddddddd4444", now: LATER, by: "author" }), { code: "applied" });
});

test("a final changed since the proposal was made is refused until the author compares it again; a proposal changed since it was seen is refused (A30)", async () => {
  const store = book();
  await store.commit((await propose(store)).changes, "proposal");
  const { candidate } = await engine.loadProseCandidate(read(store), "cand-dddddddd4444");
  const seen = engine.proseCandidateHash(candidate);
  store.write("chapters/001-arrival/002-the-lamp.md", FINAL2.replace("The lamp was out.", "The lamp was out, and cold."));
  const hashes = new Map((await store.list()).map((entry) => [entry.path, entry.hash]));
  assert.equal(engine.proseCandidateState(candidate, hashes), "stale");
  assert.deepEqual(engine.proseCandidateStalePaths(candidate, hashes), ["chapters/001-arrival/002-the-lamp.md"]);
  await assert.rejects(engine.promoteProseCandidate({ read: read(store), candidateId: candidate.id, now: LATER, by: "author", expectedHash: seen }), (error) => error.code === "stale" && error.paths.includes("chapters/001-arrival/002-the-lamp.md"));
  // The author compares it again with the final as it is now: the base she saw is no longer stale.
  const reviewed = { "chapters/001-arrival/002-the-lamp.md": hashes.get("chapters/001-arrival/002-the-lamp.md") };
  assert.equal(engine.proseCandidateState(candidate, hashes, reviewed), "pending");
  // Someone edits the proposal after it was shown: it is refused, the proposal must be seen again.
  const door = engine.proseCandidateScenePath(candidate.id, "001-the-door");
  store.write(door, store.files.get(door).replace("She knocked once, and waited.", "She kicked the door."));
  await assert.rejects(engine.promoteProseCandidate({ read: read(store), candidateId: candidate.id, now: LATER, by: "author", expectedHash: seen, reviewed }), { name: "ProseCandidateChangedError" });
  const { candidate: fresh } = await engine.loadProseCandidate(read(store), candidate.id);
  const used = await engine.promoteProseCandidate({ read: read(store), candidateId: candidate.id, now: LATER, by: "author", expectedHash: engine.proseCandidateHash(fresh), reviewed });
  assert.ok(used.promoted.includes("chapters/001-arrival/002-the-lamp.md"));
});

test("some scenes only: the others stay proposed, the chapter is checked again, and a scene used is never used twice", async () => {
  const store = book();
  await store.commit((await propose(store)).changes, "proposal");
  const first = await engine.promoteProseCandidate({ read: read(store), candidateId: "cand-dddddddd4444", scenes: ["001-the-door"], now: LATER, by: "author" });
  assert.equal(first.status, "partially_applied");
  assert.equal(first.needsChapterRecheck, true);
  assert.deepEqual(first.promoted, ["chapters/001-arrival/001-the-door.md"]);
  await store.commit(first.changes, "one scene");
  const { candidate } = await engine.loadProseCandidate(read(store), "cand-dddddddd4444");
  assert.deepEqual(candidate.applied, ["001-the-door"]);
  const hashes = new Map((await store.list()).map((entry) => [entry.path, entry.hash]));
  assert.deepEqual(engine.proseCandidateStalePaths(candidate, hashes), [], "a scene already used is not stale against its own text");
  const rest = await engine.promoteProseCandidate({ read: read(store), candidateId: "cand-dddddddd4444", now: LATER, by: "author" });
  assert.equal(rest.status, "applied");
  assert.equal(rest.promoted.includes("chapters/001-arrival/001-the-door.md"), false);
});

test("keeping the current text changes only the proposal, with no AI: the proposal stays and can still be used", async () => {
  const store = book();
  await store.commit((await propose(store)).changes, "proposal");
  const { candidate } = await engine.loadProseCandidate(read(store), "cand-dddddddd4444");
  const before = snapshotOf(store, "chapters/");
  const kept = engine.keepCurrentProseChanges(candidate, "author", LATER, "Not yet.");
  assert.deepEqual(kept.map((change) => change.path), [candidate.path]);
  await store.commit(kept, "keep");
  assert.deepEqual(snapshotOf(store, "chapters/"), before);
  const { candidate: after } = await engine.loadProseCandidate(read(store), candidate.id);
  assert.equal(after.status, "kept_current");
  assert.equal(after.choice.rationale, "Not yet.");
  assert.equal(after.choice.candidate_hash, engine.proseCandidateHash(candidate));
  const used = await engine.promoteProseCandidate({ read: read(store), candidateId: candidate.id, now: LATER, by: "author" });
  assert.equal(used.status, "applied");
});

test("a chapter written only as drafts gets its first final from a proposal: chapter.md and the scenes are created, with stable uids (B23)", async () => {
  const store = new MemoryBookStore({
    ...seedBookFiles(),
    "drafts/004-the-flood/chapter.md": "---\ntype: chapter-draft\nid: draft:chapter:004-the-flood\nchapter: chapter:004-the-flood\nnumber: 4\ntitle: The Flood\ncanon: draft\n---\n\nIdeas.\n",
    "drafts/004-the-flood/001-water.md": "---\ntype: paragraph-draft\nid: draft:paragraph:004-the-flood:001-water\nchapter: chapter:004-the-flood\nnumber: 1\ntitle: Water\ncanon: draft\n---\n\nwater everywhere, she runs\n",
  });
  const written = await engine.writeProseCandidate({ read: read(store), chapter: { slug: "004-the-flood", title: "The Flood" }, scenes: [{ slug: "001-water", number: 1, title: "Water", body: "The water came in through the floor, and Mira ran.", summary: "The flood reaches the house." }], origin: "ghostwriter", now: NOW, sources: [{ kind: "draft", path: "drafts/004-the-flood/001-water.md", hash: await engine.sha256Hex(store.files.get("drafts/004-the-flood/001-water.md")) }] });
  await store.commit(written.changes, "proposal");
  const promotion = await engine.promoteProseCandidate({ read: read(store), candidateId: written.id, now: LATER, by: "author" });
  assert.deepEqual(promotion.created.sort(), ["chapters/004-the-flood/001-water.md", "chapters/004-the-flood/chapter.md"]);
  await store.commit(promotion.changes, "first final");
  const chapter = engine.parseMarkdown(store.files.get("chapters/004-the-flood/chapter.md"));
  assert.equal(chapter.frontmatter.type, "chapter");
  assert.equal(chapter.frontmatter.number, 4);
  assert.equal(chapter.frontmatter.title, "The Flood");
  assert.match(chapter.frontmatter.uid, /^ch-/);
  const snapshot = await engine.loadBookSnapshot(store);
  assert.deepEqual(snapshot.chapters.map((entry) => [entry.slug, entry.paragraphs.map((paragraph) => paragraph.slug)]), [["004-the-flood", ["001-water"]]]);
  assert.match(store.files.get("drafts/004-the-flood/001-water.md"), /water everywhere, she runs/, "the draft stays the author's");
});

test("a proposal for the working draft (from a Script) writes the draft only when it is used, archiving the previous draft", async () => {
  const store = book();
  const written = await engine.writeProseCandidate({ read: read(store), target: "draft", chapter: { slug: "001-arrival" }, scenes: [{ slug: "001-the-door", number: 1, title: "The Door", body: "A first draft from the Script." }], origin: "ghostwriter", now: NOW });
  await store.commit(written.changes, "proposal");
  assert.equal(store.files.get("drafts/001-arrival/001-the-door.md"), AUTHOR_DRAFT, "nothing is written in the drafts before the author uses it");
  const promotion = await engine.promoteProseCandidate({ read: read(store), candidateId: written.id, now: LATER, by: "author" });
  assert.equal(promotion.changes.some((change) => change.path.startsWith("chapters/")), false, "a draft proposal never writes the final");
  await store.commit(promotion.changes, "use as draft");
  assert.match(store.files.get("drafts/001-arrival/001-the-door.md"), /A first draft from the Script\./);
  assert.match(store.files.get("drafts/001-arrival/001-the-door.md"), /^type: paragraph-draft$/m);
  assert.equal(store.files.get(under(store, "history/drafts/001-arrival/001-the-door/")[0]), AUTHOR_DRAFT, "the previous draft is recoverable");
});

test("a target whose frontmatter cannot be read is never rewritten", async () => {
  const store = book({ "chapters/001-arrival/001-the-door.md": FINAL1.replace("uid: sc-aaaaaaaa1111", "uid: [sc-aaaaaaaa1111") });
  await store.commit((await propose(store)).changes, "proposal");
  await assert.rejects(engine.promoteProseCandidate({ read: read(store), candidateId: "cand-dddddddd4444", now: LATER, by: "author" }), { code: "invalid" });
});
