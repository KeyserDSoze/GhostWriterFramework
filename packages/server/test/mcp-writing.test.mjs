import test from "node:test";
import assert from "node:assert/strict";
import { createFakeAutopilotAi } from "narrarium-engine/testing";
import { withServer } from "./helpers.mjs";
import { commitCount, mcpFixture } from "./mcp-helpers.mjs";
import { done, onDisk, refused } from "./mcp-outline-helpers.mjs";

// Wave 2 (MCP parity of the Writing environment): a client of a book's MCP asks the Ghostwriter for a proposal from the author's working draft, reads it
// beside the current text, and relays the author's choice — through the same engine services as the web app: the proposal is written apart (never in
// drafts/ or chapters/), keeping the current text calls no AI, using it is refused when the proposal changed since it was read, and done in one commit
// that archives the previous text.

const DRAFT = "---\ntype: paragraph-draft\nid: draft:paragraph:001-arrival:001-the-quay\nchapter: chapter:001-arrival\nnumber: 1\ntitle: The Quay\ncanon: draft\n---\n\nrough: Mira on the quay, the gull, the lantern light\n";

function writingAi() {
  return createFakeAutopilotAi({
    answer: (request) => {
      if (request.json?.name === "ghostwriter_scene") return { prose: "MCP-PROSE The quay was wet, and Mira stepped onto it as the gull screamed.", summary: "Mira arrives on the quay." };
      if (request.json?.name === "scene_summary") return { summary: "MCP-SUMMARY of the scene." };
      if (request.json?.name === "chapter_summary") return { summary: "MCP-CHAPTER-SUMMARY." };
      return undefined;
    },
  });
}

test("writing_request makes a proposal from the working draft; writing_proposal shows it beside the current text; writing_choose uses it as the app does", async () => {
  const ai = writingAi();
  await withServer(async (server, client) => {
    const { rpc, bookId } = await mcpFixture(server, client);
    await client.commitFiles(bookId, [{ path: "drafts/001-arrival/001-the-quay.md", content: DRAFT }], "the author's draft");
    const finalBefore = await onDisk(server, "chapters/001-arrival/001-the-quay.md");

    const units = done(await rpc.call("writing_units", { chapter: "001-arrival" }));
    const quay = units.chapters[0].scenes.find((scene) => scene.slot === "001-the-quay");
    assert.equal(quay.draft, "drafts/001-arrival/001-the-quay.md");
    assert.equal(quay.final, "chapters/001-arrival/001-the-quay.md");
    assert.equal(units.chapters[0].proposals.length, 0);

    const calls = ai.calls.length;
    const asked = done(await rpc.call("writing_request", { chapter: "001-arrival", scenes: ["001-the-quay"], source: "draft", prompt: "Keep the gull." }));
    assert.equal(asked.status, "proposed", JSON.stringify(asked));
    assert.equal(ai.calls.length - calls, 1, "the Ghostwriter alone, one call");
    assert.equal(ai.calls.at(-1).capability, "ghostwriter");
    assert.match(ai.calls.at(-1).user, /rough: Mira on the quay/);
    assert.equal(await onDisk(server, "drafts/001-arrival/001-the-quay.md"), DRAFT, "the working draft is the author's");
    assert.equal(await onDisk(server, "chapters/001-arrival/001-the-quay.md"), finalBefore, "the consolidated text does not change");

    const proposal = done(await rpc.call("writing_proposal", { candidateId: asked.candidateId }));
    assert.equal(proposal.origin, "ghostwriter");
    assert.equal(proposal.prompt, "Keep the gull.");
    assert.deepEqual(proposal.stale, []);
    const scene = proposal.scenes.find((entry) => entry.slot === "001-the-quay");
    assert.match(scene.current, /Mira stepped onto the quay/);
    assert.match(scene.proposed, /MCP-PROSE/);

    // A proposal that changed since it was read is not used; nothing is written.
    const before = commitCount(server);
    const stale = done(await rpc.call("writing_choose", { candidateId: asked.candidateId, action: "use", expectedHash: "0".repeat(64) }));
    assert.deepEqual(stale, { used: false, refused: { kind: "changed" } });
    assert.equal(commitCount(server), before);

    const used = done(await rpc.call("writing_choose", { candidateId: asked.candidateId, action: "use", expectedHash: proposal.hash, reason: "The author chose it." }));
    assert.equal(used.used, true, JSON.stringify(used));
    assert.equal(used.status, "applied");
    const final = await onDisk(server, "chapters/001-arrival/001-the-quay.md");
    assert.match(final, /MCP-PROSE/);
    assert.match(final, /^viewpoint: "?mira"?$/m, "every key of the final kept");
    assert.ok(used.archived.some((path) => path.startsWith("history/prose/001-arrival/001-the-quay/")));
    assert.equal(await onDisk(server, "drafts/001-arrival/001-the-quay.md"), DRAFT, "still the author's draft");
    assert.equal(commitCount(server), before + 1, "one commit");
  }, { ai });
});

test("writing_choose keeps the current text without any AI call; a request from the Script never sends its raw truths; the refreshes run on demand", async () => {
  const ai = writingAi();
  await withServer(async (server, client) => {
    const { rpc, bookId } = await mcpFixture(server, client);
    await client.commitFiles(bookId, [
      { path: "drafts/001-arrival/001-the-quay.md", content: DRAFT },
      { path: "scripts/001-arrival/002-the-letter.md", content: "---\ntype: script\n---\n\n[action] Mira opens the letter.\n{secret ref=secret:the-keeper mode=protect\n  [truth] MCP-TRUTH-0042 the keeper wrote it.\n}\n" },
    ], "a draft and a script");
    const asked = done(await rpc.call("writing_request", { chapter: "1", scenes: ["001-the-quay"], source: "draft" }));
    const calls = ai.calls.length;
    const kept = done(await rpc.call("writing_choose", { candidateId: asked.candidateId, action: "keep_current" }));
    assert.deepEqual(kept, { changed: true, status: "kept_current" });
    assert.equal(ai.calls.length, calls, "keeping the current text calls no AI");
    assert.match(await onDisk(server, `editorial/candidates/prose/${asked.candidateId}/candidate.md`), /^status: kept_current$/m);

    const scripted = done(await rpc.call("writing_request", { chapter: "001-arrival", scenes: ["002-the-letter"], source: "script", target: "draft" }));
    assert.equal(scripted.status, "proposed", JSON.stringify(scripted));
    assert.match(ai.calls.at(-1).user, /Mira opens the letter\./);
    assert.doesNotMatch(ai.calls.at(-1).user, /MCP-TRUTH-0042/);
    refused(await rpc.call("writing_request", { chapter: "009-nowhere", source: "draft" }), "not_found");

    // A draft proposal used: the scene had no draft, it gets one; the refreshes a final promotion leaves are done on demand.
    const placed = done(await rpc.call("writing_choose", { candidateId: scripted.candidateId, action: "use" }));
    assert.equal(placed.used, true, JSON.stringify(placed));
    assert.match(await onDisk(server, "drafts/001-arrival/002-the-letter.md"), /MCP-PROSE/);
    const units = done(await rpc.call("writing_units", {}));
    assert.ok(Array.isArray(units.maintenance));
    const refreshed = done(await rpc.call("writing_refresh", {}));
    assert.equal(refreshed.calls, 0, "a draft changes nothing consolidated: nothing to refresh");
  }, { ai });
});
