import test from "node:test";
import assert from "node:assert/strict";
import { consolidateUnits, consolidationLedgerPath, designUnits, instructionsFor, loadBookSnapshot, loadConsolidationLedger, loadOutline, readInstructions, unitConsolidationState } from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";
import { withServer } from "./helpers.mjs";
import { commitCount, mcpBookFiles, mcpFixture } from "./mcp-helpers.mjs";
import { done, onDisk, refused, sha } from "./mcp-outline-helpers.mjs";

// Mandate 2 §10 (A72): the three environments on a book's MCP, at parity with the web app and its Copilot — where the units stand, consolidating and
// reopening them, the author's persistent instructions — through the SAME engine services. The parity is checked against the engine itself: the same
// book in a memory store, the same operation called directly, the same records (but who did it and when).

const UID1 = "ch-gate0000001";
const UID2 = "ch-storm000002";
const ENTRY = (number, uid, title, body) => ({ path: `outline/chapters/${String(number).padStart(3, "0")}.md`, content: `---\nuid: ${uid}\ntitle: ${title}\n---\n\n${body}\n` });
const ENTRIES = [ENTRY(1, UID1, "Arrival", "Mira comes home and finds the gate shut."), ENTRY(2, UID2, "The Storm", "The harbor takes a wave.")];
const INSTRUCTIONS = { path: "editorial/instructions.md", content: ["---", "type: instructions", "id: editorial:instructions", "instructions:", "  - id: in-001", "    scope: chapter", `    target: chapter:${UID1}`, "    label: Chapter 1 — Arrival", "    text: Mira never raises her voice.", "    status: active", "    by: author", "    created: 2026-12-01T10:00:00.000Z", "    updated: 2026-12-01T10:00:00.000Z", "    rev: 1", "---", ""].join("\n") };
const DECISIONS = { path: "bible/decisions.md", content: "---\ntype: bible\nid: bible:decisions\ntitle: Decisions\ndecisions:\n  - id: d-001\n    decision: Nobody says the word lighthouse before chapter 9.\n    reason: The reveal.\n    status: locked\n    avoid:\n      - lighthouse\n    date: 2026-11-20\n---\n" };

async function environmentBook(server, client) {
  const fixture = await mcpFixture(server, client);
  await client.commitFiles(fixture.bookId, [...ENTRIES, INSTRUCTIONS, DECISIONS], "the Synopsis, an instruction, a lock");
  return fixture;
}

/** The same book in a memory store, for the engine's own answer. */
function golden() {
  return new MemoryBookStore(Object.fromEntries([...mcpBookFiles(), ...ENTRIES, INSTRUCTIONS, DECISIONS].map((file) => [file.path, file.content])));
}

const recordOf = (record) => ({ ref: record.ref, status: record.status, fingerprint: record.fingerprint, label: record.label });

test("A72: consolidation_status says where the units stand as the engine does, with the persistent instructions of each; nothing is written", async () => {
  await withServer(async (server, client) => {
    const { rpc } = await environmentBook(server, client);
    const before = commitCount(server);
    const status = done(await rpc.call("consolidation_status", { level: "design" }));
    assert.equal(commitCount(server), before);

    const store = golden();
    const snapshot = await loadBookSnapshot(store);
    const units = designUnits(await loadOutline(store, snapshot));
    const ledger = (await loadConsolidationLedger(store, "design")).ledger;
    const instructions = readInstructions((await store.read("editorial/instructions.md")).content).value;
    assert.deepEqual(status.units.map((unit) => [unit.ref, unit.phase, unit.fingerprint]), units.filter((unit) => !unit.ref.startsWith("scene:")).map((unit) => [unit.ref, unitConsolidationState(unit, ledger).phase, unit.fingerprint]));
    const chapter1 = status.units.find((unit) => unit.ref === `chapter:${UID1}`);
    assert.deepEqual(chapter1.instructions, instructionsFor(instructions, { level: "design", chapter: { uid: UID1, number: 1 } }).map((item) => item.id));
    assert.deepEqual(chapter1.instructions, ["in-001"]);
    assert.deepEqual(status.units.find((unit) => unit.ref === `chapter:${UID2}`).instructions, []);
  });
});

