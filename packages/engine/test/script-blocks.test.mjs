import test from "node:test";
import assert from "node:assert/strict";
import * as script from "../dist/script/index.js";
import { createFakeAutopilotAi } from "../dist/testing/index.js";

// B10: the AI actions of a block of a Script — «Regenerate this block with a prompt» and «Explain this block» — are one call each through the router's
// `script` task; a regenerated block is a valid piece of Script (asked again when it is not), a locked block is never regenerated, and nothing is written.

const SCRIPT = "{section title=\"The door\" id=b-door\n  [action id=b-open] Mira opens the door.\n}\n[must locked=true id=b-lock] Mira does not cry.";
const input = (block, prompt = "Make it colder.") => ({ script: SCRIPT, block, scene: "Chapter 1, scene 1: The door", language: "en", prompt });

test("a block is written again as the author asks, valid and with its id; a prose reply is asked again; a locked block is refused", async () => {
  const ai = createFakeAutopilotAi();
  const result = await script.regenerateScriptBlock({ ai: (request) => ai.complete(request) }, input("[action id=b-open] Mira opens the door."));
  assert.match(result.block, /^\[event id=b-open\] /);
  const [request] = ai.calls;
  assert.equal(request.capability, "script");
  assert.match(request.user, /Make it colder\./);
  assert.match(request.user, /The Narrarium Script format 4/);

  let first = true;
  const repairing = createFakeAutopilotAi({ answer: (request) => (request.json?.name === "script_block" && first ? ((first = false), { block: "Mira opened the door, slowly, in the cold." }) : undefined) });
  const repaired = await script.regenerateScriptBlock({ ai: (request) => repairing.complete(request) }, input("[action id=b-open] Mira opens the door."));
  assert.match(repaired.block, /^\[event/);
  assert.match(repairing.calls[1].user, /rejected: .*prose/);

  await assert.rejects(script.regenerateScriptBlock({ ai: (request) => ai.complete(request) }, input("[must locked=true id=b-lock] Mira does not cry.")), /locked/);
  const explained = await script.explainScriptBlock({ ai: (request) => ai.complete(request) }, input("[action id=b-open] Mira opens the door.", ""));
  assert.match(explained.explanation, /moorings/);
});
