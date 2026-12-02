import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// B05 / A72: «Keep the current one» and «Use the draft» for a draft of the Synopsis as a service every host calls (the personal server's MCP among them) with
// the app's checks: no AI to keep; using it only as it was read, never when stale, set aside or already used, never against a locked decision of the Bible
// (or with decisions that cannot be read), a frozen written chapter only with the author's approval, a deletion only approved; then one commit with the entry,
// the draft applied, the Synopsis and the Bible kept as a version to restore, the ChangeSet that undoes it and the series of the journal.

const NOW = new Date("2026-12-02T10:00:00.000Z");
const DECISIONS = "---\ntype: bible\nid: bible:decisions\ndecisions:\n  - id: d-001\n    date: 2026-11-30\n    decision: Elio never dies.\n    reason: The author wants it.\n    by: author\n    status: locked\n    chapters: [3]\n    avoid: [Elio dies]\n---\n";
// Chapter 3 written and frozen by the author (the record the app writes).
const FROZEN = engine.renderMarkdown({ type: "chapter", id: "chapter:003-the-storm", number: 3, title: "The storm", frozen: engine.chapterFreezeRecord({ at: "2026-11-30T10:00:00.000Z", by: "author", chapterBody: "# The storm\n", scenes: [{ name: "001-a.md", body: "The wall broke." }] }) }, "# The storm\n");

function book(extra = {}) {
  return new MemoryBookStore({
    ...seedBookFiles(),
    "outline/book.md": engine.serializeOutlineBook({ title: "Glass", body: "A harbour built on glass." }),
    "outline/chapters/002.md": engine.serializeOutlineChapter({ number: 2, title: "The pier", body: "Mira waits on the pier." }),
    "outline/chapters/003.md": engine.serializeOutlineChapter({ number: 3, title: "The storm", body: "The storm breaks the wall." }),
    "bible/decisions.md": DECISIONS,
    ...extra,
  });
}

async function propose(store, number, text) {
  const ai = createFakeAutopilotAi({ answer: (request) => (request.json?.name === "synopsis_entry" ? { title: `Chapter ${number} again`, text, rationale: "As asked." } : undefined) });
  const result = await engine.requestSynopsisEntry({ store, ai: (request) => ai.complete(request), now: () => NOW }, { target: { kind: "entry", number }, prompt: "Make it sharper." });
  return { id: result.candidate.id, path: result.candidate.path, hash: store.files.get(result.candidate.path) && (await store.read(result.candidate.path)).hash };
}

const ports = (store) => ({ store, now: () => NOW, language: "en" });

test("keep the current entry: only the draft changes (kept current), no AI, nothing of the Synopsis; again it changes nothing", async () => {
  const store = book();
  const draft = await propose(store, 2, "Mira leaves the pier at dawn.");
  const before = store.files.get("outline/chapters/002.md");
  const kept = await engine.chooseSynopsisDraft(ports(store), { candidateId: draft.id, action: "keep_current", expectedHash: draft.hash });
  assert.deepEqual(kept, { status: "kept_current", candidate: draft.id });
  assert.equal(store.files.get("outline/chapters/002.md"), before);
  assert.match(store.files.get(draft.path), /^status: kept_current$/m);
  const again = await engine.chooseSynopsisDraft(ports(store), { candidateId: draft.id, action: "keep_current" });
  assert.equal(again.status, "refused");
  assert.equal(again.refusal.kind, "kept");
});

