import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";

// «Clean up the drafts of the Synopsis»: a plan of deletions the caller commits once the author confirmed it. The decided and out-of-date drafts always go; the
// versions a use replaced and the drafts still to choose only when asked; the records of the comparisons, merges and regenerations go with the drafts only when
// every draft they refer to goes; what is still referred to stays; nothing else of the book is touched.

const NOW = new Date("2026-12-06T10:00:00.000Z");
const at = (minutes) => new Date(NOW.getTime() + minutes * 60_000);
const DIR = "editorial/candidates/synopsis";

function book() {
  return new MemoryBookStore({
    ...seedBookFiles(),
    "outline/book.md": engine.serializeOutlineBook({ title: "Glass", body: "A harbour built on glass." }),
    ...Object.fromEntries([1, 2, 3, 4].map((number) => [engine.outlineChapterPath(number), engine.serializeOutlineChapter({ number, title: `Night ${number}`, body: `Mira walks the sea wall, night ${number}.` })])),
  });
}

async function entry(store, number) {
  const path = engine.outlineChapterPath(number);
  const file = await store.read(path);
  return (await engine.readOutlineChapter(path, number, file.content, file.hash)).entry;
}

/** A draft of chapter `number` written as a host writes it, then given the status asked (`stale`: made on an entry that is not the one there now). */
async function draft(store, number, { origin = "editorial", status = "proposed", stale = false, when = 0, body, title, extra } = {}) {
  const active = await entry(store, number);
  const change = engine.writeSynopsisCandidate({
    target: { kind: "entry", number },
    op: "update",
    active: stale ? { hash: "f".repeat(64), contentDigest: "an older entry" } : { hash: active.hash, contentDigest: active.contentDigest },
    origin,
    now: at(when),
    title: title ?? `Night ${number}, again`,
    body: body ?? `DRAFT ${number}.${when}: Mira crosses the harbour.`,
    ...(extra ? { extra } : {}),
  });
  await store.commit([{ ...change, content: change.content.replace(/^status: proposed$/m, `status: ${status}`) }], "a draft");
  return change.path.slice(DIR.length + 1, -".md".length);
}

const ports = (store) => ({ store, now: () => NOW, language: "en" });

test("by default only the decided and out-of-date drafts go; the replaced versions and the drafts to choose only when asked; `available` counts each kind whatever the options", async () => {
  const store = book();
  // A draft used by the author through the real choice: the entry, the ChangeSet, its archive, the journal of the Synopsis and the version kept are written with it.
  const applied = await draft(store, 1, { when: 1 });
  assert.equal((await engine.chooseSynopsisDraft(ports(store), { candidateId: applied, action: "use" })).status, "applied");
  const previous = engine.listSynopsisCandidates([...store.files].map(([path, content]) => ({ path, content }))).candidates.find((candidate) => candidate.origin === "previous").id;
  const kept = await draft(store, 2, { when: 2, status: "kept_current" });
  const stale = await draft(store, 3, { when: 3, stale: true });
  const waiting = await draft(store, 3, { when: 4 });
  const identical = await draft(store, 4, { when: 5, title: "Night 4", body: "Mira walks the sea wall, night 4." });
  const superseded = await draft(store, 4, { when: 6, status: "superseded" });
  const discarded = await draft(store, 4, { when: 7, status: "discarded" });
  const adopted = await draft(store, 2, { when: 8, status: "adopted" });

  const plan = await engine.planSynopsisDraftCleanup(store, { language: "en", now: NOW });
  assert.deepEqual([...plan.decided].sort(), [applied, kept, stale, identical, superseded, discarded, adopted].sort());
  assert.deepEqual(plan.previous, []);
  assert.deepEqual(plan.pending, []);
  assert.deepEqual(plan.available, { decided: 7, previous: 1, pending: 1 });

  const withPrevious = await engine.planSynopsisDraftCleanup(store, { language: "en", now: NOW, previous: true });
  assert.deepEqual(withPrevious.previous, [previous]);
  assert.deepEqual(withPrevious.pending, []);
  const everything = await engine.planSynopsisDraftCleanup(store, { language: "en", now: NOW, previous: true, pending: true });
  assert.deepEqual(everything.pending, [waiting]);
  assert.deepEqual(everything.available, plan.available, "the counts do not depend on the options");

  // Every change deletes a draft as it was read, and nothing else: the outline, the journal, the ChangeSets and the history keep every file.
  const before = new Map(store.files);
  for (const change of everything.changes) {
    assert.equal(change.content, null);
    assert.ok(change.path.startsWith(`${DIR}/`), change.path);
    assert.equal(change.expectedHash, (await store.read(change.path)).hash);
  }
  assert.equal(everything.changes.length, 9);
  await store.commit(everything.changes, "clean up");
  assert.deepEqual([...store.files.keys()].filter((path) => path.startsWith(`${DIR}/`)), []);
  for (const [path, content] of before) if (!path.startsWith(`${DIR}/`)) assert.equal(store.files.get(path), content, `${path} is untouched`);
  assert.ok([...before.keys()].some((path) => path === "outline/changes.yml"), "the journal of the Synopsis was there to be kept");
  assert.ok([...before.keys()].some((path) => path.startsWith("editorial/changes/")), "the ChangeSet was there to be kept");
  assert.ok([...before.keys()].some((path) => path.startsWith("history/")), "the history was there to be kept");
  assert.match(store.files.get("outline/chapters/001.md"), /DRAFT 1\.1/, "the entry the draft wrote stays");
});

