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

    invalid(await rpc.call("editorial_start", { preset: "brainstorm", auditors: Array.from({ length: 41 }, (_, index) => `auditor:custom:a${index}`) }), /auditors/);
    // The limits are the engine's (16 Provocateurs and Guardians, 40 readers and auditors): one more is refused by the schema.
    invalid(await rpc.call("editorial_start", { preset: "brainstorm", provocateurs: Array.from({ length: 17 }, (_, index) => `voice-${index}`) }), /provocateurs/);
    invalid(await rpc.call("editorial_start", { preset: "brainstorm", guardians: Array.from({ length: 17 }, (_, index) => `voice-${index}`) }), /guardians/);
    invalid(await rpc.call("editorial_start", { preset: "brainstorm", readers: Array.from({ length: 41 }, (_, index) => `reader-${index}`) }), /readers/);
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

test("editorial_start lists and starts the Scripting presets: a chapter's Scripts, and one scene's Script (or prose) named by `scene`; a scene the book does not have is said", async () => {
  await withServer(async (server, client) => {
    const { rpc, bookId } = await mcpFixture(server, client);
    const listed = (await rpc.request("tools/list", {})).json.result.tools.find((tool) => tool.name === "editorial_start");
    assert.ok(listed.inputSchema.properties.preset.enum.includes("scene-scripting") && listed.inputSchema.properties.preset.enum.includes("chapter-scripting"));
    assert.match(listed.description, /chapter-scripting, scene-scripting/);
    assert.equal(listed.inputSchema.properties.scene.type, "string");

    const scene = done(await rpc.call("editorial_start", { preset: "scene-scripting", scene: "001-arrival#002-the-letter", mode: "evaluate", readers: ["standard-general"], maxCalls: 2 }));
    let { config } = await runFile(server, scene.started);
    assert.equal(config.preset, "scene-scripting");
    assert.deepEqual([config.scope.kind, config.scope.ref, config.scope.chapter], ["scene", "scene:001-arrival#002-the-letter", 1]);
    assert.match(config.scope.label, /The Letter/);
    await finished(client, bookId);

    const chapter = done(await rpc.call("editorial_start", { preset: "chapter-scripting", chapter: 2, mode: "evaluate", maxCalls: 2 }));
    ({ config } = await runFile(server, chapter.started));
    assert.deepEqual([config.preset, config.scope.kind, config.scope.ref, config.scope.chapter], ["chapter-scripting", "chapter", "chapter:2", 2]);
    await finished(client, bookId);

    // A scene of prose too: `scene` is the scope of every preset about a scene.
    const prose = done(await rpc.call("editorial_start", { preset: "scene-writing", scene: "001-arrival#001-the-quay", mode: "review", maxCalls: 1 }));
    ({ config } = await runFile(server, prose.started));
    assert.deepEqual([config.preset, config.scope.kind, config.scope.ref], ["scene-writing", "scene", "scene:001-arrival#001-the-quay"]);
    await finished(client, bookId);

    const commits = commitCount(server);
    refused(await rpc.call("editorial_start", { preset: "scene-scripting", scene: "001-arrival#009-nowhere" }), "not_found", /009-nowhere/);
    refused(await rpc.call("editorial_start", { preset: "scene-scripting", scene: "001-arrival" }), "invalid_input", /chapter's folder and the scene/);
    refused(await rpc.call("editorial_start", { preset: "scene-scripting", chapter: 1 }), "invalid_input", /does not work on a chapter/);
    assert.equal(commitCount(server), commits, "nothing is created for a request that is refused");
  });
});

test("editorial_start: `noCallLimit` asks for no limit on the calls of the run; `maxCalls` is a limit; the default is the engine's 200; both together are refused", async () => {
  await withServer(async (server, client) => {
    const { rpc, bookId } = await mcpFixture(server, client);
    const listed = (await rpc.request("tools/list", {})).json.result.tools.find((tool) => tool.name === "editorial_start");
    assert.equal(listed.inputSchema.properties.noCallLimit.type, "boolean");
    assert.match(listed.inputSchema.properties.noCallLimit.description, /No limit on the model calls of the run/);
    assert.match(listed.inputSchema.properties.noCallLimit.description, /rounds.*Director.*other limits/);
    assert.deepEqual([listed.inputSchema.properties.maxCalls.type, listed.inputSchema.properties.maxCalls.minimum, listed.inputSchema.properties.maxCalls.maximum], ["integer", 1, 5000]);
    assert.match(listed.inputSchema.properties.maxCalls.description, /noCallLimit/);
    assert.match(listed.description, /noCallLimit/);

    const free = done(await rpc.call("editorial_start", { preset: "brainstorm", chapter: 1, noCallLimit: true }));
    const { config: freeConfig } = await runFile(server, free.started);
    assert.equal("maxCalls" in freeConfig.limits, false, "no calls limit is saved as none");
    assert.equal(freeConfig.limits.maxRetries, 1);
    await finished(client, bookId);

    const usual = done(await rpc.call("editorial_start", { preset: "brainstorm", chapter: 1 }));
    assert.equal((await runFile(server, usual.started)).config.limits.maxCalls, 200, "nothing said: the engine's default");
    await finished(client, bookId);

    const limited = done(await rpc.call("editorial_start", { preset: "brainstorm", chapter: 1, maxCalls: 5000 }));
    assert.equal((await runFile(server, limited.started)).config.limits.maxCalls, 5000);
    await finished(client, bookId);

    // `false` says nothing: it is the same as leaving it out, so it may come with a limit.
    const notFree = done(await rpc.call("editorial_start", { preset: "brainstorm", chapter: 1, noCallLimit: false, maxCalls: 7 }));
    assert.equal((await runFile(server, notFree.started)).config.limits.maxCalls, 7);
    await finished(client, bookId);

    const commits = commitCount(server);
    refused(await rpc.call("editorial_start", { preset: "brainstorm", chapter: 1, noCallLimit: true, maxCalls: 50 }), "invalid_input", /noCallLimit.*maxCalls|maxCalls.*noCallLimit/);
    assert.equal(commitCount(server), commits, "nothing is created for a request that is refused");
    invalid(await rpc.call("editorial_start", { preset: "brainstorm", maxCalls: 0 }), /maxCalls/);
    invalid(await rpc.call("editorial_start", { preset: "brainstorm", maxCalls: 5001 }), /maxCalls/);
    invalid(await rpc.call("editorial_start", { preset: "brainstorm", maxCalls: 1.5 }), /maxCalls/);
    invalid(await rpc.call("editorial_start", { preset: "brainstorm", maxCalls: null }), /maxCalls/);
    invalid(await rpc.call("editorial_start", { preset: "brainstorm", noCallLimit: "yes" }), /noCallLimit/);
    assert.equal(commitCount(server), commits);
  });
});