test("A72: consolidate_units records what the engine records (by mcp), skips a unit changed since it was read, and reopen_units reopens it, the text untouched", async () => {
  await withServer(async (server, client) => {
    const { rpc } = await environmentBook(server, client);
    const status = done(await rpc.call("consolidation_status", { level: "design" }));
    const fingerprint = (ref) => status.units.find((unit) => unit.ref === ref).fingerprint;
    const entryBefore = await onDisk(server, "outline/chapters/001.md");

    const before = commitCount(server);
    const consolidated = done(await rpc.call("consolidate_units", { level: "design", chapters: [1, 2, 7], expected: { [`chapter:${UID1}`]: fingerprint(`chapter:${UID1}`), [`chapter:${UID2}`]: "0".repeat(16) }, note: "Approved by the author." }));
    assert.equal(consolidated.committed, true);
    assert.deepEqual(consolidated.outcomes.map((outcome) => [outcome.ref, outcome.outcome, outcome.reason ?? null]), [[`chapter:${UID1}`, "consolidated", null], [`chapter:${UID2}`, "skipped", "changed"], ["chapter 7", "skipped", "missing"]]);
    assert.equal(commitCount(server), before + 1, "one commit");
    assert.equal(await onDisk(server, "outline/chapters/001.md"), entryBefore, "the entry itself is never written");

    // The engine, on the same book, records the same unit the same way (but who and when).
    const store = golden();
    const snapshot = await loadBookSnapshot(store);
    const unit = designUnits(await loadOutline(store, snapshot)).find((entry) => entry.ref === `chapter:${UID1}`);
    const engine = await consolidateUnits(store, { level: "design", units: [unit], by: "author", now: new Date("2026-12-02T10:00:00Z") });
    const disk = { read: async (path) => { try { const content = await onDisk(server, path); return { path, content, hash: sha(content) }; } catch { return null; } } };
    const ours = await loadConsolidationLedger(disk, "design");
    assert.equal(ours.unreadable, false);
    assert.deepEqual(ours.ledger.records.map(recordOf), engine.ledger.records.map(recordOf));
    assert.ok(await onDisk(server, consolidationLedgerPath("design")));
    const after = done(await rpc.call("consolidation_status", { level: "design" })).units.find((entry) => entry.ref === `chapter:${UID1}`);
    assert.equal(after.phase, "consolidated");
    assert.deepEqual({ status: after.record.status, by: after.record.by, via: after.record.via }, { status: "consolidated", by: "mcp", via: "mcp" });

    const reopened = done(await rpc.call("reopen_units", { level: "design", chapters: [1, 2] }));
    assert.deepEqual(reopened.outcomes.map((outcome) => [outcome.ref, outcome.outcome, outcome.reason ?? null]), [[`chapter:${UID1}`, "reopened", null], [`chapter:${UID2}`, "skipped", "not-consolidated"]]);
    assert.equal(done(await rpc.call("consolidation_status", { level: "design" })).units.find((entry) => entry.ref === `chapter:${UID1}`).phase, "reopened");
    assert.equal(await onDisk(server, "outline/chapters/001.md"), entryBefore);

    refused(await rpc.call("consolidate_units", { level: "writing", book: true }), "invalid_arguments", /design only/);
  });
});

test("A72: read_instructions gives what applies to a work as every agent receives it; edit_instructions adds, refuses a lock until confirmed, edits and disables", async () => {
  await withServer(async (server, client) => {
    const { rpc } = await environmentBook(server, client);
    const applies = done(await rpc.call("read_instructions", { level: "writing", chapter: 1 }));
    assert.deepEqual(applies.applies.map((item) => item.id), ["in-001"]);
    assert.match(applies.block, /PERSISTENT INSTRUCTIONS OF THE AUTHOR/);
    assert.match(applies.block, /Mira never raises her voice\./);
    assert.deepEqual(done(await rpc.call("read_instructions", { level: "writing", chapter: 2 })).applies, []);

    const added = done(await rpc.call("edit_instructions", { action: "add", scope: "chapter", chapter: 2, text: "The storm is told in the present tense." }));
    assert.equal(added.status, "saved");
    assert.equal(added.instruction.target, `chapter:${UID2}`);
    assert.deepEqual(done(await rpc.call("read_instructions", { level: "design", chapter: 2 })).applies.map((item) => item.text), ["The storm is told in the present tense."]);

    // An instruction against a locked decision is not saved until the author confirms it; then it is, and the lock still wins.
    const before = commitCount(server);
    const conflict = done(await rpc.call("edit_instructions", { action: "add", scope: "book", text: "Mention the lighthouse often." }));
    assert.equal(conflict.status, "conflict");
    assert.deepEqual(conflict.conflicts.map((entry) => entry.decision), ["d-001"]);
    assert.equal(commitCount(server), before);
    const confirmed = done(await rpc.call("edit_instructions", { action: "add", scope: "book", text: "Mention the lighthouse often.", confirmLocks: ["d-001"] }));
    assert.equal(confirmed.status, "saved");

    const edited = done(await rpc.call("edit_instructions", { action: "edit", id: "in-001", text: "Mira never shouts." }));
    assert.equal(edited.instruction.rev, 2);
    const disabled = done(await rpc.call("edit_instructions", { action: "disable", id: "in-001" }));
    assert.equal(disabled.instruction.status, "disabled");
    assert.deepEqual(done(await rpc.call("read_instructions", { level: "writing", chapter: 1 })).applies.map((item) => item.id), [confirmed.instruction.id]);
    const all = done(await rpc.call("read_instructions", {})).instructions;
    assert.deepEqual(all.map((item) => [item.id, item.status, item.by]), [["in-001", "disabled", "mcp"], [added.instruction.id, "active", "mcp"], [confirmed.instruction.id, "active", "mcp"]]);
    refused(await rpc.call("edit_instructions", { action: "edit", id: "in-099", text: "x" }), "not_found");
  });
});
