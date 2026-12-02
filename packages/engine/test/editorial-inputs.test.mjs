import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { serializeChapterAnnotations } from "../dist/annotations/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// Real feedback and the author's notes feed a run (§18, A68): each with its source, quoted exactly, given to the writer and the Director and never
// to a simulated reader; a passage the author protects («keep») is never lost by a version: such a version is refused and asked again.

const NOW = new Date("2026-12-01T10:00:00.000Z");
const SCENE = "Mira stood at the gate. The bell rang twice in the fog. Nobody answered.";

function book() {
  const notes = serializeChapterAnnotations({ version: 1, chapter: "001-one", invalid: [], extra: {}, entries: [
    { id: "a-1", chapter: "001-one", paragraph: "001-a", quote: "The bell rang twice in the fog.", prefix: "", suffix: "", offset: 22, tag: "keep", comment: "My favourite line.", status: "open", createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(), createdOnDevice: "d1" },
    { id: "a-2", chapter: "001-one", paragraph: "001-a", quote: "Nobody answered.", prefix: "", suffix: "", offset: 54, tag: "expand", comment: "Who could have answered?", status: "open", createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(), createdOnDevice: "d1" },
    { id: "a-3", chapter: "001-one", paragraph: "001-a", quote: "Mira stood at the gate.", prefix: "", suffix: "", offset: 0, tag: "rewrite", comment: "Handled already.", status: "handled", createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(), createdOnDevice: "d1" },
  ] });
  return new MemoryBookStore({
    ...seedBookFiles({ chapters: 2 }),
    "chapters/001-one/chapter.md": "---\ntype: chapter\nid: chapter:001-one\nnumber: 1\ntitle: One\n---\n\n# One\n",
    "chapters/001-one/001-a.md": `---\ntype: paragraph\nid: paragraph:001-one:001-a\nchapter: chapter:001-one\nnumber: 1\ntitle: A\n---\n\n${SCENE}\n`,
    "annotations/chapters/001-one.yml": notes,
  });
}

const request = (inputs) => ({ preset: "chapter-writing", mode: "rewrite", scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1" }, rounds: { count: 1, mode: "exact" }, participants: { provocateurs: [], sentinels: [], readers: ["standard-general"], auditors: [], weaver: false }, inputs });

test("the inputs of a request are checked: a protected passage needs its quote, a feedback needs its text", async () => {
  const store = book();
  const bad = await engine.createEditorialRun({ store, now: () => NOW }, request({ feedback: [{ text: "", source: "real-reader" }, { text: "Keep it", protect: true }] }), { createdBy: "author" });
  assert.ok(bad.problems.some((problem) => /has no text/.test(problem)));
  assert.ok(bad.problems.some((problem) => /protects a passage but quotes none/.test(problem)));
});

test("the author's open notes and a real reader's feedback reach the writer and the Director with their source, never a simulated reader (A68)", async () => {
  const store = book();
  const ai = createFakeAutopilotAi({ editorialVersion: (req) => {
    const key = /=== SCENE (\d+) \[([^\]]+)\]/.exec(req.user)?.[2] ?? "001-a";
    return { unchanged: false, rationale: "Expanded the silence.", version: { scenes: [{ key, number: 1, title: "A", mode: "rewrite", text: "Mira waited at the gate. The bell rang twice in the fog. Only the gulls answered, and then the tide." }] } };
  } });
  const created = await engine.createEditorialRun({ store, now: () => NOW }, request({ annotations: true, feedback: [{ id: "fb-anna", source: "real-reader", name: "Anna", text: "I lost track of who rings the bell.", quote: "The bell rang twice in the fog." }] }), { createdBy: "author" });
  assert.deepEqual(created.problems, []);
  const state = await engine.driveEditorialRun({ store, ai: (req) => ai.complete(req), now: () => NOW }, created.state.config.runId);
  assert.notEqual(state.status, "failed", state.stop?.message);
  const writer = ai.calls.find((req) => req.label === "editorial:chapter-writing:materialize");
  const director = ai.calls.find((req) => req.label === "editorial:director:decide");
  for (const call of [writer, director]) {
    assert.match(call.user, /HUMAN INPUT/);
    assert.match(call.user, /real reader Anna.*I lost track of who rings the bell\./s);
    assert.match(call.user, /author's note, expand\] on «Nobody answered\.».*Who could have answered\?/s);
    assert.doesNotMatch(call.user, /Handled already/, "a handled note is not an open one");
    assert.match(call.user, /PROTECTED PASSAGES[\s\S]*The bell rang twice in the fog\./);
  }
  const reader = ai.calls.find((req) => req.label.startsWith("editorial:reader"));
  assert.ok(reader);
  assert.doesNotMatch(reader.system + reader.user, /HUMAN INPUT|Anna|Who could have answered/);
  assert.deepEqual(state.config.inputs.feedback[0], { id: "fb-anna", source: "real-reader", name: "Anna", text: "I lost track of who rings the bell.", quote: "The bell rang twice in the fog." }, "kept exactly as given");
});

test("a version that loses a protected passage is refused and asked again; one that keeps it is the run's (A68)", async () => {
  const store = book();
  let attempt = 0;
  const ai = createFakeAutopilotAi({ editorialVersion: (req) => {
    attempt += 1;
    const key = /=== SCENE (\d+) \[([^\]]+)\]/.exec(req.user)?.[2] ?? "001-a";
    const text = attempt === 1 ? "Mira waited at the gate. A bell rang somewhere. Only the gulls answered." : "Mira waited at the gate. The bell rang twice in the fog. Only the gulls answered.";
    return { unchanged: false, rationale: "A sharper scene.", version: { scenes: [{ key, number: 1, title: "A", mode: "rewrite", text }] } };
  } });
  const created = await engine.createEditorialRun({ store, now: () => NOW }, { ...request({ annotations: true }), limits: { maxRetries: 1 } }, { createdBy: "author" });
  const state = await engine.driveEditorialRun({ store, ai: (req) => ai.complete(req), now: () => NOW }, created.state.config.runId);
  const writes = ai.calls.filter((req) => req.label === "editorial:chapter-writing:materialize");
  assert.equal(writes.length, 2, "the first version was refused and asked again");
  assert.match(writes[1].user, /loses passages the author protects.*The bell rang twice in the fog\./s);
  const candidate = engine.readCandidateFile(store.files.get(state.candidates.find((entry) => entry.id === "cand-r1").path), "cand");
  assert.match(engine.renderPayload(candidate.payload, { forReaders: true }), /The bell rang twice in the fog\./);
  assert.deepEqual(engine.lostProtectedPassages(["The bell rang twice in the fog."], SCENE, "A different scene."), ["The bell rang twice in the fog."]);
  assert.deepEqual(engine.lostProtectedPassages(["Not in the text before."], SCENE, "A different scene."), [], "a passage that was not there is not lost");
});
