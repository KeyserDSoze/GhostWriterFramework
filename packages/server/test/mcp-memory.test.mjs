import test from "node:test";
import assert from "node:assert/strict";
import {
  BOOK_MEMORY_FILE,
  IDEAS_ARCHIVE_FILE,
  applyMemoryPatch,
  emptyBookMemory,
  memorySecretRule,
  serializeBookMemory,
  IDEAS_JOURNAL_FILE,
  captureDecision,
  ideaFingerprint,
  parseIdeasJournal,
  readIdeaMemory,
  recordContributionIdeas,
  serializeIdeasArchive,
  setDecisionStatus,
  setIdeaStatus,
} from "narrarium-engine";
import { withServer } from "./helpers.mjs";
import { commitCount, issueToken, lastCommit, mcpClient, mcpFixture } from "./mcp-helpers.mjs";
import { done, invalid, onDisk, refused } from "./mcp-outline-helpers.mjs";

// The editorial memory through a book's MCP endpoint: read_memory (what was proposed and decided, the journal of the room, its archive and the decisions
// of the Bible, ranked for a target, with the provenance and the history of each record) and propose_idea (a proposal of the client, recorded as
// proposed with who made it: never accepted by itself).

const NOW = new Date("2026-11-20T09:00:00.000Z");
const LATER = "2026-11-21T10:00:00.000Z";
const BELL = { title: "A drowned bell", idea: "The bell of the harbor lies under the water." };

async function memoryBook(server, client, options = {}) {
  const fixture = await mcpFixture(server, client, options);
  let journal = recordContributionIdeas(null, {
    by: "brainstorming",
    target: { kind: "chapter", label: "Chapter 1", chapter: 1 },
    ideas: [
      { role: "brainstormer", title: "The keeper's lullaby", idea: "The keeper hums a lullaby Mira knows from her childhood.", chapters: [1], target_refs: ["thread:t-002"] },
      { role: "provocateur", ...BELL, chapters: [2] },
    ],
  }, NOW);
  const ids = parseIdeasJournal(journal).entries[0].ideas.map((idea) => idea.id);
  const rejected = setIdeaStatus(journal, ids[1], "rejected", { by: "author", reason: "The bell must ring in chapter 9.", at: LATER });
  journal = rejected.content;
  const archived = {
    id: "idea-glassroad1",
    title: "The glass road",
    summary: "A road of glass leads out of town.",
    status: "accepted",
    reason: "It opens the second act.",
    by: "director",
    at: "2025-01-10T10:00:00.000Z",
    archived_at: "2026-01-01T00:00:00.000Z",
    fingerprint: ideaFingerprint({ title: "The glass road", idea: "A road of glass leads out of town." }),
    target_refs: [],
    chapters: [6],
  };
  const decisions = setDecisionStatus(captureDecision(null, { decision: "Mira never leaves the harbor before chapter 5.", reason: "The siege needs her.", chapters: [5], by: "author" }, NOW).content, "d-001", "locked");
  await client.commitFiles(fixture.bookId, [
    { path: IDEAS_JOURNAL_FILE, content: journal },
    { path: IDEAS_ARCHIVE_FILE, content: serializeIdeasArchive({ records: [archived], forgotten: [], unread: [] }) },
    { path: "bible/decisions.md", content: decisions },
  ], "the memory");
  return { ...fixture, ideas: ids };
}

