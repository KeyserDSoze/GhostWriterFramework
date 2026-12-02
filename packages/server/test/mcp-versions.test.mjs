import test from "node:test";
import assert from "node:assert/strict";
import { readOutlineChapter, readSynopsisCandidate, readVersionProvenance, serializeOutlineChapter, synopsisCandidatePath, writeSynopsisCandidate } from "narrarium-engine";
import { createFakeAutopilotAi } from "narrarium-engine/testing";
import { withServer } from "./helpers.mjs";
import { mcpFixture } from "./mcp-helpers.mjs";
import { done, onDisk, refused, sha } from "./mcp-outline-helpers.mjs";

// The universal comparison on a book's MCP (mandate 2 §8, A72 parity): a client merges two versions with a prompt (the Director instructs, the Ghostwriter
// writes C, the Director validates: the same engine service as the web app, through this server's AI), regenerates a proposal with a prompt, and asks the
// readers about two versions — every result a NEW proposal or a kept comparison, never a change of the active entry.

const ENTRY = serializeOutlineChapter({ number: 1, title: "Arrival", body: "Mira reaches the harbor at dawn and finds the boats gone.", origin: "author" });
const C_BODY = "Mira reaches the harbor at night and finds the boats gone.";

function versionsAi(options = {}) {
  return createFakeAutopilotAi({
    ...options,
    answer: (request) => {
      switch (request.json?.name) {
        case "merge_director_instructions":
          return { verdict: "merge", summary: "Night of B, boats of A.", keep_from_a: ["the boats"], keep_from_b: ["the night"], instructions: ["Night; the boats gone."], constraints: [], conflicts: [], rationale: "Both." };
        case "merge_version":
          return { rationale: "As instructed.", version: { title: "Arrival by night", text: C_BODY, design: { goal: "Come home unseen.", events: ["She arrives."], ending: "She hides." } } };
        case "merge_validation":
          return { valid: true, problems: [], repair: [], fix_parts: [], rationale: "It follows." };
        case "regenerated_version":
          return { rationale: "Darker.", version: { title: "Arrival in the dark", text: "Mira reaches the black harbor.", design: { goal: "Come home.", events: ["She arrives."], ending: "Silence." } } };
        case "version_reader_judgement":
          return { preferred: "tie", scores: [{ criterion: "interest", version_1: 7, version_2: 7 }], reasons: "Both hold.", evidence: [] };
        default:
          return undefined;
      }
    },
  });
}

async function withDraft(server, client, bookId) {
  await client.commitFiles(bookId, [{ path: "outline/chapters/001.md", content: ENTRY }], "the entry");
  const { entry } = await readOutlineChapter("outline/chapters/001.md", 1, ENTRY, sha(ENTRY));
  const change = writeSynopsisCandidate({ id: "cand-mcpdraft0001", target: { kind: "entry", number: 1 }, op: "update", active: { hash: entry.hash, contentDigest: entry.contentDigest }, origin: "editorial", now: new Date("2026-12-01T09:00:00.000Z"), title: "Arrival by night", body: "Mira reaches the harbor at night: the lamp is out." });
  await client.commitFiles(bookId, [{ path: change.path, content: change.content }], "a draft");
  return change.path;
}

test("version_merge runs Director → Ghostwriter → Director through the server's AI and writes C as a new draft; the entry and B do not change", async () => {
  const ai = versionsAi();
  await withServer(async (server, client) => {
    const { rpc, bookId } = await mcpFixture(server, client);
    const bPath = await withDraft(server, client, bookId);
    const entryBefore = await onDisk(server, "outline/chapters/001.md");
    const draftBefore = await onDisk(server, bPath);
    const calls = ai.calls.length;
    const merged = done(await rpc.call("version_merge", { level: "design", chapter: "1", b: "candidate:cand-mcpdraft0001", prompt: "The night of B, the boats of A.", idempotencyKey: "mcp-merge-0001" }));
    assert.equal(merged.status, "completed", JSON.stringify(merged));
    assert.deepEqual(ai.calls.slice(calls).map((call) => [call.capability, call.json?.name]), [["director", "merge_director_instructions"], ["merge", "merge_version"], ["director", "merge_validation"]]);
    assert.equal(merged.valid, true);
    assert.deepEqual(merged.a, { kind: "current" });
    const c = readSynopsisCandidate(await onDisk(server, synopsisCandidatePath(merged.candidate))).value;
    assert.equal(c.origin, "merge");
    assert.equal(c.body, C_BODY);
    assert.equal(readVersionProvenance(c.extra.version_op).prompt, "The night of B, the boats of A.");
    assert.equal(await onDisk(server, "outline/chapters/001.md"), entryBefore, "the entry is untouched: C waits for the author");
    assert.equal(await onDisk(server, bPath), draftBefore);
    // Sent again with the same key: the same merge, no new call.
    const again = done(await rpc.call("version_merge", { level: "design", chapter: "1", b: "candidate:cand-mcpdraft0001", prompt: "The night of B, the boats of A.", idempotencyKey: "mcp-merge-0001" }));
    assert.equal(again.merge, merged.merge);
    assert.equal(ai.calls.length - calls, 3);

    const listed = done(await rpc.call("version_operations", {}));
    assert.deepEqual(listed.merges.map((entry) => entry.merge), [merged.merge]);
    const read = done(await rpc.call("version_operations", { id: merged.merge }));
    assert.equal(read.id, merged.merge);
    assert.equal(read.steps.length, 3);
  }, { ai });
});

