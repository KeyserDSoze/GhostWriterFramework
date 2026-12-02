import test from "node:test";
import assert from "node:assert/strict";
import { chapterFreezeRecord, renderMarkdown, serializeOutlineChapter } from "narrarium-engine";
import { createFakeAutopilotAi } from "narrarium-engine/testing";
import { withServer } from "./helpers.mjs";
import { commitCount, mcpFixture } from "./mcp-helpers.mjs";
import { done, onDisk, refused } from "./mcp-outline-helpers.mjs";

// B05 and A72 (MCP parity of the Synopsis' own proposals): a client of a book's MCP makes ONE entry of the Synopsis again from a prompt (one call of the
// Brainstormer, a proposal beside the entry, nothing else written), reads the drafts waiting for the author, and relays the author's choice — keeping the
// current entry calls no AI; using the draft goes through the engine's service with the app's checks (the draft as it was read, a lock of the Bible, a frozen
// chapter only with the author's approval) in one commit with the journal of the Synopsis.

// The locked decision covers the entry of chapter 2: no draft of it is used.
const DECISIONS = "---\ntype: bible\nid: bible:decisions\ndecisions:\n  - id: d-001\n    date: 2026-11-30\n    decision: The keeper never dies.\n    reason: The author wants it.\n    by: author\n    status: locked\n    chapters: [2]\n    avoid: [the keeper dies]\n---\n";

function synopsisAi() {
  return createFakeAutopilotAi({
    answer: (request) => {
      if (request.json?.name !== "synopsis_entry") return undefined;
      const lock = /the keeper dies/.test(request.user.match(/<current_request[^>]*>([\s\S]*?)<\/current_request>/)?.[1] ?? request.user.split("\n")[0] ?? "");
      return { title: "The wave, again", text: lock ? "The wave comes and the keeper dies on the quay." : "MCP-ENTRY The wave comes before the bell, and Mira counts the boats.", rationale: "As the author asked." };
    },
  });
}

async function book(client, bookId, extra = []) {
  await client.commitFiles(bookId, [
    { path: "outline/chapters/001.md", content: serializeOutlineChapter({ number: 1, title: "Arrival", body: "Mira reaches the harbor." }) },
    { path: "outline/chapters/002.md", content: serializeOutlineChapter({ number: 2, title: "The storm", body: "The harbor takes a wave." }) },
    { path: "outline/chapters/003.md", content: serializeOutlineChapter({ number: 3, title: "The light", body: "The lighthouse goes dark." }) },
    { path: "bible/decisions.md", content: DECISIONS },
    ...extra,
  ], "a Synopsis and a lock");
}

test("synopsis_request makes a proposal of one entry from a prompt; synopsis_drafts shows it beside the entry; synopsis_choose uses it as the app does", async () => {
  const ai = synopsisAi();
  await withServer(async (server, client) => {
    const { rpc, bookId } = await mcpFixture(server, client);
    await book(client, bookId);
    const entryBefore = await onDisk(server, "outline/chapters/003.md");
    const calls = ai.calls.length;
    const asked = done(await rpc.call("synopsis_request", { chapter: 3, prompt: "Make Mira count the boats." }));
    assert.equal(ai.calls.length - calls, 1, "the Brainstormer alone, one call");
    assert.equal(ai.calls.at(-1).capability, "brainstormer");
    assert.match(ai.calls.at(-1).user, /Make Mira count the boats\./);
    assert.equal(asked.state, "pending");
    assert.match(asked.text, /MCP-ENTRY/);
    assert.equal(await onDisk(server, "outline/chapters/003.md"), entryBefore, "the entry is the author's until she chooses");

    const listed = done(await rpc.call("synopsis_drafts", { pending: true }));
    assert.deepEqual(listed.drafts.map((draft) => draft.id), [asked.candidate]);
    const read = done(await rpc.call("synopsis_drafts", { candidateId: asked.candidate }));
    assert.match(read.current, /The lighthouse goes dark\./);
    assert.match(read.draft, /MCP-ENTRY/);
    assert.equal(read.prompt, "Make Mira count the boats.");

    // A draft changed since it was read is not used; nothing is written.
    const before = commitCount(server);
    const stale = done(await rpc.call("synopsis_choose", { candidateId: asked.candidate, action: "use", expectedHash: "0".repeat(64) }));
    assert.equal(stale.changed, false);
    assert.equal(stale.refused.kind, "changed");
    assert.equal(commitCount(server), before);

    const used = done(await rpc.call("synopsis_choose", { candidateId: asked.candidate, action: "use", expectedHash: read.hash, reason: "The author chose it." }));
    assert.deepEqual([used.changed, used.status], [true, "applied"], JSON.stringify(used));
    assert.match(await onDisk(server, "outline/chapters/003.md"), /MCP-ENTRY/);
    assert.match(await onDisk(server, "outline/changes.yml"), /by: mcp/, "the series of the journal of the Synopsis, by MCP");
    assert.equal(commitCount(server), before + 1, "one commit");
    const after = done(await rpc.call("synopsis_drafts", {}));
    assert.equal(after.drafts.find((draft) => draft.id === asked.candidate).state, "applied");
  }, { ai });
});

