import test from "node:test";
import assert from "node:assert/strict";
import { captureDecision, setDecisionStatus, readBibleDecisions, renderMarkdown, wholeDesignPatch, serializeOutlineChapter } from "narrarium-engine";
import { withServer } from "./helpers.mjs";
import { mcpFixture } from "./mcp-helpers.mjs";
import { done, onDisk, refused, invalid } from "./mcp-outline-helpers.mjs";

// The tools of the Bible through a book's MCP endpoint: read_bible (what the book agreed, the threads as the engine reads them), read_design (the design of every chapter
// and the checks), edit_bible (decisions captured OPEN and questions asked open, only the author locks and answers, in the app; the threads are edit_network's), and
// autopilot_resume, which only resumes.

const NOW = new Date("2026-11-28T08:00:00.000Z");
const lockedLog = () => setDecisionStatus(captureDecision(null, { decision: "Elio is the keeper's son.", reason: "The second act depends on it.", chapters: [3], by: "author" }, NOW).content, "d-001", "locked");

const entry = (number, design) => ({ path: `outline/chapters/${String(number).padStart(3, "0")}.md`, content: serializeOutlineChapter({ number, title: `Chapter ${number}`, body: `Summary ${number}`, design: wholeDesignPatch(design), origin: "author" }) });

/** `bible/threads.md` as the engine writes it: one thread with its points. */
const THREADS = renderMarkdown({
  type: "bible",
  id: "bible:threads",
  title: "Threads",
  schema_version: 2,
  threads: [{
    id: "t-001",
    title: "The keeper's lamp",
    kind: "mystery",
    priority: "essential",
    status: "active",
    points: [
      { id: "p-clue000001", role: "clue", target: "chapter:1", design_status: "approved", prose_status: "not_written", instruction: "The lamp burns at noon." },
      { id: "p-reve000002", role: "reveal", target: "chapter:2", design_status: "proposed", prose_status: "not_written", instruction: "The keeper lights it for the drowned." },
    ],
  }],
}, "");

async function seeded(server, client, extra = []) {
  const fixture = await mcpFixture(server, client);
  await client.commitFiles(fixture.bookId, [
    { path: "bible/decisions.md", content: lockedLog() },
    { path: "bible/threads.md", content: THREADS },
    { path: "bible/themes.md", content: "---\ntype: bible\nid: bible:themes\nthemes:\n  - truth\ntone: Tense\naudience: Adults\n---\n" },
    entry(1, { goal: "Open", pov: ["Mira"], events: ["She lands"], ending: "A door closes" }),
    entry(2, { goal: "Turn", pov: ["Mira"], events: ["The storm"], reveals: ["secret:the-keeper"], ending: "x" }),
    entry(3, { clues: ["A wet footprint"] }),
    ...extra,
  ], "the bible");
  return fixture;
}

test("read_bible gives the decisions with the locked ones, the open questions, the threads with their points, the themes, the tone, the audience and the timeline; one part at a time too", async () => {
  await withServer(async (server, client) => {
    const { rpc } = await seeded(server, client);
    const data = done(await rpc.call("read_bible"));
    assert.deepEqual(data.decisions.items.map((item) => [item.id, item.status, item.by]), [["d-001", "locked", "author"]]);
    assert.equal(data.decisions.locked, 1);
    assert.equal(data.questions.open, 0);
    assert.deepEqual(data.threads.items.map((thread) => [thread.id, thread.title, thread.kind, thread.priority, thread.status]), [["t-001", "The keeper's lamp", "mystery", "essential", "active"]]);
    assert.deepEqual(data.threads.items[0].points.map((point) => [point.id, point.role, point.target, point.designStatus, point.proseStatus, point.instruction]), [
      ["p-clue000001", "clue", "chapter:1", "approved", "not_written", "The lamp burns at noon."],
      ["p-reve000002", "reveal", "chapter:2", "proposed", "not_written", "The keeper lights it for the drowned."],
    ]);
    assert.match(data.threads.hash, /^[0-9a-f]{64}$/);
    assert.equal(data.threads.problems, undefined);
    assert.deepEqual(data.themes, { themes: ["truth"], tone: "Tense", audience: "Adults", hash: data.themes.hash });
    assert.deepEqual(data.timeline.map((event) => [event.slug, event.date]), [["founding", "0001"]]);
    const only = done(await rpc.call("read_bible", { part: "themes" }));
    assert.deepEqual(Object.keys(only), ["themes"]);
    invalid(await rpc.call("read_bible", { part: "everything" }));
  });
});

test("read_bible reads no thread from a threads file that is not of version 2: it says why, and converts nothing", async () => {
  await withServer(async (server, client) => {
    const { rpc, bookId } = await seeded(server, client);
    const old = renderMarkdown({ type: "bible", id: "bible:threads", title: "Threads", threads: [{ id: "t-001", title: "The keeper's watch", setup: { chapter: 1, note: "The watch stops." }, status: "paid" }] }, "");
    await client.commitFiles(bookId, [{ path: "bible/threads.md", content: old }], "a threads file of the first format");
    const { threads } = done(await rpc.call("read_bible", { part: "threads" }));
    assert.deepEqual(threads.items, []);
    assert.ok(threads.problems?.length > 0, JSON.stringify(threads));
    assert.equal(await onDisk(server, "bible/threads.md"), old, "the file is left as it is");
  });
});

