import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// «Use the draft» keeps the version it replaces: in the same commit the entry (or the description of the book) as it was becomes a draft of the same
// target, origin `previous`, made on the file the use wrote — so it is not out of date, can be compared, merged and used again (swapping back), and is
// never counted as a new proposal to decide nor resolved by the Director on its own.

const NOW = new Date("2026-12-04T08:00:00.000Z");
const LATER = new Date("2026-12-04T09:30:00.000Z");
const ENTRY_PATH = "outline/chapters/003.md";
const ENTRY = "---\ntype: outline-chapter\nid: outline-chapter:003\nnumber: 3\ntitle: The Harbour\nghostwriter: classic\norigin: author\nuid: ch-a1b2c3d4e5f6\nmood: grey\ndesign:\n  goal: Reach the harbour.\n  custom_key: kept\n---\n\nMira reaches the harbour.\n";
const PLAIN = "---\ntype: outline-chapter\nid: outline-chapter:003\nnumber: 3\ntitle: The Harbour\norigin: author\nuid: ch-a1b2c3d4e5f6\n---\n\nMira reaches the harbour.\n";
const TARGET = { kind: "entry", number: 3, uid: "ch-a1b2c3d4e5f6" };
const DRAFT_ID = "cand-a1b2c3d4e5f6";
const DECISIONS = "---\ntype: bible\nid: bible:decisions\ntitle: Decisions\ndecisions: []\n---\n";

async function bookWith(entry = ENTRY, extra = {}) {
  const store = new MemoryBookStore({ ...seedBookFiles(), [ENTRY_PATH]: entry, "bible/decisions.md": DECISIONS, ...extra });
  return { store, active: await activeOf(store) };
}

async function activeOf(store, path = ENTRY_PATH, number = 3) {
  const file = await store.read(path);
  return (await engine.readOutlineChapter(file.path, number, file.content, file.hash)).entry;
}

