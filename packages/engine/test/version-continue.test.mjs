import test from "node:test";
import assert from "node:assert/strict";
import { createFakeAutopilotAi, MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";
import {
  askReadersAboutVersions,
  continueVersionOperation,
  loadPendingVersionOperations,
  loadVersionMerge,
  mergeVersions,
  pendingVersionOperations,
  readVersionComparison,
  regenerateVersion,
  versionComparisonPath,
  versionMergePath,
  VERSION_OPERATION_IDLE_MS,
  VersionOperationError,
} from "../dist/editorial/versions/index.js";
import { writeSynopsisCandidate } from "../dist/editorial/versions/synopsis.js";
import { writeProseCandidate } from "../dist/editorial/versions/prose.js";
import { readOutlineChapter } from "../dist/book/outline.js";

// «Continue» (mandate 2 §8 and the resumption rules of §11): a merge, a regeneration or a reading by the readers that stopped half-way (a failure, a closed
// tab, a pause) is listed with what it saved, and goes on from its next step: what was saved — the Director's instructions, a scene, a reader's judgement —
// is never asked again. One saved moments ago may still be running elsewhere, so it is offered only once it has been idle; one whose versions changed since
// is not continued on the new ones: what it made is kept, marked stale.

const NOW = new Date("2026-12-02T10:00:00.000Z");
const LATER = new Date(NOW.getTime() + VERSION_OPERATION_IDLE_MS);
const ENTRY_PATH = "outline/chapters/003.md";
const ENTRY = "---\ntype: outline-chapter\nid: outline-chapter:003\nnumber: 3\ntitle: The Harbour\norigin: author\nuid: ch-a1b2c3d4e5f6\n---\n\nMira reaches the harbour at dawn and finds the boats gone.\n";
const DECISIONS = "---\ntype: bible\nid: bible:decisions\ntitle: Decisions\ndecisions: []\n---\n";
const B_BODY = "Mira reaches the harbour at night: the lamp is out and the tide is wrong.";
const PROMPT = "Keep the night of B and the missing boats of A.";
const unit = { level: "design", target: "entry", number: 3 };
const A = { kind: "current" };
const B = { kind: "candidate", id: "cand-bbbbbbbbbbbb" };

async function book() {
  const store = new MemoryBookStore({ ...seedBookFiles(), [ENTRY_PATH]: ENTRY, "bible/decisions.md": DECISIONS });
  const file = await store.read(ENTRY_PATH);
  const { entry } = await readOutlineChapter(file.path, 3, file.content, file.hash);
  const change = writeSynopsisCandidate({ id: B.id, target: { kind: "entry", number: 3 }, op: "update", active: { hash: entry.hash, contentDigest: entry.contentDigest }, origin: "editorial", run: "run-abcdef123456", now: NOW, title: "The Harbour at Night", body: B_BODY });
  await store.commit([change], "a draft");
  return { store, entry };
}

const answers = {
  merge_director_instructions: { verdict: "merge", summary: "Night and boats.", keep_from_a: ["the boats"], keep_from_b: ["the night"], instructions: ["Set it at night."], constraints: [], conflicts: [], rationale: "Both." },
  merge_version: { rationale: "As instructed.", version: { title: "The Harbour at Night", text: "Mira reaches the harbour at night and finds the boats gone.", design: { goal: "Reach it unseen." } } },
  merge_validation: { valid: true, problems: [], repair: [], fix_parts: [], rationale: "It follows." },
  version_reader_judgement: { preferred: "1", scores: [{ criterion: "interest", version_1: 8, version_2: 6 }], reasons: "The first pulls me in.", evidence: [] },
};
const fake = (options = {}) => createFakeAutopilotAi({ ...options, answer: (request) => answers[request.json?.name] });
const ports = (store, ai, extra = {}) => ({ store, ai: (request) => ai.complete(request), now: () => NOW, language: "en", ...extra });

/** A merge that stopped after the Director's instructions were saved (the provider failed on the Ghostwriter's call). */
async function stoppedMerge(store) {
  const result = await mergeVersions(ports(store, fake({ failOn: { call: 2, error: new Error("The provider is down.") } })), { unit, a: A, b: B, prompt: PROMPT });
  assert.equal(result.status, "failed");
  return result;
}

test("a merge that stopped is listed with what it saved, and «Continue» goes on from its next step: the Director's instructions are not asked again", async () => {
  const { store } = await book();
  const stopped = await stoppedMerge(store);
  const [pending, ...more] = await loadPendingVersionOperations(store, { now: NOW, unit });
  assert.equal(more.length, 0);
  assert.equal(pending.kind, "merge");
  assert.equal(pending.id, stopped.id);
  assert.equal(pending.status, "failed");
  assert.equal(pending.saved, 1, "the Director's instructions");
  assert.equal(pending.prompt, PROMPT);
  assert.deepEqual(pending.refs, [A, B]);
  assert.match(pending.error, /provider is down/);
  assert.equal(pending.resumable, true, "a failed operation is not running anywhere");
  // Listed where the versions are: B's own operations, and none of another unit or another version.
  assert.equal((await loadPendingVersionOperations(store, { now: NOW, ref: B })).length, 1);
  assert.equal((await loadPendingVersionOperations(store, { now: NOW, ref: { kind: "candidate", id: "cand-other000001" } })).length, 0);
  assert.equal((await loadPendingVersionOperations(store, { now: NOW, unit: { level: "design", target: "entry", number: 4 } })).length, 0);

  const ai = fake();
  const continued = await continueVersionOperation(ports(store, ai), { kind: "merge", id: stopped.id });
  assert.equal(continued.kind, "merge");
  assert.equal(continued.result.status, "completed");
  assert.deepEqual(ai.calls.map((call) => call.json?.name), ["merge_version", "merge_validation"], "only the steps it had not saved");
  assert.deepEqual(await loadPendingVersionOperations(store, { now: NOW }), [], "a finished operation is not pending");
});

test("an operation saved moments ago may still be running elsewhere: it is listed, but continued only once it has been idle", async () => {
  const { store } = await book();
  const stopped = await stoppedMerge(store);
  // As a closed tab leaves it: the record says the next step, with no error.
  const record = await loadVersionMerge(store, stopped.id);
  store.write(versionMergePath(stopped.id), `${JSON.stringify({ type: "version-merge", ...record, status: "materializing", error: undefined, updated_at: NOW.toISOString() }, null, 2)}\n`);
  const files = [...store.files].map(([path, content]) => ({ path, content }));
  const [now] = pendingVersionOperations(files, { now: NOW });
  assert.equal(now.status, "materializing");
  assert.equal(now.resumable, false, "saved just now: it may still be running");
  const [later] = pendingVersionOperations(files, { now: LATER });
  assert.equal(later.resumable, true);
  const ai = fake();
  await assert.rejects(continueVersionOperation(ports(store, ai), { kind: "merge", id: stopped.id }), (error) => error instanceof VersionOperationError && error.code === "busy");
  assert.equal(ai.calls.length, 0, "nothing is asked while it may be running");
  const continued = await continueVersionOperation(ports(store, ai, { now: () => LATER }), { kind: "merge", id: stopped.id });
  assert.equal(continued.result.status, "completed");
  assert.deepEqual(ai.calls.map((call) => call.json?.name), ["merge_version", "merge_validation"]);
});

/** A reading by three readers stopped after the first judgement (a pause: the tab stopped it). */
async function stoppedReading(store) {
  const controller = new AbortController();
  const ai = fake();
  const record = await askReadersAboutVersions(ports(store, ai, { signal: controller.signal, onReader: (event) => { if (event.status === "done") controller.abort(); } }), { unit, a: A, b: B });
  assert.equal(record.status, "running");
  assert.equal(record.judgements.length, 1);
  return record;
}

test("a reading by the readers that stopped goes on with the readers who have not judged yet: a judgement kept is never asked again", async () => {
  const { store } = await book();
  const stopped = await stoppedReading(store);
  const [pending] = await loadPendingVersionOperations(store, { now: LATER, unit, ref: B });
  assert.equal(pending.kind, "comparison");
  assert.equal(pending.id, stopped.id);
  assert.equal(pending.saved, 1);
  assert.deepEqual(pending.refs, [A, B]);
  assert.equal(pending.resumable, true);

  const ai = fake();
  const continued = await continueVersionOperation(ports(store, ai, { now: () => LATER }), { kind: "comparison", id: stopped.id });
  assert.equal(continued.kind, "comparison");
  assert.equal(continued.record.status, "done");
  assert.equal(continued.record.judgements.length, 3);
  assert.deepEqual(continued.record.judgements[0], stopped.judgements[0], "the first reader's judgement is kept as it was");
  assert.equal(ai.calls.length, 2, "only the two readers who had not judged");
  assert.ok(ai.calls.every((call) => !call.label.endsWith(stopped.judgements[0].reader)), "the first reader is not asked again");
  assert.deepEqual(readVersionComparison(store.files.get(versionComparisonPath(stopped.id))).readers, stopped.readers);
});

test("a reading whose versions changed since is not continued on the new ones: it is kept, marked stale, and no reader is asked", async () => {
  const { store, entry } = await book();
  const stopped = await stoppedReading(store);
  const change = writeSynopsisCandidate({ id: B.id, target: { kind: "entry", number: 3 }, op: "update", active: { hash: entry.hash, contentDigest: entry.contentDigest }, origin: "editorial", now: NOW, title: "The Harbour at Night", body: "Another night.", existing: { hash: (await store.read(`editorial/candidates/synopsis/${B.id}.md`)).hash } });
  await store.commit([change], "B changed");
  const ai = fake();
  const continued = await continueVersionOperation(ports(store, ai, { now: () => LATER }), { kind: "comparison", id: stopped.id });
  assert.equal(continued.record.status, "stale");
  assert.deepEqual(continued.record.stale, ["b"]);
  assert.equal(continued.record.judgements.length, 1, "what was judged is kept");
  assert.equal(ai.calls.length, 0);
  assert.deepEqual(await loadPendingVersionOperations(store, { now: LATER }), []);
});

const CHAPTER = "003-the-harbour";
async function proseBook() {
  const store = new MemoryBookStore({
    ...seedBookFiles(),
    "bible/decisions.md": DECISIONS,
    [`chapters/${CHAPTER}/chapter.md`]: "---\ntype: chapter\nid: chapter:003-the-harbour\nnumber: 3\ntitle: The Harbour\n---\n\n# The Harbour\n",
    [`chapters/${CHAPTER}/001-dawn.md`]: "---\ntype: paragraph\nid: paragraph:003-the-harbour:001-dawn\nchapter: chapter:003-the-harbour\nnumber: 1\ntitle: Dawn\n---\n\nDawn. Mira walked.\n",
    [`chapters/${CHAPTER}/002-tide.md`]: "---\ntype: paragraph\nid: paragraph:003-the-harbour:002-tide\nchapter: chapter:003-the-harbour\nnumber: 2\ntitle: Tide\n---\n\nThe tide fell.\n",
  });
  const write = await writeProseCandidate({ read: (path) => store.read(path), id: "cand-prose0000001", chapter: { slug: CHAPTER, number: 3, title: "The Harbour" }, scenes: [{ slug: "001-dawn", number: 1, title: "Dawn", body: "Night. Mira ran." }, { slug: "002-tide", number: 2, title: "Tide", body: "The tide rose." }], origin: "editorial", now: NOW });
  await store.commit(write.changes, "a proposal");
  return store;
}

test("a regeneration of the prose that stopped is listed with its prompt and the scenes it saved, and goes on from the next scene", async () => {
  const store = await proseBook();
  const answer = (request) => (request.json?.name === "regenerated_version" ? { rationale: "As asked.", version: { prose: `Again: ${/key (\d{3}-[a-z]+)/.exec(request.user)?.[1]}.`, summary: "s" } } : undefined);
  const previous = { kind: "candidate", id: "cand-prose0000001" };
  const stopped = await regenerateVersion(ports(store, createFakeAutopilotAi({ failOn: { call: 2, error: new Error("The provider is down.") }, answer })), { unit: { level: "writing", chapter: CHAPTER }, candidate: previous, prompt: "Slower." });
  assert.equal(stopped.status, "failed");
  const [pending] = await loadPendingVersionOperations(store, { now: NOW, unit: { level: "writing", chapter: CHAPTER }, ref: previous });
  assert.equal(pending.kind, "regeneration");
  assert.equal(pending.saved, 1, "the first scene");
  assert.equal(pending.prompt, "Slower.");
  assert.deepEqual(pending.refs, [previous]);
  const ai = createFakeAutopilotAi({ answer });
  const continued = await continueVersionOperation(ports(store, ai), { kind: "regeneration", id: stopped.id });
  assert.equal(continued.kind, "regeneration");
  assert.equal(continued.result.status, "completed");
  assert.equal(ai.calls.length, 1, "only the scene that was not written");
});

test("an operation that is not there cannot be continued, and a finished one is returned as it is", async () => {
  const { store } = await book();
  await assert.rejects(continueVersionOperation(ports(store, fake()), { kind: "merge", id: "merge-0000000000000000" }), (error) => error instanceof VersionOperationError && error.code === "not_found");
  await assert.rejects(continueVersionOperation(ports(store, fake()), { kind: "comparison", id: "cmp-0000000000000000" }), (error) => error instanceof VersionOperationError && error.code === "not_found");
  const done = await mergeVersions(ports(store, fake()), { unit, a: A, b: B, prompt: PROMPT });
  const ai = fake();
  const again = await continueVersionOperation(ports(store, ai), { kind: "merge", id: done.id });
  assert.equal(again.result.status, "completed");
  assert.equal(ai.calls.length, 0);
});
