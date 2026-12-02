import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import test from "node:test";
import en from "../src/i18n/locales/en.ts";
import it from "../src/i18n/locales/it.ts";
import brainstormerEn from "../src/i18n/locales/brainstormer.en.ts";
import brainstormerIt from "../src/i18n/locales/brainstormer.it.ts";

// The texts of the Brainstormer's page (mandate 2 §4, A75): both languages with the same keys and placeholders, the Italian written in Italian, in a
// bundle of their own that travels with the page and never with the app entry; and no other screen asks for one of them without that bundle (it would
// show the key itself until the Brainstormer's page was opened once). D9 removed the test that held this (designReviewTexts.test.mjs).

function leaves(tree, prefix = "") {
  return Object.entries(tree).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));
}

const placeholders = (text) => [...String(text).matchAll(/\{\{\s*([\w]+)/g)].map((match) => match[1]).sort();
const SITE = new URL("../", import.meta.url);
const source = (path) => readFileSync(new URL(path, SITE), "utf8");
const english = new Map(leaves(brainstormerEn));
const italian = new Map(leaves(brainstormerIt));

/** Every source file of the app (the tests apart). */
function sourceFiles(folder = "src/") {
  return readdirSync(new URL(folder, SITE)).flatMap((name) => {
    const path = `${folder}${name}`;
    if (statSync(new URL(path, SITE)).isDirectory()) return name === "i18n" ? [] : sourceFiles(`${path}/`);
    return /\.(?:ts|tsx)$/.test(name) ? [path] : [];
  });
}

test("the Brainstormer's page speaks both languages, with the same keys, no empty text and the same placeholders", () => {
  assert.deepEqual(Object.keys(brainstormerEn), ["brainstormerPage"]);
  assert.deepEqual(Object.keys(brainstormerIt), ["brainstormerPage"]);
  assert.deepEqual([...italian.keys()].sort(), [...english.keys()].sort());
  for (const [key, value] of english) {
    assert.equal(typeof value, "string", key);
    assert.ok(value.trim(), `${key} is not empty`);
    assert.ok(String(italian.get(key)).trim(), `${key} is not empty in Italian`);
    assert.deepEqual(placeholders(italian.get(key)), placeholders(value), `${key}: placeholders`);
  }
});

test("the Italian of the Brainstormer's page is written in Italian, not copied from English", () => {
  // «Brainstormer» is the name Italian keeps for the role.
  const same = new Set(["brainstormerPage.title"]);
  assert.deepEqual([...english].filter(([key, value]) => !same.has(key) && italian.get(key) === value).map(([key]) => key), []);
});

test("the texts come with the Brainstormer's page, never with the app entry, and every key the page asks for is there", () => {
  for (const locale of [en, it]) assert.equal("brainstormerPage" in locale, false);
  assert.match(source("src/i18n/brainstormer.ts"), /registerTranslations\(brainstormerEn, brainstormerIt\)/);
  const page = source("src/pages/BrainstormerPage.tsx");
  assert.match(page, /^import "@\/i18n\/brainstormer";$/m);
  const asked = [...page.matchAll(/\bt\("(brainstormerPage\.[\w.]+)"/g)].map((match) => match[1]);
  assert.ok(asked.length > 20, `texts read: ${asked.length}`);
  assert.deepEqual(asked.filter((key) => !english.has(key)), []);
  // The keys made up at the time: each value they take has its text.
  for (const band of ["prudent", "balanced", "daring", "breaking"]) assert.ok(english.has(`brainstormerPage.boldness.captions.${band}`), band);
  for (const state of ["saved", "unsaved", "defaults", "saving", "failed", "conflict"]) assert.ok(english.has(`brainstormerPage.bar.${state}`), state);
});

test("no other screen asks for a text of the Brainstormer's page without its bundle: the key itself would show", () => {
  const borrowers = sourceFiles()
    .filter((path) => path !== "src/pages/BrainstormerPage.tsx")
    .filter((path) => /["'`]brainstormerPage\./.test(source(path)))
    .filter((path) => !/^import "@\/i18n\/brainstormer";$/m.test(source(path)));
  assert.deepEqual(borrowers, []);
});
