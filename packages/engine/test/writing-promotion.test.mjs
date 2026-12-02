import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";

// B26, B27, A29, A30: using a proposal from the Writing environment is ONE commit — the finals (every key kept, the proposed summaries taken, the previous
// text archived), plot.md rebuilt from the adopted text, the story state marked stale, the refreshes that need an AI recorded as pending, the ChangeSet's
// record (undoable) — or nothing at all. Keeping the current text calls no AI. A frozen chapter, a final changed since (until compared again) or a proposal
// changed since it was seen is refused.

const NOW = new Date("2026-12-02T11:00:00.000Z");
const scene = (slot, number, title, body, extra = "") => `---\ntype: paragraph\nid: paragraph:002-dock:${slot}\nchapter: chapter:002-dock\nnumber: ${number}\ntitle: ${title}\nuid: sc-${slot.slice(0, 3)}aaaaaaaa\n${extra}---\n\n${body}\n`;

function book(extra = {}) {
  return new MemoryBookStore({
    ...seedBookFiles(),
    "chapters/001-gate/chapter.md": "---\ntype: chapter\nid: chapter:001-gate\nnumber: 1\ntitle: The Gate\nsummary: Mira comes home.\n---\n\n# The Gate\n",
    "chapters/001-gate/001-a.md": "---\ntype: paragraph\nid: paragraph:001-gate:001-a\nchapter: chapter:001-gate\nnumber: 1\ntitle: A\nsummary: Mira at the gate.\n---\n\nShe waits at the gate.\n",
    "chapters/002-dock/chapter.md": "---\ntype: chapter\nid: chapter:002-dock\nnumber: 2\ntitle: The Dock\nuid: ch-dockaaaaaaa\n---\n\n# The Dock\n",
    "chapters/002-dock/001-boats.md": scene("001-boats", 1, "Boats", "The boats were gone.", "summary: The boats are gone.\nmood: grey # the author's\n"),
    "chapters/002-dock/002-rope.md": scene("002-rope", 2, "Rope", "A rope hung loose.", "summary: A loose rope.\n"),
    "drafts/002-dock/001-boats.md": "---\ntype: paragraph-draft\nchapter: chapter:002-dock\nnumber: 1\ntitle: Boats\n---\n\nmy rough notes on the boats\n",
    "secrets/the-sluice.md": "---\ntype: secret\nid: secret:the-sluice\ntitle: The sluice\nreveal_in: chapter:002-dock\nreveal_strategy: Mira finds the key.\nholders: [character:orrin]\n---\n\nOrrin opened it.\n",
    "state/status.md": "---\ntype: story-state-status\nid: story-state:status\ntitle: Story State Status\ndirty: false\nlast_story_state_sync_at: 2026-11-30T00:00:00.000Z\nchanged_paths: []\n---\n\n# Story State Status\n",
    ...extra,
  });
}

async function propose(store, scenes = [{ slug: "001-boats", number: 1, title: "Boats", body: "Every boat had left before dawn.", summary: "Mira finds the harbour empty." }, { slug: "002-rope", number: 2, title: "Rope", body: "The rope had been cut, not untied." }]) {
  const written = await engine.writeProseCandidate({ read: (path) => store.read(path), chapter: { slug: "002-dock", uid: "ch-dockaaaaaaa", title: "The Dock" }, scenes, origin: "ghostwriter", now: NOW });
  await store.commit(written.changes, "proposal");
  return (await engine.loadProseCandidate((path) => store.read(path), written.id)).candidate;
}
const ports = (store) => ({ store, now: () => new Date(NOW.getTime() + 60_000), language: "en" });
const snapshotOf = (store, prefix) => Object.fromEntries([...store.files.keys()].filter((path) => path.startsWith(prefix)).sort().map((path) => [path, store.files.get(path)]));