test("use the draft: the entry written, the draft applied, the version to restore, the ChangeSet and the journal — in one commit", async () => {
  const store = book();
  const draft = await propose(store, 2, "Mira leaves the pier at dawn.");
  const commits = store.commits.length;
  const used = await engine.chooseSynopsisDraft(ports(store), { candidateId: draft.id, action: "use", expectedHash: draft.hash, rationale: "The author chose it." });
  assert.equal(used.status, "applied", JSON.stringify(used));
  assert.deepEqual(used.chapter, { number: 2, written: false });
  assert.equal(store.commits.length, commits + 1, "one commit");
  const entry = engine.parseMarkdown(store.files.get("outline/chapters/002.md"));
  assert.equal(entry.body.trim(), "Mira leaves the pier at dawn.");
  assert.equal(entry.frontmatter.origin, "author");
  assert.match(store.files.get(draft.path), /^status: applied$/m);
  const paths = [...store.files.keys()];
  assert.ok(paths.some((path) => path.startsWith("history/design/")), "the Synopsis and the Bible kept as a version to restore");
  assert.ok(paths.some((path) => /^editorial\/changes\/.+/.test(path)), "the ChangeSet that undoes it");
  assert.match(store.files.get("outline/changes.yml") ?? "", /chapter: 2|number: 2/, "the series of the journal of the Synopsis");
});

test("the checks of the app: a draft changed since it was read, a stale one, a locked decision, decisions that cannot be read — refused, nothing written", async () => {
  const store = book();
  const draft = await propose(store, 3, "The storm breaks the wall and Elio dies.");
  const snapshot = new Map(store.files);
  const changed = await engine.chooseSynopsisDraft(ports(store), { candidateId: draft.id, action: "use", expectedHash: "0".repeat(64) });
  assert.equal(changed.refusal.kind, "changed");
  const locked = await engine.chooseSynopsisDraft(ports(store), { candidateId: draft.id, action: "use", expectedHash: draft.hash });
  assert.equal(locked.status, "refused");
  assert.equal(locked.refusal.kind, "locked");
  assert.match(locked.refusal.locks.join(" "), /Elio never dies/);
  assert.deepEqual(new Map(store.files), snapshot, "nothing was written");

  const listed = await engine.listSynopsisDrafts(store, { language: "en" });
  const view = listed.drafts.find((entry) => entry.candidate.id === draft.id);
  assert.equal(view.state, "pending");
  assert.match(view.locks.join(" "), /Elio never dies/, "the list says the lock before the author tries");

  const unreadable = book({ "bible/decisions.md": "---\ndecisions: [\n---\n" });
  const other = await propose(unreadable, 2, "Mira leaves.");
  const refusedDecisions = await engine.chooseSynopsisDraft(ports(unreadable), { candidateId: other.id, action: "use" });
  assert.equal(refusedDecisions.refusal.kind, "decisions");

  const stale = book();
  const late = await propose(stale, 2, "Mira leaves the pier at dawn.");
  await stale.commit([{ path: "outline/chapters/002.md", content: engine.serializeOutlineChapter({ number: 2, title: "The pier", body: "The author rewrote it." }) }], "the author edits the entry");
  const refusedStale = await engine.chooseSynopsisDraft(ports(stale), { candidateId: late.id, action: "use" });
  assert.equal(refusedStale.refusal.kind, "stale");
  await assert.rejects(() => engine.chooseSynopsisDraft(ports(stale), { candidateId: "cand-nothere0000", action: "use" }), (error) => error instanceof engine.EditorialVersionError && error.code === "not_found");
});

test("a frozen written chapter: its entry changes only with the author's approval", async () => {
  const store = book({ "chapters/003-the-storm/chapter.md": FROZEN, "chapters/003-the-storm/001-a.md": "---\ntype: paragraph\nid: paragraph:003-the-storm:001-a\nchapter: chapter:003-the-storm\nnumber: 1\ntitle: A\n---\n\nThe wall broke.\n", "bible/decisions.md": "---\ntype: bible\nid: bible:decisions\ndecisions: []\n---\n" });
  const snapshot = await engine.loadBookSnapshot(store);
  assert.ok(snapshot.chapters.find((chapter) => chapter.number === 3)?.frozen, "the fixture's chapter is frozen");
  const draft = await propose(store, 3, "The storm breaks the wall at night.");
  const refused = await engine.chooseSynopsisDraft(ports(store), { candidateId: draft.id, action: "use" });
  assert.equal(refused.refusal.kind, "frozen");
  const approved = await engine.chooseSynopsisDraft(ports(store), { candidateId: draft.id, action: "use", approveFrozen: true });
  assert.equal(approved.status, "applied");
  assert.deepEqual(approved.chapter, { number: 3, written: true });
});
