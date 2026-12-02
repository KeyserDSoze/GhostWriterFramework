import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { EDITORIAL_MODES, EDITORIAL_PHASES, EDITORIAL_PRESETS, EDITORIAL_ROLES, EDITORIAL_SCOPE_KINDS, EDITORIAL_STATUSES } from "narrarium-engine";
import en from "../src/i18n/locales/en.ts";
import it from "../src/i18n/locales/it.ts";
import editorialEn from "../src/i18n/locales/editorial.en.ts";
import editorialIt from "../src/i18n/locales/editorial.it.ts";

function leaves(tree, prefix = "") {
  return Object.entries(tree).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));
}

const placeholders = (text) => [...String(text).matchAll(/\{\{\s*([\w]+)/g)].map((match) => match[1]).sort();
const SITE = new URL("../", import.meta.url);
const source = (path) => readFileSync(new URL(path, SITE), "utf8");
const english = new Map(leaves(editorialEn));
const italian = new Map(leaves(editorialIt));
// A key with a plural is written once for each form: the code asks for the key without it.
const asked = (key) => english.has(key) || english.has(`${key}_one`) || english.has(`${key}_other`);
const branch = (path) => path.split(".").reduce((node, part) => (node && typeof node === "object" ? node[part] : undefined), editorialEn);

const COMPONENTS = readdirSync(new URL("src/components/editorial/", SITE)).filter((file) => file.endsWith(".tsx")).map((file) => `src/components/editorial/${file}`);
const MODULES = readdirSync(new URL("src/editorial/", SITE)).filter((file) => file.endsWith(".ts")).map((file) => `src/editorial/${file}`);

test("the editorial runs speak both languages, with the same keys and the same placeholders, and no text is empty", () => {
  assert.deepEqual([...italian.keys()].sort(), [...english.keys()].sort());
  for (const [key, value] of english) {
    assert.equal(typeof value, "string", key);
    assert.ok(value.trim(), `${key} is not empty`);
    assert.ok(String(italian.get(key)).trim(), `${key} is not empty in Italian`);
    assert.deepEqual(placeholders(italian.get(key)), placeholders(value), `${key}: placeholders`);
  }
});

test("the Italian is written in Italian, not copied from English", () => {
  assert.deepEqual([...english].filter(([key, value]) => italian.get(key) === value).map(([key]) => key), []);
});

test("every count has both plural forms in both languages", () => {
  for (const [name, tree] of Object.entries({ en: editorialEn, it: editorialIt })) {
    const keys = leaves(tree).map(([key]) => key);
    for (const key of keys.filter((entry) => entry.endsWith("_one"))) assert.ok(keys.includes(key.replace(/_one$/, "_other")), `${name}: ${key}`);
    for (const key of keys.filter((entry) => entry.endsWith("_other"))) assert.ok(keys.includes(key.replace(/_other$/, "_one")), `${name}: ${key}`);
  }
});

test("the texts travel with the editorial components, not with the shell, and every component imports them", () => {
  for (const tree of [en, it]) assert.equal("editorialRuns" in tree, false);
  assert.match(source("src/i18n/editorial.ts"), /registerTranslations\(editorialEn, editorialIt\)/);
  assert.ok(COMPONENTS.length >= 3, "the editorial components exist");
  for (const file of COMPONENTS) assert.match(source(file), /import "@\/i18n\/editorial";/, file);
});

test("every editorialRuns key the code asks for exists, with the plural forms it needs", () => {
  for (const file of [...COMPONENTS, ...MODULES]) {
    const text = source(file);
    for (const match of text.matchAll(/["'](editorialRuns\.[A-Za-z0-9._-]+)["']/g)) assert.ok(asked(match[1]), `${file}: ${match[1]}`);
    // A key composed from a value (`editorialRuns.status.${status}`): the family it names exists.
    for (const match of text.matchAll(/`(editorialRuns\.[A-Za-z0-9._-]+)\.\$\{/g)) {
      const family = branch(match[1]);
      assert.ok(family && typeof family === "object", `${file}: ${match[1]}`);
    }
  }
});

test("every preset, mode, status, role, phase and scope of the engine, and every verdict, has its words", () => {
  for (const preset of EDITORIAL_PRESETS) {
    assert.ok(english.has(`editorialRuns.preset.${preset}.label`), preset);
    assert.ok(english.has(`editorialRuns.preset.${preset}.hint`), preset);
  }
  for (const mode of EDITORIAL_MODES) {
    assert.ok(english.has(`editorialRuns.mode.${mode}.label`), mode);
    assert.ok(english.has(`editorialRuns.mode.${mode}.hint`), mode);
  }
  for (const status of EDITORIAL_STATUSES) assert.ok(english.has(`editorialRuns.status.${status}`), status);
  for (const role of EDITORIAL_ROLES) assert.ok(english.has(`editorialRuns.role.${role}`), role);
  for (const phase of EDITORIAL_PHASES) assert.ok(english.has(`editorialRuns.phase.${phase}`), phase);
  for (const kind of EDITORIAL_SCOPE_KINDS) assert.ok(english.has(`editorialRuns.scopeKind.${kind}`), kind);
  for (const policy of ["never", "ask", "delegate", "replace"]) {
    assert.ok(english.has(`editorialRuns.apply.${policy}.label`), policy);
    assert.ok(english.has(`editorialRuns.apply.${policy}.hint`), policy);
  }
  for (const verdict of ["approve", "revise", "blocked", "needs_author"]) assert.ok(english.has(`editorialRuns.verdict.${verdict}`), verdict);
  for (const decision of ["accept", "adapt", "reject", "defer", "refine", "research", "needs_author"]) assert.ok(english.has(`editorialRuns.decision.${decision}`), decision);
  for (const kind of ["idea", "objection", "preservation", "finding", "connection"]) assert.ok(english.has(`editorialRuns.kind.${kind}`), kind);
  for (const severity of ["minor", "major", "critical"]) assert.ok(english.has(`editorialRuns.severity.${severity}`), severity);
  for (const status of ["requested", "running", "done", "reused", "failed", "unavailable", "skipped"]) assert.ok(english.has(`editorialRuns.researchStatus.${status}`), status);
  for (const vote of ["for", "against", "unsure"]) assert.ok(english.has(`editorialRuns.vote.${vote}`), vote);
  for (const depth of ["low", "medium", "high"]) assert.ok(english.has(`editorialRuns.depth.${depth}`), depth);
  for (const who of ["author", "autopilot", "mcp", "brainstorming", "server"]) assert.ok(english.has(`editorialRuns.who.${who}`), who);
  for (const origin of ["base", "round", "final"]) assert.ok(english.has(`editorialRuns.view.origin.${origin}`), origin);
  // Why an auditor is not offered for a run: every reason `selectAuditors` gives.
  for (const reason of ["disabled", "invalid", "not_applicable", "not_in_mode", "budget", "unknown"]) assert.ok(english.has(`editorialRuns.auditorSkip.${reason}`), reason);
  // An auditor never covers a Guardian (B37): the engine gives no such reason, and no words are left for it.
  assert.equal(english.has("editorialRuns.auditorSkip.covered"), false);
});

test("every problem of the engine the launcher recognises has its words", () => {
  const keys = [...source("src/editorial/form.ts").matchAll(/\bkey: "([A-Za-z]+)"/g)].map((match) => match[1]);
  assert.ok(keys.length >= 20, "the problems of the form are found");
  for (const key of new Set(keys)) assert.ok(english.has(`editorialRuns.problems.${key}`), key);
});

test("the link that opens the launcher stays free of dependencies, so that any page may import it at once", () => {
  const text = source("src/editorial/links.ts");
  const imports = [...text.matchAll(/^\s*import\s[^;]*;?$/gm)].map((match) => match[0].trim());
  for (const line of imports) assert.match(line, /^import type /, line);
  assert.doesNotMatch(text, /\brequire\(|\bimport\(/);
});
