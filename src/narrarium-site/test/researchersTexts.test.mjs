import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import en from "../src/i18n/locales/en.ts";
import it from "../src/i18n/locales/it.ts";
import researchersEn from "../src/i18n/locales/researchers.en.ts";
import researchersIt from "../src/i18n/locales/researchers.it.ts";

function leaves(tree, prefix = "") {
  return Object.entries(tree).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));
}

const placeholders = (text) => [...String(text).matchAll(/\{\{\s*([\w]+)/g)].map((match) => match[1]).sort();
const SITE = new URL("../", import.meta.url);
const source = (path) => readFileSync(new URL(path, SITE), "utf8");
const english = new Map(leaves(researchersEn));
const italian = new Map(leaves(researchersIt));
const asked = (key) => english.has(key) || english.has(`${key}_one`) || english.has(`${key}_other`);
const COMPONENTS = readdirSync(new URL("src/components/research/", SITE)).filter((name) => name.endsWith(".tsx")).map((name) => `src/components/research/${name}`);
const FILES = ["src/pages/ResearchersPage.tsx", "src/pages/DeepResearchPage.tsx", ...COMPONENTS];

test("the texts of the Researchers and of the research controls speak both languages, with the same keys and placeholders", () => {
  assert.deepEqual([...italian.keys()].sort(), [...english.keys()].sort());
  for (const [key, value] of english) {
    assert.equal(typeof value, "string", key);
    assert.ok(value.trim(), `${key} is not empty`);
    assert.ok(italian.get(key).trim(), `${key} is not empty in Italian`);
    assert.deepEqual(placeholders(italian.get(key)), placeholders(value), `${key}: placeholders`);
  }
});

test("the Italian is written in Italian, not copied from English", () => {
  // The names of the providers and of the AI Router, a reference format and a format without words are the same in both languages.
  const same = new Set(["researchers.providers.wikipedia", "researchers.providers.wikidata", "researchers.providers.brave", "researchers.intents.internet", "researchers.fields.openRouter", "researchRun.filters.refPlaceholder", "researchRun.filters.saga", "researchRun.modeUnavailable"]);
  assert.deepEqual([...english].filter(([key, value]) => italian.get(key) === value && !same.has(key)).map(([key]) => key), []);
});

test("the texts travel with the pages that show them; only the menu entry is in the shell", () => {
  for (const tree of [en, it]) {
    assert.equal("researchers" in tree, false);
    assert.equal("researchRun" in tree, false);
  }
  assert.equal(en.nav.researchers, "Researchers");
  assert.equal(it.nav.researchers, "Ricercatori");
  assert.match(source("src/i18n/researchers.ts"), /registerTranslations\(researchersEn, researchersIt\)/);
  for (const file of FILES) {
    if (/"researchers\.|"researchRun\./.test(source(file))) assert.match(source(file), /import "@\/i18n\/researchers";/, file);
  }
});

test("every key the code asks for exists, with the plural forms it needs; the keys made from engine values exist for every value", () => {
  for (const file of FILES) {
    for (const match of source(file).matchAll(/"((?:researchers|researchRun)\.[A-Za-z_.-]+)"/g)) assert.ok(asked(match[1]), `${file}: ${match[1]}`);
  }
  for (const mode of ["deep", "ai-only", "internal"]) {
    assert.ok(english.has(`researchers.modes.${mode}`), mode);
    assert.ok(english.has(`researchers.modeHelp.${mode}`), mode);
  }
  for (const provider of ["gdelt", "wikipedia", "wikidata", "brave", "duckduckgo_instant", "tavily"]) assert.ok(english.has(`researchers.providers.${provider}`), provider);
  for (const intent of ["news", "encyclopedia", "internet"]) assert.ok(english.has(`researchers.intents.${intent}`), intent);
  for (const kind of ["canon", "bible", "outline", "research", "notes", "guidelines"]) assert.ok(english.has(`researchers.internal.${kind}`), kind);
  for (const reason of ["profile", "host", "no-key", "disabled"]) assert.ok(english.has(`researchers.policy.reason.${reason}`), reason);
  for (const origin of ["builtin", "changed", "own"]) assert.ok(english.has(`researchers.origin.${origin}`), origin);
  for (const status of ["insufficient", "failed", "unavailable", "refused"]) assert.ok(english.has(`researchRun.status.${status}`), status);
  for (const depth of ["low", "medium", "high"]) assert.ok(english.has(`researchers.depthLevel.${depth}`), depth);
});
