import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";

// D11 + D10: the previous engine wrote its prose candidates INTO the author's working drafts (archiving the author's draft of each slot) and, when one was
// used, swapped the previous final into the slot. The migration — explicit, idempotent, one commit — moves each candidate to its own folder (with its run,
// round, origin, bases and the author's choice) and gives every slot back to the author; a slot the author edited after the swap stays, and is said.

const CREATED = "2026-11-30T08:00:00.000Z";
const CREATED_STAMP = "2026-11-30T08-00-00-000Z";
const SWAPPED = "2026-11-30T09:00:00.000Z";
const SWAPPED_STAMP = "2026-11-30T09-00-00-000Z";
const NOW = new Date("2026-12-02T13:00:00.000Z");
const render = engine.renderMarkdown;
const FINAL_GATE = render({ type: "chapter", id: "chapter:001-gate", number: 1, title: "The Gate", uid: "ch-gateaaaaaaa" }, "# The Gate");
const FINAL_A = render({ type: "paragraph", id: "paragraph:001-gate:001-a", chapter: "chapter:001-gate", number: 1, title: "A", uid: "sc-aaaaaaaaaaaa" }, "The final of A.");
const AUTHOR_A = render({ type: "paragraph-draft", id: "draft:paragraph:001-gate:001-a", chapter: "chapter:001-gate", number: 1, title: "A", canon: "draft" }, "The author's own notes on A.");

/** A slot as the previous engine's writeProseCandidate wrote it. */
const oldScene = (chapter, slot, number, title, body, extra = {}) => render({ type: "paragraph-draft", id: `draft:paragraph:${chapter}:${slot}`, paragraph: `paragraph:${chapter}:${slot}`, chapter: `chapter:${chapter}`, number, title, canon: "draft", candidate: "cand-oldaaaaaaaa", run: "run-old1", round: 2, origin: "editorial", created_at: CREATED, ...extra }, body);
const oldChapter = (chapter, title, body, extra = {}) => render({ type: "chapter-draft", id: `draft:chapter:${chapter}`, chapter: `chapter:${chapter}`, number: 1, title, canon: "draft", candidate: "cand-oldaaaaaaaa", run: "run-old1", round: 2, origin: "editorial", chapter_uid: "ch-gateaaaaaaa", scenes: ["001-a", "002-b"], created_at: CREATED, ...extra }, body);

async function oldLayout(extra = {}) {
  return new MemoryBookStore({
    ...seedBookFiles(),
    "chapters/001-gate/chapter.md": FINAL_GATE,
    "chapters/001-gate/001-a.md": FINAL_A,
    [`history/drafts/001-gate/001-a/${CREATED_STAMP}-author.md`]: AUTHOR_A,
    "drafts/001-gate/001-a.md": oldScene("001-gate", "001-a", 1, "A", "The run's version of A.", { base_hash: await engine.sha256Hex(FINAL_A), scene_uid: "sc-aaaaaaaaaaaa" }),
    "drafts/001-gate/002-b.md": oldScene("001-gate", "002-b", 2, "B", "A scene the run adds."),
    "drafts/001-gate/chapter.md": oldChapter("001-gate", "The Gate", "# The Gate", { base_hash: await engine.sha256Hex(FINAL_GATE) }),
    ...extra,
  });
}

test("a candidate in the drafts moves to its own folder; the author's draft comes back to its slot; nothing is lost; run again, nothing to do", async () => {
  const store = await oldLayout();
  assert.equal(await engine.hasDraftProseCandidates(store), true);
  const migrated = await engine.migrateProseCandidates(store, { now: NOW });
  assert.equal(store.commits.length, 1, "one commit");
  assert.deepEqual(migrated.reports.map((report) => report.chapter), ["001-gate"]);
  const [report] = migrated.reports;
  assert.deepEqual(report.candidates, [{ id: "cand-oldaaaaaaaa", status: "proposed", scenes: ["001-a", "002-b"], used: [] }]);
  assert.deepEqual(report.restored, [{ path: "drafts/001-gate/001-a.md", from: `history/drafts/001-gate/001-a/${CREATED_STAMP}-author.md` }]);
  assert.deepEqual(report.removed.sort(), ["drafts/001-gate/002-b.md", "drafts/001-gate/chapter.md"]);
  assert.equal(store.files.get("drafts/001-gate/001-a.md"), AUTHOR_A, "the author's draft, exactly as it was");
  assert.equal(store.files.has("drafts/001-gate/002-b.md"), false);
  const { candidate, problems } = await engine.loadProseCandidate((path) => store.read(path), "cand-oldaaaaaaaa");
  assert.deepEqual(problems, []);
  assert.deepEqual([candidate.status, candidate.run, candidate.round, candidate.origin, candidate.created_at, candidate.chapter.uid], ["proposed", "run-old1", 2, "editorial", CREATED, "ch-gateaaaaaaa"]);
  assert.deepEqual(candidate.scenes.map((scene) => [scene.slot, scene.body, scene.uid ?? null]), [["001-a", "The run's version of A.", "sc-aaaaaaaaaaaa"], ["002-b", "A scene the run adds.", null]]);
  assert.equal(candidate.scenes[0].base_hash, await engine.sha256Hex(FINAL_A), "the base it was made on");
  assert.equal(candidate.chapterText, undefined, "the chapter's text it carried was the final's: no proposal of it");
  // The proposal is still usable as it was.
  const promotion = await engine.promoteProseCandidate({ read: (path) => store.read(path), candidateId: "cand-oldaaaaaaaa", now: NOW, by: "author" });
  assert.deepEqual(promotion.promoted, ["chapters/001-gate/001-a.md"]);
  // Idempotent.
  assert.equal(await engine.hasDraftProseCandidates(store), false);
  const again = await engine.migrateProseCandidates(store, { now: NOW });
  assert.deepEqual([again.changes, again.reports], [[], []]);
  assert.equal(store.commits.length, 1);
});

