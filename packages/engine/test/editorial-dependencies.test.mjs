import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// Dependencies between drafts (§9.6, A32): a run may go on from a draft of the Synopsis not adopted yet, as a hypothesis; what it makes depends on
// that choice. While the choice waits its drafts are not promotable silently; when the author rejects the draft upstream they are stale (to make
// again from the active entry); when she adopts it they are clear.

const NOW = new Date("2026-12-01T10:00:00.000Z");
const chapterFile = (slug, number) => `---\ntype: chapter\nid: chapter:${slug}\nnumber: ${number}\ntitle: Chapter ${number}\n---\n\n# Chapter ${number}\n`;
const sceneFile = (chapter, text) => `---\ntype: paragraph\nid: paragraph:${chapter}:001-a\nchapter: chapter:${chapter}\nnumber: 1\ntitle: A\n---\n\n${text}\n`;

function book() {
  return new MemoryBookStore({
    ...seedBookFiles({ chapters: 2 }),
    "chapters/001-one/chapter.md": chapterFile("001-one", 1),
    "chapters/001-one/001-a.md": sceneFile("001-one", "The author's scene."),
  });
}

async function drive(store, request, ai = createFakeAutopilotAi()) {
  const created = await engine.createEditorialRun({ store, now: () => NOW }, { rounds: { count: 1, mode: "exact" }, participants: { provocateurs: [], sentinels: [], readers: [], auditors: [], weaver: false }, ...request }, { createdBy: "author" });
  assert.deepEqual(created.problems, []);
  return { state: await engine.driveEditorialRun({ store, ai: (req) => ai.complete(req), now: () => NOW }, created.state.config.runId), ai };
}

async function designDraft(store) {
  await drive(store, { preset: "chapter-design", mode: "refine", scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1" } });
  const path = [...store.files.keys()].find((entry) => entry.startsWith("editorial/candidates/synopsis/"));
  return engine.readSynopsisCandidate(store.files.get(path), path).value;
}

test("a run that assumes a draft of the Synopsis works from it as a hypothesis, and its drafts wait for that choice (A32)", async () => {
  const store = book();
  const draft = await designDraft(store);
  const { state, ai } = await drive(store, { preset: "chapter-writing", mode: "rewrite", scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1" }, assumes: [draft.id] });
  const writer = ai.calls.find((request) => request.label === "editorial:chapter-writing:materialize");
  assert.match(writer.user, /HYPOTHESIS/);
  assert.match(writer.user, /Mira returns to the harbour and finds the ledger\./, "the draft's plan, not the active entry's");
  assert.deepEqual(state.config.assumes, [draft.id]);
  const upstream = await engine.editorialUpstreamState(store, state);
  assert.equal(upstream.state, "pending");
  assert.equal((await engine.proseDraftUpstream(store, "001-one")).state, "pending", "the chapter's drafts wait for the choice upstream");
});

test("rejecting the draft upstream makes the dependent drafts stale; adopting it clears them (A32)", async () => {
  const store = book();
  const draft = await designDraft(store);
  const { state } = await drive(store, { preset: "chapter-writing", mode: "rewrite", scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1" }, assumes: [draft.id] });
  await store.commit(engine.keepCurrentChanges({ ...draft, hash: undefined }, "author", NOW, "Not this direction."), "keep current");
  const stale = await engine.editorialUpstreamState(store, state);
  assert.equal(stale.state, "stale");
  assert.match(stale.reason, /kept|rejected|scartat|mantenut/i);
  assert.equal((await engine.proseDraftUpstream(store, "001-one")).state, "stale");

  const other = book();
  const adopted = await designDraft(other);
  const second = await drive(other, { preset: "chapter-writing", mode: "rewrite", scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1" }, assumes: [adopted.id] });
  const snapshot = await engine.loadBookSnapshot(other);
  const outline = await engine.loadOutline(other, snapshot);
  const entry = outline.chapters.find((item) => item.number === 1);
  const designFiles = [...other.files.entries()].filter(([path]) => engine.isDesignFile(path)).map(([path, content]) => ({ path, content }));
  const used = await engine.useDraftChanges({ ...adopted, hash: undefined }, entry ?? null, { by: "author", now: NOW, language: "en", files: designFiles });
  await other.commit(used.changes, "use draft");
  assert.equal((await engine.editorialUpstreamState(other, second.state)).state, "clear");
});

test("a run whose policy would apply its result never does while the draft it assumes waits for the author", async () => {
  const store = book();
  const draft = await designDraft(store);
  const before = store.files.get("chapters/001-one/001-a.md");
  const { state } = await drive(store, { preset: "chapter-writing", mode: "rewrite", apply: "replace", scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1" }, assumes: [draft.id] });
  assert.notEqual(state.status, "applied");
  assert.equal(store.files.get("chapters/001-one/001-a.md"), before);
  assert.ok(state.open.some((line) => line.includes(draft.id)), state.open.join("; "));
});

test("an assumption that is not a draft of the Synopsis is refused at the start", async () => {
  const store = book();
  const created = await engine.createEditorialRun({ store, now: () => NOW }, { preset: "chapter-writing", mode: "rewrite", scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1" }, assumes: ["../../etc/passwd"] }, { createdBy: "author" });
  assert.ok(created.problems.some((problem) => /assumes/.test(problem)));
});