test("propose_idea records the client's proposal as proposed, with who made it, and never as accepted", async () => {
  await withServer(async (server, client) => {
    const { rpc } = await memoryBook(server, client);
    const before = commitCount(server);
    const answer = done(await rpc.call("propose_idea", { title: "A second key", idea: "The letter holds a second key, for the lamp room.", why: "It ties the letter to the lighthouse.", chapter: 1, refs: ["thread:t-002"] }));
    assert.equal(answer.recorded, true);
    assert.equal(answer.status, "proposed");
    assert.equal(commitCount(server), before + 1);
    assert.match(lastCommit(server), /^MCP \(Claude Code\): propose idea/);

    const journal = parseIdeasJournal(await onDisk(server, IDEAS_JOURNAL_FILE));
    const entry = journal.entries.find((item) => item.ideas.some((idea) => idea.id === answer.id));
    const idea = entry.ideas.find((item) => item.id === answer.id);
    const memo = readIdeaMemory(idea).value;
    assert.equal(memo.status, "proposed");
    assert.deepEqual(memo.history, [], "nothing was decided");
    assert.equal(idea.decision, undefined, "no decision for the room either");
    assert.equal(memo.role, "brainstormer");
    assert.deepEqual(memo.authors.map((author) => [author.slug, author.name]), [["mcp", "Claude Code"]], "who proposed it: the client, by the name the owner gave it");
    assert.match(memo.authors[0].id, /^mcp:/);
    assert.deepEqual(memo.target_refs, ["thread:t-002"]);
    assert.equal(entry.target.chapter, 1);
    assert.equal(entry.by, "copilot", "an assistant of the author, as the journal knows them");
    // The ideas already there are kept as they were.
    assert.equal(journal.entries.flatMap((item) => item.ideas).length, 3);

    // A client cannot make a proposal anything but proposed, nor give it the author's or the Director's voice.
    invalid(await rpc.call("propose_idea", { idea: "Accept me.", status: "accepted" }), /status/);
    invalid(await rpc.call("propose_idea", { idea: "Decide me.", role: "director" }), /role/);
    invalid(await rpc.call("propose_idea", { idea: "" }), /idea/);
    refused(await rpc.call("propose_idea", { idea: "Somewhere.", refs: ["not a reference"] }), "invalid_input", /reference/);
  });
});

test("propose_idea refuses an idea that was rejected unless the client brings new evidence; a client that may only read cannot propose", async () => {
  await withServer(async (server, client) => {
    const { rpc, slug } = await memoryBook(server, client);
    const count = commitCount(server);
    refused(await rpc.call("propose_idea", BELL), "rejected_before", /chapter 9/);
    assert.equal(commitCount(server), count, "nothing was written");
    const again = done(await rpc.call("propose_idea", { ...BELL, evidence: "The author moved the siege: chapter 9 no longer exists." }));
    assert.equal(again.recorded, true);
    assert.equal(again.rejectedBefore.reason, "The bell must ring in chapter 9.");

    const reader = mcpClient(server, slug, await issueToken(server, "Reader", ["read"]));
    refused(await reader.call("propose_idea", { idea: "A new idea." }), "scope");
    assert.ok(!(await reader.list()).includes("propose_idea"));
    assert.ok((await reader.list()).includes("read_memory"));
  });
});

