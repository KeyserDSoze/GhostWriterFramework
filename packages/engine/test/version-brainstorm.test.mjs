import test from "node:test";
import assert from "node:assert/strict";
import { createFakeAutopilotAi, MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";
import {
  adoptBrainstormVersion,
  brainstormAdoptions,
  brainstormCandidatePath,
  mergeVersions,
  readBrainstormCandidate,
  readVersionProvenance,
  regenerateVersion,
  setAsideBrainstormCandidate,
  VersionOperationError,
} from "../dist/editorial/versions/index.js";
import { IDEAS_JOURNAL_FILE, parseIdeasJournal } from "../dist/wildcards/journal.js";
import { ideaStatusOf } from "../dist/editorial/memory/record.js";
import { parseMarkdown } from "../dist/markdown/frontmatter.js";

// The alternatives of a Brainstorming run in the universal comparison (B28, mandate 2 §8): a run's version can be made again with a prompt and merged with
// another with a prompt — each time a proposal of its own beside the run (`editorial/candidates/brainstorm/`), with its parents, the run untouched —, and
// the author adopts the alternative she prefers as the Brainstorming level allows: its proposals become accepted ideas of the book's editorial memory
// (which every agent reads), never a change of the Synopsis or the prose. A proposal made here can be set aside, and stays readable.

const NOW = new Date("2026-12-02T10:00:00.000Z");
const RUN = "run-brainstorm001";
const DECISIONS = "---\ntype: bible\nid: bible:decisions\ntitle: Decisions\ndecisions: []\n---\n";
const unit = { level: "brainstorming", run: RUN };
const ONE = { kind: "run", run: RUN, candidate: "c-1" };
const TWO = { kind: "run", run: RUN, candidate: "c-2" };

const version = (id, round, title, change) => JSON.stringify({ type: "editorial-candidate", id, run: RUN, round, origin: "round", payload: { kind: "proposal", title, summary: `${title}: ${change}`, proposals: [{ target: "chapter 3", change, why: "Tension." }, { target: "the keeper", change: `${change} Twice.`, why: "Echo." }] } }, null, 2);

function book(extra = {}) {
  return new MemoryBookStore({
    ...seedBookFiles(),
    "bible/decisions.md": DECISIONS,
    [`editorial/runs/${RUN}/c-1.json`]: version("c-1", 1, "One", "The keeper lies."),
    [`editorial/runs/${RUN}/c-2.json`]: version("c-2", 2, "Two", "The tide speaks."),
    ...extra,
  });
}

const answers = {
  regenerated_version: { rationale: "Darker.", version: { title: "Two, darker", summary: "The tide speaks of a drowning.", proposals: [{ target: "chapter 4", change: "The tide brings back a body.", why: "Dread." }] } },
  merge_director_instructions: { verdict: "merge", summary: "The lie and the tide.", keep_from_a: ["the lie"], keep_from_b: ["the tide"], instructions: ["Let the tide reveal the lie."], constraints: [], conflicts: [], rationale: "Both." },
  merge_version: { rationale: "Both.", version: { title: "One and Two", summary: "The keeper lies, and the tide tells it.", proposals: [{ target: "chapter 3", change: "The tide reveals the keeper's lie.", why: "Both ideas at once." }] } },
  merge_validation: { valid: true, problems: [], repair: [], fix_parts: [], rationale: "It keeps both." },
};
const fake = () => createFakeAutopilotAi({ answer: (request) => answers[request.json?.name] });
const ports = (store, ai) => ({ store, ai: (request) => ai.complete(request), now: () => NOW, language: "en" });
const runFiles = (store) => Object.fromEntries([...store.files].filter(([path]) => path.startsWith(`editorial/runs/${RUN}/`)));

test("«Regenerate with a prompt» of a run's alternative: the Brainstormer makes a proposal of its own from it, with the prompt and its parent; the run is untouched", async () => {
  const store = book();
  const before = runFiles(store);
  const ai = fake();
  const result = await regenerateVersion(ports(store, ai), { unit, candidate: TWO, prompt: "Darker." });
  assert.equal(result.status, "completed");
  assert.deepEqual(ai.calls.map((call) => call.capability), ["brainstormer"]);
  assert.match(ai.calls[0].user, /The tide speaks\./, "it reads the alternative it makes again");
  const c = readBrainstormCandidate(store.files.get(result.candidate.path), result.candidate.path);
  assert.equal(c.origin, "regenerate");
  assert.equal(c.status, "proposed");
  assert.equal(c.run, RUN);
  assert.deepEqual(c.parents, [`${RUN}/c-2`]);
  assert.equal(c.payload.proposals[0].change, "The tide brings back a body.");
  assert.equal(readVersionProvenance(parseMarkdown(store.files.get(result.candidate.path)).frontmatter.version_op).prompt, "Darker.");
  assert.deepEqual(runFiles(store), before);
});

test("adopting an alternative makes its proposals accepted ideas of the book's memory, by the author, once; nothing else of the book changes", async () => {
  const store = book();
  const before = store.toObject();
  const adopted = await adoptBrainstormVersion({ store, now: () => NOW, language: "en" }, { unit, ref: ONE });
  assert.equal(adopted.changed, true);
  assert.equal(adopted.ideas.length, 2);
  const journal = parseIdeasJournal(store.files.get(IDEAS_JOURNAL_FILE));
  const entry = journal.entries.find((item) => item.id === adopted.entry);
  assert.ok(entry, "one entry of the memory for the adoption");
  assert.equal(entry.run, RUN);
  assert.equal(entry.by, "author");
  assert.deepEqual(entry.ideas.map((idea) => idea.idea), ["The keeper lies.", "The keeper lies. Twice."]);
  assert.deepEqual(entry.ideas.map((idea) => ideaStatusOf(idea)), ["accepted", "accepted"]);
  assert.deepEqual(entry.ideas[0].changes.chapters, [3], "the chapter the proposal names");
  assert.match(JSON.stringify(entry.ideas[0]), /One/, "the reason says which alternative");
  for (const [path, content] of Object.entries(before)) assert.equal(store.files.get(path), content, path);
  // Adopted again: nothing new.
  const commits = store.commits.length;
  const again = await adoptBrainstormVersion({ store, now: () => NOW, language: "en" }, { unit, ref: ONE });
  assert.equal(again.changed, false);
  assert.equal(again.entry, adopted.entry);
  assert.equal(store.commits.length, commits);
  // Where it is said: the alternative adopted, with its ideas.
  const adoptions = brainstormAdoptions(store.files.get(IDEAS_JOURNAL_FILE), RUN);
  assert.deepEqual(Object.keys(adoptions), [`run:${RUN}/c-1`]);
  assert.deepEqual(adoptions[`run:${RUN}/c-1`].ideas, adopted.ideas.map((idea) => idea.id));
});

test("a merged alternative set aside stays readable and can still be adopted, which it then says; a version of the run is never set aside", async () => {
  const store = book();
  const merged = await mergeVersions(ports(store, fake()), { unit, a: ONE, b: TWO, prompt: "The lie of One, the tide of Two." });
  assert.equal(merged.status, "completed");
  const C = merged.candidate.id;
  const path = brainstormCandidatePath(C);
  const proposals = readBrainstormCandidate(store.files.get(path), path).payload.proposals;
  const aside = await setAsideBrainstormCandidate({ store, now: () => NOW }, { unit, id: C });
  assert.equal(aside.changed, true);
  const discarded = readBrainstormCandidate(store.files.get(path), path);
  assert.equal(discarded.status, "discarded");
  assert.deepEqual(discarded.payload.proposals, proposals, "nothing of it is lost");
  assert.equal((await setAsideBrainstormCandidate({ store, now: () => NOW }, { unit, id: C })).changed, false);
  await assert.rejects(setAsideBrainstormCandidate({ store, now: () => NOW }, { unit, id: "c-1" }), (error) => error instanceof VersionOperationError);
  const adopted = await adoptBrainstormVersion({ store, now: () => NOW, language: "en" }, { unit, ref: { kind: "candidate", id: C } });
  assert.equal(adopted.candidate, C);
  assert.equal(readBrainstormCandidate(store.files.get(path), path).status, "adopted");
  assert.ok(brainstormAdoptions(store.files.get(IDEAS_JOURNAL_FILE), RUN)[`candidate:${C}`]);
});

test("an ideas journal that cannot be read is never written over: the adoption is refused and nothing is written", async () => {
  const store = book({ [IDEAS_JOURNAL_FILE]: "entries: [unclosed\n" });
  const before = store.toObject();
  await assert.rejects(adoptBrainstormVersion({ store, now: () => NOW, language: "en" }, { unit, ref: TWO }), /cannot be read|not valid YAML/);
  assert.deepEqual(store.toObject(), before);
});

test("a version of another run, or the current version, is not an alternative of this run", async () => {
  const store = book();
  await assert.rejects(adoptBrainstormVersion({ store, now: () => NOW }, { unit, ref: { kind: "current" } }), (error) => error instanceof VersionOperationError);
  await assert.rejects(adoptBrainstormVersion({ store, now: () => NOW }, { unit, ref: { kind: "run", run: "run-other0000001", candidate: "c-1" } }), (error) => error instanceof VersionOperationError);
  await assert.rejects(adoptBrainstormVersion({ store, now: () => NOW }, { unit: { level: "design", target: "book" }, ref: ONE }), (error) => error instanceof VersionOperationError);
});