// ─── The records of the operations on the drafts ────────────────────────────

const design = (number) => ({ level: "design", target: "entry", number });
const candidate = (id) => ({ kind: "candidate", id });
const usage = { calls: 0, inputTokens: 0, outputTokens: 0 };

function comparison(id, unit, a, b, { level = "design" } = {}) {
  return [`editorial/comparisons/${id}.json`, `${JSON.stringify({ type: "version-comparison", id, schema: 1, level, unit, a: { ref: a, label: "A", fingerprint: "a" }, b: { ref: b, label: "B", fingerprint: "b" }, judge: "director", rubric: [], readers: [], judgements: [], locks: { a: [], b: [] }, summary: { preferred: { a: 0, b: 0, tie: 0 }, averages: { a: {}, b: {} }, overall: { a: null, b: null }, blocked: [], bestValid: null }, status: "done", by: "author", usage, created_at: NOW.toISOString(), updated_at: NOW.toISOString() }, null, 2)}\n`];
}

function merge(id, unit, a, b, { status = "completed", result, updated = NOW } = {}) {
  return [`editorial/merges/${id}.json`, `${JSON.stringify({ type: "version-merge", id, schema: 1, level: "design", unit, a: { ref: a, label: "A", fingerprint: "a" }, b: { ref: b, label: "B", fingerprint: "b" }, base: {}, prompt: "", mode: "creative", brainstormer: true, apply: "never", by: "author", language: "en", digests: { director: "", ghostwriter: "", instructions: "" }, status, steps: [], attempt: 1, plan: [], ...(result ? { result: { candidate: result, path: `${DIR}/${result}.md`, valid: true } } : {}), problems: [], usage, created_at: NOW.toISOString(), updated_at: updated.toISOString() }, null, 2)}\n`];
}

function regeneration(id, unit, previous, { status = "failed", result } = {}) {
  return [`editorial/regenerations/${id}.json`, `${JSON.stringify({ type: "version-regeneration", id, schema: 1, level: "design", unit, previous: { ref: previous, label: "previous", fingerprint: "p" }, base: {}, prompt: "Again.", by: "author", language: "en", digests: {}, status, plan: [], parts: [], note: "", steps: [], problems: [], ...(result ? { result: { candidate: result, path: `${DIR}/${result}.md` } } : {}), usage, created_at: NOW.toISOString(), updated_at: NOW.toISOString() }, null, 2)}\n`];
}

