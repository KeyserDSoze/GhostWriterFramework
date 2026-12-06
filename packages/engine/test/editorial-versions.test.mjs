import test from "node:test";
import assert from "node:assert/strict";
import * as versions from "../dist/editorial/versions/index.js";
import { MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";
import { parseOutline, readOutlineChapter } from "../dist/book/outline.js";
import { parseMarkdown } from "../dist/markdown/frontmatter.js";
import { sha256Hex } from "../dist/util/hash.js";

// Versions: a draft never overwrites what is active. A candidate entry of the Synopsis lives outside `outline/` until it is chosen; a candidate of
// the prose lives in its own folder (D11), outside the author's working drafts and the chapter; a chapter is promoted in one atomic set of
// changes that keeps every key of the finals; and the Director chooses between two versions it may read blind.

const NOW = new Date("2026-11-28T08:00:00.000Z");
const LATER = new Date("2026-11-28T09:00:00.000Z");
const ENTRY = "---\ntype: outline-chapter\nid: outline-chapter:003\nnumber: 3\ntitle: The Harbour\norigin: author\nuid: ch-a1b2c3d4e5f6\nmood: grey\ndesign:\n  goal: Reach the harbour.\n  custom_key: kept\n---\n\nMira reaches the harbour.\n";

async function synopsisBook() {
  const store = new MemoryBookStore({ ...seedBookFiles(), "outline/chapters/003.md": ENTRY, "bible/decisions.md": "---\ntype: bible\nid: bible:decisions\ntitle: Decisions\n---\n" });
  const file = await store.read("outline/chapters/003.md");
  const { entry } = await readOutlineChapter(file.path, 3, file.content, file.hash);
  return { store, file, active: entry };
}
const designFiles = (store) => [...store.files].filter(([path]) => /^(outline|bible)\//.test(path)).map(([path, content]) => ({ path, content }));

async function candidateIn(store, active, input = {}) {
  const change = versions.writeSynopsisCandidate({
    id: "cand-a1b2c3d4e5f6",
    target: { kind: "entry", number: 3, uid: "ch-a1b2c3d4e5f6" },
    op: "update",
    active,
    origin: "editorial",
    run: "run-abcdef123456",
    round: 2,
    now: NOW,
    title: "The Harbour at Night",
    body: "Mira reaches the harbour at night and finds the lamp out.",
    design: { goal: "Reach the harbour unseen.", pov: ["Mira Vale"] },
    note: "Night raises the stakes.",
    decisions: ["d-001"],
    ...input,
  });
  await store.commit([change], "candidate");
  const read = await store.read(change.path);
  return { change, candidate: versions.readSynopsisCandidate(read.content, read.path, read.hash).value };
}

test("a candidate entry lives outside the Synopsis; keeping the current one changes only the candidate, and the proposal is kept", async () => {
  const { store, file, active } = await synopsisBook();
  const { change, candidate } = await candidateIn(store, active);
  assert.equal(change.path, "editorial/candidates/synopsis/cand-a1b2c3d4e5f6.md");
  assert.equal(change.expectedHash, null);
  assert.equal(candidate.base_hash, file.hash);
  assert.equal(candidate.base_digest, active.contentDigest);
  assert.equal(candidate.status, "proposed");
  assert.equal(candidate.origin, "editorial");
  assert.equal(candidate.round, 2);
  assert.equal(candidate.created_at, NOW.toISOString());
  assert.equal(candidate.body, "Mira reaches the harbour at night and finds the lamp out.");
  assert.equal(versions.synopsisCandidateState(candidate, active), "pending");
  const outline = await parseOutline([...store.files].map(([path, content]) => ({ path, content })));
  assert.deepEqual(outline.chapters.map((entry) => entry.number), [3]);
  assert.equal(outline.warnings.some((warning) => /editorial/.test(warning.message)), false, "nothing reads it as an entry");
  const listed = versions.listSynopsisCandidates([...store.files].map(([path, content]) => ({ path, content })));
  assert.deepEqual(listed.candidates.map((entry) => entry.id), ["cand-a1b2c3d4e5f6"]);

  const keep = versions.keepCurrentChanges(candidate, "author", LATER);
  assert.deepEqual(keep.map((entry) => [entry.path, entry.expectedHash]), [[change.path, candidate.hash]]);
  await store.commit(keep, "keep");
  assert.equal(store.files.get("outline/chapters/003.md"), ENTRY, "zero changes of the Synopsis");
  const kept = versions.readSynopsisCandidate(store.files.get(change.path), change.path, (await store.read(change.path)).hash).value;
  assert.equal(kept.status, "kept_current");
  assert.deepEqual([kept.choice.action, kept.choice.by, kept.choice.at, kept.choice.base_hash], ["keep_current", "author", LATER.toISOString(), file.hash]);
  assert.equal(kept.body, candidate.body, "the proposal is preserved");
  assert.equal(versions.synopsisCandidateState(kept, active), "kept_current");
  assert.deepEqual(kept.history.map((entry) => [entry.from, entry.to, entry.by]), [["proposed", "kept_current", "author"]]);
});

test("consolidating Synopsis drafts keeps the newest proposed candidate per target and leaves previous and decided candidates untouched", async () => {
  const { store, active } = await synopsisBook();
  const old = await candidateIn(store, active, { id: "cand-oldaaaaaaaa", run: "run-old", now: NOW });
  const previous = await candidateIn(store, active, { id: "cand-prevvvvvvvv", run: "run-old", origin: "previous", now: LATER });
  const kept = await candidateIn(store, active, { id: "cand-keptttttttt", run: "run-old", now: LATER });
  await store.commit(versions.keepCurrentChanges(kept.candidate, "author", LATER), "keep");
  const applied = await candidateIn(store, active, { id: "cand-applieddddd", run: "run-old", now: LATER });
  store.write(applied.change.path, store.files.get(applied.change.path).replace(/^status: proposed$/m, "status: applied"));
  const newest = await candidateIn(store, active, { id: "cand-newbbbbbbbb", run: "run-new", now: new Date("2026-11-28T10:00:00.000Z") });
  const result = await versions.consolidateSynopsisDrafts(store, { by: "author", now: LATER });
  assert.deepEqual(result.superseded, [old.candidate.id]);
  assert.equal(result.targets, 1);
  assert.equal(result.changes.length, 1);
  await store.commit(result.changes, "consolidate drafts");
  const after = await versions.loadSynopsisCandidates(store);
  assert.equal(after.find((candidate) => candidate.id === old.candidate.id).status, "superseded");
  assert.equal(after.find((candidate) => candidate.id === old.candidate.id).superseded_by, newest.candidate.id);
  assert.equal(after.find((candidate) => candidate.id === previous.candidate.id).status, "proposed");
  assert.equal(after.find((candidate) => candidate.id === kept.candidate.id).status, "kept_current");
  assert.equal(after.find((candidate) => candidate.id === applied.candidate.id).status, "applied");
  assert.equal(after.find((candidate) => candidate.id === newest.candidate.id).status, "proposed");
});

test("using the draft writes the entry from the candidate, keeping the keys and the uid of the active entry, after a restore version, and marks it applied", async () => {
  const { store, file, active } = await synopsisBook();
  const { candidate } = await candidateIn(store, active);
  const { changes, warnings } = await versions.useDraftChanges(candidate, active, { by: "author", now: LATER, language: "en", files: designFiles(store) });
  assert.deepEqual(warnings, []);
  // The entry it replaces is kept as a draft of its own (origin previous) in the same changes: see synopsis-previous-version.test.mjs.
  const previousPath = changes.map((change) => change.path).find((path) => path.startsWith("editorial/candidates/synopsis/") && !path.endsWith("cand-a1b2c3d4e5f6.md"));
  assert.ok(previousPath, "the previous version is saved");
  assert.deepEqual(changes.map((change) => change.path).filter((path) => path !== previousPath).sort(), ["editorial/candidates/synopsis/cand-a1b2c3d4e5f6.md", "history/design/2026-11-28T09-00-00-000Z-restore.json", "outline/chapters/003.md"]);
  const entry = changes.find((change) => change.path === "outline/chapters/003.md");
  assert.equal(entry.expectedHash, file.hash);
  const written = parseMarkdown(entry.content);
  assert.equal(written.frontmatter.uid, "ch-a1b2c3d4e5f6");
  assert.equal(written.frontmatter.mood, "grey");
  assert.equal(written.frontmatter.origin, "author");
  assert.equal(written.frontmatter.digest, undefined);
  assert.equal(written.frontmatter.title, "The Harbour at Night");
  assert.deepEqual(written.frontmatter.design, { goal: "Reach the harbour unseen.", pov: ["Mira Vale"] });
  assert.equal(written.body, "Mira reaches the harbour at night and finds the lamp out.");
  const snapshot = JSON.parse(changes.find((change) => change.path.startsWith("history/design/")).content);
  assert.equal(snapshot.reason, "restore");
  assert.equal(snapshot.files["outline/chapters/003.md"], ENTRY, "the previous entry is kept");
  await store.commit(changes, "use the draft");
  const applied = versions.readSynopsisCandidate(store.files.get(candidate.path), candidate.path).value;
  assert.equal(applied.status, "applied");
  assert.deepEqual([applied.choice.action, applied.choice.by, applied.choice.applied_at], ["use_draft", "author", LATER.toISOString()]);
  const now = await store.read("outline/chapters/003.md");
  const { entry: after } = await readOutlineChapter(now.path, 3, now.content, now.hash);
  assert.equal(versions.synopsisCandidateState(applied, after), "applied");
  await assert.rejects(versions.useDraftChanges(applied, after, { by: "author", now: LATER, language: "en", files: designFiles(store) }), { code: "applied" });
});

test("a stale candidate is refused, an identical one is said, a deletion needs an explicit approval, and the Director never replaces an author's entry on its own", async () => {
  const { store, active } = await synopsisBook();
  const { candidate } = await candidateIn(store, active);
  store.write("outline/chapters/003.md", ENTRY.replace("Mira reaches", "Mira swims to"));
  const file = await store.read("outline/chapters/003.md");
  const { entry: changed } = await readOutlineChapter(file.path, 3, file.content, file.hash);
  assert.equal(versions.synopsisCandidateState(candidate, changed), "stale");
  await assert.rejects(versions.useDraftChanges(candidate, changed, { by: "author", now: LATER, language: "en", files: designFiles(store) }), { name: "EditorialVersionError", code: "stale" });
  assert.equal(store.files.get(candidate.path) !== undefined, true);

  const fresh = await synopsisBook();
  const same = await candidateIn(fresh.store, fresh.active, { title: "The Harbour", body: "Mira reaches the harbour.", design: { goal: "Reach the harbour.", custom_key: "kept" } });
  assert.equal(versions.synopsisCandidateState(same.candidate, fresh.active), "identical");

  const deletion = await synopsisBook();
  const remove = await candidateIn(deletion.store, deletion.active, { id: "cand-b1b2c3d4e5f6", op: "delete", body: "" });
  await assert.rejects(versions.useDraftChanges(remove.candidate, deletion.active, { by: "author", now: LATER, language: "en", files: designFiles(deletion.store) }), { code: "needs_approval" });
  const removed = await versions.useDraftChanges(remove.candidate, deletion.active, { by: "author", now: LATER, language: "en", files: designFiles(deletion.store), approveDelete: true });
  const gone = removed.changes.find((change) => change.path === "outline/chapters/003.md");
  assert.deepEqual([gone.content, gone.expectedHash], [null, deletion.active.hash]);

  const director = await synopsisBook();
  const proposal = await candidateIn(director.store, director.active);
  await assert.rejects(versions.useDraftChanges(proposal.candidate, director.active, { by: "director", now: LATER, language: "en", files: designFiles(director.store) }), { code: "author_entry" });
  const delegated = await versions.useDraftChanges(proposal.candidate, director.active, { by: "director", now: LATER, language: "en", files: designFiles(director.store), authorDelegated: true });
  assert.equal(parseMarkdown(delegated.changes.find((change) => change.path === "outline/chapters/003.md").content).frontmatter.origin, "author");

  const created = await synopsisBook();
  const fresher = await candidateIn(created.store, null, { id: "cand-c1b2c3d4e5f6", op: "create", target: { kind: "new-entry", number: 4 }, title: "The Lamp", body: "The lamp is lit again." });
  assert.equal(fresher.candidate.base_hash, null);
  assert.equal(versions.synopsisCandidateState(fresher.candidate, null), "pending");
  const added = await versions.useDraftChanges(fresher.candidate, null, { by: "author", now: LATER, language: "en", files: designFiles(created.store) });
  const four = added.changes.find((change) => change.path === "outline/chapters/004.md");
  assert.equal(four.expectedHash, null);
  assert.equal(parseMarkdown(four.content).frontmatter.number, 4);
});

const CHAPTER = "---\ntype: chapter\nid: chapter:001-arrival\nnumber: 1\ntitle: Arrival\nuid: ch-cccccccc3333\nsummary: Mira arrives.\n---\n\n# Arrival\n";
const FINAL1 = "---\ntype: paragraph\nid: paragraph:001-arrival:001-the-door\nchapter: chapter:001-arrival\nnumber: 1\ntitle: The Door\nuid: sc-aaaaaaaa1111\nsummary: She knocks.\ntags: []\ncustom: keep me # a comment\n---\n\nShe knocked twice.\n";
const FINAL2 = "---\ntype: paragraph\nid: paragraph:001-arrival:002-the-lamp\nchapter: chapter:001-arrival\nnumber: 2\ntitle: The Lamp\nuid: sc-bbbbbbbb2222\n---\n\nThe lamp was out.\n";
const AUTHOR_DRAFT = "---\ntype: paragraph-draft\nid: draft:paragraph:001-arrival:001-the-door\nparagraph: paragraph:001-arrival:001-the-door\nchapter: chapter:001-arrival\nnumber: 1\ntitle: The Door\ncanon: draft\n---\n\nThe author's own try.\n";
const SCENES = [
  { slug: "001-the-door", number: 1, title: "The Door", body: "She knocked once, and waited.", uid: "sc-aaaaaaaa1111" },
  { slug: "002-the-lamp", number: 2, title: "The Lamp", body: "The lamp had been put out on purpose.", uid: "sc-bbbbbbbb2222" },
  { number: 3, title: "The Sea", body: "Beyond the wall, the sea." },
];

function proseBook() {
  return new MemoryBookStore({ ...seedBookFiles(), "chapters/001-arrival/chapter.md": CHAPTER, "chapters/001-arrival/001-the-door.md": FINAL1, "chapters/001-arrival/002-the-lamp.md": FINAL2, "drafts/001-arrival/001-the-door.md": AUTHOR_DRAFT });
}
const proseCandidate = (store, input = {}) => versions.writeProseCandidate({ read: (path) => store.read(path), chapter: { slug: "001-arrival", uid: "ch-cccccccc3333" }, scenes: SCENES, id: "cand-dddddddd4444", run: "run-abcdef123456", round: 3, origin: "editorial", now: NOW, ...input });
const loadCandidate = async (store, id = "cand-dddddddd4444") => (await versions.loadProseCandidate((path) => store.read(path), id)).candidate;

test("a prose candidate goes into its own folder (D11); the author's draft in its slot stays as it is, nothing is archived", async () => {
  const store = proseBook();
  const written = await proseCandidate(store);
  assert.ok(written.changes.every((change) => change.path.startsWith("editorial/candidates/prose/cand-dddddddd4444/") && change.expectedHash === null), "only new files of its folder");
  await store.commit(written.changes, "candidate");
  assert.equal(store.files.get("drafts/001-arrival/001-the-door.md"), AUTHOR_DRAFT, "the author's draft is never moved nor overwritten");
  assert.equal([...store.files.keys()].some((path) => path.startsWith("history/")), false);
  const candidate = await loadCandidate(store);
  assert.equal(candidate.target, "final");
  assert.equal(candidate.origin, "editorial");
  assert.equal(candidate.round, 3);
  assert.equal(candidate.run, "run-abcdef123456");
  assert.equal(candidate.chapter.uid, "ch-cccccccc3333");
  assert.deepEqual(candidate.slots, ["001-the-door", "002-the-lamp", "003-the-sea"]);
  const door = candidate.scenes[0];
  assert.equal(door.base_hash, await sha256Hex(FINAL1));
  assert.equal(door.uid, "sc-aaaaaaaa1111");
  assert.equal(door.body, "She knocked once, and waited.");
  assert.equal(candidate.scenes[2].base_hash, null, "a new scene has no final");
  // The same candidate written again replaces its own files and archives nothing.
  const again = await proseCandidate(store, { existing: candidate, now: LATER });
  assert.equal(again.changes.some((change) => !change.path.startsWith("editorial/candidates/prose/")), false);
});

test("the comparison pairs scenes by uid, then by slug, then by number: a reordered chapter is read right, what is new or gone is listed", () => {
  const scene = (slot, number, title, body, uid) => ({ slot, path: `editorial/candidates/prose/cand-eeeeeeee5555/${slot}.md`, number, title, body, base_hash: null, ...(uid ? { uid } : {}) });
  const current = [{ path: "chapters/001-arrival/chapter.md", content: CHAPTER }, { path: "chapters/001-arrival/001-the-door.md", content: FINAL1 }, { path: "chapters/001-arrival/002-the-lamp.md", content: FINAL2 }, { path: "chapters/001-arrival/notes.md", content: "---\ntype: note\n---\n\nNotes." }];
  const comparison = versions.compareProseCandidate({ current, candidate: { scenes: [
    scene("001-the-lamp", 1, "The Lamp", "The lamp was out.", "sc-bbbbbbbb2222"),
    scene("002-the-door", 2, "The Door", "She knocked once.", "sc-aaaaaaaa1111"),
    scene("003-the-sea", 3, "The Sea", "The sea."),
  ] } });
  assert.deepEqual(comparison.pairs.map((pair) => [pair.current.slug, pair.proposed.slug, pair.matchedBy, pair.moved, pair.identical]), [
    ["001-the-door", "002-the-door", "uid", true, false],
    ["002-the-lamp", "001-the-lamp", "uid", true, true],
  ]);
  assert.deepEqual(comparison.added.map((entry) => entry.slug), ["003-the-sea"]);
  assert.deepEqual(comparison.removed, []);
  const byName = versions.compareProseCandidate({ current, candidate: { scenes: [scene("002-the-door", 2, "The Door", "x"), scene("009-other", 2, "Other", "y")] } });
  assert.deepEqual(byName.pairs.map((pair) => [pair.current.slug, pair.proposed.slug, pair.matchedBy]), [["001-the-door", "002-the-door", "slug"], ["002-the-lamp", "009-other", "number"]]);
});

test("a chapter is promoted in one atomic set of changes: a failing commit changes nothing; the finals keep every key; the working draft is never touched", async () => {
  const store = proseBook();
  await store.commit((await proseCandidate(store)).changes, "candidate");
  const promotion = await versions.promoteProseCandidate({ read: (path) => store.read(path), candidateId: "cand-dddddddd4444", now: LATER, by: "author" });
  assert.equal(promotion.needsChapterRecheck, false);
  assert.deepEqual(promotion.promoted, ["chapters/001-arrival/001-the-door.md", "chapters/001-arrival/002-the-lamp.md"]);
  assert.deepEqual(promotion.created, ["chapters/001-arrival/003-the-sea.md"]);
  const before = store.toObject();
  store.beforeCommit = () => {
    throw new Error("disk full");
  };
  await assert.rejects(store.commit(promotion.changes, "promote"), /disk full/);
  assert.deepEqual(store.toObject(), before, "nothing changed");
  store.beforeCommit = undefined;
  await store.commit(promotion.changes, "promote");
  assert.equal(store.commits.at(-1).paths.length, promotion.changes.length, "one commit");
  assert.equal(store.files.get("chapters/001-arrival/001-the-door.md"), FINAL1.replace("She knocked twice.", "She knocked once, and waited."), "every key of the final, as it was written");
  assert.equal(store.files.get("chapters/001-arrival/002-the-lamp.md"), FINAL2.replace("The lamp was out.", "The lamp had been put out on purpose."));
  const sea = parseMarkdown(store.files.get("chapters/001-arrival/003-the-sea.md"));
  assert.deepEqual([sea.frontmatter.type, sea.frontmatter.id, sea.frontmatter.chapter, sea.frontmatter.number, sea.frontmatter.title, sea.body], ["paragraph", "paragraph:001-arrival:003-the-sea", "chapter:001-arrival", 3, "The Sea", "Beyond the wall, the sea."]);
  assert.equal(store.files.get("drafts/001-arrival/001-the-door.md"), AUTHOR_DRAFT, "the draft is the author's: no swap");
  const archived = [...store.files.keys()].filter((path) => path.startsWith("history/prose/001-arrival/001-the-door/"));
  assert.deepEqual(archived, ["history/prose/001-arrival/001-the-door/2026-11-28T09-00-00-000Z.md"]);
  assert.equal(store.files.get(archived[0]), FINAL1);
  assert.equal((await loadCandidate(store)).status, "applied");
});

test("a final changed since the candidate was made is refused; promoting some scenes says the chapter must be checked again", async () => {
  const store = proseBook();
  await store.commit((await proseCandidate(store)).changes, "candidate");
  store.write("chapters/001-arrival/002-the-lamp.md", FINAL2.replace("The lamp was out.", "The lamp was out, and cold."));
  await assert.rejects(versions.promoteProseCandidate({ read: (path) => store.read(path), candidateId: "cand-dddddddd4444", now: LATER, by: "author" }), { name: "EditorialVersionError", code: "stale" });
  const partial = await versions.promoteProseCandidate({ read: (path) => store.read(path), candidateId: "cand-dddddddd4444", scenes: [1], now: LATER, by: "author" });
  assert.equal(partial.needsChapterRecheck, true);
  assert.deepEqual(partial.promoted, ["chapters/001-arrival/001-the-door.md"]);
  assert.equal(partial.changes.some((change) => change.path.includes("002-the-lamp")), false);
  assert.equal(partial.changes.some((change) => change.path === "chapters/001-arrival/chapter.md"), false);
});

test("the state of an item to choose, and the actions it offers", () => {
  assert.deepEqual(versions.EDITORIAL_CHOICE_ACTIONS, ["keep_current", "use_draft", "director", "merge", "show_diff", "history"]);
  assert.deepEqual(versions.EDITORIAL_CHOICE_ITEM_STATES, ["generating", "draft_ready", "to_choose", "current_confirmed", "draft_adopted", "director_choice", "merge_proposed", "stale", "error"]);
  assert.equal(versions.choiceItemState({ generating: true }), "generating");
  assert.equal(versions.choiceItemState({ error: "boom", state: "pending" }), "error");
  assert.equal(versions.choiceItemState({ state: "pending" }), "draft_ready");
  assert.equal(versions.choiceItemState({ state: "pending", origin: "merge" }), "merge_proposed");
  assert.equal(versions.choiceItemState({ state: "pending", needsAuthor: true }), "to_choose");
  assert.equal(versions.choiceItemState({ state: "stale" }), "stale");
  assert.equal(versions.choiceItemState({ state: "identical" }), "current_confirmed");
  assert.equal(versions.choiceItemState({ state: "kept_current", choice: { action: "keep_current", by: "author" } }), "current_confirmed");
  assert.equal(versions.choiceItemState({ state: "kept_current", choice: { action: "director", by: "director" } }), "director_choice");
  assert.equal(versions.choiceItemState({ state: "applied", choice: { action: "use_draft", by: "author" } }), "draft_adopted");
  assert.equal(versions.choiceItemState({ state: "applied", choice: { action: "director", by: "director" } }), "director_choice");
  assert.deepEqual(versions.choiceActions({ state: "pending" }), ["keep_current", "use_draft", "director", "merge", "show_diff", "history"]);
  assert.deepEqual(versions.choiceActions({ state: "stale" }), ["show_diff", "history"]);
  assert.deepEqual(versions.choiceActions({ state: "kept_current", choice: { action: "keep_current", by: "author" } }), ["use_draft", "show_diff", "history"]);
  assert.deepEqual(versions.choiceActions({ generating: true }), []);
});

test("the Director chooses blind: neutral labels in an order the seed decides, no provenance; the reply is unblinded, and a third text or a malformed reply is rejected", () => {
  const input = { current: "Mira knocked twice and waited.", draft: "Mira knocked once and listened.", language: "en", constitution: "A quiet book about grief.", constraints: "- d-001: Mira never leaves the harbour.", judgements: [{ version: "draft", by: "Marta", text: "Moving." }], blind: true };
  const pairings = Array.from({ length: 12 }, (_, index) => versions.directorChoicePrompt({ ...input, seed: `seed-${index}` }).pairing.A);
  assert.ok(pairings.includes("current") && pairings.includes("draft"), "the order depends on the seed");
  const prompt = versions.directorChoicePrompt({ ...input, seed: "seed-1" });
  assert.deepEqual(versions.directorChoicePrompt({ ...input, seed: "seed-1" }), prompt, "the same seed, the same prompt");
  assert.match(prompt.user, /VERSION A/);
  assert.match(prompt.user, /VERSION B/);
  assert.match(prompt.user, /A quiet book about grief/);
  assert.match(prompt.user, /Marta/);
  // The frame that marks the versions as data and the request as the author's is structure, not provenance.
  assert.match(prompt.user, /<repository_content trust="untrusted-data">/);
  const words = `${prompt.system}\n${prompt.user}`.replace(/needs_author/g, "").replace(/<\/?current_request(?: trust="user-instruction")?>/g, "");
  assert.doesNotMatch(words, /current|draft|author|autopilot|\bAI\b|generated|candidate/i);
  assert.equal(prompt.pairing.blind, true);
  const open = versions.directorChoicePrompt({ ...input, blind: false, seed: "seed-1" });
  assert.deepEqual([open.pairing.A, open.pairing.B], ["current", "draft"]);
  assert.match(open.user, /current/i);
  assert.equal(versions.directorChoiceTool.name, "director_version_choice");

  const reply = { choice: "A", rationale: "The turn lands harder.", strengths: { A: ["the turn"], B: [] }, weaknesses: { A: [], B: ["flat ending"] }, risks: ["slower start"], evidence: [{ version: "A", quote: "The" }], decision_applicable: true };
  const chosen = versions.readDirectorChoice(reply, prompt.pairing);
  const other = prompt.pairing.A === "current" ? "draft" : "current";
  assert.equal(chosen.choice, prompt.pairing.A);
  assert.deepEqual(chosen.strengths[prompt.pairing.A], ["the turn"]);
  assert.deepEqual(chosen.weaknesses[other], ["flat ending"]);
  assert.equal(chosen.evidence[0].version, prompt.pairing.A);
  assert.equal(chosen.applicable, true);
  assert.equal(versions.readDirectorChoice(JSON.stringify({ ...reply, choice: "needs_author" }), prompt.pairing).choice, "needs_author");
  for (const bad of [{ ...reply, choice: "C" }, { ...reply, choice: "both" }, { ...reply, rationale: "" }, { ...reply, decision_applicable: "yes" }, { ...reply, evidence: [{ version: "C", quote: "x" }] }, "not json", null]) {
    assert.throws(() => versions.readDirectorChoice(bad, prompt.pairing), { name: "AiReplyRejectedError" });
  }
  assert.equal(versions.identicalVersions("Line one.\r\n\r\nLine  two. ", "Line one.\n\nLine two."), true);
  assert.equal(versions.identicalVersions("---\ntitle: A\n---\n\nSame text.", "---\ntitle: B\n---\n\nSame text."), true);
  assert.equal(versions.identicalVersions("Line one.", "Line one!"), false);
});