test("using a whole chapter is one commit with the derived data refreshed from the adopted text, undoable as one ChangeSet (B26, B27)", async () => {
  const store = book();
  const candidate = await propose(store);
  const drafts = snapshotOf(store, "drafts/");
  const commits = store.commits.length;
  const result = await engine.promoteWritingProposal(ports(store), { candidateId: candidate.id, by: "author", expectedHash: engine.proseCandidateHash(candidate) });
  assert.equal(result.status, "applied", JSON.stringify(result.refusal ?? {}));
  assert.equal(store.commits.length, commits + 1, "one commit");
  const paths = store.commits.at(-1).paths;
  for (const path of ["chapters/002-dock/001-boats.md", "chapters/002-dock/002-rope.md", "plot.md", "state/status.md", "editorial/maintenance.yml", candidate.path]) assert.ok(paths.includes(path), `${path} in the commit`);
  assert.ok(paths.some((path) => path.startsWith("history/prose/002-dock/001-boats/")), "the previous text archived");
  assert.ok(paths.some((path) => path.startsWith("editorial/changes/")), "the ChangeSet's record");
  const boats = store.files.get("chapters/002-dock/001-boats.md");
  assert.match(boats, /^summary: Mira finds the harbour empty\.$/m, "the summary of the adopted text");
  assert.match(boats, /^mood: grey # the author's$/m);
  assert.match(boats, /^uid: sc-001aaaaaaaa$/m);
  const plot = store.files.get("plot.md");
  assert.match(plot, /## Chapter 002 The Dock/);
  assert.match(plot, /- Mira finds the harbour empty\./, "the new summary");
  assert.match(plot, /- The rope had been cut, not untied\./, "a scene whose summary describes the previous text is read from its new text");
  assert.doesNotMatch(plot, /A loose rope/, "never from the text that was replaced");
  assert.match(plot, /The sluice; how: Mira finds the key\.; by: character:orrin/);
  const status = engine.parseMarkdown(store.files.get("state/status.md")).frontmatter;
  assert.equal(status.dirty, true);
  assert.equal(status.last_story_state_sync_at, "2026-11-30T00:00:00.000Z", "the last sync is kept");
  assert.deepEqual(status.changed_paths, ["chapters/002-dock/001-boats.md", "chapters/002-dock/002-rope.md"]);
  const pending = engine.pendingWritingMaintenance(store.files.get("editorial/maintenance.yml"));
  assert.deepEqual(pending.map((item) => [item.kind, item.path ?? item.chapter ?? ""]), [["summary", "chapters/002-dock/002-rope.md"], ["chapter-resume", "002-dock"], ["total-resume", ""], ["story-state", ""]]);
  assert.deepEqual(result.pending, pending);
  assert.deepEqual(snapshotOf(store, "drafts/"), drafts, "the working draft is never touched");
  const record = [...store.files.keys()].find((path) => path.startsWith("editorial/changes/"));
  const changeset = engine.requireChangeSet(store.files.get(record));
  const undone = await engine.undoChangeSet(store, changeset, { now: new Date(NOW.getTime() + 120_000), by: "author" });
  assert.equal(undone.status, "undone", JSON.stringify(undone));
  assert.match(store.files.get("chapters/002-dock/001-boats.md"), /The boats were gone\./, "undone as one");
  // A refresh done is resolved, never forgotten while it is not.
  const resolved = engine.resolveWritingMaintenance(await store.read("editorial/maintenance.yml"), [{ kind: "total-resume" }]);
  assert.equal(engine.pendingWritingMaintenance(resolved.content).some((item) => item.kind === "total-resume"), false);
});

test("a commit that fails leaves nothing half done: no final, no plot, no record (A29)", async () => {
  const store = book();
  const candidate = await propose(store);
  const before = store.toObject();
  store.beforeCommit = (changes) => {
    if (changes.some((change) => change.path === "chapters/002-dock/002-rope.md")) throw new Error("the disk failed on the second scene");
  };
  await assert.rejects(engine.promoteWritingProposal(ports(store), { candidateId: candidate.id, by: "author" }), /the disk failed on the second scene/);
  assert.deepEqual(store.toObject(), before, "nothing of the chapter changed");
  store.beforeCommit = undefined;
  // A scene that cannot be written (its frontmatter cannot be read) refuses the whole chapter before anything is written.
  store.write("chapters/002-dock/002-rope.md", scene("002-rope", 2, "Rope", "A rope hung loose.", "summary: [unclosed\n"));
  const refused = await engine.promoteWritingProposal(ports(store), { candidateId: candidate.id, by: "author", reviewed: { "chapters/002-dock/002-rope.md": (await store.read("chapters/002-dock/002-rope.md")).hash } });
  assert.equal(refused.status, "refused");
  assert.equal(refused.refusal.kind, "invalid");
  assert.equal(store.files.get("chapters/002-dock/001-boats.md"), before["chapters/002-dock/001-boats.md"]);
});

test("a final changed since, or a proposal changed since it was seen, is refused until compared again (A30); a frozen chapter needs the author's approval", async () => {
  const store = book();
  const candidate = await propose(store);
  const seen = engine.proseCandidateHash(candidate);
  store.write("chapters/002-dock/002-rope.md", scene("002-rope", 2, "Rope", "A rope hung loose, wet.", "summary: A loose rope.\n"));
  const stale = await engine.promoteWritingProposal(ports(store), { candidateId: candidate.id, by: "author", expectedHash: seen });
  assert.deepEqual([stale.status, stale.refusal.kind, stale.refusal.paths], ["refused", "stale", ["chapters/002-dock/002-rope.md"]]);
  const scenePath = engine.proseCandidateScenePath(candidate.id, "001-boats");
  const original = store.files.get(scenePath);
  store.write(scenePath, original.replace("Every boat had left before dawn.", "Every boat burned."));
  const reviewed = { "chapters/002-dock/002-rope.md": (await store.read("chapters/002-dock/002-rope.md")).hash };
  const changed = await engine.promoteWritingProposal(ports(store), { candidateId: candidate.id, by: "author", expectedHash: seen, reviewed });
  assert.deepEqual([changed.status, changed.refusal.kind], ["refused", "changed"]);
  store.write(scenePath, original);
  await store.commit(engine.freezeChapterChanges(await engine.loadBookSnapshot(store), "002-dock", "author", NOW.toISOString()), "freeze");
  const frozen = await engine.promoteWritingProposal(ports(store), { candidateId: candidate.id, by: "author", expectedHash: seen, reviewed });
  assert.deepEqual([frozen.status, frozen.refusal.kind], ["refused", "frozen"]);
  const approved = await engine.promoteWritingProposal(ports(store), { candidateId: candidate.id, by: "author", expectedHash: seen, reviewed, approvals: ["frozen"] });
  assert.equal(approved.status, "applied", JSON.stringify(approved.refusal ?? {}));
});

test("one scene at a time: the rest of the proposal stays to choose, and a file changed between the check and the commit is a conflict with nothing written", async () => {
  const store = book();
  const candidate = await propose(store);
  const one = await engine.promoteWritingProposal(ports(store), { candidateId: candidate.id, scenes: ["001-boats"], by: "author" });
  assert.equal(one.status, "partially_applied");
  assert.equal(one.promotion.needsChapterRecheck, true);
  assert.match(store.files.get("chapters/002-dock/002-rope.md"), /A rope hung loose\./);
  const before = store.toObject();
  store.beforeCommit = () => store.write("chapters/002-dock/002-rope.md", scene("002-rope", 2, "Rope", "Edited meanwhile.", ""));
  const conflict = await engine.promoteWritingProposal(ports(store), { candidateId: candidate.id, by: "author" });
  store.beforeCommit = undefined;
  assert.deepEqual([conflict.status, conflict.refusal.kind], ["refused", "conflict"]);
  assert.equal(store.files.get("plot.md"), before["plot.md"], "nothing of the commit was written");
});