test("version_ask_readers keeps a blind comparison and changes nothing else; version_regenerate keeps the previous draft, superseded", async () => {
  const ai = versionsAi();
  await withServer(async (server, client) => {
    const { rpc, bookId } = await mcpFixture(server, client);
    const bPath = await withDraft(server, client, bookId);
    const judged = done(await rpc.call("version_ask_readers", { level: "design", chapter: "1", b: "candidate:cand-mcpdraft0001", readers: ["standard-general"] }));
    assert.equal(judged.status, "done", JSON.stringify(judged));
    assert.equal(judged.judge, "readers");
    assert.deepEqual(judged.summary.preferred, { a: 0, b: 0, tie: 1 });
    assert.equal(ai.calls.at(-1).capability, "reader-evaluation");
    assert.doesNotMatch(ai.calls.at(-1).user, /cand-mcpdraft0001|editorial|the current version/);

    const regenerated = done(await rpc.call("version_regenerate", { level: "design", chapter: "1", candidate: "candidate:cand-mcpdraft0001", prompt: "Darker." }));
    assert.equal(regenerated.status, "completed", JSON.stringify(regenerated));
    assert.equal(ai.calls.at(-1).capability, "brainstormer");
    assert.equal(readSynopsisCandidate(await onDisk(server, bPath)).value.status, "superseded");
    assert.equal(readSynopsisCandidate(await onDisk(server, synopsisCandidatePath(regenerated.candidate))).value.body, "Mira reaches the black harbor.");
  }, { ai });
});

test("the tools refuse what cannot be done, before any AI call", async () => {
  const ai = versionsAi();
  await withServer(async (server, client) => {
    const { rpc, bookId } = await mcpFixture(server, client);
    await withDraft(server, client, bookId);
    const calls = ai.calls.length;
    refused(await rpc.call("version_merge", { level: "design", chapter: "1", a: "candidate:cand-mcpdraft0001", b: "candidate:cand-mcpdraft0001", prompt: "x" }), "invalid_input", /same version/);
    refused(await rpc.call("version_merge", { level: "design", chapter: "1", b: "draft-of-chapter-one", prompt: "x" }), "invalid_arguments");
    refused(await rpc.call("version_merge", { level: "writing", b: "candidate:cand-mcpdraft0001", prompt: "x" }), "invalid_arguments");
    refused(await rpc.call("version_merge", { level: "design", chapter: "7", b: "candidate:cand-mcpdraft0001", prompt: "x" }), "invalid_input");
    assert.equal(ai.calls.length, calls);
  }, { ai });
});

test("version_continue goes on with a merge that stopped from its next step (the Director's instructions not asked again); version_operations lists it as pending first", async () => {
  // The Ghostwriter's call (the second of the merge) fails once: the Director's instructions are saved.
  const ai = versionsAi({ failOn: { call: 2, error: new Error("The provider is down.") } });
  await withServer(async (server, client) => {
    const { rpc, bookId } = await mcpFixture(server, client);
    await withDraft(server, client, bookId);
    const stopped = done(await rpc.call("version_merge", { level: "design", chapter: "1", b: "candidate:cand-mcpdraft0001", prompt: "The night of B, the boats of A." }));
    assert.equal(stopped.status, "failed", JSON.stringify(stopped));
    const listed = done(await rpc.call("version_operations", {}));
    assert.deepEqual(listed.pending.map((entry) => [entry.kind, entry.id, entry.saved, entry.resumable]), [["merge", stopped.merge, 1, true]]);
    const before = ai.calls.length;
    const continued = done(await rpc.call("version_continue", { kind: "merge", id: stopped.merge }));
    assert.equal(continued.status, "completed", JSON.stringify(continued));
    assert.deepEqual(ai.calls.slice(before).map((call) => call.json?.name), ["merge_version", "merge_validation"]);
    assert.deepEqual(done(await rpc.call("version_operations", {})).pending, []);
    refused(await rpc.call("version_continue", { kind: "comparison", id: "cmp-0000000000000000" }), "not_found");
  }, { ai });
});

test("version_brainstorm_choose adopts an alternative of a Brainstorming run into the memory (no AI), once, and refuses to set aside a version of the run", async () => {
  const ai = versionsAi();
  const run = "run-brainstorm001";
  const version = JSON.stringify({ type: "editorial-candidate", id: "c-1", run, round: 1, origin: "round", payload: { kind: "proposal", title: "One", summary: "The keeper lies.", proposals: [{ target: "chapter 1", change: "The keeper lies about the boats.", why: "Tension." }] } }, null, 2);
  await withServer(async (server, client) => {
    const { rpc, bookId } = await mcpFixture(server, client);
    await client.commitFiles(bookId, [{ path: `editorial/runs/${run}/c-1.json`, content: version }], "a run's version");
    const calls = ai.calls.length;
    const adopted = done(await rpc.call("version_brainstorm_choose", { run, version: `run:${run}/c-1`, action: "adopt" }));
    assert.equal(adopted.changed, true);
    assert.equal(adopted.ideas.length, 1);
    assert.match(await onDisk(server, "bible/ideas.yml"), /The keeper lies about the boats\./);
    assert.equal(done(await rpc.call("version_brainstorm_choose", { run, version: `run:${run}/c-1`, action: "adopt" })).changed, false);
    refused(await rpc.call("version_brainstorm_choose", { run, version: `run:${run}/c-1`, action: "set_aside" }), "invalid_input");
    assert.equal(ai.calls.length, calls, "no AI");
  }, { ai });
});
