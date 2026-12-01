import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";

// The code written for version 1 of `bible/threads.md` (one setup, one payoff, open/paid/dropped: the Story Bible's editor, the Brainstorming tools,
// the MCP tools, the autopilot's context) keeps working on a file of version 2 through the view: it reads the mirrors, and an edit changes only
// what it shows — the other points, their evidence and every key it does not know stay.

const V1 = "---\ntype: bible\nid: bible:threads\ntitle: Setups and payoffs\nthreads:\n  - id: t-001\n    title: The broken lantern\n    setup:\n      chapter: 1\n      note: The lantern cracks.\n    payoff:\n      chapter: 7\n      note: The lantern is the signal.\n    status: open\n---\n\nNotes.\n";

function v2() {
  const migrated = engine.migrateThreadsFile(V1).content;
  const value = engine.requireNarrativeThreads(migrated);
  const thread = value.threads[0];
  thread.status = "active";
  thread.kind = "mystery";
  thread.extra = { mood: "dread" };
  thread.points.splice(1, 0, engine.newThreadPoint({ role: "clue", target: "chapter:4", instruction: "Soot on the glass.", evidence: { quote: "soot on the glass", ref: "chapter:4" } }));
  return engine.serializeNarrativeThreads(value, migrated);
}

test("a version 1 file is read and written exactly as before through the view", () => {
  assert.deepEqual(engine.readThreadsView(V1), engine.readBibleThreads(V1));
  const view = engine.requireThreadsView(V1);
  view.threads[0].status = "paid";
  assert.equal(engine.serializeThreadsView(view, V1), engine.serializeBibleThreads(view, V1));
  assert.doesNotMatch(engine.serializeThreadsView(view, V1), /schema_version/, "no silent upgrade");
});

test("a version 2 file is read through its mirrors, and the v1 reader of before refuses it instead of misreading it", () => {
  const file = v2();
  const view = engine.requireThreadsView(file);
  assert.deepEqual(view.threads, [{ id: "t-001", title: "The broken lantern", setup: { chapter: 1, note: "The lantern cracks." }, payoff: { chapter: 7, note: "The lantern is the signal." }, status: "open" }]);
  assert.throws(() => engine.requireBibleThreads(file), /status/, "an active thread is not a status of version 1: refused, never read as open");
});

test("an edit of the view changes only what it shows: the other points, the evidence, the kind and the unknown keys stay (A43)", () => {
  const file = v2();
  const view = engine.requireThreadsView(file);
  view.threads[0].title = "The cracked lantern";
  view.threads[0].payoff = { chapter: 8, note: "The lantern is the signal." };
  const written = engine.serializeThreadsView(view, file);
  const after = engine.requireNarrativeThreads(written).threads[0];
  assert.equal(after.title, "The cracked lantern");
  assert.equal(after.status, "active", "a status the view calls open stays as it was");
  assert.equal(after.kind, "mystery");
  assert.deepEqual(after.extra, { mood: "dread" });
  assert.equal(after.points.length, 3);
  const clue = after.points.find((point) => point.role === "clue");
  assert.equal(clue.evidence.quote, "soot on the glass");
  const payoff = after.points.find((point) => point.role === "payoff");
  assert.equal(payoff.target, "chapter:8");
  assert.equal(payoff.id, engine.legacyPointId("t-001", "payoff"), "the point keeps its stable id");
});

test("the view removing a setup abandons its point (kept), paid resolves, and a new thread of the view is made as the migration makes it", () => {
  const file = v2();
  const view = engine.requireThreadsView(file);
  delete view.threads[0].setup;
  view.threads[0].status = "paid";
  view.threads.push({ id: "t-002", title: "The second key", setup: { chapter: 2, note: "A key in the drawer." }, status: "open" });
  const after = engine.requireNarrativeThreads(engine.serializeThreadsView(view, file));
  const first = after.threads[0];
  assert.equal(first.status, "resolved");
  const setup = first.points.find((point) => point.id === engine.legacyPointId("t-001", "setup"));
  assert.equal(setup.designStatus, "abandoned");
  const second = after.threads.find((thread) => thread.id === "t-002");
  assert.deepEqual(second.points.map((point) => [point.id, point.role, point.target]), [[engine.legacyPointId("t-002", "setup"), "setup", "chapter:2"]]);
  assert.equal(engine.serializeThreadsView(engine.requireThreadsView(file), file), engine.serializeNarrativeThreads(engine.requireNarrativeThreads(file), file), "an unchanged view writes the file as it is");
});
