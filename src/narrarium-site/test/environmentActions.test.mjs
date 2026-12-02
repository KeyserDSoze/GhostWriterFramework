import assert from "node:assert/strict";
import test from "node:test";
import { sourceRevisionFromFiles, validateAssistantAction } from "../src/assistant/actionValidation.ts";
import { assistantActionToolId, canonicalAssistantActionToolIds } from "../src/assistant/toolPolicy.ts";
import { ENVIRONMENT_WRITE_TOOL_IDS, isEnvironmentActionShape } from "../src/assistant/environment/ids.ts";
import { parseAssistantSession } from "../src/assistant/sessionSchema.ts";

// A change of the three environments that the Copilot proposes (consolidate, reopen, an instruction, a run, a proposal…) is an action of its own: it is
// checked like every other one (repository, branch, tool, expiry, the versions of the files it was made on) and it is bound to the tool that proposed it,
// so that turning the tool off in Settings refuses it, and a file changed since it was proposed refuses it (stale version).

const now = Date.parse("2026-12-02T12:00:00.000Z");
const revisions = { "editorial/consolidation/design.yml": null, "outline/chapters/001.md": "a".repeat(64) };
/** @type {import("../src/assistant/store.ts").AssistantAction} */
const action = {
  kind: "confirm-environment-action",
  bookId: "book",
  tool: "consolidate-units",
  args: { level: "design", chapters: [1] },
  preview: { title: "Consolidate 1 unit of Design", lines: ["Chapter 1 — Arrival: will be consolidated"], instructions: ["[in-001, the chapter: Chapter 1 — Arrival] Mira never raises her voice."], confirm: "Consolidate" },
  toolId: "consolidate-units",
  owner: "writer",
  repo: "novel",
  branch: "main",
  sourceRevision: sourceRevisionFromFiles(revisions),
  sourceRevisions: revisions,
  generatedAt: "2026-12-02T11:59:00.000Z",
};

function validate(overrides = {}) {
  return validateAssistantAction({ action, owner: "writer", repo: "novel", branch: "main", expectedToolId: assistantActionToolId(action), toolEnabled: true, sourceRevision: sourceRevisionFromFiles(revisions), now, ...overrides });
}

test("a proposed change of an environment is valid when it is bound to its repository, branch, tool and versions", () => {
  assert.equal(isEnvironmentActionShape(action), true);
  assert.equal(validate(), null);
  assert.deepEqual(canonicalAssistantActionToolIds(action), ["consolidate-units"]);
});

test("every tool that writes has its own policy: the action is bound to the tool that proposed it", () => {
  for (const tool of ENVIRONMENT_WRITE_TOOL_IDS) {
    assert.deepEqual(canonicalAssistantActionToolIds({ ...action, tool, toolId: tool }), [tool], tool);
  }
  // A tool that only reads, or no tool at all, proposes nothing that can be confirmed.
  const readOnly = /** @type {any} */ ({ ...action, tool: "query-network" });
  assert.deepEqual(canonicalAssistantActionToolIds(readOnly), []);
  assert.equal(validate({ action: readOnly }), "invalid-action");
});

test("a disabled tool, another branch, an expired proposal and a changed file are refused", () => {
  assert.equal(validate({ toolEnabled: false }), "tool-disabled");
  assert.equal(validate({ branch: "draft" }), "branch-mismatch");
  assert.equal(validate({ expectedToolId: "reopen-units" }), "tool-mismatch");
  assert.equal(validate({ now: Date.parse("2026-12-04T12:00:00.000Z") }), "expired");
  // The entry of chapter 1 changed after the Copilot proposed to consolidate it: the version the author saw is not the one that would be consolidated.
  assert.equal(validate({ sourceRevision: sourceRevisionFromFiles({ ...revisions, "outline/chapters/001.md": "b".repeat(64) }) }), "source-revision-mismatch");
});

test("a malformed change is refused, whatever its provenance says", () => {
  assert.equal(validate({ action: { ...action, args: "consolidate everything" } }), "invalid-action");
  assert.equal(validate({ action: { ...action, preview: { ...action.preview, title: "" } } }), "invalid-action");
  assert.equal(validate({ action: { ...action, preview: { ...action.preview, lines: "Chapter 1" } } }), "invalid-action");
  assert.equal(validate({ action: { ...action, bookId: "" } }), "invalid-action");
  assert.equal(validate({ action: { ...action, outcome: { status: "maybe", text: "", at: "2026-12-02T12:00:00.000Z" } } }), "invalid-action");
});

test("a chat keeps the proposed change, and its outcome, through a reload", () => {
  const done = { ...action, outcome: { status: "done", text: "Consolidated: Chapter 1 — Arrival.", at: "2026-12-02T12:00:01.000Z" } };
  const session = parseAssistantSession({
    schemaVersion: 1, id: "s-1", title: "Chat", contextTitle: "Synopsis", updatedAt: "2026-12-02T12:00:00.000Z", compactSummary: "", compactedMessageCount: 0, attachments: [], quarantinedActions: [],
    messages: [{ id: "m-1", role: "assistant", text: "Consolidate chapter 1?", action: done }],
  });
  assert.deepEqual(session.messages[0].action, done);
  assert.deepEqual(session.quarantinedActions ?? [], []);
  // One the schema cannot read is put aside, never shown as a button.
  const broken = parseAssistantSession({
    schemaVersion: 1, id: "s-2", title: "Chat", contextTitle: "Synopsis", updatedAt: "2026-12-02T12:00:00.000Z", compactSummary: "", compactedMessageCount: 0, attachments: [], quarantinedActions: [],
    messages: [{ id: "m-1", role: "assistant", text: "Consolidate?", action: { ...action, tool: "delete-everything" } }],
  });
  assert.equal(broken.messages[0].action, undefined);
  assert.equal(broken.quarantinedActions?.length, 1);
});
