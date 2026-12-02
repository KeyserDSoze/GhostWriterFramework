import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// The saga a volume belongs to is told to the agents of its editorial runs: the saga's Constitution and shared canon with where each fact
// lives, within the host's permissions; the readers of a first reading are never told the saga's plan; a book without a saga gets nothing.

const NOW = new Date("2026-12-01T10:00:00.000Z");
const SG = "sg-aaaaaaaaaaaa";
const B1 = "bk-111111111111";

function sagaStore() {
  let manifest = engine.newSagaManifest({ title: "The Glass Cycle", language: "en", uid: SG });
  manifest = engine.addBookToSaga(manifest, { ref: `book:${B1}`, title: "The Harbor", publicationOrder: 1 }, NOW).manifest;
  return new MemoryBookStore({
    "saga.md": engine.serializeSagaManifest(manifest),
    "characters/orrin.md": "---\ntype: character\nid: character:orrin\nname: Orrin Hale\nsummary: The keeper of the wall.\n---\n",
    "bible/vision.md": "---\ntype: bible\nid: bible:vision\nmessages_primary:\n  - id: v-001\n    text: Every volume ends where it began.\n    status: locked\n    by: author\n---\n",
  });
}

function bookStore(member = true) {
  const files = seedBookFiles({ chapters: 2 });
  if (member) files["book.md"] = files["book.md"].replace("canon: draft\n", `canon: draft\nuid: ${B1}\nsaga: saga:${SG}\n`);
  return new MemoryBookStore(files);
}

test("an agent of a member book is told the saga's Constitution and shared canon; a reader is not; a book without a saga gets nothing", async () => {
  const book = bookStore();
  const saga = sagaStore();
  const asked = [];
  const provider = engine.sagaContextProvider({ sagaStore: async (ref) => (asked.push(ref), saga), allowedBooks: () => new Set([B1]), bookStore: book });
  const snapshot = await engine.loadBookSnapshot(book);
  const director = await provider({ state: {}, snapshot, role: "director" });
  assert.deepEqual(asked, [`saga:${SG}`]);
  assert.match(director, /Every volume ends where it began\./);
  assert.match(director, /Orrin Hale/);
  assert.equal(await provider({ state: {}, snapshot, role: "reader" }), "");
  assert.equal(await provider({ state: {}, snapshot, role: "reader-ideas" }), "");

  const alone = bookStore(false);
  const lonely = engine.sagaContextProvider({ sagaStore: async () => assert.fail("a book without a saga asks for none"), allowedBooks: () => new Set(), bookStore: alone });
  assert.equal(await lonely({ state: {}, snapshot: await engine.loadBookSnapshot(alone), role: "director" }), "");
  const closed = engine.sagaContextProvider({ sagaStore: async () => null, allowedBooks: () => new Set([B1]), bookStore: book });
  assert.equal(await closed({ state: {}, snapshot, role: "director" }), "", "a saga the host cannot open is never guessed");
});

test("a run of a member book carries the saga block in the prompts of its agents (A04)", async () => {
  const book = bookStore();
  const saga = sagaStore();
  const ai = createFakeAutopilotAi();
  const providers = { saga: engine.sagaContextProvider({ sagaStore: async () => saga, allowedBooks: () => new Set([B1]), bookStore: book }) };
  const created = await engine.createEditorialRun({ store: book, now: () => NOW }, { preset: "synopsis", scope: { kind: "book", ref: "book:self", label: "The Synopsis" }, rounds: { count: 1, mode: "exact" }, participants: { provocateurs: ["devils-advocate"], sentinels: [], readers: [], auditors: [], weaver: false } }, { createdBy: "author" });
  await engine.driveEditorialRun({ store: book, ai: (request) => ai.complete(request), now: () => NOW, providers }, created.state.config.runId);
  const voice = ai.calls.find((request) => request.label === "editorial:provocateur:devils-advocate");
  assert.match(voice.system + voice.user, /Every volume ends where it began\./);
  assert.equal(engine.bookSagaRef(book.files.get("book.md")), `saga:${SG}`);
  assert.equal(engine.bookSagaRef("---\ntype: book\n---\n"), null);
});

test("the narrative network's obligations of a chapter reach its ghostwriter, never a reader of a first reading (A49, A50)", async () => {
  const files = seedBookFiles({ chapters: 2 });
  const store = new MemoryBookStore({
    ...files,
    "chapters/001-one/chapter.md": "---\ntype: chapter\nid: chapter:001-one\nnumber: 1\ntitle: One\n---\n\n# One\n",
    "chapters/001-one/001-a.md": "---\ntype: paragraph\nid: paragraph:001-one:001-a\nchapter: chapter:001-one\nnumber: 1\ntitle: A\n---\n\nThe tide came in.\n",
    "bible/threads.md": "---\ntype: bible\nid: bible:threads\nschema_version: 2\nthreads:\n  - id: t-001\n    title: The broken lantern\n    status: open\n    points:\n      - id: p-lantern01\n        role: setup\n        target: chapter:1\n        instruction: The lantern cracks in the storm.\n      - id: p-lantern02\n        role: payoff\n        target: chapter:2\n        instruction: The cracked lantern is the signal.\n---\n",
  });
  const ai = createFakeAutopilotAi();
  const created = await engine.createEditorialRun({ store, now: () => NOW }, { preset: "chapter-writing", mode: "rewrite", scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1" }, rounds: { count: 1, mode: "exact" }, participants: { provocateurs: [], sentinels: [], readers: ["standard-general"], auditors: [], weaver: false } }, { createdBy: "author" });
  assert.deepEqual(created.problems, []);
  await engine.driveEditorialRun({ store, ai: (request) => ai.complete(request), now: () => NOW }, created.state.config.runId);
  const writer = ai.calls.find((request) => request.label === "editorial:chapter-writing:materialize");
  assert.ok(writer, ai.calls.map((request) => request.label).join(", "));
  assert.match(writer.system + writer.user, /WHAT THIS CHAPTER MUST PLANT/);
  assert.match(writer.system + writer.user, /The lantern cracks in the storm\./);
  const reader = ai.calls.find((request) => request.label.startsWith("editorial:reader"));
  if (reader) assert.doesNotMatch(reader.system + reader.user, /lantern cracks|NARRATIVE NETWORK/);
});
