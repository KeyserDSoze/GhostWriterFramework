import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { VISION_ITEM_STATUSES, VISION_SECTIONS } from "narrarium-engine";
import en from "../src/i18n/locales/en.ts";
import it from "../src/i18n/locales/it.ts";
import constitutionEn from "../src/i18n/locales/constitution.en.ts";
import constitutionIt from "../src/i18n/locales/constitution.it.ts";

function leaves(tree, prefix = "") {
  return Object.entries(tree).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));
}

const placeholders = (text) => [...String(text).matchAll(/\{\{\s*([\w]+)/g)].map((match) => match[1]).sort();
const source = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const english = new Map(leaves(constitutionEn));
const italian = new Map(leaves(constitutionIt));
// A key with a plural is written once for each form: the code asks for the key without it.
const asked = (key) => english.has(key) || (english.has(`${key}_one`) && english.has(`${key}_other`));

const SECTION = "components/outline/bible/ConstitutionSection.tsx";
const MODEL = "outline/constitutionModel.ts";
/** Who may have written or proposed an item of the vision (the engine's `VisionAuthor`). */
const AUTHORS = ["author", "director", "brainstormer", "editorial", "autopilot", "copilot"];

test("the texts of the Constitution speak both languages, with the same keys and the same placeholders", () => {
  assert.deepEqual([...italian.keys()].sort(), [...english.keys()].sort());
  for (const [key, value] of english) {
    assert.equal(typeof value, "string", key);
    assert.ok(value.trim(), `${key} is not empty`);
    assert.ok(italian.get(key).trim(), `${key} is not empty in Italian`);
    assert.deepEqual(placeholders(italian.get(key)), placeholders(value), `${key}: placeholders`);
  }
});

test("the Italian of the Constitution is written in Italian, not copied from English", () => {
  assert.deepEqual([...english].filter(([key, value]) => italian.get(key) === value).map(([key]) => key), []);
});

test("the texts travel with the section of the Bible, not with the shell", () => {
  for (const tree of [en, it]) assert.equal("constitution" in tree, false);
  assert.match(source("i18n/constitution.ts"), /registerTranslations\(constitutionEn, constitutionIt\)/);
  assert.match(source(SECTION), /^import "@\/i18n\/constitution";$/m);
});

test("every text the section asks for exists, with the plural forms it needs and every key it composes from a value", () => {
  const code = source(SECTION);
  const used = [...code.matchAll(/"(constitution\.[A-Za-z_.]+)"/g)].map((match) => match[1]);
  assert.ok(used.length > 30, `texts read: ${used.length}`);
  assert.deepEqual(used.filter((key) => !asked(key)), []);
  // Plurals the summary counts with.
  for (const key of ["constitution.summary.proposals", "constitution.summary.binding"]) {
    assert.ok(english.has(`${key}_one`) && english.has(`${key}_other`), key);
    assert.ok(italian.has(`${key}_one`) && italian.has(`${key}_other`), key);
  }
  // Keys composed from a value: the hint of each part, whose an item is, who changed it, the words of a status, the filters, what was saved and why it was not.
  for (const section of VISION_SECTIONS) assert.ok(english.has(`constitution.hint.${section}`), section);
  for (const who of AUTHORS) {
    for (const prefix of ["constitution.status.proposed", "constitution.written", "constitution.history.who"]) assert.ok(english.has(`${prefix}.${who}`), `${prefix}.${who}`);
  }
  for (const status of VISION_ITEM_STATUSES) assert.ok(english.has(`constitution.history.word.${status}`), status);
  for (const status of VISION_ITEM_STATUSES.filter((status) => status !== "proposed")) assert.ok(english.has(`constitution.status.${status}`), status);
  const model = source(MODEL);
  const filters = /CONSTITUTION_FILTERS = \[([^\]]+)\]/.exec(model);
  assert.ok(filters, "the model declares its filters");
  for (const [, filter] of filters[1].matchAll(/"(\w+)"/g)) assert.ok(english.has(`constitution.filter.${filter}`), filter);
  const actions = /export type ConstitutionAction =([^;]+);/.exec(model);
  assert.ok(actions, "the model declares the actions of the author");
  for (const [, action] of actions[1].matchAll(/"(\w+)"/g)) {
    assert.ok(english.has(`constitution.actions.${action}`) && english.has(`constitution.actions.${action}For`), action);
    assert.ok(english.has(`constitution.saved.${action}`), `saved.${action}`);
  }
  assert.ok(english.has("constitution.saved.add"));
  const refusals = /export type ConstitutionRefusal =([^;]+);/.exec(model);
  assert.ok(refusals, "the model declares why a change is refused");
  for (const [, refusal] of refusals[1].matchAll(/"(\w+)"/g)) assert.ok(english.has(`constitution.refused.${refusal}`), refusal);
  for (const key of ["description", "audience", "tone", "themes", "worldRules", "lockedDecisions"]) assert.ok(english.has(`constitution.references.${key}`), key);
});

test("the names of the parts are the engine's, in both languages, and never written again in the site", () => {
  for (const tree of [constitutionEn, constitutionIt]) assert.equal("sections" in tree.constitution, false);
  assert.match(source(MODEL), /VISION_SECTION_LABELS/);
});
