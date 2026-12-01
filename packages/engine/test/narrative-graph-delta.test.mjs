import test from "node:test";
import assert from "node:assert/strict";
import * as graph from "../dist/graph/index.js";
import { MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";
import { parseMarkdown, renderMarkdown } from "../dist/markdown/frontmatter.js";

// A graph delta is a proposal (of an agent, of the Copilot, of the author's editor): it is validated against what the book has, and it is applied only by the
// caller, as changes that expect every file as it was read.

const md = (frontmatter, body = "") => renderMarkdown(frontmatter, body);
const NOW = new Date("2026-12-01T10:00:00.000Z");

const THREADS = md({
  type: "bible", id: "bible:threads", title: "Threads", schema_version: 2, file_extra: "f",
  threads: [{
    id: "t-001", title: "The keeper's watch", status: "active", thread_extra: "t",
    points: [
      { id: "p-aaaaaa01", role: "setup", target: "chapter:1", instruction: "Plant the watch.", point_extra: "p" },
      { id: "p-aaaaaa02", role: "clue", target: "chapter:2", instruction: "The watch is wet." },
      { id: "p-aaaaaa03", role: "payoff", target: "chapter:3", instruction: "The watch on the wreck." },
    ],
  }],
}, "Notes.");

async function setup() {
  const store = new MemoryBookStore({ ...seedBookFiles({ chapters: 3 }), "bible/threads.md": THREADS, "characters/marco.md": md({ type: "character", id: "character:marco", name: "Marco" }) });
  const sources = await graph.loadGraphSources(store);
  return { store, sources };
}

test("a valid delta is applied by the caller as one commit that expects every file as it was read", async () => {
  const { store, sources } = await setup();
  const added = graph.newThreadPoint({ role: "clue", target: "chapter:2", instruction: "A second clue." });
  const delta = {
    addThreads: [graph.newNarrativeThread({ title: "A new promise", kind: "promise" }, sources.threads.value.threads)],
    updateThreads: [{ id: "t-001", patch: { title: "The keeper's watch, again", priority: "essential", intentionalOpen: { reason: "Book one ends on it" } } }],
    addPoints: [{ thread: "t-001", point: added }],
    updatePoints: [{ id: "p-aaaaaa01", patch: { instruction: "Plant the watch, twice.", proseStatus: "implemented" } }],
    removePoints: ["p-aaaaaa02"],
    addArcs: [graph.newNarrativeArc({ title: "Marco's fall", subjectRefs: ["character:marco"] })],
    addLinks: [graph.newCausalLink({ cause: "chapter:1", effect: "chapter:2" })],
    addPropositions: [graph.newNarrativeProposition({ statement: "Marco owes the harbor", holders: [{ who: "character:marco", state: "knows" }] })],
  };
  assert.deepEqual(graph.validateGraphDelta(sources, delta), { valid: true, problems: [] });
  // Proposing or validating writes nothing.
  assert.equal(store.files.get("bible/threads.md"), THREADS);

  const threads = await store.read("bible/threads.md");
  const changes = graph.applyGraphDelta({ threads, arcs: null, causality: null, knowledge: null }, delta, NOW);
  assert.deepEqual(changes.map((change) => [change.path, change.expectedHash]), [
    ["bible/threads.md", threads.hash],
    ["bible/arcs.md", null],
    ["bible/causality.md", null],
    ["bible/knowledge.md", null],
  ]);
  assert.equal(store.files.get("bible/threads.md"), THREADS, "applying a delta only returns the changes");
  await store.commit(changes, "graph delta");

  const after = graph.readNarrativeThreads(store.files.get("bible/threads.md"));
  assert.deepEqual(after.problems, []);
  const [watch, promise] = after.value.threads;
  assert.equal(watch.title, "The keeper's watch, again");
  assert.equal(watch.priority, "essential");
  assert.deepEqual(watch.intentionalOpen, { reason: "Book one ends on it", by: "author", at: "2026-12-01" });
  assert.deepEqual(watch.points.map((point) => point.id), ["p-aaaaaa01", "p-aaaaaa03", added.id]);
  assert.equal(watch.points[0].instruction, "Plant the watch, twice.");
  assert.equal(watch.points[0].proseStatus, "implemented");
  assert.deepEqual(watch.points[0].extra, { point_extra: "p" });
  assert.deepEqual(watch.extra, { thread_extra: "t" });
  assert.equal(parseMarkdown(store.files.get("bible/threads.md")).frontmatter.file_extra, "f");
  assert.equal(parseMarkdown(store.files.get("bible/threads.md")).body, "Notes.");
  assert.equal(promise.id, "t-002");
  assert.equal(promise.kind, "promise");
  assert.equal(graph.readNarrativeArcs(store.files.get("bible/arcs.md")).value.arcs[0].title, "Marco's fall");
  assert.equal(graph.readNarrativeCausality(store.files.get("bible/causality.md")).value.links.length, 1);
  assert.equal(graph.readNarrativeKnowledge(store.files.get("bible/knowledge.md")).value.propositions[0].holders[0].who, "character:marco");

  // A delta applied to a file that changed since it was read is a conflict, never a silent overwrite.
  const stale = graph.applyGraphDelta({ threads }, { updateThreads: [{ id: "t-001", patch: { title: "Late" } }] }, NOW);
  await assert.rejects(store.commit(stale, "stale delta"), (error) => error.name === "BookConflictError");
});

test("a delta that names what does not exist, refers to nothing valid or repeats an id is refused with its reasons", async () => {
  const { sources } = await setup();
  const point = graph.newThreadPoint({ role: "clue", target: "chapter:2" });
  const result = graph.validateGraphDelta(sources, {
    addThreads: [{ ...sources.threads.value.threads[0] }],
    addPoints: [{ thread: "t-999", point }, { thread: "t-001", point: { ...point, id: "p-cccccc01", target: "nowhere" } }, { thread: "t-001", point: { ...point, id: "p-aaaaaa01" } }],
    updatePoints: [{ id: "p-nope000001", patch: { instruction: "x" } }],
    updateThreads: [{ id: "t-404", patch: { title: "x" } }],
    removePoints: ["p-nope000002"],
    addLinks: [graph.newCausalLink({ cause: "chapter", effect: "chapter:1" })],
    addPropositions: [graph.newNarrativeProposition({ statement: "x", holders: [{ who: "Marco", state: "knows" }] })],
  });
  assert.equal(result.valid, false);
  const text = result.problems.join(" | ");
  for (const expected of [/t-001.*already/, /t-999/, /nowhere/, /p-aaaaaa01.*already/, /p-nope000001/, /t-404/, /p-nope000002/, /cause/, /Marco/]) assert.match(text, expected);

  // Applying it refuses too, and says why; a file the delta needs must be given as it was read.
  const threads = { content: THREADS, hash: "h" };
  assert.throws(() => graph.applyGraphDelta({ threads }, { removePoints: ["p-nope000002"] }, NOW), (error) => error.name === "GraphDeltaError" && /p-nope000002/.test(error.message) && error.problems.length === 1);
  assert.throws(() => graph.applyGraphDelta({}, { updateThreads: [{ id: "t-001", patch: { title: "x" } }] }, NOW), /bible\/threads\.md/);
  assert.deepEqual(graph.applyGraphDelta({ threads }, {}, NOW), []);
});
