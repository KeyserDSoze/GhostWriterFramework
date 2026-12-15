import assert from "node:assert/strict";
import test from "node:test";
import { MAX_ASSISTANT_LOSSLESS_SEGMENTS, MAX_ASSISTANT_QUARANTINED_ACTION_BYTES, MAX_ASSISTANT_SESSION_BYTES, parseAssistantLosslessSegment, parseAssistantSession, parseAssistantSessionJson, serializeAssistantLosslessSegment, serializeAssistantSession } from "../src/assistant/sessionSchema.ts";

function legacy(overrides = {}) {
  return { id: "session-1", title: "Legacy", contextTitle: "Book", updatedAt: "2026-08-15T10:00:00.000Z", messages: [], ...overrides };
}

test("legacy sessions migrate missing arrays and compaction defaults to schema v1", () => {
  const migrated = parseAssistantSession(legacy());
  assert.equal(migrated.schemaVersion, 1);
  assert.deepEqual(migrated.attachments, []);
  assert.deepEqual(migrated.quarantinedActions, []);
  assert.equal(migrated.compactSummary, "");
  assert.equal(migrated.compactedMessageCount, 0);
  assert.match(serializeAssistantSession(migrated), /"schemaVersion": 1/);
});

test("unsafe persisted actions are quarantined and cannot remain executable", () => {
  const migrated = parseAssistantSession(legacy({
    messages: [{ id: "message-1", role: "assistant", text: "Delete it", action: { kind: "confirm-delete", bookId: "book-1", target: "note", path: "../../book.md", title: "Unsafe" } }],
  }));
  assert.equal(migrated.messages[0].action, undefined);
  assert.equal(migrated.quarantinedActions.length, 1);
  const roundTrip = parseAssistantSessionJson(serializeAssistantSession(migrated));
  assert.equal(roundTrip.messages[0].action, undefined);
  assert.equal(roundTrip.quarantinedActions.length, 1);
});

test("quarantine payloads are bounded and segment counts fail closed", () => {
  const migrated = parseAssistantSession(legacy({ attachments: [], messages: [{ id: "message-1", role: "assistant", text: "bad", action: { kind: "unknown", payload: "x".repeat(MAX_ASSISTANT_QUARANTINED_ACTION_BYTES * 2) } }] }));
  assert.deepEqual(migrated.quarantinedActions[0].action, { kind: "unknown", omitted: true, reason: "action payload exceeded quarantine limit" });
  assert.throws(() => parseAssistantSession(legacy({ attachments: [], losslessSegments: Array.from({ length: MAX_ASSISTANT_LOSSLESS_SEGMENTS + 1 }, (_, index) => ({ id: `s-${index}` })) })), /losslessSegments is invalid/);
});

test("versioned and malformed sessions fail closed", () => {
  assert.throws(() => parseAssistantSession({ ...legacy(), schemaVersion: 1 }), /arrays are required/);
  assert.throws(() => parseAssistantSession({ ...legacy(), id: "../bad", attachments: [] }), /session.id is invalid/);
  assert.throws(() => parseAssistantSession({ ...legacy(), updatedAt: "yesterday", attachments: [] }), /updatedAt is invalid/);
  assert.throws(() => parseAssistantSession({ ...legacy(), attachments: [{ id: "a", name: "a", mimeType: "text/plain", kind: "text", sizeBytes: -1 }] }), /sizeBytes is invalid/);
  assert.throws(() => parseAssistantSessionJson("{"), /valid JSON/);
});

test("session validation and migration use the effective 8 MiB cloud payload limit", () => {
  const aboveLegacyLimit = 5 * 1024 * 1024 + 1;
  assert.equal(MAX_ASSISTANT_SESSION_BYTES, 8 * 1024 * 1024);
  assert.doesNotThrow(() => parseAssistantSession(legacy({ attachments: [] }), aboveLegacyLimit));
  assert.throws(() => parseAssistantSession(legacy({ attachments: [] }), MAX_ASSISTANT_SESSION_BYTES + 1), /size limit/);
});