test("the author's choice to keep the final comes with the candidate (kept current)", async () => {
  const store = await oldLayout({ "drafts/001-gate/chapter.md": oldChapter("001-gate", "The Gate", "# The Gate", { choice: { action: "keep_current", by: "author", at: "2026-12-01T10:00:00.000Z", rationale: "Not this one." } }) });
  const migrated = await engine.migrateProseCandidates(store, { now: NOW });
  assert.equal(migrated.reports[0].candidates[0].status, "kept_current");
  const { candidate } = await engine.loadProseCandidate((path) => store.read(path), "cand-oldaaaaaaaa");
  assert.deepEqual([candidate.status, candidate.choice.action, candidate.choice.by, candidate.choice.rationale], ["kept_current", "keep_current", "author", "Not this one."]);
});

test("a final swapped into a slot by an old promotion: the slot goes back to the author when untouched since, stays (said) when she edited it", async () => {
  const previousX = render({ type: "paragraph", id: "paragraph:002-dock:001-x", chapter: "chapter:002-dock", number: 1, title: "X" }, "The previous final of X.");
  const previousY = render({ type: "paragraph", id: "paragraph:002-dock:002-y", chapter: "chapter:002-dock", number: 2, title: "Y" }, "The previous final of Y.");
  const authorX = render({ type: "paragraph-draft", chapter: "chapter:002-dock", number: 1, title: "X" }, "The author's draft of X.");
  const swapped = (slot, number, body) => render({ type: "paragraph-draft", id: `draft:paragraph:002-dock:${slot}`, chapter: "chapter:002-dock", number, title: slot, canon: "draft", origin: "previous-final", base_hash: "abc", replaced_by: "cand-usedaaaaaaa", swapped_at: SWAPPED, swapped_by: "author" }, body);
  const store = new MemoryBookStore({
    ...seedBookFiles(),
    "chapters/002-dock/chapter.md": render({ type: "chapter", id: "chapter:002-dock", number: 2, title: "Dock" }, "# Dock"),
    "chapters/002-dock/001-x.md": render({ type: "paragraph", number: 1, title: "X" }, "The run's text, now the final."),
    "chapters/002-dock/002-y.md": render({ type: "paragraph", number: 2, title: "Y" }, "The run's text of Y."),
    [`history/prose/002-dock/001-x/${SWAPPED_STAMP}.md`]: previousX,
    [`history/prose/002-dock/002-y/${SWAPPED_STAMP}.md`]: previousY,
    [`history/drafts/002-dock/001-x/${CREATED_STAMP}-author.md`]: authorX,
    "drafts/002-dock/001-x.md": swapped("001-x", 1, "The previous final of X."),
    "drafts/002-dock/002-y.md": swapped("002-y", 2, "The previous final of Y, which I then rewrote by hand."),
    "drafts/002-dock/003-z.md": "---\ntype: paragraph-draft\ncandidate: [broken\n---\n\nUnreadable: left alone.\n",
  });
  const migrated = await engine.migrateProseCandidates(store, { now: NOW });
  const [report] = migrated.reports;
  assert.deepEqual(report.candidates, [], "a candidate used whole has nothing left to propose");
  assert.deepEqual(report.restored, [{ path: "drafts/002-dock/001-x.md", from: `history/drafts/002-dock/001-x/${CREATED_STAMP}-author.md` }]);
  assert.deepEqual(report.kept, [{ path: "drafts/002-dock/002-y.md", reason: "edited" }]);
  assert.equal(store.files.get("drafts/002-dock/001-x.md"), authorX);
  assert.match(store.files.get("drafts/002-dock/002-y.md"), /which I then rewrote by hand/, "the author's edit stays where it is");
  assert.match(store.files.get("drafts/002-dock/003-z.md"), /Unreadable: left alone\./);
  assert.equal(store.files.get(`history/prose/002-dock/001-x/${SWAPPED_STAMP}.md`), previousX, "the previous final stays in its archive");
});
