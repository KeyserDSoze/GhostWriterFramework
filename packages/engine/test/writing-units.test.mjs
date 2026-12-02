import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";

// B23: the Writing environment lists every chapter and scene with its three objects — a scene or a chapter that exists only as the author's working draft is
// a unit too — and the proposals that wait for a choice, scene by scene.

const NOW = new Date("2026-12-02T12:00:00.000Z");

test("draft-only scenes and chapters are listed beside the written ones, each with its draft, final, Script and open proposals (B23)", async () => {
  const store = new MemoryBookStore({
    ...seedBookFiles(),
    "chapters/001-gate/chapter.md": "---\ntype: chapter\nid: chapter:001-gate\nnumber: 1\ntitle: The Gate\nuid: ch-gateaaaaaaa\n---\n\n# The Gate\n",
    "chapters/001-gate/001-a.md": "---\ntype: paragraph\nid: paragraph:001-gate:001-a\nchapter: chapter:001-gate\nnumber: 1\ntitle: Arrival\n---\n\nShe waits.\n",
    "drafts/001-gate/001-a.md": "---\ntype: paragraph-draft\nnumber: 1\ntitle: Arrival\n---\n\nnotes\n",
    "drafts/001-gate/002-new.md": "---\ntype: paragraph-draft\nnumber: 2\ntitle: The new scene\n---\n\nonly a draft\n",
    "scripts/001-gate/001-a.md": "---\ntype: script\n---\n\n[action] She waits.\n",
    "drafts/004-flood/chapter.md": "---\ntype: chapter-draft\nnumber: 4\ntitle: The Flood\n---\n\nIdeas.\n",
    "drafts/004-flood/001-water.md": "---\ntype: paragraph-draft\nnumber: 1\ntitle: Water\n---\n\nwater\n",
  });
  const written = await engine.writeProseCandidate({ read: (path) => store.read(path), chapter: { slug: "001-gate" }, scenes: [{ slug: "002-new", number: 2, title: "The new scene", body: "Polished." }], origin: "ghostwriter", now: NOW });
  await store.commit(written.changes, "proposal");
  const units = await engine.listWritingUnits(store);
  assert.deepEqual(units.map((unit) => [unit.slug, unit.number, unit.title, unit.draftOnly]), [["001-gate", 1, "The Gate", false], ["004-flood", 4, "The Flood", true]]);
  const gate = units[0];
  assert.deepEqual(gate.scenes.map((scene) => [scene.slot, scene.title, Boolean(scene.final), Boolean(scene.draft), Boolean(scene.script)]), [["001-a", "Arrival", true, true, true], ["002-new", "The new scene", false, true, false]]);
  assert.deepEqual(gate.scenes[1].proposals, [written.id]);
  assert.deepEqual(gate.proposals.map((proposal) => [proposal.id, proposal.state, proposal.target, proposal.scenes]), [[written.id, "pending", "final", ["002-new"]]]);
  assert.deepEqual(units[1].scenes.map((scene) => [scene.slot, scene.title, Boolean(scene.final), Boolean(scene.draft)]), [["001-water", "Water", false, true]]);
  // A proposal used is no longer open.
  await store.commit((await engine.promoteProseCandidate({ read: (path) => store.read(path), candidateId: written.id, now: NOW, by: "author" })).changes, "use");
  const after = await engine.listWritingUnits(store);
  assert.deepEqual(after[0].proposals, []);
  assert.equal(Boolean(after[0].scenes[1].final), true, "the scene has its first final");
});
