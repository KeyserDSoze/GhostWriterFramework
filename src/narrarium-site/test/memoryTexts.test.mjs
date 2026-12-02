import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { CHANGESET_ITEM_KINDS, CHANGESET_STATUSES, IDEA_ROLES, IDEA_STATUSES, IDEAS_JOURNAL_AUTHORS, WILDCARD_SEVERITIES } from "narrarium-engine";
import en from "../src/i18n/locales/en.ts";
import it from "../src/i18n/locales/it.ts";
import memoryEn from "../src/i18n/locales/memory.en.ts";
import memoryIt from "../src/i18n/locales/memory.it.ts";

// The texts of the editorial memory (the planning view «Memory» and the ChangeSets of the Studio) travel in their own bundle, in both languages.

function leaves(tree, prefix = "") {
  return Object.entries(tree).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));
}

const placeholders = (text) => [...String(text).matchAll(/\{\{\s*([\w]+)/g)].map((match) => match[1]).sort();
const SITE = new URL("../", import.meta.url);
const source = (path) => readFileSync(new URL(path, SITE), "utf8");
const english = new Map(leaves(memoryEn));
const italian = new Map(leaves(memoryIt));
// A key with a plural is written once for each form: the code asks for the key without it.
const asked = (key) => english.has(key) || english.has(`${key}_one`) || english.has(`${key}_other`);
const branch = (path) => path.split(".").reduce((node, part) => (node && typeof node === "object" ? node[part] : undefined), memoryEn);

const COMPONENTS = readdirSync(new URL("src/components/memory/", SITE)).filter((file) => file.endsWith(".tsx")).map((file) => `src/components/memory/${file}`);
const MODULES = readdirSync(new URL("src/memory/", SITE)).filter((file) => file.endsWith(".ts")).map((file) => `src/memory/${file}`);

test("the editorial memory speaks both languages, with the same keys and the same placeholders, and no text is empty", () => {
  assert.deepEqual([...italian.keys()].sort(), [...english.keys()].sort());
  for (const [key, value] of english) {
    assert.equal(typeof value, "string", key);
    assert.ok(value.trim(), `${key} is not empty`);
    assert.ok(String(italian.get(key)).trim(), `${key} is not empty in Italian`);
    assert.deepEqual(placeholders(italian.get(key)), placeholders(value), `${key}: placeholders`);
  }
});

test("the Italian is written in Italian, not copied from English", () => {
  // Only a text without words of its own may be the same in both languages: placeholders, arrows, punctuation, and the words Italian borrows as they are.
  const BORROWED = /\b(?:Brainstormer|Ghostwriter|ChangeSet|Idea|file)\b/g;
  const words = (text) => /\p{L}/u.test(String(text).replace(/\{\{[^}]*\}\}/g, "").replace(BORROWED, ""));
  assert.deepEqual([...english].filter(([key, value]) => italian.get(key) === value && words(value)).map(([key]) => key), []);
});

test("every count has both plural forms in both languages", () => {
  for (const [name, tree] of Object.entries({ en: memoryEn, it: memoryIt })) {
    const keys = leaves(tree).map(([key]) => key);
    for (const key of keys.filter((entry) => entry.endsWith("_one"))) assert.ok(keys.includes(key.replace(/_one$/, "_other")), `${name}: ${key}`);
    for (const key of keys.filter((entry) => entry.endsWith("_other"))) assert.ok(keys.includes(key.replace(/_other$/, "_one")), `${name}: ${key}`);
  }
});

test("the texts travel with the memory components, not with the shell, and every component imports them", () => {
  for (const tree of [en, it]) assert.equal("editorialMemory" in tree, false);
  assert.match(source("src/i18n/memory.ts"), /registerTranslations\(memoryEn, memoryIt\)/);
  assert.ok(COMPONENTS.length >= 3, "the memory components exist");
  for (const file of COMPONENTS) assert.match(source(file), /import "@\/i18n\/memory";/, file);
});

test("every editorialMemory key the code asks for exists, with the plural forms it needs", () => {
  for (const file of [...COMPONENTS, ...MODULES]) {
    const text = source(file);
    for (const match of text.matchAll(/["'`](editorialMemory\.[A-Za-z0-9._-]+)["'`]/g)) assert.ok(asked(match[1]), `${file}: ${match[1]}`);
    // A key composed from a value (`editorialMemory.status.${status}`): the family it names exists.
    for (const match of text.matchAll(/`(editorialMemory\.[A-Za-z0-9._-]+)\.\$\{/g)) {
      const family = branch(match[1]);
      assert.ok(family && typeof family === "object", `${file}: ${match[1]}`);
    }
  }
});

test("every status, role, origin and severity of the memory, and every status and kind of a ChangeSet, has its words", () => {
  for (const status of IDEA_STATUSES) {
    assert.ok(english.has(`editorialMemory.status.${status}`), status);
    assert.ok(english.has(`editorialMemory.statusName.${status}`), status);
  }
  for (const role of IDEA_ROLES) assert.ok(english.has(`editorialMemory.role.${role}`), role);
  for (const who of IDEAS_JOURNAL_AUTHORS) assert.ok(english.has(`editorialMemory.askedBy.${who}`), who);
  for (const severity of WILDCARD_SEVERITIES) assert.ok(english.has(`editorialMemory.severity.${severity}`), severity);
  for (const status of CHANGESET_STATUSES) assert.ok(english.has(`editorialMemory.changeSets.status.${status}`), status);
  for (const kind of CHANGESET_ITEM_KINDS) assert.ok(english.has(`editorialMemory.changeSets.kind.${kind}`), kind);
  for (const op of ["create", "update", "delete"]) assert.ok(english.has(`editorialMemory.changeSets.op.${op}`), op);
  for (const action of ["accepted", "adapted", "rejected", "deferred", "reopen", "implemented", "verified"]) assert.ok(english.has(`editorialMemory.form.confirm.${action}`), action);
  // Accepted, implemented and verified never read the same.
  const words = ["accepted", "implemented", "verified"].map((status) => english.get(`editorialMemory.status.${status}`));
  assert.equal(new Set(words).size, 3);
  const parole = ["accepted", "implemented", "verified"].map((status) => italian.get(`editorialMemory.status.${status}`));
  assert.equal(new Set(parole).size, 3);
});
