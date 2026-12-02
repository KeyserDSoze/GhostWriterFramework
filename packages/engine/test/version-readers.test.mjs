import test from "node:test";
import assert from "node:assert/strict";
import { createFakeAutopilotAi, MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";
import { askReadersAboutVersions, recordDirectorVersionChoice, loadVersionComparisons, versionComparisonPath, regenerateVersion, resumeVersionRegeneration, readVersionProvenance, summarizeVersionComparison, VersionOperationError } from "../dist/editorial/versions/index.js";
import { readSynopsisCandidate, synopsisCandidatePath, writeSynopsisCandidate } from "../dist/editorial/versions/synopsis.js";
import { loadProseCandidate, writeProseCandidate } from "../dist/editorial/versions/prose.js";
import { readOutlineChapter } from "../dist/book/outline.js";

// «Ask the readers» (A63) and «Regenerate with a prompt» (mandate 2 §8). The readers judge the two versions each on its own, BLIND (no label says which is
// the book's now, who or what wrote either), on the rubric of the level; nothing of the book changes and the judgements are kept, each as it arrives; a
// version that breaks a lock is never the best valid one, whatever its scores. A regeneration makes a new proposal from the same base with the author's
// prompt, keeps the previous one (superseded) and commits every reply as it arrives.

const NOW = new Date("2026-12-02T10:00:00.000Z");
const ENTRY_PATH = "outline/chapters/003.md";
const ENTRY = "---\ntype: outline-chapter\nid: outline-chapter:003\nnumber: 3\ntitle: The Harbour\norigin: author\nuid: ch-a1b2c3d4e5f6\n---\n\nMira reaches the harbour at dawn and finds the boats gone.\n";
const DECISIONS = "---\ntype: bible\nid: bible:decisions\ntitle: Decisions\ndecisions: []\n---\n";
const LOCKED = "---\ntype: bible\nid: bible:decisions\ntitle: Decisions\ndecisions:\n  - id: d-001\n    decision: Nobody says the word lighthouse before chapter 9.\n    reason: The reveal.\n    status: locked\n    avoid:\n      - lighthouse\n    date: 2026-11-20\n---\n";
const B_BODY = "Mira reaches the harbour at night: the lighthouse is dark and the tide is wrong.";

async function book(decisions = DECISIONS) {
  const store = new MemoryBookStore({ ...seedBookFiles(), [ENTRY_PATH]: ENTRY, "bible/decisions.md": decisions });
  const file = await store.read(ENTRY_PATH);
  const { entry } = await readOutlineChapter(file.path, 3, file.content, file.hash);
  const change = writeSynopsisCandidate({ id: "cand-bbbbbbbbbbbb", target: { kind: "entry", number: 3 }, op: "update", active: { hash: entry.hash, contentDigest: entry.contentDigest }, origin: "editorial", run: "run-abcdef123456", now: NOW, title: "The Harbour at Night", body: B_BODY, note: "Night raises the stakes." });
  await store.commit([change], "a draft");
  return { store, entry };
}

/** A reader who always prefers the version with the night (whichever label it has), with higher scores for it. */
function nightReaders() {
  return createFakeAutopilotAi({
    answer: (request) => {
      if (request.json?.name !== "version_reader_judgement") return undefined;
      const first = /VERSION 1:\n([\s\S]*?)\n\nVERSION 2:/.exec(request.user)?.[1] ?? "";
      const night = first.includes("at night") ? "1" : "2";
      const other = night === "1" ? "2" : "1";
      return {
        preferred: night,
        scores: ["interest", "stakes", "coherence", "clarity", "originality", "emotion"].map((criterion) => ({ criterion, version_1: night === "1" ? 9 : 5, version_2: night === "2" ? 9 : 5, why: "The night." })),
        reasons: "The night version pulls me in.",
        evidence: [{ version: night, quote: "the tide is wrong" }, { version: other, quote: "at dawn" }],
      };
    },
  });
}

const ports = (store, ai) => ({ store, ai: (request) => ai.complete(request), now: () => NOW, language: "en" });
const unit = { level: "design", target: "entry", number: 3 };
const A = { kind: "current" };
const B = { kind: "candidate", id: "cand-bbbbbbbbbbbb" };

test("A63: each reader judges on its own, blind — no label says which version is the book's or who made it —, on the level's rubric; nothing changes and the judgements are kept", async () => {
  const { store } = await book();
  const before = store.toObject();
  const ai = nightReaders();
  const record = await askReadersAboutVersions(ports(store, ai), { unit, a: A, b: B });
  // One call per reader, the three first enabled readers of the panel, each through the readers' task.
  assert.equal(ai.calls.length, 3);
  assert.deepEqual(ai.calls.map((call) => call.capability), ["reader-evaluation", "reader-evaluation", "reader-evaluation"]);
  assert.equal(new Set(ai.calls.map((call) => call.label)).size, 3);
  for (const call of ai.calls) {
    const shown = call.user;
    assert.match(shown, /VERSION 1:/);
    assert.match(shown, /VERSION 2:/);
    for (const word of ["the current version", "a proposal", "editorial", "cand-bbbbbbbbbbbb", "run-abcdef123456", "Night raises the stakes", "merge", "Ghostwriter", "written by"]) assert.equal(shown.includes(word), false, `the reader is not told «${word}»`);
    assert.match(shown, /- interest: /, "the rubric of the Design");
    assert.match(call.system, /not its prose|never its prose|judge what it promises/i);
  }
  // Unblinded: every reader preferred B, whichever label it had.
  assert.deepEqual(record.judgements.map((judgement) => judgement.preferred), ["b", "b", "b"]);
  assert.ok(new Set(record.judgements.map((judgement) => judgement.pairing.first)).size >= 1);
  assert.deepEqual(record.summary.preferred, { a: 0, b: 3, tie: 0 });
  assert.equal(record.summary.averages.b.interest, 9);
  assert.equal(record.summary.averages.a.interest, 5);
  assert.equal(record.summary.bestValid, "b");
  assert.equal(record.status, "done");
  // Nothing of the book changed: only the comparison was written, one commit a reader and the last.
  for (const path of Object.keys(before)) assert.equal(store.files.get(path), before[path], path);
  const path = versionComparisonPath(record.id);
  assert.ok(store.files.has(path));
  assert.equal(store.commits.filter((commit) => commit.paths.includes(path)).length, 4);
  const kept = await loadVersionComparisons(store, { unit, refs: [B, A] });
  assert.deepEqual(kept.map((entry) => entry.id), [record.id]);
});

test("A63: a lock is never compensated by a score — the version that breaks it is blocked and the other is the best valid one", async () => {
  const { store } = await book(LOCKED);
  const record = await askReadersAboutVersions(ports(store, nightReaders()), { unit, a: A, b: B, readers: ["standard-general"] });
  assert.equal(record.judgements.length, 1);
  assert.equal(record.summary.averages.b.interest, 9, "the readers liked B better");
  assert.match(record.locks.b.join(" "), /d-001/);
  assert.deepEqual(record.locks.a, []);
  assert.deepEqual(record.summary.blocked, ["b"]);
  assert.equal(record.summary.bestValid, "a");
});

test("a reader whose call fails is said, never invented; the others still judge (partial)", async () => {
  const { store } = await book();
  const readers = nightReaders();
  const ai = { calls: readers.calls, complete: async (request) => (request.label.endsWith("standard-emotional") ? Promise.reject(new Error("The provider is down.")) : readers.complete(request)) };
  const record = await askReadersAboutVersions(ports(store, ai), { unit, a: A, b: B });
  assert.equal(record.status, "partial");
  const failed = record.judgements.find((judgement) => judgement.error);
  assert.equal(failed.reader, "standard-emotional");
  assert.equal(failed.preferred, null);
  assert.deepEqual(record.summary.preferred, { a: 0, b: 2, tie: 0 });
});

test("summary: without scores the preferences decide, and a blocked version never wins", () => {
  const rubric = [{ key: "interest", label: "Interest", question: "?" }];
  const judgement = (preferred) => ({ reader: preferred, name: preferred, pairing: { seed: "s", first: "a" }, preferred, scores: [], reasons: "r", evidence: [], at: NOW.toISOString(), usage: { calls: 1, inputTokens: 0, outputTokens: 0 } });
  assert.equal(summarizeVersionComparison({ judgements: [judgement("a"), judgement("b"), judgement("b")], locks: { a: [], b: [] }, rubric }).bestValid, "b");
  assert.equal(summarizeVersionComparison({ judgements: [judgement("b"), judgement("b")], locks: { a: [], b: ["d-001"] }, rubric }).bestValid, "a");
  assert.equal(summarizeVersionComparison({ judgements: [judgement("a"), judgement("b")], locks: { a: [], b: [] }, rubric }).bestValid, null);
});

test("«Let the Director choose» is kept as a comparison of its own, nothing applied", async () => {
  const { store } = await book();
  const before = store.toObject();
  const record = await recordDirectorVersionChoice({ store, unit, a: A, b: B, choice: { choice: "draft", rationale: "The night version serves the book.", strengths: { current: ["calm"], draft: ["stakes"] }, weaknesses: { current: ["flat"], draft: [] }, risks: [], evidence: [{ version: "draft", quote: "the tide is wrong" }], applicable: true, blind: true }, pairing: { seed: "cand-bbbbbbbbbbbb", blind: true }, now: NOW, language: "en" });
  assert.equal(record.judge, "director");
  assert.equal(record.director.choice, "b");
  assert.deepEqual(record.director.strengths, { a: ["calm"], b: ["stakes"] });
  assert.equal(record.summary.bestValid, "b");
  for (const path of Object.keys(before)) assert.equal(store.files.get(path), before[path], path);
  assert.ok(store.files.has(versionComparisonPath(record.id)));
});

test("asking the readers about the same version twice is refused before any call", async () => {
  const { store } = await book();
  const ai = nightReaders();
  await assert.rejects(askReadersAboutVersions(ports(store, ai), { unit, a: B, b: B }), (error) => error instanceof VersionOperationError);
  assert.equal(ai.calls.length, 0);
});

// ─── Regenerate with a prompt ───────────────────────────────────────────────

test("«Regenerate with a prompt»: the Brainstormer makes the draft again from the same base with the author's prompt; the new one says its parent, the previous is kept, superseded", async () => {
  const { store, entry } = await book();
  const ai = createFakeAutopilotAi({ answer: (request) => (request.json?.name === "regenerated_version" ? { rationale: "Darker, as asked.", version: { title: "The Harbour, Black", text: "Mira reaches the black harbour at night and hears no bell.", design: { goal: "Reach it unseen.", events: ["She arrives."], ending: "Silence." } } } : undefined) });
  const result = await regenerateVersion(ports(store, ai), { unit, candidate: B, prompt: "Darker, and no lighthouse." });
  assert.equal(result.status, "completed");
  assert.equal(ai.calls.length, 1);
  const [call] = ai.calls;
  assert.equal(call.capability, "brainstormer");
  assert.match(call.user, /finds the boats gone/, "the base: the current entry");
  assert.match(call.user, /the lighthouse is dark/, "the proposal to make again");
  assert.match(call.user, /Darker, and no lighthouse\./);
  const fresh = readSynopsisCandidate(store.files.get(synopsisCandidatePath(result.candidate.id)), synopsisCandidatePath(result.candidate.id)).value;
  assert.equal(fresh.status, "proposed");
  assert.equal(fresh.base_hash, entry.hash);
  assert.equal(fresh.body, "Mira reaches the black harbour at night and hears no bell.");
  const provenance = readVersionProvenance(fresh.extra.version_op);
  assert.equal(provenance.origin, "regenerate");
  assert.equal(provenance.prompt, "Darker, and no lighthouse.");
  assert.equal(provenance.replaces, "cand-bbbbbbbbbbbb");
  assert.deepEqual(provenance.parents.map((parent) => parent.ref), [B]);
  const previous = readSynopsisCandidate(store.files.get(synopsisCandidatePath("cand-bbbbbbbbbbbb")), synopsisCandidatePath("cand-bbbbbbbbbbbb")).value;
  assert.equal(previous.status, "superseded");
  assert.equal(previous.body, B_BODY, "the previous proposal is kept");
  assert.equal(previous.extra.superseded_by, result.candidate.id);
  assert.equal(store.files.get(ENTRY_PATH), ENTRY, "the entry is untouched");
});

const CHAPTER = "003-the-harbour";

async function proseBook() {
  const store = new MemoryBookStore({
    ...seedBookFiles(),
    "bible/decisions.md": DECISIONS,
    [`chapters/${CHAPTER}/chapter.md`]: `---\ntype: chapter\nid: chapter:${CHAPTER}\nnumber: 3\ntitle: The Harbour\n---\n\n# The Harbour\n`,
    [`chapters/${CHAPTER}/001-dawn.md`]: `---\ntype: paragraph\nnumber: 1\ntitle: Dawn\n---\n\nMira walked to the harbour.\n`,
    [`chapters/${CHAPTER}/002-tide.md`]: `---\ntype: paragraph\nnumber: 2\ntitle: Tide\n---\n\nThe tide came in.\n`,
  });
  const write = await writeProseCandidate({ read: (path) => store.read(path), id: "cand-prose0000001", chapter: { slug: CHAPTER, number: 3, title: "The Harbour" }, scenes: [{ slug: "001-dawn", number: 1, title: "Dawn", body: "Night. Mira ran." }, { slug: "002-tide", number: 2, title: "Tide", body: "The tide rose." }], origin: "editorial", now: NOW });
  await store.commit(write.changes, "a proposal");
  return store;
}

test("«Regenerate with a prompt» of the prose: the Ghostwriter scene by scene, each reply committed as it arrives; a stop goes on from the next scene", async () => {
  const store = await proseBook();
  const answer = (request) => (request.json?.name === "regenerated_version" ? { rationale: "As asked.", version: { prose: `Again: ${/key (\d{3}-[a-z]+)/.exec(request.user)?.[1]}.`, summary: "s" } } : undefined);
  const failing = createFakeAutopilotAi({ failOn: { call: 2, error: new Error("The provider is down.") }, answer });
  const first = await regenerateVersion(ports(store, failing), { unit: { level: "writing", chapter: CHAPTER }, candidate: { kind: "candidate", id: "cand-prose0000001" }, prompt: "Slower." });
  assert.equal(first.status, "failed");
  assert.equal(first.record.parts.length, 1, "the first scene was saved");
  assert.equal(failing.calls[0].capability, "ghostwriter");
  const ai = createFakeAutopilotAi({ answer });
  const resumed = await resumeVersionRegeneration(ports(store, ai), first.id);
  assert.equal(resumed.status, "completed");
  assert.equal(ai.calls.length, 1, "only the scene that was not written");
  const loaded = await loadProseCandidate((path) => store.read(path), resumed.candidate.id);
  assert.deepEqual(loaded.candidate.scenes.map((scene) => scene.body), ["Again: 001-dawn.", "Again: 002-tide."]);
  assert.deepEqual(loaded.candidate.parents, ["cand-prose0000001"]);
  assert.equal(loaded.candidate.prompt, "Slower.");
  const previous = await loadProseCandidate((path) => store.read(path), "cand-prose0000001");
  assert.equal(previous.candidate.status, "superseded");
  assert.equal(previous.candidate.scenes[0].body, "Night. Mira ran.");
});
