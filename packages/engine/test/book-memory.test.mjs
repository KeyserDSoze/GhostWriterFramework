import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// The book memory (`memory/book.md`): the machine-maintained state of the facts of the book. Pure rules (read and write, patches, the author's changes, views and the
// proof that no secret leaks), and the update step (incremental patches from the summaries, stale detection by hash, limits, rebuild, a draft of the description).

const {
  BOOK_MEMORY_FILE, BOOK_MEMORY_LOG_FILE, MEMORY_SECTION_BUDGETS,
  applyAuthorMemoryChange, applyMemoryPatch, bookMemoryBlock, changeBookMemory, emptyBookMemory, estimateBookMemoryRebuild, guardSecret, loadBookMemory, loadMemorySources,
  memoryBudgetReport, memoryMonth, memorySecretRule, memoryStaleness, readBookMemory, readMemoryLog, rebuildBookMemory, renderBookMemoryBlock, serializeBookMemory,
  setBookMemoryLimits, syncSecretMarks, updateBookMemory, viewBookMemory,
} = engine;

const NOW = new Date("2026-12-04T09:00:00.000Z");
const RULES = [memorySecretRule({ slug: "the-wreck", title: "The Wreck Was Staged", truth: "Orrin sank the freighter himself to hide the cracked sea wall", revealIn: 6 })];

function resume(text) {
  return `---\ntype: resume\n---\n\n# Chapter Summary\n\n${text}\n`;
}

function book(extra = {}) {
  return new MemoryBookStore({
    ...seedBookFiles({ title: "The Glass Harbor" }),
    "outline/book.md": "---\ntype: outline\nid: outline:book\ntitle: The Glass Harbor\norigin: author\n---\n\nA glassmaker's daughter reads the tide and finds the lie the town lives on.\n",
    "resumes/chapters/001-the-arrival.md": resume("Mira returns to the harbor and learns that Orrin keeps the lighthouse key."),
    "resumes/chapters/002-the-ledger.md": resume("Mira finds a ledger in the workshop; Orrin warns her to leave it alone."),
    "secrets/the-wreck.md": "---\ntype: secret\nid: secret:the-wreck\ntitle: The Wreck Was Staged\nreveal_in: 6\n---\n\nOrrin sank the freighter himself to hide the cracked sea wall.\n",
    "bible/decisions.md": "---\ntype: decisions\ndecisions:\n  - id: d-001\n    date: 2026-12-01\n    decision: The book ends in the harbor, never at sea.\n    reason: Tone.\n    by: author\n    status: locked\n    chapters: [9]\n    files: []\n    secrets: []\n    avoid: []\n---\n",
    ...extra,
  });
}

const idOf = (memory, text) => memory.entries.find((entry) => entry.text.startsWith(text)).id;

function patchAi(answer) {
  return createFakeAutopilotAi({ answer: (request) => (request.json?.name === "book_memory_patch" ? answer(request) : undefined) });
}

const FIRST_PATCH = {
  summary: "First chapters read.",
  ops: [
    { op: "add", section: "premise", text: "A glassmaker's daughter reads the tide to expose the town's lie.", refs: ["book"] },
    { op: "add", section: "characters", text: "Mira is back in the harbor, wary of Orrin.", refs: ["chapter:1"] },
    { op: "add", section: "threads", text: "The ledger Mira found: whose is it?", refs: ["chapter:2"], tier: "extended" },
    { op: "add", section: "facts", text: "Orrin keeps the lighthouse key.", refs: ["chapter:1"] },
  ],
};

// ─── Reading and writing ────────────────────────────────────────────────────