test("synopsis_choose keeps the current entry without any AI; a locked decision and a frozen chapter are the app's checks", async () => {
  const ai = synopsisAi();
  await withServer(async (server, client) => {
    const { rpc, bookId } = await mcpFixture(server, client);
    // Chapter 1 is written (the fixture's 001-arrival) and frozen by the author.
    const chapter = await onDisk(server, "chapters/001-arrival/chapter.md");
    const frozen = chapterFreezeRecord({ at: "2026-11-30T10:00:00.000Z", by: "author", chapterBody: "# Arrival\n\nMira comes home.", scenes: [{ name: "001-the-quay.md", body: "x" }, { name: "002-the-letter.md", body: "y" }] });
    await book(client, bookId, [{ path: "chapters/001-arrival/chapter.md", content: renderMarkdown({ type: "chapter", id: "chapter:001-arrival", number: 1, title: "Arrival", frozen }, "# Arrival\n\nMira comes home.") }]);
    assert.ok(chapter);

    const kept = done(await rpc.call("synopsis_request", { chapter: 2, prompt: "Sharper." }));
    const calls = ai.calls.length;
    assert.deepEqual(done(await rpc.call("synopsis_choose", { candidateId: kept.candidate, action: "keep_current" })), { changed: true, status: "kept_current" });
    assert.equal(ai.calls.length, calls, "keeping the current entry calls no AI");

    const locked = done(await rpc.call("synopsis_request", { chapter: 2, prompt: "the keeper dies" }));
    assert.ok(locked.locks?.some((line) => /The keeper never dies/.test(line)), JSON.stringify(locked));
    const before = commitCount(server);
    const refusedLock = done(await rpc.call("synopsis_choose", { candidateId: locked.candidate, action: "use" }));
    assert.equal(refusedLock.refused.kind, "locked");
    assert.equal(commitCount(server), before, "never used against a lock");

    const first = done(await rpc.call("synopsis_request", { chapter: 1, prompt: "Darker." }));
    const refusedFrozen = done(await rpc.call("synopsis_choose", { candidateId: first.candidate, action: "use" }));
    assert.equal(refusedFrozen.refused.kind, "frozen");
    const approved = done(await rpc.call("synopsis_choose", { candidateId: first.candidate, action: "use", frozen: true }));
    assert.equal(approved.status, "applied");
    assert.match(approved.afterChange, /already written/);

    refused(await rpc.call("synopsis_choose", { candidateId: "cand-nothere0000", action: "use" }), "not_found");
    refused(await rpc.call("synopsis_request", { prompt: "Anything." }), "invalid_input");
  }, { ai });
});

test("editorial_start takes the targets of the criteria; editorial_run says them", async () => {
  await withServer(async (server, client) => {
    const { rpc, bookId } = await mcpFixture(server, client);
    await book(client, bookId);
    refused(await rpc.call("editorial_start", { preset: "chapter-design", chapter: 2, targetCriteria: { voice: 12 } }), "invalid_input", /the target of voice must be from 1 to 10/);
    const started = done(await rpc.call("editorial_start", { preset: "chapter-design", chapter: 2, targetScore: 7.5, targetCriteria: { "Stakes": 7 }, maxCalls: 1 }));
    const run = done(await rpc.call("editorial_run", { runId: started.started }));
    assert.deepEqual(run.targets, { score: 7.5, criteria: { stakes: 7 } });
  }, { ai: synopsisAi() });
});