test("archived action provenance survives schema validation and serialization", () => {
  const archiveAction = {
    messageId: "message-1", kind: "apply-file-updates", bookId: "book-1", toolId: "multi-file-edit",
    owner: "writer", repo: "novel", branch: "main", sourceRevision: "head123",
    sourceRevisions: { "plot.md": "plot123" }, generatedAt: "2026-08-15T10:00:00.000Z", paths: ["plot.md"],
  };
  const migrated = parseAssistantSessionJson(serializeAssistantSession(parseAssistantSession(legacy({
    attachments: [], archive: { summary: "", messageCount: 1, actions: [archiveAction], attachments: [] },
  }))));
  assert.deepEqual(migrated.archive.actions, [archiveAction]);
});

test("lossless compaction segments preserve full messages, actions, and attachment bodies", () => {
  const segment = {
    format: /** @type {const} */ ("narrarium-assistant-chat-segment"), version: /** @type {const} */ (1), id: "segment-1", createdAt: "2026-08-16T10:00:00.000Z",
    messages: [{ id: "message-1", role: "assistant", text: "proposal", action: { kind: "apply-file-updates", bookId: "book-1", toolId: "multi-file-edit", owner: "writer", repo: "novel", branch: "main", sourceRevision: "head", sourceRevisions: { "plot.md": "sha" }, generatedAt: "2026-08-16T10:00:00.000Z", updates: [{ path: "plot.md", content: "new", previousContent: "old" }] } }],
    attachments: [{ id: "attachment-1", name: "notes.txt", mimeType: "text/plain", kind: "text", sizeBytes: 5, textContent: "notes" }],
  };
  const restored = parseAssistantLosslessSegment(JSON.parse(serializeAssistantLosslessSegment(/** @type {import("../src/assistant/store.ts").AssistantLosslessSegment} */ (segment))));
  assert.deepEqual(restored.messages[0].action, segment.messages[0].action);
  assert.equal(restored.attachments[0].textContent, "notes");
  const primary = serializeAssistantSession(parseAssistantSession(legacy({ attachments: [], losslessSegments: [segment] })));
  assert.doesNotMatch(primary, /losslessSegments/);
});

test("legacy compacted sessions are explicitly marked incomplete", () => {
  const migrated = parseAssistantSession(legacy({ attachments: [], compactedMessageCount: 4, compactSummary: "summary" }));
  assert.equal(migrated.losslessArchive.complete, false);
  assert.deepEqual(migrated.losslessArchive.missingRanges, [{ from: 0, to: 3, reason: "Legacy compaction did not preserve original records." }]);
});

test("a proposal of a new saga survives a reload with what the card showed, and one with a field the form does not ask is quarantined", () => {
  const preview = { title: "Create the saga «Names»", lines: ["Language: English"], undo: "Nothing is deleted.", confirm: "Create the saga" };
  const action = { kind: "confirm-create-saga", title: "Names", language: "en", description: "A saga.", preview, toolId: "edit-page", owner: "app", repo: "library", branch: "local", sourceRevision: "fp-1", sourceRevisions: {}, generatedAt: "2026-12-14T10:00:00.000Z" };
  const session = parseAssistantSession(legacy({ messages: [{ id: "m1", role: "assistant", text: "Proposal", action }] }));
  assert.equal(session.messages[0].action?.kind, "confirm-create-saga");
  const done = { ...action, outcome: { status: "done", text: "Created.", at: "2026-12-14T10:01:00.000Z", sagaId: "saga-1", links: [{ label: "Open the saga", to: "/app/books/saga-1/saga" }] } };
  const kept = parseAssistantSessionJson(serializeAssistantSession(parseAssistantSession(legacy({ messages: [{ id: "m1", role: "assistant", text: "Proposal", action: done }] }))));
  assert.deepEqual(/** @type {any} */ (kept.messages[0].action)?.outcome?.links, [{ label: "Open the saga", to: "/app/books/saga-1/saga" }]);
  // The shape: a title, a language of the form, no other repository or path field is kept, and a link outside the app is refused.
  const bad = [{ ...action, title: " " }, { ...action, language: "fr" }, { ...done, outcome: { ...done.outcome, links: [{ label: "x", to: "https://evil.example" }] } }];
  for (const candidate of bad) assert.equal(parseAssistantSession(legacy({ messages: [{ id: "m1", role: "assistant", text: "x", action: candidate }] })).messages[0].action, undefined);
  const stripped = parseAssistantSession(legacy({ messages: [{ id: "m1", role: "assistant", text: "x", action: { ...action, repository: "owner/secret", token: "ghp_x" } }] })).messages[0].action;
  assert.equal(JSON.stringify(stripped).includes("ghp_x"), false);
});

