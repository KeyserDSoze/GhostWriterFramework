import test from "node:test";
import assert from "node:assert/strict";
import { withServer } from "./helpers.mjs";
import { mcpFixture } from "./mcp-helpers.mjs";
import { done, invalid } from "./mcp-outline-helpers.mjs";

// The editorial team's two families through a book's MCP endpoint (mandate 2 §4, A72): list_team lists the Provocateurs and the Guardians as the engine
// loads them for a run (the old voices not migrated yet included, with their old id); migrate_team moves the old voices in one commit, idempotent; the
// memory's roles take `guardian` (the old sentinel and weaver read as aliases).

const OLD = [
  { path: "wildcards/poet.md", content: "---\nenabled: false\n---\n" },
  { path: "wildcards/lawyer.md", content: "---\ntype: wildcard\nid: wildcard:custom:lawyer\nname: The Lawyer\ngroup: sentinel\n---\n\nCheck every trial.\n" },
];

async function teamBook(server, client) {
  const fixture = await mcpFixture(server, client);
  await client.commitFiles(fixture.bookId, OLD, "the old voices");
  return fixture;
}

test("list_team lists both families with their ids, families, sources, router tasks and old ids; a family filter; one voice whole", async () => {
  await withServer(async (server, client) => {
    const { rpc } = await teamBook(server, client);
    const all = done(await rpc.call("list_team"));
    assert.equal(all.families.provocateur, 9);
    assert.equal(all.families.guardian, 8, "seven built-in Guardians and the book's old Lawyer");
    assert.equal(all.pendingMigration, 2);
    const poet = all.voices.find((voice) => voice.id === "provocateur:poet");
    assert.deepEqual([poet.family, poet.enabled, poet.capability, poet.legacyId], ["provocateur", false, "provocateurs", "wildcard:poet"]);
    const lawyer = all.voices.find((voice) => voice.id === "guardian:custom:lawyer");
    assert.deepEqual([lawyer.family, lawyer.capability, lawyer.legacyId, lawyer.source], ["guardian", "guardians", "wildcard:custom:lawyer", "book"]);
    assert.equal(all.voices.find((voice) => voice.id === "provocateur:devils-advocate").family, "provocateur", "the Devil's Advocate is a Provocateur");
    const guardians = done(await rpc.call("list_team", { family: "guardian" }));
    assert.ok(guardians.voices.length > 0 && guardians.voices.every((voice) => voice.family === "guardian"));
    assert.deepEqual(done(await rpc.call("list_team", { family: "sentinel" })).voices.map((voice) => voice.id), guardians.voices.map((voice) => voice.id), "the old name is an alias");
    const one = done(await rpc.call("list_team", { voice: "wildcard:custom:lawyer" }));
    assert.match(one.voices[0].prompt, /Check every trial/);
  });
});

test("migrate_team moves the old voices in one commit and changes nothing the second time; editorial_start takes guardians and reads the old names as aliases, said back", async () => {
  await withServer(async (server, client) => {
    const fixture = await teamBook(server, client);
    const { rpc } = fixture;
    const dry = done(await rpc.call("migrate_team", { dryRun: true }));
    assert.equal(dry.committed, false);
    assert.deepEqual(dry.moved.map((entry) => entry.from).sort(), ["wildcards/lawyer.md", "wildcards/poet.md"]);
    const moved = done(await rpc.call("migrate_team"));
    assert.equal(moved.committed, true);
    const after = done(await rpc.call("list_team"));
    assert.equal(after.pendingMigration, 0);
    assert.equal(after.voices.find((voice) => voice.id === "guardian:custom:lawyer").path, "guardians/lawyer.md");
    assert.equal(done(await rpc.call("migrate_team")).committed, false, "a second call changes nothing");

    const started = done(await rpc.call("editorial_start", { preset: "synopsis", rounds: 1, provocateurs: ["devils-advocate"], guardians: ["authors-advocate"], guardianDialogue: true }));
    const run = done(await rpc.call("editorial_run", { runId: started.started }));
    assert.deepEqual(run.participants.guardians, ["authors-advocate"]);
    assert.equal(run.participants.guardianDialogue, true);
  });
});

test("editorial_start reads the old names as aliases and says them back: sentinels are Guardians, the weaver the Plot weaver", async () => {
  await withServer(async (server, client) => {
    const { rpc } = await mcpFixture(server, client);
    const legacy = done(await rpc.call("editorial_start", { preset: "synopsis", rounds: 1, sentinels: ["continuity-keeper"], weaver: true }));
    assert.ok(legacy.deprecations.some((line) => /sentinels/.test(line)), "the old names are said back as deprecated");
    const run = done(await rpc.call("editorial_run", { runId: legacy.started }));
    assert.deepEqual(run.participants.guardians, ["continuity-keeper", "weaver"]);
    assert.equal(run.participants.sentinels, undefined);
  });
});

test("the memory's roles take guardian, and the old sentinel and weaver are read as Guardians", async () => {
  await withServer(async (server, client) => {
    const { rpc } = await mcpFixture(server, client);
    const proposed = done(await rpc.call("propose_idea", { idea: "Keep the lantern green in every chapter.", role: "guardian" }));
    assert.equal(proposed.role, "guardian");
    const read = done(await rpc.call("read_memory", { roles: ["sentinel"] }));
    assert.ok(read.records.some((record) => /lantern green/.test(record.summary ?? record.title ?? "")), "a Guardian's record answers the old name");
    invalid(await rpc.call("propose_idea", { idea: "Another idea.", role: "sentinel" }), /role/);
  });
});

