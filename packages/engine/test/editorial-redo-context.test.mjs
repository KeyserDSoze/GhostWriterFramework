import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// «Redo the loop» runs a design loop again for one chapter, later, on the book as it is then: the loop reads the description of the book and the whole Synopsis (the neighbours of the
// chapter in full, the others in a line), the Bible's decisions and the instructions, and the entry as it is NOW, not as it was when the draft was made.

const NOW = new Date("2026-12-04T09:00:00.000Z");
const entry = (number, title, body) => engine.serializeOutlineChapter({ number, title, body, origin: "author" });

function book() {
  return new MemoryBookStore({
    ...seedBookFiles(),
    [engine.OUTLINE_BOOK_FILE]: engine.serializeOutlineBook({ body: "BOOK-DESCRIPTION a harbour town built on glass hides a lie.", origin: "author" }),
    ...Object.fromEntries([1, 2, 3, 4, 5].map((number) => [engine.outlineChapterPath(number), entry(number, `Title ${number}`, `BODY-${number} first line.\nSECOND-LINE-${number} more of it.`)])),
  });
}

const request = { preset: "chapter-design", scope: { kind: "chapter", ref: "chapter:3", label: "Chapter 3" }, rounds: { count: 1, mode: "exact" }, apply: "never", participants: { provocateurs: ["devils-advocate"], guardians: [], readers: [], researcher: false, readerIdeaReview: false } };

test("a design loop reads the description of the book and the whole Synopsis: the neighbours of the chapter in full, the others in a line", async () => {
  const store = book();
  const created = await engine.createEditorialRun({ store, now: () => NOW }, request, { createdBy: "author" });
  assert.deepEqual(created.problems, []);
  const material = await engine.loadEditorialMaterial(store, created.state);
  const text = material.scopeText;
  assert.match(text, /THE SYNOPSIS:/);
  assert.match(text, /BOOK-DESCRIPTION/);
  for (const number of [1, 2, 3, 4, 5]) assert.match(text, new RegExp(`Chapter ${number}: Title ${number}`), `chapter ${number} is in the context`);
  for (const number of [2, 3, 4]) assert.match(text, new RegExp(`SECOND-LINE-${number}`), `chapter ${number} is read in full`);
  for (const number of [1, 5]) {
    assert.match(text, new RegExp(`BODY-${number} first line`), `chapter ${number}: its first line`);
    assert.doesNotMatch(text, new RegExp(`SECOND-LINE-${number}`), `chapter ${number}: only a line of it`);
  }
});

test("a loop made again later reads the entry and the book as they are by then, and the prompt of its first step carries them", async () => {
  const store = book();
  await store.commit([{ path: engine.outlineChapterPath(4), content: entry(4, "Title 4", "NEW-BODY-4 the keeper confesses.\nSECOND-LINE-4 after the storm."), expectedHash: (await store.read(engine.outlineChapterPath(4))).hash }], "the author changed chapter 4");
  const ai = createFakeAutopilotAi();
  const created = await engine.createEditorialRun({ store, now: () => NOW }, request, { createdBy: "author" });
  await engine.driveEditorialRun({ store, ai: (call) => ai.complete(call), now: () => NOW }, created.state.config.runId);
  const materializer = ai.calls.find((call) => call.label.startsWith("editorial:chapter-design:materialize"));
  assert.ok(materializer, ai.calls.map((call) => call.label).join(", "));
  assert.match(materializer.user, /BOOK-DESCRIPTION/);
  assert.match(materializer.user, /NEW-BODY-4 the keeper confesses/, "the chapter next to it, as it is now");
  assert.doesNotMatch(materializer.user, /BODY-4 first line/, "not as it was");
  assert.match(materializer.user, /Chapter 5: Title 5/);
});
