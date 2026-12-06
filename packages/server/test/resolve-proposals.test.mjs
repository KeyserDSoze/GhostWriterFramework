import test from "node:test";
import assert from "node:assert/strict";
import { serializeOutlineChapter } from "narrarium-engine";
import { createFakeAutopilotAi } from "narrarium-engine/testing";
import { until, withServer } from "./helpers.mjs";
import { mcpFixture } from "./mcp-helpers.mjs";
import { done, onDisk } from "./mcp-outline-helpers.mjs";

// «Resolve the proposals» on the server: the Director decides the drafts of the Synopsis that wait; the request answers at once, the work goes on in the server and is
// read until it ends; it is refused while the autopilot runs, and it stops when asked.

function ai(pick = "draft") {
  const base = createFakeAutopilotAi({
    answer: (request) => {
      if (request.json?.name === "synopsis_entry") return { title: "The wave, again", text: "RESOLVE-DRAFT The wave comes before the bell.", rationale: "As asked." };
      if (request.json?.name === "director_version_choice") {
        const draftLabel = /VERSION A:[\s\S]*?RESOLVE-DRAFT[\s\S]*?VERSION B:/.test(request.user) ? "A" : "B";
        const choice = pick === "draft" ? draftLabel : draftLabel === "A" ? "B" : "A";
        return { choice, rationale: `The Director picked ${pick}.`, strengths: { A: [], B: [] }, weaknesses: { A: [], B: [] }, risks: [], evidence: [], decision_applicable: true };
      }
      return undefined;
    },
  });
  return base;
}

async function book(client, bookId) {
  await client.commitFiles(bookId, [
    { path: "outline/chapters/001.md", content: serializeOutlineChapter({ number: 1, title: "Arrival", body: "Mira reaches the harbor." }) },
    { path: "outline/chapters/002.md", content: serializeOutlineChapter({ number: 2, title: "The storm", body: "The harbor takes a wave." }) },
  ], "a Synopsis");
}

const finishedStatus = (client, bookId) => until(async () => (await client.resolveProposalsStatus(bookId)).state !== "running", 30_000);

test("the request answers at once and the Director resolves the drafts that wait: the status says each draft's outcome, and the entry is the draft's", async () => {
  const fake = ai("draft");
  await withServer(async (server, client) => {
    const { rpc, bookId } = await mcpFixture(server, client);
    await book(client, bookId);
    done(await rpc.call("synopsis_request", { chapter: 2, prompt: "Make it sharper." }));
    assert.equal((await client.resolveProposalsStatus(bookId)).state, "idle");
    const started = await client.resolveProposals(bookId, { by: "director", adoptMode: "preapproved" });
    assert.equal(started.state, "running");
    assert.equal(started.adoptMode, "preapproved");
    await finishedStatus(client, bookId);
    const status = await client.resolveProposalsStatus(bookId);
    assert.equal(status.state, "done", JSON.stringify(status));
    assert.deepEqual(status.result.drafts.map((entry) => entry.outcome), ["used"]);
    assert.match(await onDisk(server, "outline/chapters/002.md"), /RESOLVE-DRAFT/);
    assert.equal(status.result.usage.calls, 1);
  }, { ai: fake });
});

test("it is refused while the autopilot of the book runs, or one resolution is going on; a body that is not {by, rest?} is refused", async () => {
  const fake = ai("current");
  await withServer(async (server, client) => {
    const { rpc, bookId } = await mcpFixture(server, client);
    await book(client, bookId);
    done(await rpc.call("synopsis_request", { chapter: 2, prompt: "Make it sharper." }));
    await assert.rejects(client.resolveProposals(bookId, { by: "everyone" }), (error) => error.status === 400);
    await assert.rejects(client.resolveProposals(bookId, { by: "director", extra: 1 }), (error) => error.status === 400);
    await assert.rejects(client.resolveProposals(bookId, { by: "director", adoptMode: "automatic" }), (error) => error.status === 400);
    const first = await client.resolveProposals(bookId, { by: "director", rest: true });
    assert.equal(first.state, "running");
    await finishedStatus(client, bookId);
    const status = await client.resolveProposalsStatus(bookId);
    assert.equal(status.state, "done");
    assert.equal(status.rest, true);
    assert.equal(typeof status.result.rest.runs, "number");
    assert.match(await onDisk(server, "outline/chapters/002.md"), /The harbor takes a wave/, "kept: the Director chose the current entry");
  }, { ai: fake });
});

test("a resolution that goes on stops when asked, and says it was cancelled", async () => {
  let release = () => undefined;
  const gate = new Promise((resolve) => { release = resolve; });
  const base = ai("draft");
  const slow = { ...base, async complete(request) { if (request.json?.name === "director_version_choice") await Promise.race([gate, new Promise((resolve) => setTimeout(resolve, 20_000))]); return base.complete(request); } };
  await withServer(async (server, client) => {
    const { rpc, bookId } = await mcpFixture(server, client);
    await book(client, bookId);
    done(await rpc.call("synopsis_request", { chapter: 2, prompt: "Make it sharper." }));
    await client.resolveProposals(bookId, { by: "director" });
    await until(async () => (await client.resolveProposalsStatus(bookId)).progress !== undefined, 10_000);
    const running = await client.resolveProposalsStatus(bookId);
    assert.equal(running.host, "server");
    assert.equal(running.active, 1);
    assert.equal(running.queued, 0);
    assert.equal(running.rows?.length, 1);
    assert.equal(running.rows?.[0]?.state, "running");
    assert.equal(running.current?.id, running.rows?.[0]?.id);
    assert.match(running.jobId, /^resolve_/);
    await assert.rejects(client.resolveProposals(bookId, { by: "director" }), (error) => error.status === 409 && error.code === "busy");
    await client.cancelResolveProposals(bookId);
    release();
    await finishedStatus(client, bookId);
    assert.equal((await client.resolveProposalsStatus(bookId)).state, "cancelled");
  }, { ai: slow });
});
