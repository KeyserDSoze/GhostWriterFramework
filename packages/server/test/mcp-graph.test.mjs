import test from "node:test";
import assert from "node:assert/strict";
import { captureDecision, parseMarkdown, readNarrativeThreads, renderMarkdown, serializeOutlineChapter, setDecisionStatus } from "narrarium-engine";
import { withServer } from "./helpers.mjs";
import { commitCount, issueToken, lastCommit, mcpClient, mcpFixture } from "./mcp-helpers.mjs";
import { done, invalid, onDisk, refused, sha } from "./mcp-outline-helpers.mjs";

// The narrative network through a book's MCP endpoint: read_network (the network as the caller may see it: a reader's projection at a threshold by
// default, the author's whole network when asked), check_network (the deterministic checks), network_impact (what a change touches) and edit_network
// (a delta of the engine, validated, committed in one commit expecting the files as they were read).

const md = (frontmatter, body = "") => renderMarkdown(frontmatter, body);
const NOW = new Date("2026-11-28T08:00:00.000Z");

// What must never reach a client that did not ask for the author's view: the title of a mystery not solved yet, the labels of its points, its
// reveal ahead and the secret it hides.
const HIDDEN = ["HEIR-TITLE-6612", "CLUE-LABEL-3391", "PAYOFF-LABEL-8820", "HEIR-SECRET-5150", "HEIR-TRUTH-4417"];

const THREADS = md({
  type: "bible",
  id: "bible:threads",
  title: "Threads",
  schema_version: 2,
  threads: [
    {
      id: "t-001",
      title: "HEIR-TITLE-6612 Who fathered Mira",
      kind: "mystery",
      priority: "essential",
      status: "open",
      secret_ref: "secret:the-heir",
      points: [
        { id: "p-clue000001", role: "clue", target: "chapter:1", design_status: "approved", prose_status: "not_written", instruction: "CLUE-LABEL-3391 The keeper hums her lullaby." },
        { id: "p-reve000003", role: "reveal", target: "chapter:3", design_status: "approved", prose_status: "not_written", instruction: "PAYOFF-LABEL-8820 The keeper says he is her father." },
      ],
    },
    {
      id: "t-002",
      title: "The brass key",
      kind: "setup",
      priority: "essential",
      status: "open",
      character_refs: ["character:mira"],
      points: [
        { id: "p-setu000001", role: "setup", target: "chapter:1", instruction: "A brass key slides out of the letter." },
        { id: "p-payo000002", role: "payoff", target: "chapter:2", instruction: "The key opens the lamp room." },
      ],
    },
    {
      id: "t-003",
      title: "The broken bell",
      kind: "promise",
      priority: "important",
      status: "open",
      points: [
        { id: "p-setu000201", role: "setup", target: "chapter:2", instruction: "The bell cracks in the storm." },
        { id: "p-lost000099", role: "callback", target: "chapter:99", instruction: "The bell rings again." },
      ],
    },
  ],
});

const THREADS_V1 = md({ type: "bible", id: "bible:threads", title: "Threads", threads: [{ id: "t-001", title: "The keeper's watch", setup: { chapter: 1, note: "The watch stops." }, status: "open" }] });

const entry = (number, title) => ({ path: `outline/chapters/${String(number).padStart(3, "0")}.md`, content: serializeOutlineChapter({ number, title, body: `What happens in chapter ${number}.`, origin: "author" }) });

/** The book of `mcpFixture` (chapters 1 and 2 written) with a Synopsis of three chapters, a secret revealed in chapter 3 and the network above. */
async function networkBook(server, client, { threads = THREADS, extra = [], ...options } = {}) {
  const fixture = await mcpFixture(server, client, options);
  await client.commitFiles(fixture.bookId, [
    entry(1, "Arrival"),
    entry(2, "The Storm"),
    entry(3, "The Heir"),
    { path: "secrets/the-heir.md", content: md({ type: "secret", id: "secret:the-heir", title: "HEIR-SECRET-5150 The heir", reveal_in: "chapter:3", holders: ["character:mira"] }, "HEIR-TRUTH-4417: the keeper is Mira's father.") },
    { path: "bible/threads.md", content: threads },
    ...extra,
  ], "the network");
  return fixture;
}

/** The whole answer of a call, every block, as one text: what a client could read in it. */
const everything = (answer) => answer.text;