const designFiles = (store) => [...store.files].filter(([path]) => /^(outline|bible)\//.test(path)).map(([path, content]) => ({ path, content }));

async function draftIn(store, active, input = {}) {
  const change = engine.writeSynopsisCandidate({
    id: DRAFT_ID,
    target: TARGET,
    op: "update",
    active: active ? { hash: active.hash, contentDigest: active.contentDigest } : null,
    origin: "editorial",
    run: "run-abcdef123456",
    round: 2,
    now: NOW,
    title: "The Harbour at Night",
    body: "Mira reaches the harbour at night and finds the lamp out.",
    design: { goal: "Reach the harbour unseen.", pov: ["Mira Vale"] },
    note: "Night raises the stakes.",
    ...input,
  });
  await store.commit([change], "a draft");
  return readCandidate(store, input.id ?? DRAFT_ID);
}

async function readCandidate(store, id) {
  const path = engine.synopsisCandidatePath(id);
  const file = await store.read(path);
  return engine.readSynopsisCandidate(file.content, file.path, file.hash).value;
}

const candidatePaths = (store) => [...store.files.keys()].filter((path) => path.startsWith("editorial/candidates/synopsis/")).sort();
const previousOf = (changes) => changes.filter((change) => change.path.startsWith("editorial/candidates/synopsis/") && change.expectedHash === null && change.content !== null).map((change) => engine.readSynopsisCandidate(change.content, change.path).value).filter((candidate) => candidate?.origin === "previous");
const use = (candidate, active, store, extra = {}) => engine.useDraftChanges(candidate, active, { by: "author", now: LATER, language: "en", files: designFiles(store), ...extra });

test("the origin «previous» is a known origin: it is written, read back and listed like the others", () => {
  assert.ok(engine.SYNOPSIS_CANDIDATE_ORIGINS.includes("previous"));
  const change = engine.writeSynopsisCandidate({ id: "cand-b1b2c3d4e5f6", target: TARGET, op: "update", active: { hash: "h", contentDigest: "d" }, origin: "previous", now: NOW, title: "T", body: "B" });
  const read = engine.readSynopsisCandidate(change.content, change.path);
  assert.deepEqual(read.problems, []);
  assert.equal(read.value.origin, "previous");
});

test("using a draft saves the entry it replaces as a draft of the same entry, in the same changes: whole, made on the file the use writes, so it can be used at once", async () => {
  const { store, active } = await bookWith();
  const draft = await draftIn(store, active);
  const { changes, warnings } = await use(draft, active, store);
  assert.deepEqual(warnings, []);
  const [previous] = previousOf(changes);
  assert.equal(previousOf(changes).length, 1, "exactly one draft of the previous version");
  assert.notEqual(previous.id, DRAFT_ID);
  // What it is: the entry as it was, whole, for the same entry, proposed, made by nobody's run.
  assert.deepEqual([previous.target, previous.op, previous.status, previous.origin], [TARGET, "update", "proposed", "previous"]);
  assert.deepEqual([previous.title, previous.ghostwriter, previous.body], ["The Harbour", "classic", "Mira reaches the harbour."]);
  assert.deepEqual(previous.design, { goal: "Reach the harbour.", custom_key: "kept" });
  assert.equal(previous.run, undefined);
  assert.equal(previous.round, undefined);
  assert.equal(previous.created_at, LATER.toISOString());
  assert.match(previous.note, new RegExp(DRAFT_ID));
  assert.match(previous.note, /2026-12-04/);
  // Made on the NEW entry file: its hash is the sha256 of the content written, and its digest the one the entry reads with.
  const written = changes.find((change) => change.path === ENTRY_PATH);
  assert.equal(previous.base_hash, await engine.sha256Hex(written.content));
  const reread = (await engine.readOutlineChapter(ENTRY_PATH, 3, written.content, previous.base_hash)).entry;
  assert.equal(previous.base_digest, reread.contentDigest);

  await store.commit(changes, "use the draft");
  const now = await activeOf(store);
  assert.equal(engine.synopsisCandidateState(await readCandidate(store, previous.id), now), "pending", "not out of date: it can be used at once");
  assert.equal(engine.synopsisCandidateState(await readCandidate(store, DRAFT_ID), now), "applied");
  const listed = await engine.listSynopsisDrafts(store, { language: "en" });
  assert.deepEqual(listed.drafts.map((view) => [view.candidate.origin, view.state]).sort(), [["editorial", "applied"], ["previous", "pending"]]);
});

test("using the previous version swaps back: the entry is as it was, and the draft that had replaced it is saved as the new previous version", async () => {
  const { store, active } = await bookWith();
  const draft = await draftIn(store, active);
  const first = await use(draft, active, store);
  const [previous] = previousOf(first.changes);
  await store.commit(first.changes, "use the draft");

  const swapped = await use(await readCandidate(store, previous.id), await activeOf(store), store, { now: new Date(LATER.getTime() + 60_000) });
  const back = engine.parseMarkdown(swapped.changes.find((change) => change.path === ENTRY_PATH).content);
  assert.deepEqual([back.frontmatter.title, back.frontmatter.ghostwriter, back.body], ["The Harbour", "classic", "Mira reaches the harbour."]);
  assert.deepEqual(back.frontmatter.design, { goal: "Reach the harbour.", custom_key: "kept" });
  assert.equal(back.frontmatter.uid, "ch-a1b2c3d4e5f6");
  const [again] = previousOf(swapped.changes);
  assert.ok(again && again.id !== previous.id, "a new previous version");
  assert.deepEqual([again.title, again.body], ["The Harbour at Night", "Mira reaches the harbour at night and finds the lamp out."]);
  assert.deepEqual(again.design, { goal: "Reach the harbour unseen.", pov: ["Mira Vale"] });
  await store.commit(swapped.changes, "swap back");
  assert.equal(engine.synopsisCandidateState(await readCandidate(store, again.id), await activeOf(store)), "pending");
  assert.equal((await readCandidate(store, previous.id)).status, "applied");
});

test("an entry that had no design: using the previous version takes the draft's design away again (it is saved as an empty design)", async () => {
  const { store, active } = await bookWith(PLAIN);
  const draft = await draftIn(store, active);
  const { changes } = await use(draft, active, store);
  const [previous] = previousOf(changes);
  assert.deepEqual(previous.design, {}, "the whole previous version, the absence of a design included");
  assert.equal(previous.ghostwriter, undefined);
  await store.commit(changes, "use the draft");
  const swapped = await use(await readCandidate(store, previous.id), await activeOf(store), store);
  const back = engine.parseMarkdown(swapped.changes.find((change) => change.path === ENTRY_PATH).content);
  assert.equal(back.frontmatter.design, undefined, "no design is written");
  assert.equal(back.body, "Mira reaches the harbour.");
});

test("the description of the book is saved the same way", async () => {
  const BOOK = engine.serializeOutlineBook({ title: "Glass", body: "A harbour built on glass.", origin: "author" });
  const store = new MemoryBookStore({ ...seedBookFiles(), "outline/book.md": BOOK, "bible/decisions.md": DECISIONS });
  const file = await store.read("outline/book.md");
  const book = (await engine.readOutlineBook(file.content, file.hash)).book;
  await store.commit([engine.writeSynopsisCandidate({ id: DRAFT_ID, target: { kind: "book" }, op: "update", active: { hash: book.hash, contentDigest: book.contentDigest }, origin: "editorial", now: NOW, title: "Glass, sharper", body: "A harbour of glass that remembers.", note: "Sharper." })], "a draft");
  const draft = await readCandidate(store, DRAFT_ID);
  const { changes } = await use(draft, book, store);
  const [previous] = previousOf(changes);
  assert.deepEqual([previous.target, previous.op, previous.title, previous.body, previous.ghostwriter, previous.design], [{ kind: "book" }, "update", "Glass", "A harbour built on glass.", undefined, undefined]);
  const written = changes.find((change) => change.path === "outline/book.md");
  assert.equal(previous.base_hash, await engine.sha256Hex(written.content));
  await store.commit(changes, "use the draft");
  const after = await store.read("outline/book.md");
  const now = (await engine.readOutlineBook(after.content, after.hash)).book;
  assert.equal(engine.synopsisCandidateState(await readCandidate(store, previous.id), now), "pending");
});

test("nothing is saved when nothing is replaced: a new entry, a deletion, a draft that says what the entry says", async () => {
  const created = await bookWith();
  const fresh = await draftIn(created.store, null, { id: "cand-c1b2c3d4e5f6", op: "create", target: { kind: "new-entry", number: 4 }, title: "The Lamp", body: "The lamp is lit again.", design: undefined });
  assert.equal(previousOf((await use(fresh, null, created.store)).changes).length, 0, "a new entry replaces nothing");

  const deletion = await bookWith();
  const remove = await draftIn(deletion.store, deletion.active, { id: "cand-d1b2c3d4e5f6", op: "delete", body: "", design: undefined });
  assert.equal(previousOf((await use(remove, deletion.active, deletion.store, { approveDelete: true })).changes).length, 0, "a deletion keeps the Synopsis version, not a draft");

  const same = await bookWith();
  const identical = await draftIn(same.store, same.active, { title: "The Harbour", body: "Mira reaches the harbour.", ghostwriter: "classic", design: { goal: "Reach the harbour.", custom_key: "kept" } });
  assert.equal(engine.synopsisCandidateState(identical, same.active), "identical");
  const used = await use(identical, same.active, same.store);
  assert.equal(used.changes.some((change) => change.path === ENTRY_PATH), false, "the entry is not written");
  assert.equal(previousOf(used.changes).length, 0);

  const moved = await bookWith(ENTRY, { "outline/chapters/001.md": engine.serializeOutlineChapter({ number: 1, title: "One", body: "One." }) });
  const move = await draftIn(moved.store, moved.active, { id: "cand-e1b2c3d4e5f6", op: "move", to: 1, title: "The Harbour", body: "Mira reaches the harbour.", design: undefined });
  const outline = await engine.parseOutline([...moved.store.files].map(([path, content]) => ({ path, content })));
  const result = await use(move, moved.active, moved.store, { outline });
  assert.equal(previousOf(result.changes).length, 0, "a move replaces nothing");
});

test("a refused use writes nothing, the previous version included", async () => {
  const { store, active } = await bookWith();
  const draft = await draftIn(store, active);
  store.write(ENTRY_PATH, ENTRY.replace("Mira reaches", "Mira swims to"));
  await assert.rejects(use(draft, await activeOf(store), store), { code: "stale" });
  await assert.rejects(use({ ...draft, status: "applied" }, active, store), { code: "applied" });
  assert.deepEqual(candidatePaths(store), [engine.synopsisCandidatePath(DRAFT_ID)]);
});

test("no second copy: a draft with the same content that still waits on the entry as the use writes it is enough; one that is out of date, or already used, is not", async () => {
  const { store, active } = await bookWith();
  const draft = await draftIn(store, active);
  const first = await use(draft, active, store);
  const [previous] = previousOf(first.changes);

  // The same use again, knowing the draft it made: it waits on the entry as the use writes it → no new copy.
  const waiting = { ...previous, status: "proposed" };
  assert.equal(previousOf((await use(draft, active, store, { candidates: [waiting] })).changes).length, 0, "the identical draft that waits is the one to use");
  // Without the list a use always saves it.
  assert.equal(previousOf((await use(draft, active, store)).changes).length, 1);
  // Out of date (made on another file): it cannot be used, so the previous version is saved.
  assert.equal(previousOf((await use(draft, active, store, { candidates: [{ ...waiting, base_hash: "0".repeat(64) }] })).changes).length, 1);
  // Already used, set aside, or about another chapter or other content: it does not stand for it.
  for (const other of [{ status: "applied" }, { status: "superseded" }, { status: "kept_current" }, { target: { kind: "entry", number: 4, uid: "ch-zzzzzzzzzzzz" } }, { body: "Another text." }, { design: { goal: "Another." } }, { title: "Another title" }]) {
    assert.equal(previousOf((await use(draft, active, store, { candidates: [{ ...waiting, ...other }] })).changes).length, 1, JSON.stringify(other));
  }
  // The draft being used is never its own copy.
  assert.equal(previousOf((await use(draft, active, store, { candidates: [{ ...draft }] })).changes).length, 1);
});

// ─── The service every host calls ───────────────────────────────────────────

function book(extra = {}) {
  return new MemoryBookStore({
    ...seedBookFiles(),
    "outline/book.md": engine.serializeOutlineBook({ title: "Glass", body: "A harbour built on glass." }),
    "outline/chapters/002.md": engine.serializeOutlineChapter({ number: 2, title: "The pier", body: "Mira waits on the pier." }),
    "outline/chapters/003.md": engine.serializeOutlineChapter({ number: 3, title: "The storm", body: "The storm breaks the wall." }),
    ...extra,
  });
}

async function propose(store, number, text, now = NOW) {
  const ai = createFakeAutopilotAi({ answer: (request) => (request.json?.name === "synopsis_entry" ? { title: `Chapter ${number} again`, text, rationale: "As asked." } : undefined) });
  const result = await engine.requestSynopsisEntry({ store, ai: (request) => ai.complete(request), now: () => now }, { target: { kind: "entry", number }, prompt: "Make it sharper." });
  return result.candidate.id;
}

const ports = (store, now = LATER) => ({ store, now: () => now, language: "en" });
const entriesOf = async (store) => (await engine.listSynopsisDrafts(store, { language: "en" })).drafts;

test("chooseSynopsisDraft: one commit holds the entry, the draft applied and the previous version; the ChangeSet has the entry only; undoing restores the entry and the previous version goes out of date", async () => {
  const store = book();
  const id = await propose(store, 2, "Mira leaves the pier at dawn.");
  const before = store.files.get("outline/chapters/002.md");
  const commits = store.commits.length;
  const used = await engine.chooseSynopsisDraft(ports(store), { candidateId: id, action: "use" });
  assert.equal(used.status, "applied", JSON.stringify(used));
  assert.equal(store.commits.length, commits + 1, "one commit");
  const paths = candidatePaths(store);
  assert.equal(paths.length, 2, paths.join(", "));
  const previous = (await entriesOf(store)).find((view) => view.candidate.origin === "previous");
  assert.ok(previous, "the previous version is listed");
  assert.deepEqual([previous.state, previous.candidate.target, previous.candidate.title, previous.candidate.body], ["pending", { kind: "entry", number: 2 }, "The pier", "Mira waits on the pier."]);
  assert.match(previous.candidate.note, new RegExp(id));
  assert.ok(store.commits.at(-1).paths.includes(engine.synopsisCandidatePath(previous.candidate.id)), "in the same commit");

  const records = [...store.files.keys()].filter((path) => path.startsWith("editorial/changes/") && (path.endsWith(".json") || path.endsWith(".md")));
  assert.equal(records.length, 1);
  const cs = engine.requireChangeSet(store.files.get(records[0]));
  assert.deepEqual(cs.items.map((item) => item.path).sort(), ["outline/chapters/002.md"], "the candidates are the engine's own files, never items of a ChangeSet");
  const undone = await engine.undoChangeSet(store, cs, { now: new Date(LATER.getTime() + 60_000), by: "author" });
  assert.equal(undone.status, "undone", JSON.stringify(undone));
  assert.equal(store.files.get("outline/chapters/002.md"), before, "the entry is back");
  const after = (await entriesOf(store)).find((view) => view.candidate.id === previous.candidate.id);
  assert.equal(after.state, "stale", "made on the file the use wrote: out of date once the use is undone, and kept (compare again, or let go)");
  assert.equal(after.candidate.body, "Mira waits on the pier.", "still readable");
  const refused = await engine.chooseSynopsisDraft(ports(store), { candidateId: previous.candidate.id, action: "use" });
  assert.equal(refused.refusal.kind, "stale");
});

test("chooseSynopsisDraft: using the previous version swaps back, and the draft that was in use becomes the previous version", async () => {
  const store = book();
  const id = await propose(store, 2, "Mira leaves the pier at dawn.");
  await engine.chooseSynopsisDraft(ports(store), { candidateId: id, action: "use" });
  const first = (await entriesOf(store)).find((view) => view.candidate.origin === "previous");
  const second = await engine.chooseSynopsisDraft(ports(store, new Date(LATER.getTime() + 60_000)), { candidateId: first.candidate.id, action: "use" });
  assert.equal(second.status, "applied");
  assert.equal(engine.parseMarkdown(store.files.get("outline/chapters/002.md")).body.trim(), "Mira waits on the pier.");
  const previous = (await entriesOf(store)).filter((view) => view.candidate.origin === "previous");
  assert.equal(previous.length, 2);
  const waiting = previous.filter((view) => view.state === "pending");
  assert.equal(waiting.length, 1);
  assert.equal(waiting[0].candidate.body, "Mira leaves the pier at dawn.");
  assert.equal(previous.find((view) => view.candidate.id === first.candidate.id).state, "applied");
});

test("chooseSynopsisDraft: a refused use (locked decision, frozen chapter, stale) writes nothing", async () => {
  const DECISION = "---\ntype: bible\nid: bible:decisions\ndecisions:\n  - id: d-001\n    date: 2026-11-30\n    decision: Elio never dies.\n    reason: The author wants it.\n    by: author\n    status: locked\n    chapters: [3]\n    avoid: [Elio dies]\n---\n";
  const store = book({ "bible/decisions.md": DECISION });
  const id = await propose(store, 3, "The storm breaks the wall and Elio dies.");
  const snapshot = new Map(store.files);
  const refused = await engine.chooseSynopsisDraft(ports(store), { candidateId: id, action: "use" });
  assert.equal(refused.refusal.kind, "locked");
  assert.deepEqual(new Map(store.files), snapshot, "nothing was written");
});

test("the Director resolving the proposals does not decide, nor is asked about, the previous versions; named one by one, they are resolved like any draft", async () => {
  const store = book();
  const used = await propose(store, 2, "Mira leaves the pier at dawn.");
  await engine.chooseSynopsisDraft(ports(store), { candidateId: used, action: "use" });
  const previous = (await entriesOf(store)).find((view) => view.candidate.origin === "previous").candidate.id;
  const waiting = await propose(store, 3, "DRAFT-MARK The storm spares the wall.", new Date(LATER.getTime() + 1000));
  const calls = [];
  const ai = {
    async complete(request) {
      calls.push(request.json?.name);
      return { text: "", json: { choice: "A", rationale: "Because.", strengths: { A: [], B: [] }, weaknesses: { A: [], B: [] }, risks: [], evidence: [], decision_applicable: true }, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0 }, usageKnown: true, cost: 0, costKnown: true, currency: "USD" };
    },
  };
  const result = await engine.resolveSynopsisDrafts({ store, ai: (request) => ai.complete(request), now: () => LATER, language: "en" }, { by: "director" });
  assert.deepEqual(result.drafts.map((entry) => entry.id), [waiting], "only the real proposal");
  assert.equal(calls.length, 1, "one call of the Director, for the one proposal");
  const named = await engine.resolveSynopsisDrafts({ store, ai: (request) => ai.complete(request), now: () => LATER, language: "en" }, { by: "director", candidateIds: [previous] });
  assert.deepEqual(named.drafts.map((entry) => entry.id), [previous]);
});

