import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createFakeAutopilotAi } from "narrarium-engine/testing";
import { withServer } from "./helpers.mjs";
import { commitCount, git, mcpFixture } from "./mcp-helpers.mjs";
import { done, refused } from "./mcp-outline-helpers.mjs";

// Mandate 2 §6 and §10 (MCP parity of the Scripting area): a client of a book's MCP reads a chapter as the Scripting shows it, asks for «Generate scene
// scripts» — a PROPOSAL, through this server's AI and the router's `script` task: no Script overwritten, no prose written —, reads it beside the current
// Scripts, and relays the author's choice through the same engine services as the web app: keeping the current Scripts calls no AI and writes only the
// proposal; using it is refused when it changed since it was read, and writes the Scripts with the script ledger in one commit.

const onDisk = (server, file, bookId = "glass") => readFile(path.join(server.data.bookDirectory(bookId), file), "utf8");
const filesOfLastCommit = (server) => git(server, "glass", "show", "--name-only", "--format=", "HEAD").split("\n").filter(Boolean).sort();

test("scripting_generate makes a proposal of a chapter's Scripts; scripting_chapter and scripting_proposal read it; scripting_choose uses it with the ledger, in one commit", async () => {
  const ai = createFakeAutopilotAi();
  await withServer(async (server, client) => {
    const { rpc } = await mcpFixture(server, client);
    const prose = await onDisk(server, "chapters/001-arrival/001-the-quay.md");

    let chapter = done(await rpc.call("scripting_chapter", { chapter: "001-arrival" }));
    assert.equal(chapter.chapter.slug, "001-arrival");
    assert.deepEqual(chapter.scenes.map((scene) => [scene.slot, scene.script]), [["001-the-quay", null], ["002-the-letter", null]]);
    assert.deepEqual(chapter.proposals, []);

    const calls = ai.calls.length;
    const asked = done(await rpc.call("scripting_generate", { chapters: ["001-arrival"], prompt: "Colder, and slower." }));
    assert.equal(asked.chapters.length, 1);
    assert.equal(asked.chapters[0].status, "proposed", JSON.stringify(asked));
    assert.equal(ai.calls.length - calls, 1, "one call: the Ghostwriter writes the chapter's Scripts");
    assert.equal(ai.calls.at(-1).capability, "script");
    assert.match(ai.calls.at(-1).user, /Colder, and slower\./);
    await assert.rejects(onDisk(server, "scripts/001-arrival/001-the-quay.md"), "no Script is written by a proposal");
    assert.equal(await onDisk(server, "chapters/001-arrival/001-the-quay.md"), prose, "no prose is written");

    const id = asked.chapters[0].candidateId;
    const proposal = done(await rpc.call("scripting_proposal", { candidateId: id }));
    assert.equal(proposal.state, "pending");
    assert.equal(proposal.prompt, "Colder, and slower.");
    assert.deepEqual(proposal.added.map((scene) => scene.slot), ["001-the-quay", "002-the-letter"]);
    assert.match(proposal.added[0].proposed, /Mira reaches the harbour/);
    assert.match(proposal.hash, /^[0-9a-f]{16,}$/);

    // A proposal that changed since it was read is not used; nothing is written.
    const before = commitCount(server);
    refused(await rpc.call("scripting_choose", { candidateId: id, action: "use", expectedHash: "0".repeat(64) }), "conflict");
    assert.equal(commitCount(server), before);

    const used = done(await rpc.call("scripting_choose", { candidateId: id, action: "use", expectedHash: proposal.hash }));
    assert.equal(used.used, true);
    assert.deepEqual(used.written.sort(), ["scripts/001-arrival/001-the-quay.md", "scripts/001-arrival/002-the-letter.md"]);
    assert.match(await onDisk(server, "scripts/001-arrival/001-the-quay.md"), /Mira reaches the harbour/);
    assert.ok(filesOfLastCommit(server).includes("state/script-ledger.md"), "the script ledger is in the same commit");
    assert.equal(await onDisk(server, "chapters/001-arrival/001-the-quay.md"), prose, "using a proposal of Scripts writes no prose");

    chapter = done(await rpc.call("scripting_chapter", { chapter: "1" }));
    assert.deepEqual(chapter.proposals.map((entry) => [entry.id, entry.state]), [[id, "applied"]]);
    assert.match(chapter.scenes[0].script, /Mira reaches the harbour/);
  }, { ai });
});

test("scripting_choose keeps the current Scripts without any AI, and a chapter that does not exist is said", async () => {
  const ai = createFakeAutopilotAi();
  await withServer(async (server, client) => {
    const { rpc } = await mcpFixture(server, client);
    const asked = done(await rpc.call("scripting_generate", { chapters: ["2"], mode: "all" }));
    const id = asked.chapters[0].candidateId;
    const calls = ai.calls.length;
    const kept = done(await rpc.call("scripting_choose", { candidateId: id, action: "keep_current", reason: "The wave stays as it is." }));
    assert.deepEqual(kept, { changed: true, status: "kept_current" });
    assert.equal(ai.calls.length, calls, "keeping the current Scripts calls no AI");
    await assert.rejects(onDisk(server, "scripts/002-the-storm/001-the-wave.md"));
    assert.deepEqual(filesOfLastCommit(server).every((file) => file.startsWith(`editorial/candidates/script/${id}/`)), true, "only the proposal changes");
    refused(await rpc.call("scripting_chapter", { chapter: "9" }), "not_found");
  }, { ai });
});
