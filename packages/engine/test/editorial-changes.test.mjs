import test from "node:test";
import assert from "node:assert/strict";
import * as changes from "../dist/editorial/changes/index.js";
import { MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";

// ChangeSets: what an editorial run proposes to change in the book, applied only as one compare-and-swap commit with the archive of what it
// replaces, validated against stale files, locked decisions, frozen chapters and deletions, undone only when nothing changed since, and, across
// repositories, applied one repository at a time with a journal that says exactly where it stands (never a claim of atomicity across them).

const NOW = new Date("2026-11-28T08:00:00.000Z");
const LATER = new Date("2026-11-28T09:00:00.000Z");
const MIRA = "---\ntype: character\nid: character:mira\nname: Mira\n---\n\nA glassmaker.\n";
const MIRA_AFTER = "---\ntype: character\nid: character:mira\nname: Mira\n---\n\nA glassblower.\n";
const KILN = "---\ntype: location\nid: location:kiln\nname: The Kiln\n---\n\nHot.\n";
const DECISIONS = "---\ntype: bible\nid: bible:decisions\ntitle: Decisions\ndecisions:\n  - id: d-001\n    decision: Mira never leaves the harbour.\n    by: author\n    status: locked\n    avoid: [\"Mira leaves the harbour\"]\n---\n";
const FROZEN_CHAPTER = "---\ntype: chapter\nid: chapter:001-arrival\nnumber: 1\ntitle: Arrival\nfrozen:\n  at: 2026-11-01T00:00:00.000Z\n  by: author\n  digest: 0123456789abcdef\n  files:\n    001-the-door.md: 0123456789abcdef\n---\n\n# Arrival\n";
const SCENE = "---\ntype: paragraph\nid: paragraph:001-arrival:001-the-door\nchapter: chapter:001-arrival\nnumber: 1\ntitle: The Door\n---\n\nShe knocked.\n";
const BOOK_A = "book:bk-a1b2c3d4e5f6";
const BOOK_B = "book:bk-b1b2c3d4e5f6";

function bookStore(extra = {}) {
  return new MemoryBookStore({ ...seedBookFiles({ chapters: 2 }), "characters/mira.md": MIRA, "notes.md": "Old notes.\n", ...extra });
}
const hashOf = async (store, path) => (await store.read(path))?.hash ?? null;

async function threeItems(store) {
  return changes.createChangeSet({
    title: "Mira's trade",
    reason: "The Director's decision in round 2.",
    source: { runId: "run-abcdef123456", round: 2 },
    items: [
      { path: "characters/mira.md", before_hash: await hashOf(store, "characters/mira.md"), after: MIRA_AFTER, kind: "canon", refs: ["character:mira"] },
      { path: "notes.md", before_hash: await hashOf(store, "notes.md"), after: null },
      { path: "locations/kiln.md", before_hash: null, after: KILN },
    ],
  });
}

test("a changeset is a JSON file of its own, read back with the keys it does not know", async () => {
  const store = bookStore();
  const cs = await threeItems(store);
  assert.match(cs.id, /^cs-[0-9a-z]{12}$/);
  assert.equal(cs.schema_version, 1);
  assert.equal(cs.status, "proposed");
  assert.equal(cs.mode, "manual");
  assert.deepEqual(cs.scope, { repositories: ["self"] });
  assert.deepEqual(cs.items.map((item) => [item.repo, item.kind]), [["self", "canon"], ["self", "other"], ["self", "canon"]]);
  assert.equal(changes.changeSetPath(cs.id), `editorial/changes/${cs.id}.json`);
  const text = changes.serializeChangeSet(cs);
  const extended = JSON.stringify({ ...JSON.parse(text), future: { a: 1 }, items: JSON.parse(text).items.map((item, index) => (index === 0 ? { ...item, weight: 2 } : item)) });
  const read = changes.readChangeSet(extended);
  assert.deepEqual(read.problems, []);
  assert.deepEqual(read.value.items, cs.items.map((item, index) => (index === 0 ? { ...item, extra: { weight: 2 } } : item)));
  assert.match(changes.serializeChangeSet(read.value), /"future"/);
  assert.match(changes.serializeChangeSet(read.value), /"weight": 2/);
  assert.ok(changes.readChangeSet("{ not json").problems.length > 0);
  assert.ok(changes.readChangeSet(JSON.stringify({ ...cs, items: [{ path: "x.md" }] })).problems.length > 0);
  assert.throws(() => changes.requireChangeSet(JSON.stringify({ ...cs, items: [{ path: "x.md" }] })));
  // From the changes an engine function returns: the hash it expects becomes the hash the item was made on.
  const items = changes.changeSetItemsFromChanges([{ path: "outline/chapters/001.md", content: "x", expectedHash: "abc" }, { path: "drafts/001-a/001-b.md", content: null, expectedHash: null }]);
  assert.deepEqual(items.map((item) => [item.path, item.before_hash, item.after, item.kind]), [["outline/chapters/001.md", "abc", "x", "outline"], ["drafts/001-a/001-b.md", null, null, "draft"]]);
  assert.throws(() => changes.changeSetItemsFromChanges([{ path: "notes.md", content: "x" }]), /expected/);
});

test("applied in one commit with the archive of what it replaced and its own record; applied once", async () => {
  const store = bookStore();
  const cs = await threeItems(store);
  const result = await changes.applyChangeSet(store, cs, { now: NOW, by: "author" });
  assert.equal(result.status, "applied");
  assert.equal(store.commits.length, 1);
  assert.deepEqual([...store.commits[0].paths].sort(), ["characters/mira.md", `editorial/changes/${cs.id}.json`, `history/changesets/${cs.id}.json`, "locations/kiln.md", "notes.md"].sort());
  assert.equal(store.files.get("characters/mira.md"), MIRA_AFTER);
  assert.equal(store.files.get("locations/kiln.md"), KILN);
  assert.equal(store.files.has("notes.md"), false);
  const record = changes.requireChangeSet(store.files.get(changes.changeSetPath(cs.id)));
  assert.equal(record.status, "applied");
  assert.equal(record.applied.archive, `history/changesets/${cs.id}.json`);
  assert.equal(record.applied.at, NOW.toISOString());
  assert.deepEqual(record.approvals.map((approval) => [approval.by, approval.scope]), [["author", "apply"]]);
  const archive = JSON.parse(store.files.get(`history/changesets/${cs.id}.json`));
  assert.equal(archive.items.find((item) => item.path === "notes.md").before, "Old notes.\n");
  assert.equal(archive.items.find((item) => item.path === "locations/kiln.md").before, null);
  assert.equal(archive.items.find((item) => item.path === "notes.md").after_hash, null);
  const again = await changes.applyChangeSet(store, cs, { now: LATER, by: "author" });
  assert.equal(again.status, "refused");
  assert.equal(store.commits.length, 1);
  // The Director applies only what was delegated to it.
  const other = bookStore();
  const manual = await threeItems(other);
  const refused = await changes.applyChangeSet(other, manual, { now: NOW, by: "director" });
  assert.equal(refused.status, "refused");
  assert.ok(refused.validations.some((validation) => validation.code === "not_delegated"));
  assert.equal((await changes.applyChangeSet(other, { ...manual, mode: "delegated" }, { now: NOW, by: "director" })).status, "applied");
});

test("one file changed since the changeset was made: nothing of it is written, whether it is seen before the commit or during it", async () => {
  const store = bookStore();
  const cs = await threeItems(store);
  store.write("notes.md", "The author's notes.\n");
  const before = store.toObject();
  const refused = await changes.applyChangeSet(store, cs, { now: NOW, by: "author" });
  assert.equal(refused.status, "refused");
  assert.ok(refused.validations.some((validation) => validation.code === "stale" && validation.path === "notes.md" && validation.severity === "blocking"));
  assert.deepEqual(store.toObject(), before);
  assert.equal(store.commits.length, 0);

  const racing = bookStore();
  const raced = await threeItems(racing);
  racing.beforeCommit = () => {
    racing.beforeCommit = undefined;
    racing.write("notes.md", "Changed in the meantime.\n");
  };
  const conflict = await changes.applyChangeSet(racing, raced, { now: NOW, by: "author" });
  assert.equal(conflict.status, "conflict");
  assert.equal(conflict.path, "notes.md");
  assert.equal(racing.files.get("characters/mira.md"), MIRA);
  assert.equal(racing.files.has("locations/kiln.md"), false);
  assert.equal(racing.files.has(changes.changeSetPath(raced.id)), false);
  assert.equal(racing.files.has(`history/changesets/${raced.id}.json`), false);
  assert.equal(racing.commits.length, 0);
});

test("undo restores only what the changeset wrote: a later edit is a conflict and nothing is written; unchanged, it is restored in one commit", async () => {
  const store = bookStore();
  const cs = await threeItems(store);
  assert.equal((await changes.applyChangeSet(store, cs, { now: NOW, by: "author" })).status, "applied");
  store.write("characters/mira.md", "---\nname: Mira\n---\n\nEdited by the author.\n");
  const before = store.toObject();
  const blocked = await changes.undoChangeSet(store, cs, { now: LATER, by: "author" });
  assert.equal(blocked.status, "conflict");
  assert.deepEqual(blocked.conflicts.map((conflict) => conflict.path), ["characters/mira.md"]);
  assert.deepEqual(store.toObject(), before, "never a destructive restore");
  store.write("characters/mira.md", MIRA_AFTER);
  const undone = await changes.undoChangeSet(store, cs, { now: LATER, by: "author" });
  assert.equal(undone.status, "undone");
  assert.equal(store.commits.length, 2);
  assert.equal(store.files.get("characters/mira.md"), MIRA);
  assert.equal(store.files.get("notes.md"), "Old notes.\n");
  assert.equal(store.files.has("locations/kiln.md"), false);
  const record = changes.requireChangeSet(store.files.get(changes.changeSetPath(cs.id)));
  assert.equal(record.status, "undone");
  assert.equal(record.undone.at, LATER.toISOString());
  assert.equal((await changes.undoChangeSet(store, cs, { now: LATER, by: "author" })).status, "refused", "undone once");
});

test("a locked decision blocks a changeset, and no approval of a changeset overrides it: only the author unlocks, in the Bible", async () => {
  const store = bookStore({ "bible/decisions.md": DECISIONS });
  const cs = changes.createChangeSet({ title: "Ending", reason: "r", items: [{ path: "notes.md", before_hash: await hashOf(store, "notes.md"), after: "Then Mira leaves the harbour for good.\n" }] });
  const approvals = [{ by: "author", at: NOW.toISOString(), scope: "apply" }, { by: "author", at: NOW.toISOString(), scope: "locked-never" }, { by: "author", at: NOW.toISOString(), scope: "frozen" }];
  const validations = await changes.validateChangeSet(store, { ...cs, approvals }, { approvals, language: "en" });
  const locked = validations.find((validation) => validation.code === "locked_decision");
  assert.equal(locked.severity, "blocking");
  assert.match(locked.message, /d-001/);
  assert.equal(changes.hasBlockingValidation(validations), true);
  const refused = await changes.applyChangeSet(store, { ...cs, approvals }, { now: NOW, by: "author" });
  assert.equal(refused.status, "refused");
  assert.equal(store.commits.length, 0);
  // An unlock in a changeset is held the same way.
  const unlock = changes.createChangeSet({ title: "Unlock", reason: "r", items: [{ path: "bible/decisions.md", before_hash: await hashOf(store, "bible/decisions.md"), after: DECISIONS.replace("status: locked", "status: open") }] });
  assert.ok((await changes.validateChangeSet(store, unlock)).some((validation) => validation.code === "locked_decision" && validation.severity === "blocking"));
  // A decisions file that cannot be read holds every changeset: fail closed.
  const broken = bookStore({ "bible/decisions.md": "---\ndecisions: [unclosed\n---\n" });
  const harmless = changes.createChangeSet({ title: "Notes", reason: "r", items: [{ path: "notes.md", before_hash: await hashOf(broken, "notes.md"), after: "New notes.\n" }] });
  assert.ok((await changes.validateChangeSet(broken, harmless)).some((validation) => validation.code === "decisions_unreadable" && validation.severity === "blocking"));
});

test("the text of a frozen chapter needs the author's frozen approval; deleting an entry of the Synopsis or a scene needs a delete approval", async () => {
  const store = bookStore({ "chapters/001-arrival/chapter.md": FROZEN_CHAPTER, "chapters/001-arrival/001-the-door.md": SCENE });
  const scene = changes.createChangeSet({ title: "Door", reason: "r", items: [{ path: "chapters/001-arrival/001-the-door.md", before_hash: await hashOf(store, "chapters/001-arrival/001-the-door.md"), after: SCENE.replace("She knocked.", "She knocked twice.") }] });
  const codes = async (cs, options) => (await changes.validateChangeSet(store, cs, options)).filter((validation) => validation.severity === "blocking").map((validation) => validation.code);
  assert.deepEqual(await codes(scene), ["frozen_chapter"]);
  assert.deepEqual(await codes(scene, { approvals: [{ by: "director", at: NOW.toISOString(), scope: "frozen" }] }), ["frozen_chapter"], "only the author");
  assert.deepEqual(await codes(scene, { approvals: [{ by: "author", at: NOW.toISOString(), scope: "frozen" }] }), []);
  assert.deepEqual(await codes(scene, { frozen: new Map([["001-arrival", false]]) }), [], "the caller may say what is frozen");
  // A change of the frontmatter alone is no change of the text.
  const summary = changes.createChangeSet({ title: "Summary", reason: "r", items: [{ path: "chapters/001-arrival/001-the-door.md", before_hash: await hashOf(store, "chapters/001-arrival/001-the-door.md"), after: SCENE.replace("title: The Door\n", "title: The Door\nsummary: She knocks.\n") }] });
  assert.deepEqual(await codes(summary), []);
  // The record of the freeze itself is never changed by a changeset without the author.
  const unfreeze = changes.createChangeSet({ title: "Unfreeze", reason: "r", items: [{ path: "chapters/001-arrival/chapter.md", before_hash: await hashOf(store, "chapters/001-arrival/chapter.md"), after: "---\ntype: chapter\nid: chapter:001-arrival\nnumber: 1\ntitle: Arrival\n---\n\n# Arrival\n" }] });
  assert.ok((await codes(unfreeze)).includes("frozen_record"));
  const entry = changes.createChangeSet({ title: "Remove", reason: "r", items: [{ path: "outline/chapters/002.md", before_hash: await hashOf(store, "outline/chapters/002.md"), after: null }] });
  assert.deepEqual(await codes(entry), ["delete_unapproved"]);
  assert.deepEqual(await codes(entry, { approvals: [{ by: "author", at: NOW.toISOString(), scope: "delete" }] }), []);
  const removal = changes.createChangeSet({ title: "Remove scene", reason: "r", items: [{ path: "chapters/001-arrival/001-the-door.md", before_hash: await hashOf(store, "chapters/001-arrival/001-the-door.md"), after: null }] });
  assert.deepEqual((await codes(removal)).sort(), ["delete_unapproved", "frozen_chapter"]);
  // Paths that are not safe, and the machinery's own files, are never items.
  const unsafe = changes.createChangeSet({ title: "x", reason: "r", items: [{ path: "../outside.md", before_hash: null, after: "x" }, { path: "history/changesets/cs-000000000000.json", before_hash: null, after: "{}" }] });
  assert.deepEqual((await codes(unsafe)).sort(), ["reserved_path", "unsafe_path"]);
});

test("a subset of the items is a new proposed changeset that must be validated again; the old one is superseded", async () => {
  const store = bookStore();
  const cs = { ...(await threeItems(store)), validations: [{ code: "stale", severity: "warning", message: "m" }], approvals: [{ by: "author", at: NOW.toISOString(), scope: "apply" }], status: "approved" };
  const { changeset, superseded } = changes.selectChangeSetItems(cs, ["notes.md", "locations/kiln.md"]);
  assert.notEqual(changeset.id, cs.id);
  assert.equal(changeset.status, "proposed");
  assert.deepEqual(changeset.items.map((item) => item.path), ["notes.md", "locations/kiln.md"]);
  assert.deepEqual(changeset.validations, []);
  assert.deepEqual(changeset.approvals, []);
  assert.equal(changeset.supersedes, cs.id);
  assert.equal(superseded.status, "superseded");
  assert.equal(superseded.superseded_by, changeset.id);
  assert.throws(() => changes.selectChangeSetItems(cs, ["nothing.md"]), /no item/);
  assert.equal((await changes.applyChangeSet(store, superseded, { now: NOW, by: "author" })).status, "refused");
});

test("an item in another repository needs an authorization and a place in the scope; a single store applies only its own", async () => {
  const store = bookStore();
  const cs = changes.createChangeSet({ title: "Saga", reason: "r", scope: { repositories: ["self", BOOK_A] }, items: [{ path: "notes.md", before_hash: await hashOf(store, "notes.md"), after: "n\n" }, { repo: BOOK_A, path: "characters/elio.md", before_hash: null, after: "e\n" }, { repo: BOOK_B, path: "characters/elio.md", before_hash: null, after: "e\n" }] });
  const blocking = async (options) => (await changes.validateChangeSet(store, cs, options)).filter((validation) => validation.severity === "blocking").map((validation) => `${validation.code}:${validation.repo ?? "self"}`);
  assert.deepEqual((await blocking()).sort(), [`out_of_scope:${BOOK_B}`, `repo_unauthorized:${BOOK_A}`, `repo_unauthorized:${BOOK_B}`]);
  assert.deepEqual(await blocking({ authorize: () => true }), [`out_of_scope:${BOOK_B}`]);
  const refused = await changes.applyChangeSet(store, cs, { now: NOW, by: "author" });
  assert.equal(refused.status, "refused");
  assert.ok(refused.validations.some((validation) => validation.code === "multi_repository"));
});

function sagaStores() {
  const self = new MemoryBookStore({ "notes.md": "Self notes.\n" });
  const bookA = new MemoryBookStore({ "characters/mira.md": "Mira of A\n" });
  const bookB = new MemoryBookStore({ "characters/mira.md": "Mira of B\n" });
  return { self, bookA, bookB, stores: new Map([["self", self], [BOOK_A, bookA], [BOOK_B, bookB]]) };
}

async function sagaChangeSet({ self, bookA, bookB }) {
  return changes.createChangeSet({
    title: "Mira across the saga",
    reason: "r",
    scope: { repositories: ["self", BOOK_A, BOOK_B] },
    items: [
      { repo: "self", path: "notes.md", before_hash: await hashOf(self, "notes.md"), after: "Self notes, revised.\n" },
      { repo: BOOK_A, path: "characters/mira.md", before_hash: await hashOf(bookA, "characters/mira.md"), after: "Mira of A, revised\n" },
      { repo: BOOK_B, path: "characters/mira.md", before_hash: await hashOf(bookB, "characters/mira.md"), after: "Mira of B, revised\n" },
    ],
  });
}

test("across repositories: a preflight that fails applies nothing anywhere; a failure mid-way is partially applied, step by step, and blocks the changeset", async () => {
  const saga = sagaStores();
  const cs = await sagaChangeSet(saga);
  const authorize = () => true;
  saga.bookB.write("characters/mira.md", "Mira of B, edited\n");
  const refused = await changes.applyMultiRepoChangeSet({ stores: saga.stores, journalStore: saga.self, cs, authorize, now: NOW });
  assert.equal(refused.status, "refused");
  assert.ok(refused.validations.some((validation) => validation.code === "stale" && validation.repo === BOOK_B));
  assert.deepEqual([saga.self, saga.bookA, saga.bookB].map((store) => store.commits.length), [0, 0, 0]);
  saga.bookB.write("characters/mira.md", "Mira of B\n");
  assert.equal((await changes.applyMultiRepoChangeSet({ stores: saga.stores, journalStore: saga.self, cs, authorize: (repo) => repo !== BOOK_A, now: NOW })).status, "refused");
  assert.deepEqual([saga.self, saga.bookA, saga.bookB].map((store) => store.commits.length), [0, 0, 0]);

  let fail = true;
  saga.bookB.beforeCommit = () => {
    if (fail) throw new Error("network down");
  };
  const partial = await changes.applyMultiRepoChangeSet({ stores: saga.stores, journalStore: saga.self, cs, authorize, now: NOW });
  assert.equal(partial.status, "partially_applied");
  assert.deepEqual(partial.journal.steps.map((step) => [step.repo, step.status]), [["self", "applied"], [BOOK_A, "applied"], [BOOK_B, "failed"]]);
  assert.match(partial.journal.steps[2].error, /network down/);
  const stored = changes.readMultiRepoJournal(saga.self.files.get(changes.changeSetJournalPath(cs.id))).value;
  assert.deepEqual(stored.steps.map((step) => step.status), ["applied", "applied", "failed"]);
  assert.equal(changes.requireChangeSet(saga.self.files.get(changes.changeSetPath(cs.id))).status, "partially_applied");
  assert.equal(saga.bookA.files.get("characters/mira.md"), "Mira of A, revised\n");
  assert.equal(saga.bookB.files.get("characters/mira.md"), "Mira of B\n");
  assert.ok(saga.bookA.files.has(`history/changesets/${cs.id}.json`), "each repository keeps the archive of what it replaced");
  // Further promotions of this changeset are blocked: only resume or compensate.
  assert.equal((await changes.applyMultiRepoChangeSet({ stores: saga.stores, journalStore: saga.self, cs, authorize, now: LATER })).status, "refused");
  assert.equal((await changes.applyChangeSet(saga.self, { ...cs, items: cs.items.filter((item) => item.repo === "self") }, { now: LATER, by: "author" })).status, "refused");

  fail = false;
  const commits = () => [saga.self, saga.bookA, saga.bookB].map((store) => store.commits.length);
  const before = commits();
  const resumed = await changes.resumeMultiRepo({ stores: saga.stores, journalStore: saga.self, cs, authorize, now: LATER });
  assert.equal(resumed.status, "applied");
  assert.deepEqual(resumed.journal.steps.map((step) => step.status), ["applied", "applied", "applied"]);
  assert.equal(saga.bookB.files.get("characters/mira.md"), "Mira of B, revised\n");
  assert.equal(commits()[0] > before[0], true);
  assert.deepEqual(commits().slice(1), [before[1], before[2] + 1], "only the step that was left is applied");
  const settled = commits();
  const again = await changes.resumeMultiRepo({ stores: saga.stores, journalStore: saga.self, cs, authorize, now: LATER });
  assert.equal(again.status, "applied");
  assert.deepEqual(commits(), settled, "idempotent");
  assert.equal(changes.requireChangeSet(saga.self.files.get(changes.changeSetPath(cs.id))).status, "applied");
});

test("resume skips a step already applied (seen by its hashes); compensation undoes what it can and reports the rest", async () => {
  const saga = sagaStores();
  const cs = await sagaChangeSet(saga);
  const authorize = () => true;
  saga.bookB.beforeCommit = () => {
    throw new Error("timeout");
  };
  assert.equal((await changes.applyMultiRepoChangeSet({ stores: saga.stores, journalStore: saga.self, cs, authorize, now: NOW })).status, "partially_applied");
  saga.bookB.beforeCommit = undefined;
  // The commit went through after all (the answer was lost): the content is there, the journal says failed.
  saga.bookB.write("characters/mira.md", "Mira of B, revised\n");
  const resumed = await changes.resumeMultiRepo({ stores: saga.stores, journalStore: saga.self, cs, authorize, now: LATER });
  assert.equal(resumed.status, "applied");
  assert.equal(saga.bookB.commits.length, 0, "nothing committed again");

  const other = sagaStores();
  const second = await sagaChangeSet(other);
  other.bookB.beforeCommit = () => {
    throw new Error("timeout");
  };
  assert.equal((await changes.applyMultiRepoChangeSet({ stores: other.stores, journalStore: other.self, cs: second, authorize, now: NOW })).status, "partially_applied");
  other.bookA.write("characters/mira.md", "Mira of A, edited later\n");
  const halfway = await changes.compensateMultiRepo({ stores: other.stores, journalStore: other.self, cs: second, now: LATER });
  assert.equal(halfway.status, "partially_applied");
  assert.deepEqual(halfway.journal.steps.map((step) => step.status), ["compensated", "applied", "failed"]);
  assert.deepEqual(halfway.conflicts.map((conflict) => [conflict.repo, conflict.path]), [[BOOK_A, "characters/mira.md"]]);
  assert.equal(other.self.files.get("notes.md"), "Self notes.\n");
  assert.equal(other.bookA.files.get("characters/mira.md"), "Mira of A, edited later\n", "never a destructive restore");
  other.bookA.write("characters/mira.md", "Mira of A, revised\n");
  const done = await changes.compensateMultiRepo({ stores: other.stores, journalStore: other.self, cs: second, now: LATER });
  assert.equal(done.status, "undone");
  assert.deepEqual(done.journal.steps.map((step) => step.status), ["compensated", "compensated", "failed"]);
  assert.equal(other.bookA.files.get("characters/mira.md"), "Mira of A\n");
  assert.equal(changes.requireChangeSet(other.self.files.get(changes.changeSetPath(second.id))).status, "undone");
});
