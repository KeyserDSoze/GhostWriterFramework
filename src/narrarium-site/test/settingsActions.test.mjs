import assert from "node:assert/strict";
import test from "node:test";
import { validateAssistantAction } from "../src/assistant/actionValidation.ts";
import { assistantActionToolId, canonicalAssistantActionToolIds } from "../src/assistant/toolPolicy.ts";
import { fingerprint, isPilotEditShape, isProposedPilotEdit, isRouteChangeShape } from "../src/assistant/settingsActions.ts";
import { parseAssistantSession } from "../src/assistant/sessionSchema.ts";

// The two changes of the author's own settings the Copilot proposes (the route of one task, the pilot's plan) are actions of their own: checked like every other one, bound to the
// «Change This Page» switch, persisted with the chat in a shape that has no field for a key, a token or the author's consent.

const now = Date.parse("2026-12-13T12:00:00.000Z");
const preview = { title: "Route of the task «Provocateurs»: primary → Cheap / gpt-mini", lines: ["Now: Big / gpt-big", "New: Cheap / gpt-mini"], warnings: ["Only this task changes."], undo: "You can put it back.", confirm: "Change the route" };
const provenance = { toolId: "edit-page", owner: "writer", repo: "novel", branch: "main", sourceRevision: fingerprint({ primary: { integrationId: "big", model: "gpt-big" }, fallbacks: [] }), sourceRevisions: {}, generatedAt: "2026-12-13T11:59:00.000Z" };
/** @type {import("../src/assistant/store.ts").AssistantAction} */
const route = { kind: "confirm-route-change", bookId: "book", task: "provocateurs", level: 0, target: { integrationId: "cheap", model: "gpt-mini" }, before: { primary: { integrationId: "big", model: "gpt-big" }, fallbacks: [] }, preview, ...provenance };
/** @type {import("../src/assistant/store.ts").AssistantAction} */
const pilot = { kind: "confirm-pilot-edit", bookId: "book", edit: { stopAfter: "design-create", stages: { "design-validate": { on: false } } }, preview: { title: "Change the autopilot's plan: 2 changes", lines: ["a", "b"], undo: "No Undo.", confirm: "Change the plan" }, ...provenance };

function validate(action, overrides = {}) {
  return validateAssistantAction({ action, owner: "writer", repo: "novel", branch: "main", expectedToolId: assistantActionToolId(action), toolEnabled: true, sourceRevision: provenance.sourceRevision, now, ...overrides });
}

test("both are valid when bound to their repository, branch and the «Change This Page» tool, and are refused when that is off or they expired", () => {
  for (const action of [route, pilot]) {
    assert.deepEqual(canonicalAssistantActionToolIds(action), ["edit-page"]);
    assert.equal(validate(action), null);
    assert.equal(validate(action, { toolEnabled: false }), "tool-disabled");
    assert.equal(validate(action, { branch: "other" }), "branch-mismatch");
    assert.equal(validate(action, { now: now + 48 * 3_600_000 }), "expired");
  }
});

test("the shapes have no field for a key, a token, an account or the author's consent", () => {
  assert.equal(isRouteChangeShape(route), true);
  assert.equal(isRouteChangeShape({ ...route, target: { ...route.target, apiKey: "sk-x" } }), false);
  assert.equal(isRouteChangeShape({ ...route, target: { integrationId: "", model: "m" } }), false);
  assert.equal(isRouteChangeShape({ ...route, before: { fallbacks: [{ integrationId: "a", model: "b", token: "t" }] } }), false);
  assert.equal(isRouteChangeShape({ ...route, task: "../x" }), false);
  assert.equal(isPilotEditShape(pilot), true);
  assert.equal(isProposedPilotEdit({ stopAfter: "design-create" }), true);
  for (const bad of [{ directorMayApprove: true }, { stopAfter: "design-create", directorMayApprove: false }, { budget: { maxCost: 1 } }, { stages: { "design-create": { on: true, consent: true } } }, { stages: { nonsense: { on: true } } }, { stopAfter: "nonsense" }, { chapters: [0] }, {}]) {
    assert.equal(isProposedPilotEdit(bad), false, JSON.stringify(bad));
    assert.equal(isPilotEditShape({ ...pilot, edit: bad }), false);
  }
  assert.equal(validate({ ...pilot, edit: { directorMayApprove: true } }), "invalid-action");
});

test("a chat that keeps them keeps them whole, and one with a consent or a key in it quarantines the action", () => {
  const session = (action) => ({ id: "s", title: "t", contextTitle: "b", updatedAt: "2026-12-13T10:00:00.000Z", attachments: [], quarantinedActions: [], messages: [{ id: "m", role: "assistant", text: "x", action }] });
  for (const action of [route, { ...route, outcome: { status: "done", text: "Done", at: "2026-12-13T11:00:00.000Z" } }, pilot]) {
    const parsed = parseAssistantSession(session(action));
    assert.deepEqual(parsed.messages[0].action, action);
  }
  for (const action of [{ ...pilot, edit: { directorMayApprove: true } }, { ...route, target: { ...route.target, apiKey: "sk-x" } }]) {
    const parsed = parseAssistantSession(session(action));
    assert.equal(parsed.messages[0].action, undefined);
    assert.equal(parsed.quarantinedActions.length, 1);
  }
});