test("read_design gives the design of each chapter with the fields it lacks, and the findings of the checks, in words", async () => {
  await withServer(async (server, client) => {
    const { rpc } = await seeded(server, client);
    const data = done(await rpc.call("read_design"));
    assert.deepEqual(data.chapters.map((chapter) => [chapter.number, chapter.gaps]), [[1, []], [2, []], [3, ["goal", "pov", "events", "ending"]]]);
    assert.equal(data.total, 3);
    assert.ok(data.findings.some((finding) => finding.code === "design-incomplete" && finding.chapter === 3));
    assert.ok(data.findings.every((finding) => typeof finding.text === "string" && finding.text.length > 0));
    // The secret the entry reveals in chapter 2 (the book's secret has known_from chapter 2): not told too early.
    const range = done(await rpc.call("read_design", { from: 2, to: 2, findings: false }));
    assert.deepEqual(range.chapters.map((chapter) => chapter.number), [2]);
    assert.equal(range.findings, undefined);
    const paged = done(await rpc.call("read_design", { limit: 1 }));
    assert.deepEqual([paged.chapters.length, paged.nextFrom], [1, 2]);
  });
});

test("edit_bible captures a decision OPEN (never locked, whatever the client does), adds an open question, the themes and the rules, as one commit, and keeps the locked decision", async () => {
  await withServer(async (server, client) => {
    const { rpc } = await seeded(server, client);
    const answer = done(await rpc.call("edit_bible", {
      decisions: [{ decision: "Mara is the narrator.", reason: "Chosen with the author.", chapters: [1], avoid: ["Orrin narrates"] }],
      questions: [{ question: "Who sent the letter?", chapters: [5] }],
      tone: "Melancholic",
      rules: ["Glass remembers"],
    }));
    assert.equal(answer.edited, true);
    assert.deepEqual(answer.files.sort(), ["bible/decisions.md", "bible/themes.md", "bible/world.md"]);
    const log = readBibleDecisions(await onDisk(server, "bible/decisions.md")).value;
    assert.deepEqual(log.decisions.map((decision) => [decision.id, decision.status]), [["d-001", "locked"], ["d-002", "open"]]);
    assert.deepEqual(log.questions.map((question) => [question.id, question.status, question.chapters]), [["q-001", "open", [5]]]);
    assert.match(await onDisk(server, "bible/themes.md"), /tone: Melancholic[\s\S]*audience: Adults/);
    assert.match(await onDisk(server, "bible/world.md"), /Glass remembers/);
    assert.equal(await onDisk(server, "bible/threads.md"), THREADS, "the threads are not edit_bible's");
    assert.deepEqual(done(await rpc.call("edit_bible", {})).edited, false);
  });
});

test("edit_bible takes no threads: they are changed with edit_network, as its description says", async () => {
  await withServer(async (server, client) => {
    const { rpc } = await seeded(server, client);
    invalid(await rpc.call("edit_bible", { threads: [{ title: "The keeper's watch", setupChapter: 2 }] }), /`threads` is not a property of this tool/);
    invalid(await rpc.call("edit_bible", { threads: [{ id: "t-001", payoffChapter: 9, status: "paid" }] }), /`threads` is not a property of this tool/);
    assert.equal(await onDisk(server, "bible/threads.md"), THREADS, "nothing written");
    const { tools } = (await rpc.request("tools/list", {})).json.result;
    const editBible = tools.find((tool) => tool.name === "edit_bible");
    assert.equal(Object.hasOwn(editBible.inputSchema.properties, "threads"), false);
    assert.match(editBible.description, /edit_network/);
  });
});

test("write_file does not write bible/: it says to use edit_bible, and the files can be read", async () => {
  await withServer(async (server, client) => {
    const { rpc } = await seeded(server, client);
    refused(await rpc.call("write_file", { path: "bible/decisions.md", content: "x" }), "forbidden", /edit_bible/);
    refused(await rpc.call("write_file", { path: "bible/threads.md", content: "x" }), "forbidden", /edit_network/);
    const read = await rpc.call("read_file", { path: "bible/decisions.md" });
    assert.equal(read.isError, false, read.text);
  });
});

test("autopilot_resume only resumes: a design is not a property of it, and a book whose autopilot was never set up is said", async () => {
  await withServer(async (server, client) => {
    const { rpc } = await seeded(server, client);
    invalid(await rpc.call("autopilot_resume", { design: true }), /`design` is not a property of this tool/);
    invalid(await rpc.call("autopilot_resume", { designChapters: 6 }), /`designChapters` is not a property of this tool/);
    // The fixture's autopilot was never set up: the tool says where it can be.
    refused(await rpc.call("autopilot_resume", { steps: 1 }), "no_autopilot");
    invalid(await rpc.call("autopilot_resume", { steps: 0 }));
  });
});
