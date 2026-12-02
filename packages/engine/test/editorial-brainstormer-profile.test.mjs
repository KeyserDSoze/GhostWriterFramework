import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// The Brainstormer of the editorial runs (mandate 2 §4): the profile the author keeps for the book — the one book.md selects (`brainstormer_profile`),
// else brainstormer.md, else the default of the book's language — is the voice of every call the Brainstormer makes in a run, its ideas and its version.
// The design run that D9 removed had this assertion (planning-quality-contract: «Brainstormer: Structural Brainstormer» in the architect's system prompt;
// brainstormer.test: «writes… in the voice of the brainstormer»): this is its meaning on the editorial engine.

const NOW = new Date("2026-12-02T10:00:00.000Z");
const STRUCTURAL_ID = "brainstormer:custom:structural";
const STRUCTURAL = [
  "---",
  `id: ${STRUCTURAL_ID}`,
  "name: Structural Brainstormer",
  "persona: Thinks in acts and turns before it thinks in scenes.",
  "boldness: 8",
  "priorities:",
  "  - The structure first",
  "avoid:",
  "  - A dream that explains everything",
  "---",
  "",
  "Change the structure before the sentences.",
].join("\n");
const BOOK_OWN = "---\ntype: brainstormer\nname: The harbour's own Brainstormer\nboldness: 3\n---\n\nKeep every promise of chapter one.";

function withSelection(files, frontmatter) {
  const document = engine.parseMarkdown(files["book.md"]);
  return { ...files, "book.md": engine.renderMarkdown({ ...document.frontmatter, ...frontmatter }, document.body) };
}

/** Chapter 1 written, so that a run can work on its prose as well as on its design. */
function bookFiles(extra = {}) {
  return {
    ...seedBookFiles({ chapters: 2 }),
    "chapters/001-one/chapter.md": "---\ntype: chapter\nid: chapter:001-one\nnumber: 1\ntitle: One\n---\n\n# One\n",
    "chapters/001-one/001-a.md": "---\ntype: paragraph\nid: paragraph:001-one:001-a\nchapter: chapter:001-one\nnumber: 1\ntitle: A\n---\n\nMira came back to the harbour. The tide came in.\n",
    ...extra,
  };
}

async function drive(store, preset) {
  const ai = createFakeAutopilotAi();
  const created = await engine.createEditorialRun({ store, now: () => NOW }, {
    preset,
    mode: "refine",
    scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1" },
    rounds: { count: 1, mode: "exact" },
    participants: { provocateurs: [], guardians: [], readers: [], auditors: [] },
  }, { createdBy: "author" });
  assert.deepEqual(created.problems, []);
  await engine.driveEditorialRun({ store, ai: (request) => ai.complete(request), now: () => NOW }, created.state.config.runId);
  return ai.calls.filter((call) => call.capability === engine.BRAINSTORMER_CAPABILITY);
}

/**
 * Every call the Brainstormer makes in two runs of chapter 1: the version of its design (a design run, where it is the materializer) and its proposals on
 * the prose (a writing run, where it reviews beside the Ghostwriter), driven to their end with the fake model.
 */
async function brainstormerCalls(store) {
  const calls = [...await drive(store, "chapter-design"), ...await drive(store, "chapter-writing")];
  const labels = calls.map((call) => call.label);
  assert.ok(labels.includes("editorial:chapter-design:materialize"), `the Brainstormer writes the version of the design: ${labels.join(", ")}`);
  assert.ok(labels.includes("editorial:brainstormer:review"), `the Brainstormer proposes on the prose: ${labels.join(", ")}`);
  return calls;
}

test("every call of the Brainstormer in an editorial run speaks with the profile the book selects: its name, persona, boldness, priorities, refusals and method (§4)", async () => {
  const store = new MemoryBookStore({
    ...withSelection(bookFiles(), { brainstormer_profile: STRUCTURAL_ID }),
    "brainstormers/structural.md": STRUCTURAL,
    "brainstormer.md": BOOK_OWN,
  });
  for (const call of await brainstormerCalls(store)) {
    assert.match(call.system, /Brainstormer: Structural Brainstormer\. Thinks in acts and turns before it thinks in scenes\./, call.label);
    assert.match(call.system, /Boldness: 8\/10/, call.label);
    assert.match(call.system, /Priorities, in order:\n- The structure first/, call.label);
    assert.match(call.system, /Never \(clichés and devices you refuse\):\n- A dream that explains everything/, call.label);
    assert.match(call.system, /Method:\nChange the structure before the sentences\./, call.label);
    assert.doesNotMatch(call.system, /The harbour's own Brainstormer|Keep every promise of chapter one/, `${call.label}: the profile the book did not select stays out`);
  }
});

test("without a selection the book's brainstormer.md is the voice of the run, and without the file the default Brainstormer of the book's language", async () => {
  const own = new MemoryBookStore(bookFiles({ "brainstormer.md": BOOK_OWN }));
  for (const call of await brainstormerCalls(own)) {
    assert.match(call.system, /Brainstormer: The harbour's own Brainstormer\./, call.label);
    assert.match(call.system, /Boldness: 3\/10/, call.label);
    assert.match(call.system, /Method:\nKeep every promise of chapter one\./, call.label);
  }
  const files = bookFiles();
  delete files["brainstormer.md"];
  const none = new MemoryBookStore(files);
  const fallback = engine.brainstormerPrompt(engine.defaultBrainstormer("en"));
  for (const call of await brainstormerCalls(none)) assert.ok(call.system.includes(fallback), `${call.label}: the default profile, whole`);
});
