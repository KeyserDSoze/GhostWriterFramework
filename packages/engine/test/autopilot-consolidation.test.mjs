import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, TestingAutopilotSession, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// The autopilot and the three environments (mandate 2 §5.2, §9, §10; D15; B32, B33): a consolidated entry of the Synopsis is the author's approval —
// it binds the writing even when the autopilot wrote it, and no plan rewrites it — and the persistent instructions of a chapter reach every step that
// writes or plans it, at the level of its work (Design for the plan of its scenes, Writing for its prose).

const NOW = new Date("2026-12-02T10:00:00.000Z");
const FAST = { readers: false, readersOnPlan: false, specialists: false };
const DESIGN = { goal: "Mira finds the crack.", events: ["The dive"] };

function reply(json) {
  return { text: JSON.stringify(json), json, usage: { inputTokens: 100, outputTokens: 50, cachedInputTokens: 0 }, model: "fake-model", provider: "fake", cost: 0.001, currency: "USD" };
}

async function autopilotEntry(number, fields) {
  return engine.serializeOutlineChapter({ number, ...fields, origin: "autopilot", digest: await engine.outlineEntryDigest(fields), frontmatter: { uid: `ch-${String(number).repeat(12)}` } });
}

async function consolidate(store, numbers) {
  const outline = await engine.loadOutline(store, await engine.loadBookSnapshot(store));
  const result = await engine.consolidateUnits(store, { level: "design", units: engine.designUnits(outline).filter((unit) => numbers.includes(unit.chapter)), now: NOW });
  assert.equal(result.committed, true);
}

async function writingContext(store, number, kind) {
  const snapshot = await engine.loadBookSnapshot(store);
  const outline = engine.OutlineReader.of(store, snapshot);
  return engine.chapterWritingContext({ store, snapshot, outline, state: { concept: { done: true, generated: false, secrets: [] }, plan: null } }, number, kind);
}

