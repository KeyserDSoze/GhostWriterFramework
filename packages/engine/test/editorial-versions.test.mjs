import test from "node:test";
import assert from "node:assert/strict";
import * as versions from "../dist/editorial/versions/index.js";
import { MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";
import { parseOutline, readOutlineChapter } from "../dist/book/outline.js";
import { parseMarkdown } from "../dist/markdown/frontmatter.js";
import { sha256Hex } from "../dist/util/hash.js";

// Versions: a draft never overwrites what is active. A candidate entry of the Synopsis lives outside `outline/` until it is chosen; a candidate of
// the prose lives in the core's drafts, where an author's draft is archived before it is replaced; a chapter is promoted in one atomic set of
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

test("using the draft writes the entry from the candidate, keeping the keys and the uid of the active entry, after a restore version, and marks it applied", async () => {
  const { store, file, active } = await synopsisBook();
  const { candidate } = await candidateIn(store, active);
  const { changes, warnings } = await versions.useDraftChanges(candidate, active, { by: "author", now: LATER, language: "en", files: designFiles(store) });
  assert.deepEqual(warnings, []);
  assert.deepEqual(changes.map((change) => change.path).sort(), ["editorial/candidates/synopsis/cand-a1b2c3d4e5f6.md", "history/design/2026-11-28T09-00-00-000Z-restore.json", "outline/chapters/003.md"]);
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

test("the choices of the old «Before and after» keep their meaning", () => {
  assert.equal(versions.legacyChoiceMeaning("old"), "restore_previous");
  assert.equal(versions.legacyChoiceMeaning("new"), "keep_current");
  assert.equal(versions.legacyChoiceMeaning("prompt"), "prompt");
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
const proseCandidate = (store, input = {}) => versions.writeProseCandidate({ read: (path) => store.read(path), chapter: { slug: "001-arrival", uid: "ch-cccccccc3333" }, scenes: SCENES, candidateId: "cand-dddddddd4444", run: "run-abcdef123456", round: 3, origin: "editorial", now: NOW, ...input });

test("a prose candidate goes into the drafts; an author's draft in its slot is archived, never overwritten", async () => {
  const store = proseBook();
  const authorHash = await sha256Hex(AUTHOR_DRAFT);
  const written = await proseCandidate(store);
  assert.deepEqual(written.archived, [{ from: "drafts/001-arrival/001-the-door.md", to: "history/drafts/001-arrival/001-the-door/2026-11-28T08-00-00-000Z-author.md" }]);
  const archive = written.changes.find((change) => change.path === written.archived[0].to);
  assert.deepEqual([archive.content, archive.expectedHash], [AUTHOR_DRAFT, null]);
  const slot = written.changes.find((change) => change.path === "drafts/001-arrival/001-the-door.md");
  assert.equal(slot.expectedHash, authorHash);
  const draft = parseMarkdown(slot.content);
  assert.equal(draft.frontmatter.type, "paragraph-draft");
  assert.equal(draft.frontmatter.id, "draft:paragraph:001-arrival:001-the-door");
  assert.equal(draft.frontmatter.paragraph, "paragraph:001-arrival:001-the-door");
  assert.equal(draft.frontmatter.chapter, "chapter:001-arrival");
  assert.equal(draft.frontmatter.canon, "draft");
  assert.equal(draft.frontmatter.candidate, "cand-dddddddd4444");
  assert.equal(draft.frontmatter.origin, "editorial");
  assert.equal(draft.frontmatter.round, 3);
  assert.equal(draft.frontmatter.base_hash, await sha256Hex(FINAL1));
  assert.equal(draft.frontmatter.scene_uid, "sc-aaaaaaaa1111");
  assert.equal(draft.body, "She knocked once, and waited.");
  const chapterDraft = parseMarkdown(written.changes.find((change) => change.path === "drafts/001-arrival/chapter.md").content);
  assert.equal(chapterDraft.frontmatter.type, "chapter-draft");
  assert.equal(chapterDraft.frontmatter.id, "draft:chapter:001-arrival");
  assert.equal(chapterDraft.frontmatter.base_hash, await sha256Hex(CHAPTER));
  assert.deepEqual(chapterDraft.frontmatter.scenes, ["001-the-door", "002-the-lamp", "003-the-sea"]);
  const sea = parseMarkdown(written.changes.find((change) => change.path === "drafts/001-arrival/003-the-sea.md").content);
  assert.equal(sea.frontmatter.base_hash, undefined, "a new scene has no final");
  await store.commit(written.changes, "candidate");
  assert.equal(store.files.get("history/drafts/001-arrival/001-the-door/2026-11-28T08-00-00-000Z-author.md"), AUTHOR_DRAFT);
  // The same candidate written again replaces its own drafts and archives nothing.
  const again = await proseCandidate(store, { now: LATER });
  assert.deepEqual(again.archived, []);
  assert.equal(again.changes.some((change) => change.path.startsWith("history/")), false);
});

test("the comparison pairs scenes by uid, then by slug, then by number: a reordered chapter is read right, what is new or gone is listed", () => {
  const draftOf = (slug, number, title, body, uid) => ({ path: `drafts/001-arrival/${slug}.md`, content: `---\ntype: paragraph-draft\nid: draft:paragraph:001-arrival:${slug}\nchapter: chapter:001-arrival\nnumber: ${number}\ntitle: ${title}\ncanon: draft\ncandidate: cand-eeeeeeee5555\n${uid ? `scene_uid: ${uid}\n` : ""}---\n\n${body}\n` });
  const finals = [{ path: "chapters/001-arrival/chapter.md", content: CHAPTER }, { path: "chapters/001-arrival/001-the-door.md", content: FINAL1 }, { path: "chapters/001-arrival/002-the-lamp.md", content: FINAL2 }];
  const comparison = versions.compareProseCandidate({ finals, drafts: [
    draftOf("001-the-lamp", 1, "The Lamp", "The lamp was out.", "sc-bbbbbbbb2222"),
    draftOf("002-the-door", 2, "The Door", "She knocked once.", "sc-aaaaaaaa1111"),
    draftOf("003-the-sea", 3, "The Sea", "The sea."),
    { path: "drafts/001-arrival/notes.md", content: "---\ntype: note\n---\n\nNotes." },
  ], candidateId: "cand-eeeeeeee5555" });
  assert.deepEqual(comparison.pairs.map((pair) => [pair.final.slug, pair.draft.slug, pair.matchedBy, pair.moved, pair.identical]), [
    ["001-the-door", "002-the-door", "uid", true, false],
    ["002-the-lamp", "001-the-lamp", "uid", true, true],
  ]);
  assert.deepEqual(comparison.added.map((scene) => scene.slug), ["003-the-sea"]);
  assert.deepEqual(comparison.removed, []);
  const byName = versions.compareProseCandidate({ finals, drafts: [draftOf("002-the-door", 2, "The Door", "x"), draftOf("009-other", 2, "Other", "y")] });
  assert.deepEqual(byName.pairs.map((pair) => [pair.final.slug, pair.draft.slug, pair.matchedBy]), [["001-the-door", "002-the-door", "slug"], ["002-the-lamp", "009-other", "number"]]);
  assert.equal(versions.compareProseCandidate({ finals, drafts: [draftOf("001-x", 1, "X", "x")], candidateId: "cand-other" }).pairs.length, 0);
});

test("a chapter is promoted in one atomic set of changes: a failing commit changes nothing; the finals keep every key; the drafts hold what they replaced", async () => {
  const store = proseBook();
  await store.commit((await proseCandidate(store)).changes, "candidate");
  // The author adds a key of her own to the candidate's draft: the swap keeps it, as it is written.
  store.write("drafts/001-arrival/001-the-door.md", store.files.get("drafts/001-arrival/001-the-door.md").replace("canon: draft\n", "canon: draft\nmood: tense # the author's note\n"));
  const promotion = await versions.promoteProseCandidate({ read: (path) => store.read(path), chapterSlug: "001-arrival", now: LATER, by: "author" });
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
  assert.equal(store.files.has("drafts/001-arrival/003-the-sea.md"), false);
  const swapped = parseMarkdown(store.files.get("drafts/001-arrival/001-the-door.md"));
  assert.equal(swapped.body, "She knocked twice.", "the draft holds the previous final: nothing is lost");
  assert.equal(swapped.frontmatter.type, "paragraph-draft");
  assert.equal(swapped.frontmatter.origin, "previous-final");
  assert.equal(swapped.frontmatter.candidate, undefined);
  assert.equal(swapped.frontmatter.replaced_by, "cand-dddddddd4444");
  assert.equal(swapped.frontmatter.base_hash, await sha256Hex(store.files.get("chapters/001-arrival/001-the-door.md")));
  assert.match(store.files.get("drafts/001-arrival/001-the-door.md"), /^mood: tense # the author's note$/m, "every other key of the draft, as it was written");
  const archived = [...store.files.keys()].filter((path) => path.startsWith("history/prose/001-arrival/001-the-door/"));
  assert.deepEqual(archived, ["history/prose/001-arrival/001-the-door/2026-11-28T09-00-00-000Z.md"]);
  assert.equal(store.files.get(archived[0]), FINAL1);
});

test("a final changed since the candidate was made is refused; promoting some scenes says the chapter must be checked again", async () => {
  const store = proseBook();
  await store.commit((await proseCandidate(store)).changes, "candidate");
  store.write("chapters/001-arrival/002-the-lamp.md", FINAL2.replace("The lamp was out.", "The lamp was out, and cold."));
  await assert.rejects(versions.promoteProseCandidate({ read: (path) => store.read(path), chapterSlug: "001-arrival", now: LATER, by: "author" }), { name: "EditorialVersionError", code: "stale" });
  const partial = await versions.promoteProseCandidate({ read: (path) => store.read(path), chapterSlug: "001-arrival", scenes: [1], now: LATER, by: "author" });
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