test("the autopilot's planner does not hold a chapter for a previous version, nor assume it: only a real proposal waits for a decision", async () => {
  const store = book();
  const used = await propose(store, 2, "Mira leaves the pier at dawn.");
  await engine.chooseSynopsisDraft(ports(store), { candidateId: used, action: "use" });
  const proposal = await propose(store, 3, "The storm spares the wall.", new Date(LATER.getTime() + 1000));
  const view = await engine.loadEnvironmentView(store);
  assert.deepEqual([...view.proposals], [[3, [proposal]]]);
});

// ─── The other ways a draft is used ─────────────────────────────────────────

const chapterFile = (slug, number) => `---\ntype: chapter\nid: chapter:${slug}\nnumber: ${number}\ntitle: Chapter ${number}\n---\n\n# Chapter ${number}\n`;

test("the Director's choice at the end of an editorial run (delegate) keeps the entry it replaced as a draft", async () => {
  const store = new MemoryBookStore({ ...seedBookFiles({ chapters: 2 }), "chapters/001-one/chapter.md": chapterFile("001-one", 1) });
  const created = await engine.createEditorialRun({ store, now: () => NOW }, { rounds: { count: 1, mode: "exact" }, participants: { provocateurs: ["devils-advocate"], guardians: [], readers: [], auditors: [] }, preset: "chapter-design", mode: "refine", apply: "delegate", scope: { kind: "chapter", ref: "chapter:2", chapter: 2, label: "Chapter 2" } }, { createdBy: "author" });
  const before = store.files.get("outline/chapters/002.md");
  const ai = createFakeAutopilotAi({ versionChoice: (request) => {
    const a = /VERSION A:\n([\s\S]*?)(?:\nVERSION B:|$)/.exec(request.user)?.[1] ?? "";
    return { choice: /ledger/.test(a) ? "A" : "B", rationale: "The ledger version is stronger.", strengths: { A: [], B: [] }, weaknesses: { A: [], B: [] }, risks: [], evidence: [], decision_applicable: true };
  } });
  const state = await engine.driveEditorialRun({ store, ai: (request) => ai.complete(request), now: () => NOW }, created.state.config.runId);
  assert.equal(state.status, "applied", state.open.join("; "));
  assert.match(store.files.get("outline/chapters/002.md"), /Mira finds the ledger\./);
  const previous = (await entriesOf(store)).find((view) => view.candidate.origin === "previous");
  assert.ok(previous, "the entry the Director replaced is a draft");
  assert.equal(previous.state, "pending");
  assert.equal(engine.parseMarkdown(before).body.trim(), previous.candidate.body.trim());
  const records = [...store.files.keys()].filter((path) => path.startsWith("editorial/changes/") && (path.endsWith(".json") || path.endsWith(".md")));
  const cs = engine.requireChangeSet(store.files.get(records[0]));
  assert.ok(cs.items.every((item) => !item.path.startsWith("editorial/")), "never an item of the ChangeSet");
  const undone = await engine.undoChangeSet(store, cs, { now: LATER, by: "author" });
  assert.equal(undone.status, "undone", JSON.stringify(undone));
  assert.equal(store.files.get("outline/chapters/002.md"), before);
});