test("D15: a consolidated entry binds the writing even when the autopilot wrote it; its own entries that are not consolidated stay proposals", async () => {
  const store = new MemoryBookStore({
    ...seedBookFiles(),
    [engine.outlineChapterPath(1)]: await autopilotEntry(1, { title: "The dive", body: "Mira dives.", design: DESIGN }),
    [engine.outlineChapterPath(2)]: await autopilotEntry(2, { title: "The shard", body: "Mira finds the shard.", design: DESIGN }),
  });
  await consolidate(store, [1]);
  const one = await writingContext(store, 1, "write");
  assert.match(one.sections[0], /^THE DESIGN OF CHAPTER 1 \(consolidated by the author: it binds the chapter; write what it plans\)/);
  const two = await writingContext(store, 2, "write");
  assert.match(two.sections[0], /^THE DESIGN OF CHAPTER 2 \(proposed by the autopilot, not the author's: follow it unless the story so far contradicts it\)/);
  // Changed after it was consolidated, the entry is no longer the version the author approved (a changed entry of the autopilot is the author's).
  const path = engine.outlineChapterPath(1);
  await store.commit([{ path, content: store.files.get(path).replace("Mira dives.", "Mira dives at night.") }], "edit");
  assert.match((await writingContext(store, 1, "write")).sections[0], /^THE DESIGN OF CHAPTER 1 \(the author's: it binds the chapter/);
});

test("D15: no plan of the autopilot rewrites a consolidated entry, even its own: it binds the plan as the author's entries do", async () => {
  const files = {
    ...seedBookFiles({ chapters: 3 }),
    [engine.outlineChapterPath(1)]: engine.serializeOutlineChapter({ number: 1, title: "The Arrival", body: "The author's chapter one. AUTHOR-1" }),
    [engine.outlineChapterPath(2)]: await autopilotEntry(2, { title: "Old two", body: "Written by an earlier plan. CONSOLIDATED-2" }),
    [engine.outlineChapterPath(3)]: await autopilotEntry(3, { title: "Old three", body: "Written by an earlier plan." }),
  };
  const store = new MemoryBookStore(files);
  await consolidate(store, [2]);
  const base = createFakeAutopilotAi();
  const ai = {
    calls: base.calls,
    async complete(request) {
      if (request.json?.name !== "chapter_plan") return base.complete(request);
      base.calls.push(request);
      return reply({ chapters: [1, 2, 3].map((number) => ({ number, title: `Plan ${number}`, summary: `The plan of chapter ${number}.`, goal: "Goal.", pov: [], keyEvents: [`Event ${number}`], reveals: [] })) });
    },
  };
  const session = new TestingAutopilotSession({ bookId: "book", store, ai, host: "server", hostLabel: "test", retryDelayMs: 0, now: () => NOW });
  await session.start({ brief: { idea: "x", targetChapters: 3, scenesPerChapter: 1 }, options: FAST, manualPlanning: true });
  await session.waitForIdle();
  const state = engine.parseAutopilotState(store.files.get("autopilot/state.json"));
  assert.equal(state.lastError, null, state.lastError?.message);
  const plan = ai.calls.find((entry) => entry.label === "autopilot:plan");
  assert.match(plan.user, /CONSOLIDATED-2/, "the consolidated entry binds the plan");
  assert.equal(store.files.get(engine.outlineChapterPath(2)), files[engine.outlineChapterPath(2)], "the consolidated entry is not rewritten");
  assert.equal((await engine.parseOutline([{ path: engine.outlineChapterPath(3), content: store.files.get(engine.outlineChapterPath(3)), hash: "h" }])).chapters[0].title, "Plan 3", "its own entry that is not consolidated follows the plan");
  assert.equal(state.plan.chapters[1].title, "Old two");
});

test("B32: the persistent instructions of a chapter reach the steps that write and plan it, at the level of the work; disabled ones and other chapters' do not", async () => {
  const store = new MemoryBookStore({
    ...seedBookFiles(),
    [engine.outlineChapterPath(1)]: engine.serializeOutlineChapter({ number: 1, title: "The dive", body: "Mira dives.", design: DESIGN, frontmatter: { uid: "ch-111111111111" } }),
    [engine.outlineChapterPath(2)]: engine.serializeOutlineChapter({ number: 2, title: "The shard", body: "Mira finds the shard.", design: DESIGN, frontmatter: { uid: "ch-222222222222" } }),
  });
  const save = (fields) => engine.saveInstruction(store, { now: NOW, ...fields });
  await save({ scope: "chapter", target: "chapter:ch-111111111111", text: "Mira never raises her voice in this chapter. CHAPTER-RULE" });
  await save({ scope: "prose", target: "chapter:1", text: "Present tense in the prose. PROSE-RULE" });
  await save({ scope: "book", text: "Every chapter ends on the sea. BOOK-RULE" });
  const disabled = await save({ scope: "chapter", target: "chapter:1", text: "An old wish. DISABLED-RULE" });
  await engine.setInstructionStatus(store, { id: disabled.instruction.id, status: "disabled", now: NOW });
  await save({ scope: "chapter", target: "chapter:ch-222222222222", text: "Only for chapter two. OTHER-RULE" });

  const text = (context) => context.sections.join("\n\n");
  const write = text(await writingContext(store, 1, "write"));
  assert.match(write, /PERSISTENT INSTRUCTIONS OF THE AUTHOR/);
  for (const mark of ["CHAPTER-RULE", "PROSE-RULE", "BOOK-RULE"]) assert.match(write, new RegExp(mark));
  for (const mark of ["DISABLED-RULE", "OTHER-RULE"]) assert.doesNotMatch(write, new RegExp(mark));
  const scenes = text(await writingContext(store, 1, "scenes"));
  assert.match(scenes, /CHAPTER-RULE/);
  assert.doesNotMatch(scenes, /PROSE-RULE/, "the plan of the scenes is Design: the instructions of the prose are not its");
  assert.match(text(await writingContext(store, 2, "review")), /OTHER-RULE/);
});

test("B32: the instructions travel with the steps of a real run: the prose of the chapter is written with them", async () => {
  const store = new MemoryBookStore({ ...seedBookFiles({ chapters: 1 }), "outline/book.md": engine.serializeOutlineBook({ body: "A harbor town built on glass hides a lie." }) });
  await engine.saveInstruction(store, { scope: "chapter", target: "chapter:1", text: "Keep the bell out of chapter one. BELL-RULE", now: NOW });
  const ai = createFakeAutopilotAi();
  const session = new TestingAutopilotSession({ bookId: "book", store, ai, host: "server", hostLabel: "test", retryDelayMs: 0, now: () => NOW });
  await session.start({ brief: { idea: "A harbor town built on glass hides a lie.", targetChapters: 1, scenesPerChapter: 1, wordsPerScene: 150 }, options: FAST });
  await session.waitForIdle();
  const writes = ai.calls.filter((call) => /^autopilot:write/.test(call.label ?? ""));
  assert.ok(writes.length > 0, ai.calls.map((call) => call.label).join(", "));
  assert.ok(writes.every((call) => /BELL-RULE/.test(`${call.system}\n${call.user}`)), "every call that writes the chapter reads its instruction");
});

test("B32: the level of an editorial preset for the instructions: Scripting for what makes Scripts", () => {
  assert.equal(engine.instructionLevelOfPreset("chapter-writing"), "writing");
  assert.equal(engine.instructionLevelOfPreset("chapter-design"), "design");
  assert.equal(engine.instructionLevelOfPreset({ id: "chapter-scripting", payload: "script" }), "scripting");
});