test("an operation on a project survives a reload with what the card showed; a shape it does not allow is quarantined", () => {
  const preview = { title: "Create the project «Names»", lines: ["Language: Italian"], undo: "Nothing is deleted.", confirm: "Create the project" };
  const base = { kind: "confirm-project-action", language: "it", preview, toolId: "edit-page", owner: "app", repo: "library", branch: "local", sourceRevision: "fp-1", sourceRevisions: {}, generatedAt: "2026-12-14T10:00:00.000Z" };
  const ops = [
    { type: "create-project", title: "La storia dei nomi", language: "it", description: "", saga: { title: "La storia dei nomi", description: "" }, books: [{ title: "Alessandro" }] },
    { type: "add-book", projectId: "p1", title: "Marta", sagaId: "s1" },
    { type: "add-saga", projectId: "p1", title: "Luoghi", description: "" },
    { type: "add-volume", sagaId: "s1", bookId: "b2" },
    { type: "remove-volume", sagaId: "s1", ref: "book:bk-1", title: "Marta" },
    { type: "rename", entryId: "b2", title: "Marta e il fiume" },
  ];
  for (const op of ops) {
    const session = parseAssistantSession(legacy({ messages: [{ id: "m1", role: "assistant", text: "Proposal", action: { ...base, op } }] }));
    assert.equal(session.messages[0].action?.kind, "confirm-project-action", op.type);
  }
  const done = { ...base, op: ops[0], outcome: { status: "done", text: "Created.", at: "2026-12-14T10:01:00.000Z", entryIds: ["e1", "e2"], links: [{ label: "Open the saga", to: "/app/books/e1/saga" }] } };
  const kept = parseAssistantSessionJson(serializeAssistantSession(parseAssistantSession(legacy({ messages: [{ id: "m1", role: "assistant", text: "Proposal", action: done }] }))));
  assert.deepEqual(/** @type {any} */ (kept.messages[0].action)?.outcome?.entryIds, ["e1", "e2"]);
  const bad = [
    { ...base, op: { ...ops[1], title: " " } },
    { ...base, op: { type: "delete-book", entryId: "b" } },
    { ...base, op: { ...ops[1], language: "fr" } },
    { ...base, op: { ...ops[4], ref: "bk-1" } },
    { ...base, op: { type: "create-project", title: "x", language: "it", description: "", saga: null, books: [] } },
    { ...base, language: "fr", op: ops[1] },
    { ...done, outcome: { ...done.outcome, links: [{ label: "x", to: "https://evil.example" }] } },
  ];
  for (const candidate of bad) assert.equal(parseAssistantSession(legacy({ messages: [{ id: "m1", role: "assistant", text: "x", action: candidate }] })).messages[0].action, undefined, JSON.stringify(candidate.op));
  const stripped = parseAssistantSession(legacy({ messages: [{ id: "m1", role: "assistant", text: "x", action: { ...base, op: ops[1], token: "ghp_x", repository: "o/r" } }] })).messages[0].action;
  assert.equal(JSON.stringify(stripped).includes("ghp_x"), false);
  // A key smuggled into the operation is refused.
  assert.equal(parseAssistantSession(legacy({ messages: [{ id: "m1", role: "assistant", text: "x", action: { ...base, op: { ...ops[1], token: "ghp_x" } } }] })).messages[0].action, undefined);
});