test("read_network gives a reader's projection by default (at the last written chapter): nothing of a mystery not solved yet, its reveal ahead or its secret", async () => {
  await withServer(async (server, client) => {
    const { rpc } = await networkBook(server, client);
    const answer = await rpc.call("read_network");
    const data = done(answer);
    assert.equal(data.view.secrets, "threshold");
    assert.equal(data.view.position, "chapter:2", "the last written chapter");
    assert.equal(answer.blocks.length, 2, "the information, then the network as a text");
    const text = answer.blocks[1].text;
    assert.match(text, /The brass key/);
    assert.match(text, /The key opens the lamp room\./, "what the reader has read up to chapter 2 is there");
    assert.match(text, /Thread t-001/, "the mystery is there, under a neutral name");
    for (const hidden of HIDDEN) assert.ok(!everything(answer).includes(hidden), `the reader's view says «${hidden}»`);
    assert.equal(data.files["bible/threads.md"], sha(THREADS), "the hash of each file of the network, for edit_network");
    assert.equal(data.text.total, text.length);

    // An earlier threshold shows less: the payoff of chapter 2 and the secret revealed there are not read yet.
    const early = await rpc.call("read_network", { position: "1" });
    assert.equal(done(early).view.position, "chapter:1");
    assert.ok(!everything(early).includes("The key opens the lamp room."));
    assert.ok(!everything(early).includes("The Keeper's Debt"));
    for (const hidden of HIDDEN) assert.ok(!everything(early).includes(hidden), hidden);

    refused(await rpc.call("read_network", { position: "chapter:77" }), "invalid_input", /no chapter or scene/);
    refused(await rpc.call("read_network", { secrets: "author", position: "1" }), "invalid_input", /position/);
  });
});

test("read_network with secrets: author gives the author's whole network, with the warning that goes with the secrets", async () => {
  await withServer(async (server, client) => {
    const { rpc } = await networkBook(server, client);
    const answer = await rpc.call("read_network", { secrets: "author" });
    const data = done(answer);
    assert.equal(data.view.secrets, "author");
    assert.match(data.notice, /never reveal/i);
    for (const shown of ["HEIR-TITLE-6612", "CLUE-LABEL-3391", "PAYOFF-LABEL-8820", "HEIR-SECRET-5150"]) assert.ok(everything(answer).includes(shown), `the author's view says «${shown}»`);
    // The body of a secret is never in the network: the network names it, the canon entry holds its truth.
    assert.ok(!everything(answer).includes("HEIR-TRUTH-4417"));
  });
});

test("read_network around a reference, a chapter or a scene: the edges the caller may see, in pages", async () => {
  await withServer(async (server, client) => {
    const { rpc } = await networkBook(server, client);
    const around = done(await rpc.call("read_network", { focus: "thread:t-001" }));
    assert.equal(around.focus.ref, "thread:t-001");
    assert.deepEqual(around.focus.outgoing.items.map((edge) => edge.id), ["thread:t-001/point:p-clue000001"], "the reveal ahead is not an edge the reader sees");
    assert.equal(around.focus.outgoing.items[0].label, undefined, "the label of a mystery's point waits for its solution");
    const aroundAuthor = done(await rpc.call("read_network", { focus: "thread:t-001", secrets: "author" }));
    assert.ok(aroundAuthor.focus.outgoing.items.some((edge) => edge.id === "thread:t-001/point:p-reve000003"));

    const chapter = done(await rpc.call("read_network", { chapter: 1 }));
    assert.deepEqual(chapter.chapter.here.items.map((edge) => edge.id).sort(), ["thread:t-001/point:p-clue000001", "thread:t-002/point:p-setu000001"]);
    assert.deepEqual(chapter.chapter.outgoing.items.map((edge) => edge.id), ["thread:t-002/point:p-payo000002"]);
    assert.equal(chapter.text, undefined, "around a chapter the whole network is not repeated");
    const chapterAuthor = done(await rpc.call("read_network", { chapter: 1, secrets: "author" }));
    assert.ok(chapterAuthor.chapter.outgoing.items.some((edge) => edge.id === "thread:t-001/point:p-reve000003"));
    // A chapter ahead of the threshold is not in the reader's view, not even by its title.
    const ahead = await rpc.call("read_network", { chapter: 3 });
    assert.equal(done(ahead).chapter.title, undefined);
    assert.ok(!everything(ahead).includes("The Heir"));
    assert.equal(done(await rpc.call("read_network", { chapter: 3, secrets: "author" })).chapter.title, "The Heir");

    const scene = await rpc.call("read_network", { chapter: 1, scene: 1 });
    const obligations = done(scene).scene;
    assert.match(obligations.scene, /^scene:/);
    assert.equal(obligations.secrets, undefined, "the secrets ahead are the author's");
    assert.equal(obligations.limits, undefined);
    for (const hidden of HIDDEN) assert.ok(!everything(scene).includes(hidden), hidden);
    const sceneAuthor = done(await rpc.call("read_network", { chapter: 1, scene: 1, secrets: "author" })).scene;
    assert.ok(sceneAuthor.secrets.items.some((secret) => secret.slug === "the-heir"), "what the scene must not reveal");

    // Pages: a list never comes whole when a page is asked, and the text comes in pages of characters.
    const paged = done(await rpc.call("read_network", { focus: "thread:t-002", limit: 1 }));
    assert.equal(paged.focus.outgoing.items.length, 1);
    assert.equal(paged.focus.outgoing.more, true);
    const first = await rpc.call("read_network", { textLimit: 40 });
    assert.ok(first.blocks[1].text.length <= 40);
    assert.equal(done(first).text.nextOffset, first.blocks[1].text.length);
    refused(await rpc.call("read_network", { scene: 1 }), "invalid_input", /chapter/);
    refused(await rpc.call("read_network", { chapter: 40 }), "not_found");
    invalid(await rpc.call("read_network", { limit: 1000 }));
    invalid(await rpc.call("read_network", { depth: 9 }));
  });
});

