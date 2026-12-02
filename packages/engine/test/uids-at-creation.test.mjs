import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// D16 (mandate 2): every creator gives a new chapter, scene and Synopsis entry its stable uid when it is created — the author's edits of the
// Synopsis (when the host asks for it), the autopilot's entries and chapters, the scenes it writes — and the chapter of an entry takes the entry's
// uid, so that Design, Scripting and Writing name the same chapter. What exists keeps its uid.

const NOW = new Date("2026-12-02T10:00:00.000Z");
const CHAPTER_UID = /^ch-[0-9a-z]{12}$/;
const SCENE_UID = /^sc-[0-9a-z]{12}$/;
const uidOf = (content) => engine.parseMarkdown(content).frontmatter.uid;

test("D16: a new entry of the Synopsis takes the uid the host gives it (the written chapter's, else a new one); the others keep theirs", async () => {
  const outline = await engine.parseOutline([
    { path: "outline/chapters/001.md", content: engine.serializeOutlineChapter({ number: 1, title: "One", frontmatter: { uid: "ch-aaaaaaaaaaaa" } }), hash: "h1" },
  ]);
  const uidFor = (number) => (number === 2 ? "ch-bbbbbbbbbbbb" : engine.newUid("chapter"));
  const appended = engine.outlineChanges({ outline, edit: { kind: "append", entry: { title: "Two" } }, uidFor });
  assert.deepEqual(appended.changes.map((change) => [change.path, uidOf(change.content)]), [["outline/chapters/002.md", "ch-bbbbbbbbbbbb"]]);
  const inserted = engine.outlineChanges({ outline, edit: { kind: "insert", at: 1, entry: { title: "Zero" } }, uidFor });
  const byPath = new Map(inserted.changes.map((change) => [change.path, change.content]));
  assert.match(String(uidOf(byPath.get("outline/chapters/001.md"))), CHAPTER_UID, "the new entry");
  assert.equal(uidOf(byPath.get("outline/chapters/002.md")), "ch-aaaaaaaaaaaa", "the entry that moved keeps its uid");
  assert.equal(uidOf(engine.outlineChanges({ outline, edit: { kind: "append", entry: { title: "Two" } } }).changes[0].content), undefined, "without the host's word nothing changes (the engine's own oracle stays deterministic)");

  const files = new Map([["outline/chapters/001.md", { content: engine.serializeOutlineChapter({ number: 1, title: "One" }), hash: "h1" }]]);
  const source = { index: engine.outlineIndex([...files].map(([path, { hash }]) => [path, hash])), paths: [...files.keys()], read: async (path) => (files.has(path) ? { path, ...files.get(path) } : null) };
  const composed = await engine.composeOutlineEdits(source, [{ kind: "append", entry: { title: "Two" } }, { kind: "update", number: 5, entry: { title: "Five" } }], { uidFor });
  const made = new Map(composed.changes.map((change) => [change.path, change.content]));
  assert.equal(uidOf(made.get("outline/chapters/002.md")), "ch-bbbbbbbbbbbb");
  assert.match(String(uidOf(made.get("outline/chapters/005.md"))), CHAPTER_UID, "an update that creates the entry creates its uid");
});

test("D16: the empty entries the autopilot adds have their uids", () => {
  const changes = engine.outlinePlaceholderChanges(1, 3);
  assert.equal(changes.length, 2);
  for (const change of changes) assert.match(String(uidOf(change.content)), CHAPTER_UID);
  assert.notEqual(uidOf(changes[0].content), uidOf(changes[1].content));
});

test("D16: the chapters and scenes the autopilot writes have uids, and a chapter takes the uid of its Synopsis entry", async () => {
  const files = seedBookFiles({ chapters: 1 });
  files["outline/chapters/001.md"] = files["outline/chapters/001.md"].replace("origin: author\n", "origin: author\nuid: ch-111111111111\n");
  const store = new MemoryBookStore(files);
  const session = new engine.AutopilotSession({ bookId: "book", store, ai: createFakeAutopilotAi(), host: "server", hostLabel: "test", retryDelayMs: 0, now: () => NOW });
  await session.start({ brief: { idea: "A harbour built on glass.", wordsPerScene: 150 }, options: { readers: false, readersOnPlan: false, specialists: false, review: { quality: { version: 1, chapter: { directorMinimum: 1 }, book: { directorMinimum: 1 } } } } });
  await session.waitForIdle();
  let state = engine.parseAutopilotState(store.files.get("autopilot/state.json"));
  for (const gate of Object.values(state.planning?.gates ?? {})) {
    await session.acknowledgePlanningGate({ gate: gate.kind, revision: gate.revision, contentDigest: gate.contentDigest });
  }
  await session.start();
  await session.waitForIdle();
  state = engine.parseAutopilotState(store.files.get("autopilot/state.json"));
  const chapterPath = [...store.files.keys()].find((path) => /^chapters\/001-[^/]+\/chapter\.md$/.test(path));
  assert.ok(chapterPath, `chapter 1 was written (${state.status}: ${state.message ?? state.lastError?.message ?? ""})`);
  assert.equal(uidOf(store.files.get(chapterPath)), "ch-111111111111", "one identity for the entry and the chapter");
  const scenes = [...store.files.keys()].filter((path) => path.startsWith(chapterPath.replace("chapter.md", "")) && !path.endsWith("chapter.md"));
  assert.ok(scenes.length > 0);
  for (const path of scenes) assert.match(String(uidOf(store.files.get(path))), SCENE_UID, path);
});
