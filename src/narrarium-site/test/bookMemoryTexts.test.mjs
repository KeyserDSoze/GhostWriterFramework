import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { MEMORY_EVENT_KINDS, MEMORY_SECTIONS } from "narrarium-engine";
import en from "../src/i18n/locales/en.ts";
import it from "../src/i18n/locales/it.ts";
import bookMemoryEn from "../src/i18n/locales/bookMemory.en.ts";
import bookMemoryIt from "../src/i18n/locales/bookMemory.it.ts";

// The texts of the book memory page travel in their own bundle, in both languages, with the words of every section, event and mode the engine can write.

function leaves(tree, prefix = "") {
  return Object.entries(tree).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));
}

const placeholders = (text) => [...String(text).matchAll(/\{\{\s*([\w]+)/g)].map((match) => match[1]).sort();
const SITE = new URL("../", import.meta.url);
const source = (path) => readFileSync(new URL(path, SITE), "utf8");
const english = new Map(leaves(bookMemoryEn));
const italian = new Map(leaves(bookMemoryIt));
const asked = (key) => english.has(key) || english.has(`${key}_one`) || english.has(`${key}_other`);
const COMPONENTS = readdirSync(new URL("src/components/bookMemory/", SITE)).filter((file) => file.endsWith(".tsx")).map((file) => `src/components/bookMemory/${file}`);
const FILES = [...COMPONENTS, "src/pages/BookMemoryPage.tsx", "src/memory/bookMemoryData.ts"];

test("the book memory speaks both languages, with the same keys and the same placeholders, and no text is empty", () => {
  assert.deepEqual([...italian.keys()].sort(), [...english.keys()].sort());
  for (const [key, value] of english) {
    assert.equal(typeof value, "string", key);
    assert.ok(value.trim() && String(italian.get(key)).trim(), `${key} is not empty`);
    assert.deepEqual(placeholders(italian.get(key)), placeholders(value), `${key}: placeholders`);
  }
});

test("the Italian is written in Italian, not copied from English", () => {
  const BORROWED = /\b(?:Budget|Autopilot|Scripting|Dashboard)\b/g;
  const words = (text) => /\p{L}/u.test(String(text).replace(/\{\{[^}]*\}\}/g, "").replace(BORROWED, ""));
  assert.deepEqual([...english].filter(([key, value]) => italian.get(key) === value && words(value)).map(([key]) => key), []);
});

test("every count has both plural forms in both languages", () => {
  for (const [name, tree] of Object.entries({ en: bookMemoryEn, it: bookMemoryIt })) {
    const keys = leaves(tree).map(([key]) => key);
    for (const key of keys.filter((entry) => entry.endsWith("_one"))) assert.ok(keys.includes(key.replace(/_one$/, "_other")), `${name}: ${key}`);
    for (const key of keys.filter((entry) => entry.endsWith("_other"))) assert.ok(keys.includes(key.replace(/_other$/, "_one")), `${name}: ${key}`);
  }
});

test("the texts travel with the page and its components, not with the shell, and each imports them", () => {
  for (const tree of [en, it]) assert.equal("bookMemory" in tree, false);
  assert.match(source("src/i18n/bookMemory.ts"), /registerTranslations\(bookMemoryEn, bookMemoryIt\)/);
  assert.ok(COMPONENTS.length >= 5);
  for (const file of [...COMPONENTS, "src/pages/BookMemoryPage.tsx"]) assert.match(source(file), /import "@\/i18n\/bookMemory";/, file);
});

test("every bookMemory key the code asks for exists, with the plural forms it needs", () => {
  for (const file of FILES) {
    const text = source(file);
    for (const match of text.matchAll(/["'`](bookMemory\.[A-Za-z0-9._-]+)["'`]/g)) assert.ok(asked(match[1]), `${file}: ${match[1]}`);
    for (const match of text.matchAll(/`(bookMemory\.[A-Za-z0-9._-]+)\.\$\{/g)) {
      const family = match[1].split(".").reduce((node, part) => (node && typeof node === "object" ? node[part] : undefined), bookMemoryEn);
      assert.ok(family && typeof family === "object", `${file}: ${match[1]}`);
    }
  }
});

test("every section, every event and every mode of the engine has its words", () => {
  for (const section of MEMORY_SECTIONS) assert.ok(english.has(`bookMemory.sections.${section}`), section);
  for (const kind of MEMORY_EVENT_KINDS) assert.ok(english.has(`bookMemory.log.event.${kind}`), kind);
  for (const mode of ["patch", "rebuild", "author", "decisions", "skipped", "failed", "current"]) assert.ok(english.has(`bookMemory.log.mode.${mode}`), mode);
  for (const problem of ["unknown-entry", "empty", "invalid", "section-full", "unreadable"]) assert.ok(english.has(`bookMemory.outcome.problem.${problem}`), problem);
});

test("the menu names the two memories apart, in both languages", () => {
  assert.equal(en.nav.bookMemory, "Book memory");
  assert.equal(it.nav.bookMemory, "Memoria del libro");
  assert.equal(en.nav.memory, "Decision register");
  assert.equal(it.nav.memory, "Registro delle decisioni");
  assert.equal("groupMemory" in en.nav, false, "the book memory is a page of the Book group, the decision register a page of Design");
});
