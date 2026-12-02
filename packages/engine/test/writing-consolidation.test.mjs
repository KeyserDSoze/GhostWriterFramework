import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";

// Mandate §2, §7 (D15): the Writing environment has its own consolidation, per chapter and per scene, separate from the freeze and from the other
// environments: consolidating the prose writes only the ledger of the Writing (and its baselines), never a chapter, a draft or a Script; a change of the
// text after it (not of its summary) shows as «changed since»; the Script a scene was written from, or the Synopsis entry of its chapter, changing makes
// the consolidated prose possibly stale; reopening keeps the baseline.

const NOW = new Date("2026-12-02T10:00:00.000Z");
const later = (minutes) => new Date(NOW.getTime() + minutes * 60_000);
const scene = (slot, number, title, uid, body, extra = "") => `---\ntype: paragraph\nid: paragraph:001-the-bell:${slot}\nchapter: chapter:001-the-bell\nnumber: ${number}\ntitle: ${title}\nuid: ${uid}\n${extra}---\n\n${body}\n`;

function writtenBook() {
  const files = seedBookFiles({ chapters: 0 });
  return new MemoryBookStore({
    ...files,
    "outline/chapters/001.md": "---\ntype: outline-chapter\nid: outline-chapter:001\nnumber: 1\ntitle: The Bell\norigin: author\nuid: ch-bell00000001\n---\n\nThe bell rings at night; Mira finds the rope cut.\n",
    "chapters/001-the-bell/chapter.md": "---\ntype: chapter\nid: chapter:001-the-bell\nnumber: 1\ntitle: The Bell\nuid: ch-bell00000001\n---\n\n# The Bell\n",
    "chapters/001-the-bell/001-night.md": scene("001-night", 1, "Night", "sc-night0000001", "The bell rang twice."),
    "chapters/001-the-bell/002-rope.md": scene("002-rope", 2, "Rope", "sc-rope00000001", "The rope was cut clean."),
    "scripts/001-the-bell/001-night.md": "---\ntype: script\nscene_uid: sc-night0000001\n---\n\n[action] The bell rings.\n",
    "drafts/002-the-tide/001-low.md": "---\ntype: paragraph-draft\nnumber: 1\ntitle: Low\n---\n\nlow tide notes\n",
  });
}

const only = (store, prefix) => Object.fromEntries([...store.files.keys()].filter((path) => path.startsWith(prefix)).sort().map((path) => [path, store.files.get(path)]));

test("the units of the Writing: chapters by their uid with the Synopsis entry upstream, scenes by their uid with their Script upstream; a chapter not written is still to write", async () => {
  const store = writtenBook();
  const units = await engine.writingConsolidationUnits(store);
  const byRef = new Map(units.map((unit) => [unit.ref, unit]));
  const chapter = byRef.get("chapter:ch-bell00000001");
  assert.ok(chapter, [...byRef.keys()].join(", "));
  assert.equal(chapter.level, "writing");
  assert.equal(chapter.empty, false);
  assert.match(chapter.fingerprint, /^[0-9a-f]{64}$/);
  assert.equal(chapter.chapter, 1);
  assert.deepEqual(chapter.dependencies.map((dependency) => [dependency.level, dependency.ref]), [["design", "chapter:ch-bell00000001"]]);
  const night = byRef.get("scene:sc-night0000001");
  assert.equal(night.path, "chapters/001-the-bell/001-night.md");
  assert.deepEqual(night.dependencies.map((dependency) => [dependency.level, dependency.ref]), [["scripting", "scene:sc-night0000001"]]);
  assert.deepEqual(byRef.get("scene:sc-rope00000001").dependencies, [], "a scene without a Script depends on nothing in Scripting");
  const tide = units.find((unit) => unit.ref === "chapter:2");
  assert.ok(tide, "a chapter that exists only as drafts is a unit too");
  assert.equal(tide.empty, true, "nothing consolidated to approve yet: still to write");
  assert.equal(tide.fingerprint, null);
});

