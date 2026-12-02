import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// Mandate 2 §4 (P2 of the coverage review): a Brainstormer profile that cannot be read as it is written — `brainstormer.md` with YAML that does not
// parse, a value it does not understand, or a selected `brainstormers/<slug>.md` that is missing — is not what the author wrote. An editorial run that
// would call the Brainstormer is REFUSED when it is created, with a problem that names the file, as a run that would read unreadable instructions is:
// it never goes ahead with the default Brainstormer in place of the author's. A run that does not call the Brainstormer is not concerned.

const NOW = new Date("2026-12-02T10:00:00.000Z");

function bookFiles(extra = {}) {
  return {
    ...seedBookFiles({ chapters: 2 }),
    "chapters/001-one/chapter.md": "---\ntype: chapter\nid: chapter:001-one\nnumber: 1\ntitle: One\n---\n\n# One\n",
    "chapters/001-one/001-a.md": "---\ntype: paragraph\nid: paragraph:001-one:001-a\nchapter: chapter:001-one\nnumber: 1\ntitle: A\n---\n\nMira came back to the harbour. The tide came in.\n",
    ...extra,
  };
}

const chapterRun = (preset, extra = {}) => ({
  preset,
  mode: "refine",
  scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1" },
  rounds: { count: 1, mode: "exact" },
  participants: { provocateurs: [], guardians: [], readers: [], auditors: [], ...(extra.participants ?? {}) },
});

async function create(store, request) {
  return engine.createEditorialRun({ store, now: () => NOW }, request, { createdBy: "author" });
}

test("a brainstormer.md whose YAML cannot be read refuses the runs that would call the Brainstormer, naming the file; nothing is written", async () => {
  const store = new MemoryBookStore(bookFiles({ "brainstormer.md": "---\nname: [The harbour's own\nboldness: 3\n---\n\nKeep every promise.\n" }));
  for (const preset of ["chapter-design", "chapter-writing"]) {
    const created = await create(store, chapterRun(preset));
    assert.equal(created.state, undefined, `${preset}: no run is created`);
    assert.equal(created.problems.length, 1, `${preset}: ${created.problems.join(" | ")}`);
    assert.match(created.problems[0], /^the Brainstormer profile cannot be read as it is written: /, preset);
    assert.match(created.problems[0], /brainstormer\.md: the frontmatter is not valid YAML/, preset);
  }
  assert.deepEqual(store.commits, [], "nothing is written for a refused run");
});

test("a value the Brainstormer's file says that cannot be understood, and a selected profile that is missing, refuse the run too", async () => {
  const odd = new MemoryBookStore(bookFiles({ "brainstormer.md": "---\nname: Odd\nboldness: very\n---\n\nKeep every promise.\n" }));
  const refused = await create(odd, chapterRun("chapter-design"));
  assert.equal(refused.state, undefined);
  assert.match(refused.problems.join(" "), /boldness «very» is not a number/);

  const files = bookFiles();
  const book = engine.parseMarkdown(files["book.md"]);
  const missing = new MemoryBookStore({ ...files, "book.md": engine.renderMarkdown({ ...book.frontmatter, brainstormer_profile: "brainstormer:custom:gone" }, book.body) });
  const gone = await create(missing, chapterRun("chapter-design"));
  assert.equal(gone.state, undefined);
  assert.match(gone.problems.join(" "), /the selected Brainstormer profile «brainstormer:custom:gone» is missing/);
  assert.deepEqual(missing.commits, []);
});

test("a run that does not call the Brainstormer is not refused for its file; a readable profile is used as before", async () => {
  const broken = new MemoryBookStore(bookFiles({ "brainstormer.md": "---\nname: [broken\n---\n" }));
  // A writing run without the Brainstormer (`""`: left out) and a review of the book never call it.
  const writing = await create(broken, chapterRun("chapter-writing", { participants: { brainstormer: "" } }));
  assert.deepEqual(writing.problems, []);
  assert.ok(writing.state);
  const review = await create(broken, { preset: "book-review", scope: { kind: "book", ref: "book:self", label: "The book" }, participants: { provocateurs: [], guardians: [], readers: [], auditors: [] } });
  assert.deepEqual(review.problems, []);

  const fine = new MemoryBookStore(bookFiles({ "brainstormer.md": "---\ntype: brainstormer\nname: The harbour's own\nboldness: 3\n---\n\nKeep every promise.\n" }));
  const design = await create(fine, chapterRun("chapter-design"));
  assert.deepEqual(design.problems, []);
  assert.ok(design.state);
});

test("a profile broken after the run began: the Brainstormer's step fails with the reason and calls no model — never the default voice in its place", async () => {
  const store = new MemoryBookStore(bookFiles({ "brainstormer.md": "---\ntype: brainstormer\nname: The harbour's own\n---\n\nKeep every promise.\n" }));
  const created = await create(store, chapterRun("chapter-design"));
  assert.deepEqual(created.problems, []);
  await store.commit([{ path: "brainstormer.md", content: "---\nname: [broken\n---\n" }], "the author breaks the file");
  const ai = createFakeAutopilotAi();
  const state = await engine.driveEditorialRun({ store, ai: (request) => ai.complete(request), now: () => NOW }, created.state.config.runId);
  assert.equal(ai.calls.filter((call) => call.capability === engine.BRAINSTORMER_CAPABILITY).length, 0, "the Brainstormer is not asked with another profile");
  const step = state.steps.find((entry) => entry.key === "r1:materialize:brainstormer:brainstormer:main");
  assert.equal(step.status, "failed");
  assert.match(step.reason, /the Brainstormer profile cannot be read as it is written: brainstormer\.md: the frontmatter is not valid YAML/);
  assert.equal(state.status, "failed");
  assert.equal(state.stop.code, "materializer_failed");
});
