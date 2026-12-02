import test from "node:test";
import assert from "node:assert/strict";
import { withServer } from "./helpers.mjs";
import { finished } from "./fake-provider.mjs";
import { commitCount, issueToken, mcpClient, mcpFixture } from "./mcp-helpers.mjs";
import { done, invalid, onDisk, refused } from "./mcp-outline-helpers.mjs";

// editorial_start through a book's MCP endpoint: what the engine's request takes besides the preset, the rounds and the participants — the auditors that
// take part, the author's open notes on the chapter, the feedback of the author and of real readers, and the drafts of the Synopsis the run takes as a
// hypothesis. The engine checks them: what it finds wrong is said, and nothing is created.

const runFile = async (server, runId) => JSON.parse(await onDisk(server, `editorial/runs/${runId}/run.json`));

test("editorial_start passes the auditors, the open notes, the feedback and the assumed drafts to the run it creates", async () => {
  await withServer(async (server, client) => {
    const { rpc, bookId } = await mcpFixture(server, client);
    const answer = done(await rpc.call("editorial_start", {
      preset: "brainstorm",
      chapter: 1,
      auditors: ["auditor:show-dont-tell", "auditor:custom:harbor-voice", "auditor:evaluation-style:house-style"],
      annotations: true,
      feedback: [
        { text: "The quay scene drags before the gull.", source: "real-reader", name: "Anna, beta reader", quote: "A gull screamed twice.", protect: true },
        { text: "Keep the brass key: it pays off later.", source: "author" },
      ],
      assumes: ["cand-synopsis01"],
      maxCalls: 1,
    }));
    assert.match(answer.started, /^run-/);
    const { config } = await runFile(server, answer.started);
    assert.deepEqual(config.participants.auditors, ["auditor:show-dont-tell", "auditor:custom:harbor-voice", "auditor:evaluation-style:house-style"]);
    assert.equal(config.inputs.annotations, true);
    assert.deepEqual(config.inputs.feedback, [
      { id: "fb-1", source: "real-reader", name: "Anna, beta reader", text: "The quay scene drags before the gull.", quote: "A gull screamed twice.", protect: true },
      { id: "fb-2", source: "author", text: "Keep the brass key: it pays off later." },
    ]);
    assert.deepEqual(config.assumes, ["cand-synopsis01"]);
    assert.equal(config.createdBy, "mcp");

    // What the run was given is read back with it.
    const read = done(await rpc.call("editorial_run", { runId: answer.started }));
    assert.equal(read.inputs.feedback.length, 2);
    assert.deepEqual(read.assumes, ["cand-synopsis01"]);
    await finished(client, bookId);
  });
});

test("editorial_start says what the engine finds wrong in them, and creates nothing; the schema keeps the limits", async () => {
  await withServer(async (server, client) => {
    const { rpc, slug } = await mcpFixture(server, client);
    const before = commitCount(server);
    refused(await rpc.call("editorial_start", { preset: "brainstorm", chapter: 1, feedback: [{ text: "Keep this passage as it is.", source: "author", protect: true }] }), "invalid_input", /protects a passage but quotes none/);
    refused(await rpc.call("editorial_start", { preset: "brainstorm", chapter: 1, auditors: ["auditor:no such auditor"] }), "invalid_input", /participants\.auditors has an invalid id/);
    refused(await rpc.call("editorial_start", { preset: "brainstorm", chapter: 1, assumes: ["../outside"] }), "invalid_input", /assumes has an invalid draft id/);
    assert.equal(commitCount(server), before, "nothing was created");

    invalid(await rpc.call("editorial_start", { preset: "brainstorm", auditors: Array.from({ length: 13 }, (_, index) => `auditor:custom:a${index}`) }), /auditors/);
    invalid(await rpc.call("editorial_start", { preset: "brainstorm", feedback: [{ text: "x".repeat(4001), source: "author" }] }), /feedback\[0\]\.text/);
    invalid(await rpc.call("editorial_start", { preset: "brainstorm", feedback: Array.from({ length: 41 }, () => ({ text: "A note.", source: "author" })) }), /feedback/);
    invalid(await rpc.call("editorial_start", { preset: "brainstorm", feedback: [{ text: "A note." }] }), /source/);
    invalid(await rpc.call("editorial_start", { preset: "brainstorm", feedback: [{ text: "A note.", source: "editor" }] }), /source/);
    invalid(await rpc.call("editorial_start", { preset: "brainstorm", assumes: Array.from({ length: 21 }, (_, index) => `cand-${index}`) }), /assumes/);
    invalid(await rpc.call("editorial_start", { preset: "brainstorm", annotations: "yes" }), /annotations/);

    const writer = mcpClient(server, slug, await issueToken(server, "Writer", ["read", "write"]));
    refused(await writer.call("editorial_start", { preset: "brainstorm", feedback: [{ text: "A note.", source: "author" }] }), "scope");
  });
});

test("editorial_start with an idempotency key creates the run once: the same request sent again (after a lost answer) finds it and pays for nothing more", async () => {
  await withServer(async (server, client) => {
    const { rpc, bookId } = await mcpFixture(server, client);
    const request = { preset: "brainstorm", chapter: 1, maxCalls: 1, idempotencyKey: "client-42:tool-call-7" };
    const first = done(await rpc.call("editorial_start", request));
    assert.match(first.started, /^run-/);
    await finished(client, bookId);
    const commits = commitCount(server);
    const again = done(await rpc.call("editorial_start", request));
    assert.equal(again.started, first.started, "the same run");
    assert.equal(again.existing, true);
    assert.equal(commitCount(server), commits, "nothing created, nothing started again");
    const other = done(await rpc.call("editorial_start", { ...request, idempotencyKey: "client-42:tool-call-8" }));
    assert.notEqual(other.started, first.started);
    await finished(client, bookId);
    invalid(await rpc.call("editorial_start", { preset: "brainstorm", idempotencyKey: "short" }), /idempotencyKey/);
  });
});