test("consolidating the prose writes only the Writing's ledger; a change of the text (not of its summary) shows, a Script changed upstream makes it possibly stale; reopening keeps the baseline", async () => {
  const store = writtenBook();
  const before = { chapters: only(store, "chapters/"), scripts: only(store, "scripts/"), drafts: only(store, "drafts/"), outline: only(store, "outline/") };
  const units = await engine.writingConsolidationUnits(store);
  const night = units.find((unit) => unit.ref === "scene:sc-night0000001");
  const done = await engine.consolidateWriting(store, { refs: ["scene:sc-night0000001", "chapter:ch-bell00000001"], expected: { "scene:sc-night0000001": night.fingerprint }, now: NOW });
  assert.deepEqual(done.outcomes.map((outcome) => [outcome.ref, outcome.outcome]), [["scene:sc-night0000001", "consolidated"], ["chapter:ch-bell00000001", "consolidated"]]);
  assert.deepEqual({ chapters: only(store, "chapters/"), scripts: only(store, "scripts/"), drafts: only(store, "drafts/"), outline: only(store, "outline/") }, before, "nothing of the book but the ledger changes");
  assert.ok(store.files.has("editorial/consolidation/writing.yml"));

  let states = new Map((await engine.writingUnitStates(store)).map((state) => [state.ref, state]));
  assert.equal(states.get("scene:sc-night0000001").phase, "consolidated");
  assert.equal(states.get("chapter:ch-bell00000001").phase, "consolidated");
  assert.equal(states.get("scene:sc-rope00000001").phase, "working", "written, not consolidated");
  assert.equal(states.get("chapter:2").phase, "todo");

  // Its summary refreshed (maintenance): the consolidated text is the same.
  await store.commit([{ path: "chapters/001-the-bell/001-night.md", content: scene("001-night", 1, "Night", "sc-night0000001", "The bell rang twice.", "summary: The bell rings twice.\n"), expectedHash: (await store.read("chapters/001-the-bell/001-night.md")).hash }], "summary");
  states = new Map((await engine.writingUnitStates(store)).map((state) => [state.ref, state]));
  assert.equal(states.get("scene:sc-night0000001").flags.modified, false, "a summary is not the text");
  // The Script it was written from changes: the prose may be stale, and stays consolidated.
  await store.commit([{ path: "scripts/001-the-bell/001-night.md", content: "---\ntype: script\nscene_uid: sc-night0000001\n---\n\n[action] The bell rings three times.\n", expectedHash: (await store.read("scripts/001-the-bell/001-night.md")).hash }], "script");
  states = new Map((await engine.writingUnitStates(store)).map((state) => [state.ref, state]));
  assert.equal(states.get("scene:sc-night0000001").phase, "consolidated");
  assert.deepEqual(states.get("scene:sc-night0000001").flags.stale.map((dependency) => [dependency.level, dependency.ref]), [["scripting", "scene:sc-night0000001"]]);
  // The text changes: changed since it was consolidated.
  await store.commit([{ path: "chapters/001-the-bell/001-night.md", content: scene("001-night", 1, "Night", "sc-night0000001", "The bell rang three times."), expectedHash: (await store.read("chapters/001-the-bell/001-night.md")).hash }], "edit");
  states = new Map((await engine.writingUnitStates(store)).map((state) => [state.ref, state]));
  assert.equal(states.get("scene:sc-night0000001").flags.modified, true);
  assert.equal(states.get("chapter:ch-bell00000001").flags.modified, true, "the chapter is its scenes");

  const reopened = await engine.reopenWriting(store, { refs: ["scene:sc-night0000001"], now: later(1) });
  assert.deepEqual(reopened.outcomes.map((outcome) => outcome.outcome), ["reopened"]);
  states = new Map((await engine.writingUnitStates(store)).map((state) => [state.ref, state]));
  assert.equal(states.get("scene:sc-night0000001").phase, "reopened");
  assert.equal(states.get("scene:sc-night0000001").flags.baseline, true, "the consolidated version stays as the baseline");
  assert.match(store.files.get(states.get("scene:sc-night0000001").record.baseline.path), /The bell rang twice\./);
});

test("a text that changed since the author looked at it is not consolidated; a proposal that waits is shown beside the state", async () => {
  const store = writtenBook();
  const stale = await engine.consolidateWriting(store, { refs: ["scene:sc-rope00000001"], expected: { "scene:sc-rope00000001": "0".repeat(64) }, now: NOW });
  assert.deepEqual(stale.outcomes.map((outcome) => [outcome.ref, outcome.outcome, outcome.reason]), [["scene:sc-rope00000001", "skipped", "changed"]]);
  assert.equal(stale.committed, false);
  assert.equal(store.files.has("editorial/consolidation/writing.yml"), false, "nothing written");

  const candidate = await engine.writeProseCandidate({ read: (path) => store.read(path), chapter: { slug: "001-the-bell", number: 1, title: "The Bell" }, scenes: [{ slug: "002-rope", number: 2, title: "Rope", body: "The rope had been cut." }], origin: "ghostwriter", now: NOW });
  await store.commit(candidate.changes, "proposal");
  let states = new Map((await engine.writingUnitStates(store)).map((state) => [state.ref, state]));
  assert.equal(states.get("scene:sc-rope00000001").phase, "decision", "a proposal waits for the author");
  assert.equal(states.get("scene:sc-rope00000001").flags.proposal, true);
  assert.equal(states.get("chapter:ch-bell00000001").flags.proposal, true);
  await engine.consolidateWriting(store, { refs: ["scene:sc-rope00000001"], now: later(1) });
  states = new Map((await engine.writingUnitStates(store)).map((state) => [state.ref, state]));
  assert.equal(states.get("scene:sc-rope00000001").phase, "consolidated", "the current text approved while the proposal waits");
  assert.equal(states.get("scene:sc-rope00000001").flags.proposal, true);
});
