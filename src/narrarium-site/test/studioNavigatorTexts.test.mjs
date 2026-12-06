import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import shellEn from "../src/i18n/locales/shell.en.ts";
import shellIt from "../src/i18n/locales/shell.it.ts";

function leaves(tree, prefix = "") {
  return Object.entries(tree).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));
}

const placeholders = (text) => [...String(text).matchAll(/\{\{\s*([\w]+)/g)].map((match) => match[1]).sort();
const source = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const english = new Map(leaves({ studioNavigator: shellEn.studioNavigator }));
const italian = new Map(leaves({ studioNavigator: shellIt.studioNavigator }));

test("the navigator of the Studio speaks both languages, with the same keys and the same placeholders, and its Italian is Italian", () => {
  assert.deepEqual([...italian.keys()].sort(), [...english.keys()].sort());
  const words = (text) => /\p{L}/u.test(text.replace(/\{\{[^}]*\}\}/g, ""));
  for (const [key, value] of english) {
    assert.equal(typeof value, "string", key);
    assert.ok(value.trim(), `${key} is not empty`);
    assert.deepEqual(placeholders(italian.get(key)), placeholders(value), `${key}: placeholders`);
    if (words(value)) assert.notEqual(italian.get(key), value, `${key} is translated`);
  }
});

test("every state of a chapter has its words, for the dots, the legend and the chips of the drafts", () => {
  const states = /STUDIO_CHAPTER_STATES[^=]*=\s*\[([^\]]+)\]/.exec(source("outline/studioChapterNavigation.ts"));
  assert.ok(states, "the navigation declares the states of a chapter");
  const names = [...states[1].matchAll(/"(\w+)"/g)].map((match) => match[1]);
  assert.deepEqual(names, ["active", "queued", "waiting", "pending", "decided", "untouched"]);
  for (const name of names) assert.ok(english.has(`studioNavigator.states.${name}`), name);
  assert.deepEqual(Object.keys(shellEn.studioNavigator.states).sort(), [...names].sort());
});

test("every text the navigator and the drafts ask of it is in the catalogue", () => {
  const used = ["components/outline/studio/StudioChapterNavigator.tsx", "components/compare/SynopsisDraftsCompare.tsx"]
    .flatMap((file) => [...source(file).matchAll(/\bt\(\s*[`"](studioNavigator\.[\w.]+)/g)].map((match) => match[1].replace(/\.$/, "")));
  assert.ok(used.length > 10, `texts read: ${used.length}`);
  // A key built from a state («states.${state}») is checked above, with the states.
  assert.deepEqual(used.filter((key) => key !== "studioNavigator.states" && !english.has(key)), []);
});
