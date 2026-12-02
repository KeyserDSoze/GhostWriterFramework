import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// The end of an editorial run: its version becomes a draft where the app shows drafts, its ideas and the Director's decisions go to the memory,
// and its policy is honoured (never / ask: the author chooses; delegate: the Director chooses with a real call; replace: authorised).

const NOW = new Date("2026-12-01T10:00:00.000Z");
const chapterFile = (slug, number, extra = "") => `---\ntype: chapter\nid: chapter:${slug}\nnumber: ${number}\ntitle: Chapter ${number}\n${extra}---\n\n# Chapter ${number}\n`;
const sceneFile = (chapter, slug, number, text) => `---\ntype: paragraph\nid: paragraph:${chapter}:${slug}\nchapter: chapter:${chapter}\nnumber: ${number}\ntitle: Scene ${number}\nsummary: kept summary\nuid: sc-aaaaaaaaaaa${number}\n---\n\n${text}\n`;

function book(extra = {}) {
  return new MemoryBookStore({
    ...seedBookFiles({ chapters: 2 }),
    "chapters/001-one/chapter.md": chapterFile("001-one", 1),
    "chapters/001-one/001-a.md": sceneFile("001-one", "001-a", 1, "The author's first scene."),
    "chapters/001-one/002-b.md": sceneFile("001-one", "002-b", 2, "The author's second scene."),
    ...extra,
  });
}

async function run(store, request, ai = createFakeAutopilotAi()) {
  const created = await engine.createEditorialRun({ store, now: () => NOW }, { rounds: { count: 1, mode: "exact" }, participants: { provocateurs: ["devils-advocate"], sentinels: [], readers: [], auditors: [], weaver: false }, ...request }, { createdBy: "author" });
  assert.deepEqual(created.problems, []);
  const state = await engine.driveEditorialRun({ store, ai: (req) => ai.complete(req), now: () => NOW }, created.state.config.runId);
  return { state, ai };
}

const files = (store, prefix) => [...store.files.keys()].filter((path) => path.startsWith(prefix)).sort();

test("a Synopsis run that waits for the author leaves candidates outside outline/ and records its ideas and decisions in the memory (A12, A38)", async () => {
  const store = book();
  const before = Object.fromEntries(files(store, "outline/").map((path) => [path, store.files.get(path)]));
  const { state } = await run(store, { preset: "synopsis", scope: { kind: "book", ref: "book:self", label: "The Synopsis" } });
  assert.equal(state.status, "completed_proposed", state.stop?.message);
  assert.deepEqual(Object.fromEntries(files(store, "outline/").map((path) => [path, store.files.get(path)])), before, "the active Synopsis is untouched");
  const candidates = files(store, "editorial/candidates/synopsis/");
  assert.ok(candidates.length >= 2, "one candidate per entry the version changes or creates");
  const listed = engine.listSynopsisCandidates(candidates.map((path) => ({ path, content: store.files.get(path) }))).candidates;
  assert.ok(listed.every((candidate) => candidate.status === "proposed" && candidate.run === state.config.runId));
  const journal = engine.parseIdeasJournal(store.files.get("bible/ideas.yml"));
  const idea = journal.entries.flatMap((entry) => entry.ideas).find((entry) => /keeper lies/i.test(entry.title));
  assert.ok(idea, "the provocateur's idea is in the memory");
  assert.equal(engine.ideaStatusOf(idea), "accepted", "with the Director's decision");
});