test("check_network gives the checks' findings with their codes and English texts, errors first, in pages; the reader's view leaves out what would tell a secret", async () => {
  await withServer(async (server, client) => {
    const { rpc } = await networkBook(server, client);
    const author = done(await rpc.call("check_network", { secrets: "author" }));
    assert.equal(author.findings[0].severity, "error", "errors first");
    assert.equal(author.findings[0].code, "missing_ref");
    assert.match(author.findings[0].message, /chapter:99/);
    assert.ok(author.findings.some((finding) => finding.code === "missing_payoff" && /The broken bell/.test(finding.message)));
    assert.ok(author.findings.every((finding) => Array.isArray(finding.refs) && typeof finding.message === "string"));
    assert.ok(author.total >= author.findings.length && author.findings.length >= 3);

    const page = done(await rpc.call("check_network", { secrets: "author", limit: 1 }));
    assert.equal(page.findings.length, 1);
    assert.equal(page.nextOffset, 1);
    const errors = done(await rpc.call("check_network", { secrets: "author", severity: "error" }));
    assert.ok(errors.findings.length >= 1 && errors.findings.every((finding) => finding.severity === "error"));

    const reader = await rpc.call("check_network");
    const readerData = done(reader);
    assert.equal(readerData.view.secrets, "threshold");
    assert.ok(readerData.findings.some((finding) => /The broken bell/.test(finding.message)), "what the reader may see is checked as well");
    assert.ok(readerData.hidden > 0, "and how many findings wait for the author's view is said");
    for (const hidden of HIDDEN) assert.ok(!everything(reader).includes(hidden), hidden);
  });
});

test("network_impact says what removing or rewriting something touches; the reader's view keeps the secrets out", async () => {
  await withServer(async (server, client) => {
    const { rpc } = await networkBook(server, client);
    const point = done(await rpc.call("network_impact", { ref: "thread:t-002/point:p-payo000002" }));
    const thread = point.items.find((item) => item.ref === "thread:t-002");
    assert.equal(thread.severity, "blocking", "an essential thread loses its only payoff");
    assert.match(thread.reason, /only payoff/);
    assert.equal(point.change.removedPoints[0], "p-payo000002");

    const reader = await rpc.call("network_impact", { ref: "secret:the-heir" });
    for (const hidden of HIDDEN) assert.ok(!everything(reader).includes(hidden), hidden);
    assert.deepEqual(done(reader).affectedChapters, [], "the chapters of hidden items would tie the mystery to its secret");
    assert.ok(done(reader).hidden > 0);
    const author = done(await rpc.call("network_impact", { ref: "secret:the-heir", secrets: "author" }));
    assert.ok(author.items.some((item) => item.ref === "thread:t-001" && item.severity === "blocking"));

    const rewrite = done(await rpc.call("network_impact", { ref: "chapter:1", change: "rewrite", secrets: "author" }));
    assert.ok(rewrite.items.some((item) => item.ref === "thread:t-002/point:p-setu000001"));
    const capped = done(await rpc.call("network_impact", { ref: "secret:the-heir", secrets: "author", limit: 1 }));
    assert.equal(capped.items.length, 1);
    assert.ok(capped.total > 1 && capped.nextOffset === 1);
    refused(await rpc.call("network_impact", { ref: "chapter:1", change: "rewrite", secrets: "author", position: "1" }), "invalid_input", /position/);
    refused(await rpc.call("network_impact", { ref: "not a reference" }), "invalid_input");
  });
});