test("a record goes only when every draft it refers to goes; what a draft that stays refers to stays; a record of another level, of an editorial run, unreadable or of an operation that may still run stays", async () => {
  const store = book();
  const applied = await draft(store, 1, { when: 1, status: "applied" });
  const waiting = await draft(store, 2, { when: 2 });
  const older = await draft(store, 4, { when: 3, status: "superseded" });
  const letGo = await draft(store, 4, { when: 4, status: "discarded" });
  const MERGE = "merge-0123456789abcdef0123";
  const merged = await draft(store, 4, { when: 5, origin: "merge", extra: { version_op: { origin: "merge", operation: MERGE, parents: [{ ref: candidate(older), fingerprint: "a" }, { ref: candidate(letGo), fingerprint: "b" }], by: "author", at: NOW.toISOString() } } });
  const inFlight = await draft(store, 3, { when: 6, status: "applied" });
  const records = Object.fromEntries([
    comparison("cmp-onlyapplied000001", design(1), { kind: "current" }, candidate(applied)),
    comparison("cmp-waiting0000000001", design(2), { kind: "current" }, candidate(waiting)),
    comparison("cmp-script00000000001", { level: "scripting", chapter: "001-night" }, { kind: "current" }, candidate(applied), { level: "scripting" }),
    comparison("cmp-run00000000000001", design(1), { kind: "run", run: "run-abcdef123456", candidate: "c-1" }, candidate(applied)),
    merge(MERGE, design(4), candidate(older), candidate(letGo), { result: merged }),
    merge("merge-live000000000000001", design(3), { kind: "current" }, candidate(inFlight), { status: "materializing", updated: NOW }),
    regeneration("regen-failed0000000001", design(1), candidate(applied)),
    ["editorial/comparisons/cmp-broken0000000001.json", "{ not json"],
  ]);
  for (const [path, content] of Object.entries(records)) store.write(path, content);

  const plan = await engine.planSynopsisDraftCleanup(store, { language: "en", now: NOW });
  const deleted = (result) => result.changes.map((change) => change.path).filter((path) => !path.startsWith(`${DIR}/`)).sort();
  assert.deepEqual(plan.decided, [applied], "the parents of the merged draft that waits, and the draft of an operation that may still run, stay");
  assert.deepEqual(plan.available, { decided: 4, previous: 0, pending: 2 });
  assert.deepEqual(deleted(plan), ["editorial/comparisons/cmp-onlyapplied000001.json", "editorial/regenerations/regen-failed0000000001.json"]);

  const all = await engine.planSynopsisDraftCleanup(store, { language: "en", now: NOW, pending: true });
  assert.deepEqual([...all.decided].sort(), [applied, older, letGo].sort(), "once the merged draft goes, what it was made from goes too");
  assert.deepEqual([...all.pending].sort(), [waiting, merged].sort());
  assert.deepEqual(deleted(all), [`editorial/comparisons/cmp-onlyapplied000001.json`, "editorial/comparisons/cmp-waiting0000000001.json", `editorial/merges/${MERGE}.json`, "editorial/regenerations/regen-failed0000000001.json"].sort());
  for (const kept of ["cmp-script00000000001", "cmp-run00000000000001", "cmp-broken0000000001"]) assert.ok(!deleted(all).includes(`editorial/comparisons/${kept}.json`), kept);
  assert.ok(!deleted(all).includes("editorial/merges/merge-live000000000000001.json"), "an operation saved moments ago may still be running elsewhere");
  assert.ok(!all.decided.includes(inFlight));

  // Once the operation has been idle long enough, it is a record like the others.
  const later = await engine.planSynopsisDraftCleanup(store, { language: "en", now: new Date(NOW.getTime() + 10 * 60_000), pending: true });
  assert.ok(later.decided.includes(inFlight));
  assert.ok(deleted(later).includes("editorial/merges/merge-live000000000000001.json"));
  await store.commit(later.changes, "clean up");
  assert.ok(store.files.has("editorial/comparisons/cmp-broken0000000001.json"));
});