test("a delegated merge adopted by the Director keeps the entry it replaced as a draft", async () => {
  const MERGE_ENTRY = "---\ntype: outline-chapter\nid: outline-chapter:003\nnumber: 3\ntitle: The Harbour\norigin: author\nuid: ch-a1b2c3d4e5f6\nmood: grey\ndesign:\n  goal: Reach the harbour.\n  custom_key: kept\n---\n\nMira reaches the harbour at dawn and finds the boats gone.\n";
  const { store, active } = await bookWith(MERGE_ENTRY);
  await draftIn(store, active, { id: "cand-bbbbbbbbbbbb", title: "The Harbour at Night", body: "Mira reaches the harbour at night: the lamp is out and the tide is wrong.", design: { goal: "Reach the harbour unseen.", pov: ["Mira Vale"] }, run: "run-abcdef123456" });
  const C_BODY = "Mira reaches the harbour at night and finds the boats gone; the tide is wrong.";
  const answers = {
    merge_director_instructions: { verdict: "merge", summary: "Both.", keep_from_a: ["the boats are gone"], keep_from_b: ["the night"], instructions: ["Set it at night."], constraints: [], conflicts: [], rationale: "Both together." },
    merge_version: { rationale: "As instructed.", kept_from_a: ["the boats"], kept_from_b: ["the night"], version: { title: "The Harbour at Night", text: C_BODY, design: { goal: "Reach the harbour unseen.", ending: "She hides." } } },
    merge_validation: { valid: true, problems: [], repair: [], fix_parts: [], rationale: "It follows the instructions." },
  };
  const ai = createFakeAutopilotAi({ answer: (request) => answers[request.json?.name] });
  const result = await engine.mergeVersions({ store, ai: (request) => ai.complete(request), now: () => NOW, language: "en" }, { unit: { level: "design", target: "entry", number: 3 }, a: { kind: "current" }, b: { kind: "candidate", id: "cand-bbbbbbbbbbbb" }, prompt: "Keep both.", apply: "delegate" });
  assert.equal(result.record.delegation.applied, true);
  assert.equal(engine.parseMarkdown(store.files.get(ENTRY_PATH)).body, C_BODY);
  const previous = (await entriesOf(store)).filter((view) => view.candidate.origin === "previous");
  assert.equal(previous.length, 1);
  assert.deepEqual([previous[0].state, previous[0].candidate.body], ["pending", "Mira reaches the harbour at dawn and finds the boats gone."]);
  assert.deepEqual(previous[0].candidate.design, { goal: "Reach the harbour.", custom_key: "kept" });
});
