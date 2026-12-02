import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { analyzeScript, parseScriptBody, scriptDiagnostics, scriptProseChecks, SCRIPT_GRAMMAR, SCRIPT_LEGEND, parseScriptDocument } from "../dist/script/index.js";
import { MIXED, V2, V3, V4 } from "./fixtures/scripts.mjs";

// One pass reads what a body says, whatever generation each line is: the ledger's view of a pure v2 or v3 body is the one the first parsers gave,
// and a mixed body is read whole (the first parsers picked one generation for a whole file and dropped the directives of a v3 body).

const legacy = JSON.parse(await readFile(new URL("./fixtures/script-legacy-view.json", import.meta.url), "utf8"));
const sortChecks = (checks) => [...checks].map((check) => JSON.stringify(check)).sort();

test("the ledger's view of a pure v2 body and of a pure v3 body is what the first parsers read", () => {
  for (const [name, text] of [["V2", V2], ["V3", V3]]) {
    const view = parseScriptBody(text, { path: "scripts/001-a/001-b.md" });
    const old = legacy[name];
    for (const field of ["commands", "sceneDirectives", "secrets", "variables", "continuity"]) assert.deepEqual(view[field], old[field], `${name}.${field}`);
    assert.deepEqual(sortChecks(view.checks), sortChecks(old.checks), `${name}.checks`);
  }
});

test("a mixed body is read whole: the directives of a body with blocks, the blocks of a body with directives (the first parsers dropped them)", () => {
  const view = parseScriptBody(MIXED, { path: "scripts/001-a/001-b.md" });
  assert.deepEqual(view.sceneDirectives.map((entry) => [entry.command, entry.line]), [["scene_goal", 1], ["pov", 3]]);
  assert.deepEqual(view.variables.map((entry) => [entry.name, entry.value, entry.line]), [["door.state", "closed", 11]]);
  assert.deepEqual(view.continuity.map((entry) => [entry.kind, entry.target, entry.line]), [["state_change", "character:lin-mei", 5]]);
  const analysis = analyzeScript(MIXED);
  assert.equal(analysis.scene.goal, "Arrivare al porto prima dell'alba");
  assert.equal(analysis.scene.title, "港");
  assert.ok(analysis.blocks.some((block) => block.type === "beat" && block.kind === "action" && block.within.join("/") === "section"));
});

test("format 4 says the scene, its events in order, its contract, its knowledge and its links, and feeds the ledger's continuity", () => {
  const analysis = analyzeScript(V4, { path: "scripts/001-a/001-b.md" });
  assert.deepEqual(analysis.scene, { title: "Cave", goal: "Save the child", pov: "character:malachia", time: "dawn" });
  assert.deepEqual(analysis.ids, { "sc-cave": 1, "b-1": 2, "b-2": 8, "b-3": 12 });
  const must = analysis.blocks.find((block) => block.kind === "must");
  assert.deepEqual([must.locked, must.within.at(-1), must.text], [true, "contract", "The child survives the scene."]);
  const exact = analysis.blocks.find((block) => block.id === "b-2");
  assert.deepEqual([exact.attrs.exact, exact.attrs.intent, exact.text], ["true", "warn", "Go now."]);
  assert.deepEqual(analysis.body.continuity.map((entry) => [entry.kind, entry.target]), [["knowledge_change", "character:lyra"], ["payoff_now", "thread:the-lantern/point:p-lantern-2"], ["state_change", "character:malachia"]]);
  assert.equal(analysis.body.checks.length, 0);
});

test("secret elements and v2 secret fields fill the same occurrence, also when a v2 field is written inside a v3 secret block", () => {
  const body = [
    "{secret ref=secret:the-debt mode=partial",
    "  [surface] A debt is mentioned.",
    "  [limit] Only that there is a debt.",
    "  @writer_truth{The keeper built the lighthouse to hide it.}",
    "  [forbidden] lighthouse; keeper's debt",
    "  [dialogue_hidden] They speak of the debt as of the weather.",
    "}",
  ].join("\n");
  const [secret] = parseScriptBody(body).secrets;
  assert.deepEqual([secret.ref, secret.mode], ["secret:the-debt", "partial"]);
  assert.deepEqual(secret.reveal_limit, ["Only that there is a debt."]);
  assert.deepEqual(secret.writer_truth, ["The keeper built the lighthouse to hide it."]);
  assert.deepEqual(secret.forbidden_on_page, ["lighthouse", "keeper's debt"]);
  assert.deepEqual(secret.dialogue_hidden, ["They speak of the debt as of the weather."]);
});

test("the problems of a body come with their lines, their code and the words of their message, syntax and meaning together", () => {
  const body = ["@pov character:a", "{secret ref=nope mode=sometimes", "  [surface] x", "}", "{section title=Cave goal=Save the child", "}", "@assert{door=open}"].join("\n");
  const problems = scriptDiagnostics(body, { lineOffset: 10 });
  const byCode = Object.fromEntries(problems.map((item) => [item.code, item]));
  assert.equal(byCode["invalid-command-syntax"].line, 11);
  assert.equal(byCode["invalid-secret-ref"].line, 12);
  assert.equal(byCode["invalid-secret-ref"].params.ref, "nope");
  assert.equal(byCode["unknown-secret-mode"].severity, "error");
  assert.equal(byCode["loose-attribute-text"].line, 15);
  assert.equal(byCode["loose-attribute-text"].params.text, "the child");
  assert.deepEqual(problems.map((item) => item.line), [...problems.map((item) => item.line)].sort((a, b) => a - b), "in the order of the lines");
});

test("the prose checks are read live against the prose of the scene", () => {
  const script = parseScriptBody(V2);
  const checks = scriptProseChecks(script, "The woman was Mariamne.\n@pov{character:x}\nLa donna e Mariamne; il bambino sara Gesu.", { prosePath: "chapters/001/001.md" });
  assert.deepEqual(checks.map((check) => [check.code, check.line]).sort(), [["directive-leaked-into-prose", 2], ["forbidden-term-in-prose", 1], ["forbidden-term-in-prose", 3], ["writer-truth-leaked-into-prose", 3], ["writer-truth-leaked-into-prose", 3]].sort(), "each part of a truth is looked for");
  assert.deepEqual(scriptProseChecks(script, "A nameless woman has died.", { prosePath: "x" }), []);
});

test("the legend and the grammar are written from the registry and describe every generation", () => {
  for (const needle of ["{section", "{contract", "[knowledge", "@secret{secret:id", "Location: …", "locked=true", "format 4"]) assert.ok(SCRIPT_LEGEND.includes(needle) || SCRIPT_GRAMMAR.includes(needle), needle);
  const example = /```text\n([\s\S]*?)```/.exec(SCRIPT_LEGEND)[1];
  assert.deepEqual(parseScriptDocument(example).diagnostics, [], "the example of the legend is a body without problems");
});