test("edit_network validates a delta with the engine and commits it in one commit; a new point is proposed unless the author approved it", async () => {
  await withServer(async (server, client) => {
    const { rpc } = await networkBook(server, client);
    const before = commitCount(server);
    const answer = done(await rpc.call("edit_network", {
      addPoints: [{ thread: "t-003", role: "payoff", target: "chapter:3", instruction: "The bell rings for the heir." }],
      addThreads: [{ title: "The green lantern", kind: "motif", points: [{ role: "setup", target: "chapter:2", instruction: "The lantern turns green.", designStatus: "approved" }] }],
    }));
    assert.equal(answer.edited, true);
    assert.deepEqual(answer.files, ["bible/threads.md"]);
    assert.equal(commitCount(server), before + 1, "one commit");
    assert.match(lastCommit(server), /^MCP \(Claude Code\): edit network/);
    const threads = readNarrativeThreads(await onDisk(server, "bible/threads.md")).value.threads;
    const added = threads.find((thread) => thread.id === "t-003").points.find((point) => point.target === "chapter:3");
    assert.equal(added.designStatus, "proposed", "a point an agent adds waits for the author");
    assert.equal(added.role, "payoff");
    const lantern = threads.find((thread) => thread.title === "The green lantern");
    assert.equal(lantern.id, "t-004", "the next free id");
    assert.equal(lantern.points[0].designStatus, "approved");
    assert.ok(threads.find((thread) => thread.id === "t-001").points.some((point) => point.id === "p-reve000003"), "what the delta does not name stays");

    // A change of what the network has needs the hash it was read with; a stale one writes nothing.
    refused(await rpc.call("edit_network", { updatePoints: [{ id: "p-setu000201", instruction: "The bell splits." }] }), "expected_hash_required", /read_network/);
    const stale = await rpc.call("edit_network", { updatePoints: [{ id: "p-setu000201", instruction: "The bell splits." }], expectedHashes: { threads: sha(THREADS) } });
    refused(stale, "conflict", /bible\/threads\.md/);
    assert.equal(commitCount(server), before + 1, "nothing was written");
    const current = done(await rpc.call("read_network")).files["bible/threads.md"];
    const updated = done(await rpc.call("edit_network", { updatePoints: [{ id: "p-setu000201", instruction: "The bell splits.", proseStatus: "implemented" }], removePoints: ["p-lost000099"], expectedHashes: { threads: current } }));
    assert.equal(updated.edited, true);
    const after = readNarrativeThreads(await onDisk(server, "bible/threads.md")).value.threads.find((thread) => thread.id === "t-003");
    assert.equal(after.points.find((point) => point.id === "p-setu000201").instruction, "The bell splits.");
    assert.ok(!after.points.some((point) => point.id === "p-lost000099"));

    // Refused with the engine's reasons, and nothing written.
    const count = commitCount(server);
    refused(await rpc.call("edit_network", { addPoints: [{ thread: "t-404", role: "setup", target: "chapter:1" }] }), "invalid_delta", /no thread t-404/);
    refused(await rpc.call("edit_network", { addPoints: [{ thread: "t-002", role: "clue", target: "chapter:77" }] }), "invalid_delta", /chapter:77/);
    invalid(await rpc.call("edit_network", { updatePoints: [{ id: "p-setu000201", proseStatus: "verified" }], expectedHashes: { threads: current } }), /proseStatus/);
    assert.deepEqual(done(await rpc.call("edit_network", {})).edited, false);
    assert.equal(commitCount(server), count);
  });
});