test("the memory round-trips through its file: entries with sources, secret marks, earlier versions, pins, limits and what it is behind", () => {
  const memory = emptyBookMemory();
  const applied = applyMemoryPatch(memory, [
    { op: "add", section: "facts", text: "Orrin keeps the key.", refs: ["chapter:1"] },
    { op: "add", section: "characters", text: "Mira distrusts Orrin.", refs: ["chapter:2"], secret: "the-wreck" },
  ], { now: NOW, secrets: RULES, lastChapter: 2 });
  const edited = applyMemoryPatch(applied.memory, [{ op: "modify", id: "m-001", text: "Orrin gave the key away.", refs: ["chapter:2"] }], { now: NOW, secrets: RULES, lastChapter: 2 }).memory;
  const withMeta = { ...edited, limits: { monthly: 5, perUpdate: 0.25, currency: "EUR" }, covered: 2, sources: { book: "abc", "resume:001-x": "def" }, behind: { events: 2, since: NOW.toISOString(), reason: "monthly-cap" } };
  const text = serializeBookMemory(withMeta, "en");
  const read = readBookMemory(text);
  assert.deepEqual(read.problems, []);
  assert.deepEqual(read.memory, { ...withMeta, updatedAt: withMeta.updatedAt });
  assert.equal(serializeBookMemory(read.memory, "en"), text);
  assert.match(text, /## Established facts/, "the body is the memory for a reader");
  assert.ok(readBookMemory(text).memory.entries[0].earlier.length === 1);
});

test("a frontmatter that cannot be read is said, never read as an empty memory that a write would replace", async () => {
  const store = book({ [BOOK_MEMORY_FILE]: "---\nentries: [unclosed\n---\n" });
  const loaded = await loadBookMemory(store);
  assert.ok(loaded.unreadable);
  const result = await updateBookMemory({ store, ai: patchAi(() => FIRST_PATCH), now: () => NOW }, { kind: "chapter-approved", ref: "1" });
  assert.equal(result.status, "unreadable");
  assert.equal(store.files.get(BOOK_MEMORY_FILE), "---\nentries: [unclosed\n---\n");
});

// ─── Patches and the author ────────────────────────────────────────────────

test("a patch adds, modifies and removes; every entry has sources, and what is not allowed is refused and said", () => {
  const ctx = { now: NOW, secrets: RULES, lastChapter: 3 };
  const first = applyMemoryPatch(emptyBookMemory(), [
    { op: "add", section: "facts", text: "The tide bell rings at dusk.", refs: ["chapter:2"] },
    { op: "add", section: "facts", text: "No sources here.", refs: [] },
    { op: "add", section: "facts", text: "From a chapter not written yet.", refs: ["chapter:9"] },
    { op: "add", section: "facts", text: "The  tide bell rings at dusk!", refs: ["chapter:2"] },
    { op: "add", section: "nowhere", text: "Wrong section.", refs: ["chapter:1"] },
  ], ctx);
  assert.deepEqual(first.added, ["m-001"]);
  assert.deepEqual(first.rejected.map((item) => item.reason), ["no-sources", "no-sources", "duplicate", "invalid"]);
  assert.equal(first.memory.entries[0].from, 2, "it holds from the chapter it comes from");
  const second = applyMemoryPatch(first.memory, [
    { op: "modify", id: "m-001", text: "The tide bell was silenced.", refs: ["chapter:3"] },
    { op: "remove", id: "m-001" },
    { op: "remove", id: "m-404" },
  ], ctx);
  assert.deepEqual(second.modified, ["m-001"]);
  assert.deepEqual(second.removed, ["m-001"]);
  assert.deepEqual(second.rejected.map((item) => item.reason), ["unknown-entry"]);
  const entry = second.memory.entries[0];
  assert.equal(entry.until, 3, "a removed entry is ended, not forgotten");
  assert.equal(entry.earlier[0].text, "The tide bell rings at dusk.");
  assert.equal(entry.earlier[0].until, 3);
});

test("the author's change wins: what is pinned, excluded or the author's is never touched by an update, and an excluded text is never added again", () => {
  const ctx = { now: NOW, secrets: RULES, lastChapter: 3 };
  let memory = applyMemoryPatch(emptyBookMemory(), [
    { op: "add", section: "facts", text: "One.", refs: ["chapter:1"] },
    { op: "add", section: "facts", text: "Two.", refs: ["chapter:1"] },
    { op: "add", section: "facts", text: "Three.", refs: ["chapter:1"] },
    { op: "add", section: "facts", text: "Four.", refs: ["chapter:1"] },
  ], ctx).memory;
  memory = applyAuthorMemoryChange(memory, { kind: "pin", id: "m-001" }, ctx).memory;
  memory = applyAuthorMemoryChange(memory, { kind: "exclude", id: "m-002" }, ctx).memory;
  const edited = applyAuthorMemoryChange(memory, { kind: "edit", id: "m-003", text: "Three, said by the author." }, ctx);
  memory = edited.memory;
  assert.equal(memory.entries[2].by, "author");
  const added = applyAuthorMemoryChange(memory, { kind: "add", section: "style", text: "Short sentences." }, ctx);
  assert.equal(added.id, "m-005");
  assert.deepEqual(added.memory.entries[4].refs, ["author"]);
  const update = applyMemoryPatch(added.memory, [
    { op: "modify", id: "m-001", text: "Changed.", refs: ["chapter:2"] },
    { op: "remove", id: "m-002" },
    { op: "modify", id: "m-003", text: "Overwritten.", refs: ["chapter:2"] },
    { op: "remove", id: "m-005" },
    { op: "add", section: "facts", text: "Two.", refs: ["chapter:2"] },
    { op: "modify", id: "m-004", text: "Four, changed.", refs: ["chapter:2"] },
  ], ctx);
  assert.deepEqual(update.rejected.map((item) => item.reason), ["pinned", "excluded", "author-entry", "author-entry", "excluded"]);
  assert.deepEqual(update.modified, ["m-004"]);
  assert.equal(update.memory.entries[0].text, "One.");
  assert.equal(update.memory.entries[2].text, "Three, said by the author.");
  const back = applyAuthorMemoryChange(update.memory, { kind: "include", id: "m-002" }, ctx).memory;
  assert.equal(back.entries[1].excluded, false);
  assert.equal(applyAuthorMemoryChange(back, { kind: "delete", id: "m-005" }, ctx).memory.entries.length, 4);
  assert.equal(applyAuthorMemoryChange(back, { kind: "edit", id: "m-404", text: "x" }, ctx).problem, "unknown-entry");
});

// ─── Views and secrets ─────────────────────────────────────────────────────

function secretMemory() {
  const ctx = { now: NOW, secrets: RULES, lastChapter: 8 };
  const { memory } = applyMemoryPatch(emptyBookMemory(), [
    { op: "add", section: "facts", text: "Orrin keeps the lighthouse key.", refs: ["chapter:1"] },
    { op: "add", section: "threads", text: "Why does the freighter lie on the seabed?", refs: ["chapter:2"] },
    // The model forgot to say that this states the secret: the rules of the book say it.
    { op: "add", section: "facts", text: "Orrin sank the freighter himself to hide the cracked sea wall.", refs: ["chapter:4", "secret:the-wreck"] },
    { op: "add", section: "facts", text: "The wall holds, says the council.", refs: ["chapter:3"] },
    { op: "add", section: "characters", text: "Mira trusts Orrin.", refs: ["chapter:2"] },
    { op: "add", section: "timeline", text: "The wreck is revealed to the town.", refs: ["chapter:7"] },
  ], ctx);
  return applyMemoryPatch(memory, [{ op: "modify", id: "m-005", text: "Mira knows Orrin lied to her about the wreck.", refs: ["chapter:6", "secret:the-wreck"] }], ctx).memory;
}

test("the author's view has everything now; the view at a chapter has only what a reader may know then, with the earlier version of what changed", () => {
  const memory = secretMemory();
  const author = viewBookMemory(memory, "author", RULES);
  assert.equal(author.length, 6);
  assert.deepEqual(author.find((entry) => entry.id === "m-003").secret, { id: "the-wreck", from: 6 }, "the secret is marked with its threshold");
  const at3 = viewBookMemory(memory, { threshold: 3 }, RULES);
  assert.deepEqual(at3.map((entry) => entry.id), ["m-005", "m-002", "m-001", "m-004"], "in the order of the sections");
  const ids = at3.map((entry) => entry.id);
  assert.ok(!ids.includes("m-003"), "the entry that states the secret is not there");
  assert.ok(!ids.includes("m-006"), "nor what comes from a later chapter");
  assert.equal(at3.find((entry) => entry.id === "m-005").text, "Mira trusts Orrin.", "the version before the change is what a reader knew");
  const at6 = viewBookMemory(memory, { threshold: 6 }, RULES);
  assert.equal(at6.find((entry) => entry.id === "m-005").text, "Mira knows Orrin lied to her about the wreck.");
  assert.ok(at6.some((entry) => entry.id === "m-003"), "from the chapter of the reveal the secret is known");
  assert.ok(!at6.some((entry) => entry.id === "m-006"));
  assert.ok(viewBookMemory(memory, { threshold: 7 }, RULES).some((entry) => entry.id === "m-006"));
});

test("no secret leaks: whatever the memory says, a view before the threshold never carries the words, the sources or the marks of the secret", () => {
  const memory = secretMemory();
  for (let chapter = 0; chapter <= 5; chapter += 1) {
    const block = renderBookMemoryBlock(memory, { view: { threshold: chapter }, size: "extended", secrets: RULES }).text;
    assert.doesNotMatch(block, /sank the freighter|cracked sea wall|lied to her about the wreck|secret:the-wreck|the-wreck/i, `chapter ${chapter}`);
    assert.doesNotMatch(block, /c[6-9]\b/, "no source of a later chapter");
  }
  // The same when the entry carries no mark at all: the rules of the book hide it.
  const unmarked = { ...memory, entries: memory.entries.map((entry) => ({ ...entry, secret: undefined, earlier: entry.earlier.map((version) => ({ ...version, secret: undefined })) })) };
  const block = renderBookMemoryBlock(unmarked, { view: { threshold: 4 }, size: "extended", secrets: RULES }).text;
  assert.doesNotMatch(block, /sank the freighter|lied to her about the wreck|the-wreck/i);
  // A secret that no chapter reveals is the author's alone, whatever the chapter.
  const never = [memorySecretRule({ slug: "the-wreck", title: "The Wreck Was Staged", truth: "Orrin sank the freighter himself to hide the cracked sea wall" })];
  assert.equal(never[0].threshold, null);
  const hidden = renderBookMemoryBlock(memory, { view: { threshold: 99 }, size: "extended", secrets: never }).text;
  assert.doesNotMatch(hidden, /sank the freighter|lied to her about the wreck/i);
  assert.match(renderBookMemoryBlock(memory, { view: "author", size: "extended", secrets: never }).text, /sank the freighter/);
});

test("a secret that moves moves the marks of the entries that depend on it, with no model", () => {
  const memory = secretMemory();
  const moved = [memorySecretRule({ slug: "the-wreck", title: "The Wreck Was Staged", truth: "Orrin sank the freighter himself to hide the cracked sea wall", revealIn: 9 })];
  const synced = syncSecretMarks(memory, moved, NOW);
  assert.ok(synced.remarked.includes("m-003"));
  assert.deepEqual(synced.memory.entries.find((entry) => entry.id === "m-003").secret, { id: "the-wreck", from: 9 });
  assert.ok(!viewBookMemory(synced.memory, { threshold: 7 }, moved).some((entry) => entry.id === "m-003"));
  assert.deepEqual(guardSecret("Nothing to see.", [], RULES), undefined);
});

test("bookMemoryBlock reads the secrets of the book at every call: a view by chapter hides what the secret files say, the author's view shows it", async () => {
  const store = book({ [BOOK_MEMORY_FILE]: serializeBookMemory(secretMemory(), "en") });
  const early = await bookMemoryBlock(store, { view: { threshold: 3 }, size: "extended" });
  assert.match(early, /BOOK MEMORY \(extended, up to chapter 3\)/);
  assert.doesNotMatch(early, /sank the freighter/);
  assert.match(await bookMemoryBlock(store, { view: "author", size: "extended" }), /sank the freighter/);
  assert.equal(await bookMemoryBlock(book(), { view: "author", size: "compact" }), "", "a book without memory has no block");
  assert.match(await bookMemoryBlock(store, { view: { threshold: 3 }, size: "compact", language: "it" }), /MEMORIA DEL LIBRO \(compatta, fino al capitolo 3\)/);
});

test("the two sizes come from the same source: the compact one stays within its budget (about 2 000 tokens), the extended one carries more", () => {
  const ops = [];
  for (const section of ["characters", "threads", "facts", "timeline", "style", "premise"]) {
    for (let index = 0; index < 40; index += 1) ops.push({ op: "add", section, text: `${section} ${index}: ${"a fact the book has established, in some detail. ".repeat(4)}`.slice(0, 200) + ` n${index}`, refs: ["chapter:1"], tier: index < 8 ? "compact" : "extended" });
  }
  const { memory } = applyMemoryPatch(emptyBookMemory(), ops, { now: NOW, secrets: [], lastChapter: 1 });
  const compact = renderBookMemoryBlock(memory, { view: "author", size: "compact" });
  const extended = renderBookMemoryBlock(memory, { view: "author", size: "extended" });
  assert.ok(compact.tokens <= 2600 && compact.tokens >= 800, `compact is ${compact.tokens} tokens`);
  assert.ok(extended.tokens > compact.tokens * 1.8);
  for (const [section, budget] of Object.entries(MEMORY_SECTION_BUDGETS)) {
    const rows = compact.text.split("\n").filter((line) => line.startsWith("- ") && line.includes(`${section} `)).join("\n").length;
    assert.ok(rows <= budget.compact + 40, `${section} within ${budget.compact}`);
  }
  assert.ok(compact.omitted > 0);
  const pinned = applyAuthorMemoryChange(memory, { kind: "pin", id: memory.entries.find((entry) => entry.tier === "extended" && entry.section === "facts").id }, { now: NOW, secrets: [] }).memory;
  assert.match(renderBookMemoryBlock(pinned, { view: "author", size: "compact" }).text, /facts 8|facts 9|facts 1\d|facts [2-3]\d/, "a pinned entry is in the compact size whatever its tier");
});

// ─── The update step ───────────────────────────────────────────────────────

test("the first update reads the summaries, applies a patch, brings the decisions in without a model, and commits the memory and its log together with the cost", async () => {
  const store = book();
  const ai = patchAi(() => FIRST_PATCH);
  const result = await updateBookMemory({ store, ai, now: () => NOW }, { kind: "chapter-approved", ref: "2" });
  assert.equal(result.status, "updated");
  assert.equal(ai.calls.length, 1);
  assert.equal(ai.calls[0].capability, "simple-tasks");
  assert.match(ai.calls[0].user, /chapter:1[\s\S]*Orrin keeps the lighthouse key/);
  assert.doesNotMatch(ai.calls[0].user, /Mira finds a ledger[\s\S]*Mira finds a ledger/);
  assert.match(ai.calls[0].user, /the-wreck: The Wreck Was Staged; a reader may know it from chapter 6/);
  const { memory, log } = await loadBookMemory(store);
  assert.equal(memory.entries.length, 5, "four from the model and the locked decision");
  const decision = memory.entries.find((entry) => entry.section === "decisions");
  assert.deepEqual(decision.refs, ["decision:d-001"]);
  assert.equal(decision.from, 9, "a decision about chapter 9 is not told before it");
  assert.equal(memory.covered, 2);
  assert.ok(memory.sources["resume:001-the-arrival"] && memory.sources.book && memory.sources.decisions && memory.sources.secrets);
  assert.equal(log.entries.length, 1);
  assert.equal(log.entries[0].mode, "patch");
  assert.equal(log.entries[0].event.kind, "chapter-approved");
  assert.equal(log.entries[0].cost, 0.001);
  assert.equal(log.entries[0].currency, "USD");
  assert.equal(log.spend[0].month, memoryMonth(NOW));
  assert.equal(store.commits.at(-1).message.startsWith("Book memory: chapter approved 2"), true);
  assert.deepEqual(store.commits.at(-1).paths, [BOOK_MEMORY_FILE, BOOK_MEMORY_LOG_FILE]);
  assert.equal(readBookMemory(store.files.get(BOOK_MEMORY_FILE)).problems.length, 0);
  assert.equal((await engine.memoryStaleness(memory.sources, await loadMemorySources(store))).current, true);
});

test("stale detection is exact by hash: nothing changed is no call; one changed summary is read alone; a decision or a secret needs no model", async () => {
  const store = book();
  const ai = patchAi((request) => (request.user.includes("chapter:3") ? { summary: "Chapter 3.", ops: [{ op: "modify", id: /\[(m-\d+)\][^\n]*Mira is back/.exec(request.user)[1], text: "Mira now tells Orrin nothing.", refs: ["chapter:3"] }] } : FIRST_PATCH));
  const ports = { store, ai, now: () => NOW };
  await updateBookMemory(ports, { kind: "chapter-approved", ref: "2" });
  assert.equal((await updateBookMemory(ports, { kind: "editorial-run-ended" })).status, "current");
  assert.equal(ai.calls.length, 1);

  store.write("resumes/chapters/003-the-storm.md", resume("A storm closes the harbor and Mira confides in no one."));
  const before = await loadMemorySources(store);
  assert.deepEqual(memoryStaleness((await loadBookMemory(store)).memory.sources, before), { changed: ["resume:003-the-storm"], chapters: [3], current: false });
  const updated = await updateBookMemory(ports, { kind: "chapter-approved", ref: "3" });
  assert.equal(updated.status, "updated");
  assert.equal(ai.calls.length, 2);
  assert.match(ai.calls[1].user, /### chapter:3/);
  assert.doesNotMatch(ai.calls[1].user, /### chapter:1/, "only the chapter that changed is read");
  assert.ok((await loadBookMemory(store)).memory.entries.some((entry) => entry.text === "Mira now tells Orrin nothing."));

  store.write("bible/decisions.md", store.files.get("bible/decisions.md").replace("status: locked", "status: open"));
  const free = await updateBookMemory(ports, { kind: "decision-locked", ref: "d-001" });
  assert.equal(free.status, "current");
  assert.equal(ai.calls.length, 2, "no model for a decision");
  const { memory, log } = await loadBookMemory(store);
  assert.ok(!memory.entries.some((entry) => entry.section === "decisions"), "a decision that is not locked any more leaves the memory");
  assert.equal(log.entries.at(-1).mode, "decisions");
  assert.equal(log.entries.at(-1).cost, 0);
});

test("an update that the model cannot do never blocks: it is told and logged, and the memory is behind", async () => {
  const store = book();
  const ai = createFakeAutopilotAi({ failOn: { call: 1, error: new Error("provider down") } });
  const result = await updateBookMemory({ store, ai, now: () => NOW }, { kind: "chapter-approved", ref: "2" });
  assert.equal(result.status, "failed");
  assert.deepEqual(result.behind && { events: result.behind.events, reason: result.behind.reason }, { events: 1, reason: "failed" });
  const { memory, log } = await loadBookMemory(store);
  assert.equal(log.entries[0].mode, "failed");
  assert.equal(memory.behind.events, 1);
  const retry = await updateBookMemory({ store, ai: patchAi(() => FIRST_PATCH), now: () => NOW }, { kind: "catch-up" });
  assert.equal(retry.status, "updated");
  assert.equal((await loadBookMemory(store)).memory.behind, undefined);
});

// ─── The limits ────────────────────────────────────────────────────────────

test("the monthly limit stops the updates: the memory is behind by the events it missed, nothing is asked of the model, and a new month or a higher limit resumes it", async () => {
  const store = book();
  const ai = patchAi(() => FIRST_PATCH);
  const ports = { store, ai, now: () => NOW };
  await updateBookMemory(ports, { kind: "chapter-approved", ref: "2" });
  assert.equal(memoryBudgetReport((await loadBookMemory(store)).memory, (await loadBookMemory(store)).log, NOW).spent, 0.001);
  await setBookMemoryLimits(ports, { monthly: 0.001, currency: "USD" });

  store.write("resumes/chapters/003-the-storm.md", resume("A storm closes the harbor and Mira confides in no one."));
  const blocked = await updateBookMemory(ports, { kind: "chapter-approved", ref: "3" });
  assert.equal(blocked.status, "blocked");
  assert.equal(ai.calls.length, 1);
  store.write("resumes/chapters/004-the-flood.md", resume("The flood reaches the lower quarter and the council hides."));
  assert.equal((await updateBookMemory(ports, { kind: "chapter-approved", ref: "4" })).behind.events, 2);
  let { memory, log } = await loadBookMemory(store);
  assert.deepEqual({ events: memory.behind.events, reason: memory.behind.reason }, { events: 2, reason: "monthly-cap" });
  assert.equal(log.entries.filter((entry) => entry.mode === "skipped").length, 2);
  const report = memoryBudgetReport(memory, log, NOW);
  assert.equal(report.behind.events, 2);
  assert.equal(report.lastUpdate.mode, "patch");

  // Writing is never blocked: the memory only waits. A new month resumes it, and one update reads everything that is stale.
  const nextMonth = new Date("2027-01-02T09:00:00.000Z");
  const resumed = await updateBookMemory({ ...ports, now: () => nextMonth }, { kind: "chapter-approved", ref: "5" });
  assert.equal(resumed.status, "updated");
  assert.match(ai.calls.at(-1).user, /### chapter:3[\s\S]*### chapter:4/);
  ({ memory } = await loadBookMemory(store));
  assert.equal(memory.behind, undefined);

  // The limit raised resumes a memory that is behind at once.
  store.write("resumes/chapters/005-the-vote.md", resume("The council votes and Mira stands alone against it."));
  assert.equal((await updateBookMemory({ ...ports, now: () => nextMonth }, { kind: "chapter-approved", ref: "5" })).status, "blocked");
  const raised = await setBookMemoryLimits({ ...ports, now: () => nextMonth }, { monthly: 10, currency: "USD" });
  assert.equal(raised.status, "updated");
  assert.equal((await loadBookMemory(store)).memory.behind, undefined);
});

test("the limit of one update is checked against the estimate before the call; without an estimate the update is made and marked as over the limit", async () => {
  const store = book();
  const ai = patchAi(() => FIRST_PATCH);
  const base = { store, ai, now: () => NOW };
  await setBookMemoryLimits(base, { perUpdate: 0.0005, currency: "USD" });
  const refused = await updateBookMemory({ ...base, estimate: async () => ({ cost: 0.01, currency: "USD" }) }, { kind: "chapter-approved", ref: "2" });
  assert.equal(refused.status, "blocked");
  assert.equal(refused.behind.reason, "update-cap");
  assert.equal(ai.calls.length, 0);
  const allowed = await updateBookMemory({ ...base, estimate: async () => ({ cost: 0.0001, currency: "USD" }) }, { kind: "catch-up" });
  assert.equal(allowed.status, "updated");
  const store2 = book();
  await setBookMemoryLimits({ store: store2, ai, now: () => NOW }, { perUpdate: 0.0005, currency: "USD" });
  const late = await updateBookMemory({ store: store2, ai, now: () => NOW }, { kind: "chapter-approved", ref: "2" });
  assert.equal(late.entry.overCap, true, "the call cost 0.001 USD, over 0.0005");
});

// ─── Rebuild, the description, the author's changes ────────────────────────

test("the rebuild starts over and keeps what the author keeps; it says what it will cost; the limits do not stop it and its cost counts in the month", async () => {
  const store = book();
  const ports = { store, ai: patchAi(() => FIRST_PATCH), now: () => NOW };
  await updateBookMemory(ports, { kind: "chapter-approved", ref: "2" });
  const first = (await loadBookMemory(store)).memory;
  const pinnedId = idOf(first, "Orrin keeps the lighthouse key");
  const excludedId = idOf(first, "The ledger Mira found");
  await changeBookMemory(ports, { kind: "pin", id: pinnedId });
  await changeBookMemory(ports, { kind: "exclude", id: excludedId });
  await changeBookMemory(ports, { kind: "add", section: "style", text: "Never explain the tide." });
  await setBookMemoryLimits(ports, { monthly: 0, currency: "USD" });
  const rebuildAi = patchAi(() => ({ summary: "Rebuilt.", ops: [{ op: "add", section: "characters", text: "Mira, who stopped trusting Orrin.", refs: ["chapter:2"] }, { op: "add", section: "facts", text: "Orrin keeps the lighthouse key.", refs: ["chapter:1"] }, { op: "modify", id: "m-001", text: "ignored", refs: ["chapter:1"] }] }));
  const estimate = await estimateBookMemoryRebuild({ ...ports, ai: rebuildAi, estimate: async () => ({ cost: 0.02, currency: "USD" }) });
  assert.equal(estimate.chapters, 2);
  assert.equal(estimate.cost, 0.02);
  assert.ok(estimate.inputTokens > 100);
  assert.equal(rebuildAi.calls.length, 0, "an estimate asks nothing");
  const result = await rebuildBookMemory({ ...ports, ai: rebuildAi });
  assert.equal(result.status, "updated");
  const { memory, log } = await loadBookMemory(store);
  const texts = memory.entries.map((entry) => entry.text);
  assert.ok(texts.includes("Never explain the tide."), "what the author wrote stays");
  assert.ok(memory.entries.find((entry) => entry.id === pinnedId).pinned, "a pinned entry stays");
  assert.ok(memory.entries.find((entry) => entry.id === excludedId).excluded, "an excluded one too");
  assert.ok(texts.includes("Mira, who stopped trusting Orrin."));
  assert.ok(!texts.includes("Mira is back in the harbor, wary of Orrin."), "what the model made before is gone");
  assert.equal(texts.filter((text) => text === "Orrin keeps the lighthouse key.").length, 1, "a pinned fact is not added twice");
  assert.equal(log.entries.at(-1).mode, "rebuild");
  assert.equal(log.spend.find((item) => item.month === memoryMonth(NOW)).updates >= 2, true);
});

test("the model may only propose a better description, as a draft of the Synopsis; the description stays the author's", async () => {
  const store = book();
  const description = store.files.get("outline/book.md");
  const ai = patchAi(() => ({ ...FIRST_PATCH, description_proposal: { body: "A glassmaker's daughter, back in a harbor town that keeps the light, learns that the tide tells the truth the council hides.", note: "The book is now about the council." } }));
  const result = await updateBookMemory({ store, ai, now: () => NOW }, { kind: "chapter-approved", ref: "2" });
  assert.equal(result.status, "updated");
  assert.equal(store.files.get("outline/book.md"), description, "the description is untouched");
  const drafts = [...store.files.keys()].filter((path) => path.startsWith("editorial/candidates/synopsis/"));
  assert.equal(drafts.length, 1);
  const candidate = engine.readSynopsisCandidate(store.files.get(drafts[0]), drafts[0]).value;
  assert.equal(candidate.target.kind, "book");
  assert.equal(candidate.status, "proposed");
  assert.match(candidate.body, /tide tells the truth/);
  assert.equal(result.entry.proposal, candidate.id);
  assert.ok(store.commits.at(-1).paths.includes(drafts[0]), "in the same commit as the update");
  // The same proposal is not made twice.
  store.write("resumes/chapters/003-the-storm.md", resume("A storm closes the harbor and Mira confides in no one."));
  await updateBookMemory({ store, ai, now: () => NOW }, { kind: "chapter-approved", ref: "3" });
  assert.equal([...store.files.keys()].filter((path) => path.startsWith("editorial/candidates/synopsis/")).length, 1);
});

test("the author's change is recorded in the log and the entry is the author's from then on; a change that cannot be made says why", async () => {
  const store = book();
  const ports = { store, ai: patchAi(() => FIRST_PATCH), now: () => NOW };
  await updateBookMemory(ports, { kind: "chapter-approved", ref: "2" });
  const miraId = idOf((await loadBookMemory(store)).memory, "Mira is back");
  assert.deepEqual(await changeBookMemory(ports, { kind: "edit", id: miraId, text: "Mira, home again, trusts no one." }), { ok: true, id: miraId });
  assert.deepEqual(await changeBookMemory(ports, { kind: "edit", id: "m-999", text: "x" }), { ok: false, problem: "unknown-entry" });
  const { memory, log } = await loadBookMemory(store);
  assert.equal(memory.entries.find((entry) => entry.id === miraId).by, "author");
  assert.deepEqual([log.entries.at(-1).mode, log.entries.at(-1).event.kind, log.entries.at(-1).modified], ["author", "author-edit", [miraId]]);
  const again = await updateBookMemory({ ...ports, ai: patchAi(() => ({ summary: "x", ops: [{ op: "remove", id: miraId }] })) }, { kind: "catch-up" });
  assert.equal(again.status, "current", "nothing stale: the author's entry is untouched and no model is asked");
  assert.equal(readMemoryLog(store.files.get(BOOK_MEMORY_LOG_FILE)).problems.length, 0);
});

test("an edit of the memory during an update is not lost: the patch is applied to the file as it is when it is committed", async () => {
  const store = book();
  const ports = { store, ai: patchAi(() => FIRST_PATCH), now: () => NOW };
  await updateBookMemory(ports, { kind: "chapter-approved", ref: "2" });
  store.write("resumes/chapters/003-the-storm.md", resume("A storm closes the harbor and Mira confides in no one."));
  let interfered = false;
  store.beforeCommit = async () => {
    if (interfered) return;
    interfered = true;
    const current = readBookMemory(store.files.get(BOOK_MEMORY_FILE)).memory;
    store.write(BOOK_MEMORY_FILE, serializeBookMemory(applyAuthorMemoryChange(current, { kind: "pin", id: idOf(current, "Orrin keeps the lighthouse key") }, { now: NOW, secrets: [] }).memory, "en"));
  };
  const ai = patchAi(() => ({ summary: "s", ops: [{ op: "add", section: "facts", text: "A storm closed the harbor.", refs: ["chapter:3"] }] }));
  const result = await updateBookMemory({ ...ports, ai }, { kind: "chapter-approved", ref: "3" });
  assert.equal(result.status, "updated");
  const { memory } = await loadBookMemory(store);
  assert.ok(memory.entries.find((entry) => entry.id === idOf(memory, "Orrin keeps the lighthouse key")).pinned);
  assert.ok(memory.entries.some((entry) => entry.text === "A storm closed the harbor."));
});

// ─── The autopilot keeps it up to date ─────────────────────────────────────

test("a host that keeps the memory has it brought up to date when a chapter is approved, in the commit before the book is published; a host that does not gets none and no extra call", async () => {
  const run = async (bookMemory) => {
    const store = new MemoryBookStore(seedBookFiles({ chapters: 1 }));
    const ai = createFakeAutopilotAi({
      answer: (request) => (request.json?.name === "book_memory_patch"
        ? { summary: "Chapter 1.", ops: [{ op: "add", section: "facts", text: "Mira confronts Orrin at the harbor.", refs: ["chapter:1"] }] }
        : undefined),
    });
    const instance = new engine.AutopilotSession({ bookId: "b", store, ai, host: "server", hostLabel: "t", retryDelayMs: 0, ...(bookMemory ? { bookMemory } : {}) });
    const quality = { version: 1, chapter: { directorMinimum: 1, readers: null, wildcards: null }, book: { directorMinimum: 1, readers: null, wildcards: null } };
    await instance.start({ brief: { idea: "A harbor built on glass hides a lie.", targetChapters: 1, scenesPerChapter: 1, wordsPerScene: 200 }, options: { maxReaders: 1, review: { quality } } });
    for (;;) {
      await instance.waitForIdle();
      const state = (await instance.snapshot()).state;
      const gates = Object.values(state?.planning?.gates ?? {}).filter((gate) => gate.status === "waiting-author");
      if (!gates.length) break;
      for (const gate of gates) await instance.acknowledgePlanningGate({ gate: gate.kind, revision: gate.revision, contentDigest: gate.contentDigest });
      await instance.start();
    }
    return { store, ai, state: (await instance.snapshot()).state };
  };
  const on = await run(true);
  assert.equal(on.state.status, "completed");
  const { memory, log } = await loadBookMemory(on.store);
  assert.ok(memory.entries.some((entry) => entry.text === "Mira confronts Orrin at the harbor."));
  assert.equal(log.entries[0].event.kind, "chapter-approved");
  assert.ok(on.ai.calls.some((call) => call.label === "memory:update"));
  const off = await run(false);
  assert.ok(!off.store.files.has(BOOK_MEMORY_FILE));
  assert.ok(!off.ai.calls.some((call) => call.label === "memory:update"));
});

test("the calls the book memory makes are the run's calls: its stats count every request the model got, the memory's included, in the state the run leaves", async () => {
  const run = async (bookMemory) => {
    const store = new MemoryBookStore(seedBookFiles({ chapters: 1 }));
    const ai = createFakeAutopilotAi({
      answer: (request) => (request.json?.name === "book_memory_patch"
        ? { summary: "Chapter 1.", ops: [{ op: "add", section: "facts", text: "Mira confronts Orrin at the harbor.", refs: ["chapter:1"] }] }
        : undefined),
    });
    const instance = new engine.AutopilotSession({ bookId: "b", store, ai, host: "server", hostLabel: "t", retryDelayMs: 0, ...(bookMemory ? { bookMemory } : {}) });
    const quality = { version: 1, chapter: { directorMinimum: 1, readers: null, wildcards: null }, book: { directorMinimum: 1, readers: null, wildcards: null } };
    await instance.start({ brief: { idea: "A harbor built on glass hides a lie.", targetChapters: 1, scenesPerChapter: 1, wordsPerScene: 200 }, options: { maxReaders: 1, review: { quality } } });
    for (;;) {
      await instance.waitForIdle();
      const state = (await instance.snapshot()).state;
      const gates = Object.values(state?.planning?.gates ?? {}).filter((gate) => gate.status === "waiting-author");
      if (!gates.length) break;
      for (const gate of gates) await instance.acknowledgePlanningGate({ gate: gate.kind, revision: gate.revision, contentDigest: gate.contentDigest });
      await instance.start();
    }
    return { store, ai, state: (await instance.snapshot()).state };
  };
  const on = await run(true);
  assert.equal(on.state.status, "completed");
  assert.ok(on.ai.calls.some((call) => call.label === "memory:update"), "the memory made a call");
  assert.equal(on.state.stats.aiCalls, on.ai.calls.length, "the run's count is the number of requests the model got");
  const off = await run(false);
  assert.equal(off.state.stats.aiCalls, off.ai.calls.length);
});
