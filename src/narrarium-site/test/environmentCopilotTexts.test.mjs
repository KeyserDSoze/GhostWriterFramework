import assert from "node:assert/strict";
import test from "node:test";
import environmentEn from "../src/i18n/locales/environmentCopilot.en.ts";
import environmentIt from "../src/i18n/locales/environmentCopilot.it.ts";
import eagerEn from "../src/i18n/locales/en.ts";
import shellEn from "../src/i18n/locales/shell.en.ts";
import localFirstEn from "../src/i18n/locales/localFirst.en.ts";
import { ENVIRONMENT_TOOL_IDS } from "../src/assistant/environment/ids.ts";

// The texts of the Copilot's tools of the three environments (§10): a lazy bundle of their own (never the shell's, which is at its size limit), complete in
// both languages, and a name, a description and an output for every tool on the page of the Copilot's tools.

const leaves = (tree, prefix = "") => Object.entries(tree).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));
const placeholders = (text) => [...String(text).matchAll(/\{\{\s*(\w+)/g)].map((match) => match[1]).sort();
// The same in both languages: the name of an environment, «no», and the two formats that have no words.
const SAME = new Set(["environmentCopilot.level.scripting", "environmentCopilot.compare.no", "environmentCopilot.instruction.line", "environmentCopilot.compare.field"]);

test("the texts of the environments' tools have the same keys and placeholders in English and Italian, none empty, the Italian in Italian", () => {
  const italian = new Map(leaves(environmentIt));
  assert.deepEqual([...italian.keys()].sort(), leaves(environmentEn).map(([key]) => key).sort());
  for (const [key, value] of leaves(environmentEn)) {
    assert.ok(String(value).trim(), key);
    assert.ok(String(italian.get(key)).trim(), `${key} (it)`);
    assert.deepEqual(placeholders(italian.get(key)), placeholders(value), `${key}: placeholders`);
    if (!SAME.has(key)) assert.notEqual(italian.get(key), value, `${key}: not translated`);
  }
});

test("every tool of the environments has its name, description and output in both languages, under the area of the environments", () => {
  for (const locale of [environmentEn, environmentIt]) {
    assert.ok(locale.copilotTools.areas.environments.trim());
    assert.deepEqual(Object.keys(locale.copilotTools.tools).sort(), [...ENVIRONMENT_TOOL_IDS].sort());
    for (const id of ENVIRONMENT_TOOL_IDS) for (const field of ["name", "description", "output"]) assert.ok(locale.copilotTools.tools[id][field]?.trim(), `${id}.${field}`);
  }
});

test("the texts of the environments' tools never redefine a key of the always-loaded texts, of the shell or of the local-first texts", () => {
  const ours = leaves(environmentEn).map(([key]) => key);
  for (const locale of [eagerEn, shellEn, localFirstEn]) {
    const other = new Set(leaves(locale).map(([key]) => key));
    assert.deepEqual(ours.filter((key) => other.has(key)), []);
  }
  assert.deepEqual(ours.filter((key) => !key.startsWith("environmentCopilot.") && !key.startsWith("copilotTools.tools.") && key !== "copilotTools.areas.environments"), []);
});