test("edit_network says a locked decision, and a client that may only read cannot call it", async () => {
  await withServer(async (server, client) => {
    const locked = setDecisionStatus(captureDecision(null, { decision: "The threads stay as they are until the draft is done.", reason: "The author is rewriting them.", files: ["bible/threads.md"], by: "author" }, NOW).content, "d-001", "locked");
    const { rpc, slug } = await networkBook(server, client, { extra: [{ path: "bible/decisions.md", content: locked }] });
    const count = commitCount(server);
    refused(await rpc.call("edit_network", { addPoints: [{ thread: "t-002", role: "callback", target: "chapter:3" }] }), "locked_decision", /d-001/);
    assert.equal(commitCount(server), count);

    const reader = mcpClient(server, slug, await issueToken(server, "Reader", ["read"]));
    refused(await reader.call("edit_network", { addPoints: [{ thread: "t-002", role: "callback", target: "chapter:3" }] }), "scope");
    assert.ok(!(await reader.list()).includes("edit_network"));
  });
});

test("edit_network never changes threads of the old format without migrate (migration_needed, with how); with migrate: true it converts the file and applies the change in ONE commit (A43)", async () => {
  await withServer(async (server, client) => {
    const { rpc } = await networkBook(server, client, { threads: THREADS_V1 });
    const count = commitCount(server);
    const answer = await rpc.call("edit_network", { addPoints: [{ thread: "t-001", role: "payoff", target: "chapter:3" }] });
    refused(answer, "migration_needed", /bible\/threads\.md is not in the multi-point format/);
    assert.match(answer.text, /migrate: true/);
    assert.match(answer.text, /Nothing was written/);
    refused(await rpc.call("edit_network", { addThreads: [{ title: "The green lantern", points: [{ role: "setup", target: "chapter:2" }] }] }), "migration_needed", /migrate: true/);
    assert.equal(commitCount(server), count);
    assert.equal(await onDisk(server, "bible/threads.md"), THREADS_V1, "never converted without being asked");

    const migrated = done(await rpc.call("edit_network", { addThreads: [{ title: "The green lantern", points: [{ role: "setup", target: "chapter:2" }] }], addPoints: [{ thread: "t-001", role: "payoff", target: "chapter:3" }], migrate: true }));
    assert.equal(commitCount(server), count + 1, "the conversion and the change are one commit");
    assert.deepEqual(migrated.migrated, { threads: 1, points: 1, converted: ["t-001"], resolved: [], kept: [] });
    assert.match(migrated.applied[0], /^bible\/threads\.md converted to the multi-point format/);
    const file = await onDisk(server, "bible/threads.md");
    const reading = readNarrativeThreads(file);
    assert.deepEqual(reading.problems, []);
    const [watch, lantern] = reading.value.threads;
    assert.deepEqual([watch.id, watch.title, watch.points[0].id, watch.points[0].role, watch.points[0].instruction], ["t-001", "The keeper's watch", "p-t001setup", "setup", "The watch stops."]);
    assert.deepEqual(watch.points.map((point) => point.role), ["setup", "payoff"], "the old setup became a point, and the new payoff is there");
    assert.equal(lantern.id, "t-002", "a new thread takes the next id after the converted ones");
  });
  await withServer(async (server, client) => {
    const { rpc } = await networkBook(server, client, { threads: THREADS_V1 });
    const count = commitCount(server);
    // The conversion alone, nothing else changed.
    const only = done(await rpc.call("edit_network", { migrate: true }));
    assert.equal(only.edited, true);
    assert.equal(only.migrated.points, 1);
    assert.equal(commitCount(server), count + 1);
    assert.equal(parseMarkdown(await onDisk(server, "bible/threads.md")).frontmatter.schema_version, 2);
    // A file in the multi-point format is not converted again.
    assert.equal(done(await rpc.call("edit_network", { migrate: true })).edited, false);
    assert.equal(commitCount(server), count + 1);
  });
  await withServer(async (server, client) => {
    const broken = md({ type: "bible", id: "bible:threads", title: "Threads", threads: [{ id: "t-001", title: "One", setup: { chapter: 1 } }, { id: "t-001", title: "Twice" }] });
    const { rpc } = await networkBook(server, client, { threads: broken });
    const count = commitCount(server);
    const answer = await rpc.call("edit_network", { addPoints: [{ thread: "t-001", role: "payoff", target: "chapter:3" }], migrate: true });
    refused(answer, "migration_refused", /the thread t-001 appears twice/);
    assert.match(answer.text, /Nothing was written/);
    assert.equal(commitCount(server), count);
    assert.equal(await onDisk(server, "bible/threads.md"), broken);
  });
});