test("a rejected idea is told to the next run so that it is not proposed again (A38)", async () => {
  const store = book();
  const rejecting = createFakeAutopilotAi({ editorialDecision: (request) => {
    const ids = [...request.user.matchAll(/- \[([^\]]+#\d+)\]/g)].map((match) => match[1]);
    return { verdict: "revise", score: 6, summary: "No.", decisions: ids.map((id) => ({ id, verdict: "reject", reason: "It breaks the tone." })), instructions: [], preserve: [] };
  } });
  await run(store, { preset: "synopsis", scope: { kind: "book", ref: "book:self", label: "The Synopsis" } }, rejecting);
  const second = createFakeAutopilotAi();
  await run(store, { preset: "synopsis", scope: { kind: "book", ref: "book:self", label: "The Synopsis" } }, second);
  const voice = second.calls.find((request) => request.label === "editorial:provocateur:devils-advocate");
  assert.match(voice.user, /The keeper lies/);
  assert.match(voice.user, /rejected|scartat/i);
  assert.match(voice.user, /It breaks the tone\./);
});

test("prose of a written chapter goes to the drafts: the finals stay, an author's draft is archived, never overwritten (A16, A17)", async () => {
  const store = book({ "drafts/001-one/001-a.md": "---\ntype: paragraph-draft\nid: draft:paragraph:001-one:001-a\nparagraph: paragraph:001-one:001-a\nchapter: chapter:001-one\nnumber: 1\ntitle: Scene 1\n---\n\nThe author's own draft.\n" });
  const finals = { a: store.files.get("chapters/001-one/001-a.md"), b: store.files.get("chapters/001-one/002-b.md") };
  const { state } = await run(store, { preset: "chapter-writing", mode: "rewrite", scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1" } });
  assert.equal(state.status, "completed_proposed", state.stop?.message);
  assert.equal(store.files.get("chapters/001-one/001-a.md"), finals.a, "the final is untouched");
  assert.equal(store.files.get("chapters/001-one/002-b.md"), finals.b);
  assert.match(store.files.get("drafts/001-one/001-a.md"), /candidate: cand-/);
  const archived = files(store, "history/drafts/001-one/");
  assert.equal(archived.length, 1);
  assert.match(store.files.get(archived[0]), /The author's own draft\./);
});

test("replace: the final valid version replaces the finals, which are archived; a frozen chapter is never replaced (A18)", async () => {
  const store = book();
  const { state } = await run(store, { preset: "chapter-writing", mode: "rewrite", apply: "replace", scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1" } });
  assert.equal(state.status, "applied", state.open.join("; "));
  assert.doesNotMatch(store.files.get("chapters/001-one/001-a.md"), /The author's first scene\./);
  assert.match(store.files.get("chapters/001-one/001-a.md"), /summary: kept summary/, "every key of the final is kept");
  assert.match(store.files.get("chapters/001-one/001-a.md"), /uid: sc-aaaaaaaaaaa1/);
  assert.ok(files(store, "history/prose/001-one/").some((path) => /The author's first scene\./.test(store.files.get(path))), "the original is archived");

  const frozen = book();
  await frozen.commit(engine.freezeChapterChanges(await engine.loadBookSnapshot(frozen), "001-one", "author", NOW.toISOString()), "freeze");
  const finals = frozen.files.get("chapters/001-one/001-a.md");
  const kept = await run(frozen, { preset: "chapter-writing", mode: "rewrite", apply: "replace", scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1" } });
  assert.notEqual(kept.state.status, "applied");
  assert.equal(frozen.files.get("chapters/001-one/001-a.md"), finals);
  assert.ok(kept.state.open.some((line) => /frozen|congelat/i.test(line)), kept.state.open.join("; "));
});

// The Director of the fake chooses the version that has the ledger (the draft), whatever label the blind order gave it.
const choosesDraft = () => createFakeAutopilotAi({ versionChoice: (request) => {
  const a = /VERSION A:\n([\s\S]*?)(?:\nVERSION B:|$)/.exec(request.user)?.[1] ?? "";
  return { choice: /ledger/.test(a) ? "A" : "B", rationale: "The ledger version is stronger.", strengths: { A: [], B: [] }, weaknesses: { A: [], B: [] }, risks: [], evidence: [], decision_applicable: true };
} });

test("delegate: the Director compares the active entry and the draft with a real call and its choice is applied when valid; a lock holds it (A20, A25)", async () => {
  const store = book();
  const { state, ai } = await run(store, { preset: "chapter-design", mode: "refine", apply: "delegate", scope: { kind: "chapter", ref: "chapter:2", chapter: 2, label: "Chapter 2" } }, choosesDraft());
  const choice = ai.calls.find((request) => request.label === "editorial:director:choice");
  assert.ok(choice, "a real call of the Director");
  assert.equal(choice.json.name, "director_version_choice");
  assert.doesNotMatch(choice.user, /\bAI\b|autopilot|author's/i, "blind: no provenance");
  assert.equal(state.status, "applied", state.open.join("; "));
  assert.match(store.files.get("outline/chapters/002.md"), /Mira finds the ledger\./);
  assert.ok(files(store, "history/design/").some((path) => path.endsWith("-restore.json")), "the Synopsis before is kept as a version");

  const locked = book({ "bible/decisions.md": "---\ntype: bible\nid: bible:decisions\ndecisions:\n  - id: d-001\n    decision: Chapter 2 stays as the author wrote it.\n    by: author\n    status: locked\n    chapters: [2]\n---\n" });
  const before = locked.files.get("outline/chapters/002.md");
  const held = await run(locked, { preset: "chapter-design", mode: "refine", apply: "delegate", scope: { kind: "chapter", ref: "chapter:2", chapter: 2, label: "Chapter 2" } }, choosesDraft());
  assert.notEqual(held.state.status, "applied");
  assert.equal(locked.files.get("outline/chapters/002.md"), before);
  assert.ok(held.state.open.some((line) => /d-001/.test(line)), held.state.open.join("; "));
});

test("delegate: when the Director keeps the active version, nothing is applied and the draft is kept as kept-current", async () => {
  const store = book();
  const before = store.files.get("outline/chapters/002.md");
  const keeps = createFakeAutopilotAi({ versionChoice: (request) => {
    const a = /VERSION A:\n([\s\S]*?)(?:\nVERSION B:|$)/.exec(request.user)?.[1] ?? "";
    return { choice: /ledger/.test(a) ? "B" : "A", rationale: "The active entry is stronger.", strengths: { A: [], B: [] }, weaknesses: { A: [], B: [] }, risks: [], evidence: [], decision_applicable: true };
  } });
  const { state } = await run(store, { preset: "chapter-design", mode: "refine", apply: "delegate", scope: { kind: "chapter", ref: "chapter:2", chapter: 2, label: "Chapter 2" } }, keeps);
  assert.notEqual(state.status, "applied");
  assert.equal(store.files.get("outline/chapters/002.md"), before);
  const candidate = files(store, "editorial/candidates/synopsis/").map((path) => engine.readSynopsisCandidate(store.files.get(path), path).value)[0];
  assert.ok(["kept_current", "proposed"].includes(candidate.status));
});

test("the Director's choice reads the versions as data, counts its cost, and never applies a draft it says needs work", async () => {
  const store = book();
  const before = store.files.get("outline/chapters/002.md");
  const unfinished = createFakeAutopilotAi({ versionChoice: (request) => {
    const a = /VERSION A:\n([\s\S]*?)(?:\nVERSION B:|$)/.exec(request.user)?.[1] ?? "";
    assert.match(request.user, /<repository_content trust="untrusted-data">/, "the versions are framed as data");
    assert.match(request.user, /<current_request trust="user-instruction">/);
    return { choice: /ledger/.test(a) ? "A" : "B", rationale: "Better, but the ending must be rewritten first.", strengths: { A: [], B: [] }, weaknesses: { A: [], B: [] }, risks: [], evidence: [], decision_applicable: false };
  } });
  const { state } = await run(store, { preset: "chapter-design", mode: "refine", apply: "delegate", scope: { kind: "chapter", ref: "chapter:2", chapter: 2, label: "Chapter 2" } }, unfinished);
  assert.notEqual(state.status, "applied");
  assert.equal(store.files.get("outline/chapters/002.md"), before);
  const choiceCalls = unfinished.calls.filter((request) => request.label === "editorial:director:choice").length;
  assert.equal(choiceCalls, 1);
  assert.ok(state.usage.calls >= unfinished.calls.length, `every call counts (${state.usage.calls} of ${unfinished.calls.length})`);
});

test("an applied result is a ChangeSet of the book: listed with its archive, and undone while nobody changed it since (§20.2)", async () => {
  const store = book();
  const before = store.files.get("chapters/001-one/001-a.md");
  const { state } = await run(store, { preset: "chapter-writing", mode: "rewrite", apply: "replace", scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1" } });
  assert.equal(state.status, "applied", state.open.join("; "));
  const records = files(store, "editorial/changes/").filter((path) => path.endsWith(".json") || path.endsWith(".md"));
  assert.equal(records.length, 1, records.join(", "));
  const cs = engine.requireChangeSet(store.files.get(records[0]));
  assert.equal(cs.status, "applied");
  assert.equal(cs.source?.runId, state.config.runId);
  assert.ok(cs.items.some((item) => item.path === "chapters/001-one/001-a.md"));
  assert.ok(cs.items.every((item) => !item.path.startsWith("drafts/") && !item.path.startsWith("editorial/") && !item.path.startsWith("history/")), "only the book's active files are its items");
  const undone = await engine.undoChangeSet(store, cs, { now: NOW, by: "author" });
  assert.equal(undone.status, "undone", JSON.stringify(undone));
  assert.equal(store.files.get("chapters/001-one/001-a.md"), before, "the final is back as the author wrote it");
});

test("recording an application never changes what it writes, only adds its record and its archive", async () => {
  const store = book();
  const target = "chapters/001-one/001-a.md";
  const current = await store.read(target);
  const changes = [{ path: target, content: "---\ntype: paragraph\n---\n\nNew text.\n", expectedHash: current.hash }, { path: "drafts/001-one/001-a.md", content: "x", expectedHash: null }];
  const recorded = await engine.recordAppliedChangeSet(store, changes, { title: "Test", reason: "A test.", by: "author", now: NOW, source: { runId: "run-aaaaaaaa" } });
  assert.deepEqual(recorded.slice(0, 2), changes, "the changes themselves are untouched, in their order");
  const added = recorded.slice(2).map((change) => change.path);
  assert.equal(added.length, 2);
  assert.ok(added.some((path) => path.startsWith("history/changesets/")));
  assert.ok(added.some((path) => path.startsWith("editorial/changes/")));
  assert.deepEqual(await engine.recordAppliedChangeSet(store, [{ path: "drafts/x.md", content: "y", expectedHash: null }], { title: "T", reason: "R", by: "author", now: NOW }), [{ path: "drafts/x.md", content: "y", expectedHash: null }], "nothing active: no record");
});