test("read_memory gives the records for a target, ranked, each with its provenance and its history, the archive and the decisions of the Bible included", async () => {
  await withServer(async (server, client) => {
    const { rpc, ideas } = await memoryBook(server, client);
    const all = done(await rpc.call("read_memory"));
    assert.deepEqual(all.records.map((record) => record.source).sort(), ["archive", "decision", "journal", "journal"]);
    const bell = all.records.find((record) => record.id === ideas[1]);
    assert.equal(bell.status, "rejected");
    assert.equal(bell.reason, "The bell must ring in chapter 9.");
    assert.deepEqual(bell.history.map((change) => [change.from, change.to, change.by]), [["proposed", "rejected", "author"]]);
    assert.equal(bell.provenance.askedBy, "brainstorming");
    assert.deepEqual(bell.provenance.authors.map((author) => author.role), ["provocateur"]);
    const archived = all.records.find((record) => record.source === "archive");
    assert.equal(archived.id, "idea-glassroad1");
    assert.equal(archived.provenance.archivedAt, "2026-01-01T00:00:00.000Z");
    assert.equal(all.records.find((record) => record.source === "decision").locked, true);

    const forChapter = done(await rpc.call("read_memory", { chapter: 1, refs: ["thread:t-002"] }));
    assert.equal(forChapter.records[0].id, ideas[0], "the same target first");
    assert.deepEqual(done(await rpc.call("read_memory", { statuses: ["rejected"] })).records.map((record) => record.id), [ideas[1]]);
    assert.deepEqual(done(await rpc.call("read_memory", { roles: ["brainstormer"] })).records.map((record) => record.id), [ideas[0]]);
    assert.deepEqual(done(await rpc.call("read_memory", { query: "glass road" })).records.map((record) => record.id), ["idea-glassroad1"]);
    assert.deepEqual(done(await rpc.call("read_memory", { query: "harbor bell" })).records.map((record) => record.id), [ideas[1]], "every word of the query, case and accents aside");
    assert.ok(!done(await rpc.call("read_memory", { archive: false })).records.some((record) => record.source === "archive"));

    const one = done(await rpc.call("read_memory", { limit: 1 }));
    assert.equal(one.records.length, 1);
    assert.equal(one.omitted, 3, "what is left out is counted, never dropped in silence");
    invalid(await rpc.call("read_memory", { limit: 500 }));
    invalid(await rpc.call("read_memory", { statuses: ["approved"] }));
  });
});

test("read_memory says when the journal cannot be read, instead of an empty memory", async () => {
  await withServer(async (server, client) => {
    const { rpc, bookId } = await mcpFixture(server, client);
    assert.deepEqual(done(await rpc.call("read_memory")).records, []);
    await client.commitFiles(bookId, [{ path: IDEAS_JOURNAL_FILE, content: "entries: [\n  - id: broken\n" }], "a broken journal");
    const broken = done(await rpc.call("read_memory"));
    assert.ok(broken.problems.some((problem) => /bible\/ideas\.yml/.test(problem)), JSON.stringify(broken.problems));
    refused(await rpc.call("propose_idea", { idea: "Anything." }), "unreadable", /bible\/ideas\.yml/);
  });
});

test("book_memory reads the memory of the book: the author's view, and the view at a chapter, which never carries a secret before its threshold", async () => {
  await withServer(async (server, client) => {
    const { rpc, bookId } = await mcpFixture(server, client);
    const empty = done(await rpc.call("book_memory", {}));
    assert.equal(empty.entries, 0);
    const memory = applyMemoryPatch(emptyBookMemory(), [
      { op: "add", section: "facts", text: "Mira keeps the brass key.", refs: ["chapter:1"] },
      { op: "add", section: "facts", text: "The keeper built the lighthouse to hide a debt: SECRET-TRUTH-7731.", refs: ["chapter:1", "secret:the-keeper"], secret: "the-keeper" },
      { op: "add", section: "timeline", text: "The wave comes before the bell.", refs: ["chapter:2"] },
    ], { now: NOW, secrets: [memorySecretRule({ slug: "the-keeper", title: "The Keeper's Debt", revealIn: 2 })], lastChapter: 2 }).memory;
    await client.commitFiles(bookId, [{ path: BOOK_MEMORY_FILE, content: serializeBookMemory(memory, "en") }], "the book memory");

    const author = done(await rpc.call("book_memory", { size: "extended" }));
    assert.equal(author.view, "author");
    assert.match(author.memory, /SECRET-TRUTH-7731/);
    assert.match(author.notice, /secret/i);
    const first = done(await rpc.call("book_memory", { chapter: 1 }));
    assert.equal(first.view, "chapter 1");
    assert.match(first.memory, /brass key/);
    assert.doesNotMatch(JSON.stringify(first), /SECRET-TRUTH-7731|debt|the-keeper|bell/i, "no secret before its threshold, nothing from a later chapter");
    assert.match(done(await rpc.call("book_memory", { chapter: 2 })).memory, /SECRET-TRUTH-7731/);
    invalid(await rpc.call("book_memory", { chapter: 0 }), /chapter/);
  });
});
