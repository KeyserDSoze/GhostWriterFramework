import assert from "node:assert/strict";
import test from "node:test";
import { isDeletableProposalPath, SQUAD_FILE } from "../src/assistant/actionValidation.ts";
import { parseAssistantSession } from "../src/assistant/sessionSchema.ts";

// What a proposal may delete (`content: null`): the files of the squads, and of the director, Brainstormer, researcher and auditor profiles; nothing else, and never the squads' defaults file.

const session = (path) => parseAssistantSession({
  id: "s", title: "t", contextTitle: "b", updatedAt: "2026-12-13T10:00:00.000Z",
  messages: [{ id: "m", role: "assistant", text: "p", action: { kind: "apply-file-updates", bookId: "book-1", toolId: "edit-page", owner: "writer", repo: "novel", branch: "main", sourceRevision: "h", sourceRevisions: { [path]: "sha" }, generatedAt: "2026-12-13T10:00:00.000Z", updates: [{ path, content: null }] } }],
});

test("the files of squads and of the team profiles may be deleted by a proposal", () => {
  for (const path of ["editorial/squads/sq-0a1b2c3d.yml", "directors/marta.md", "brainstormers/bold.md", "researchers/history.md", "auditors/timeline.md"]) {
    assert.equal(isDeletableProposalPath(path), true, path);
    const action = /** @type {any} */ (session(path).messages[0].action);
    assert.ok(action, `${path} survives the schema`);
    assert.equal(action.updates[0].content, null);
  }
});

test("the defaults file of the squads is written, never deleted; any other file stays undeletable", () => {
  assert.equal(SQUAD_FILE.test("editorial/squads/_defaults.yml"), true);
  for (const path of ["editorial/squads/_defaults.yml", "characters/ada.md", "book.md", "editorial/squads/sub/x.yml", "editorial/squads/x.md", "directors/a/b.md"]) {
    assert.equal(isDeletableProposalPath(path), false, path);
    assert.equal(session(path).messages[0].action, undefined, `${path} is quarantined`);
  }
});
