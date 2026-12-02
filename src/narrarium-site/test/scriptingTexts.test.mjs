import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import en from "../src/i18n/locales/en.ts";
import it from "../src/i18n/locales/it.ts";
import scriptingEn from "../src/i18n/locales/scripting.en.ts";
import scriptingIt from "../src/i18n/locales/scripting.it.ts";

// The texts of the Scripting area (the chapter's page, «Generate scene scripts», the proposals and their comparison, the evaluations, the block actions,
// the action of the hub) speak both languages with the same keys and placeholders, travel with the pages that show them, and every key the code asks for
// exists — the composed ones too, for every value the engine can give.

function leaves(tree, prefix = "") {
  return Object.entries(tree).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));
}

const placeholders = (text) => [...String(text).matchAll(/\{\{\s*([\w]+)/g)].map((match) => match[1]).sort();
const SITE = new URL("../", import.meta.url);
const source = (path) => readFileSync(new URL(path, SITE), "utf8");
const english = new Map(leaves(scriptingEn));
const italian = new Map(leaves(scriptingIt));
const asked = (key) => english.has(key) || english.has(`${key}_one`) || english.has(`${key}_other`);
const COMPONENTS = readdirSync(new URL("src/components/script/", SITE)).filter((name) => /\.tsx?$/.test(name)).map((name) => `src/components/script/${name}`);
const FILES = ["src/pages/ScriptingChapterPage.tsx", "src/pages/EnvironmentHubPage.tsx", ...COMPONENTS];

test("the texts of the Scripting area speak both languages, with the same keys and placeholders", () => {
  assert.deepEqual([...italian.keys()].sort(), [...english.keys()].sort());
  for (const [key, value] of english) {
    assert.equal(typeof value, "string", key);
    assert.ok(value.trim(), `${key} is not empty`);
    assert.ok(italian.get(key).trim(), `${key} is not empty in Italian`);
    assert.deepEqual(placeholders(italian.get(key)), placeholders(value), `${key}: placeholders`);
  }
});

test("the Italian is written in Italian, not copied from English", () => {
  // A format without words (a number and a title, a score) is the same in both languages.
  const same = new Set(["scripting.nav.scene", "scripting.evaluations.verdict", "scripting.evaluations.score"]);
  assert.deepEqual([...english].filter(([key, value]) => italian.get(key) === value && !same.has(key)).map(([key]) => key), []);
});

test("the texts travel with the pages and the components that show them, not with the shell", () => {
  for (const tree of [en, it]) assert.equal("scripting" in tree, false);
  assert.match(source("src/i18n/scripting.ts"), /registerTranslations\(scriptingEn, scriptingIt\)/);
  for (const file of FILES) {
    if (/["`]scripting\./.test(source(file))) assert.match(source(file), /import "@\/i18n\/scripting";/, file);
  }
  assert.match(source("src/pages/ScriptingChapterPage.tsx"), /import "@\/i18n\/scripting";/);
});

test("every Scripting key the code asks for exists, with the plural forms it needs", () => {
  for (const file of FILES) {
    for (const match of source(file).matchAll(/"(scripting\.[A-Za-z_.-]+)"/g)) assert.ok(asked(match[1]), `${file}: ${match[1]}`);
  }
  // Keys composed from a value of the engine: where a proposal stands, who made it, what became of a block and of a scene in the comparison, the
  // Director's choice, what became of a scene's prose, the criteria of the readers of a Script, the outcome of a chapter of «every consolidated chapter».
  for (const state of ["generating", "failed", "pending", "stale", "applied", "kept_current", "discarded"]) assert.ok(asked(`scripting.proposals.state.${state}`), state);
  for (const origin of ["ghostwriter", "editorial", "merge", "director", "author", "autopilot", "copilot", "mcp"]) assert.ok(asked(`scripting.proposals.origin.${origin}`), origin);
  for (const status of ["same", "changed", "moved", "added", "removed"]) assert.ok(asked(`scripting.compare.block.${status}`), status);
  for (const choice of ["current", "draft", "needs_author"]) assert.ok(asked(`scripting.compare.directorChoice.${choice}`), choice);
  for (const prose of ["none", "written", "stale"]) assert.ok(asked(`scripting.scene.prose.${prose}`), prose);
  for (const criterion of ["events", "staging", "coherence", "rhythm", "clarity", "tension", "dialogue_intent", "credibility", "emotional_progression"]) assert.ok(asked(`scripting.evaluations.criteria.${criterion}`), criterion);
  for (const status of ["proposed", "failed", "skipped"]) assert.ok(asked(`scripting.hub.status.${status}`), status);
  for (const mode of ["missing", "all"]) assert.ok(asked(`scripting.generate.${mode}`), mode);
});
