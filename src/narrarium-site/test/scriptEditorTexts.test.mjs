import assert from "node:assert/strict";
import test from "node:test";
import en from "../src/i18n/locales/scriptEditor.en.ts";
import it from "../src/i18n/locales/scriptEditor.it.ts";

// The texts of the Script editor exist in both languages, with the same placeholders, and none is left untranslated.

const flatten = (value, prefix = "") => Object.entries(value).flatMap(([key, child]) => (typeof child === "object" && child !== null ? flatten(child, `${prefix}${key}.`) : [[`${prefix}${key}`, String(child)]]));
const placeholders = (text) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]).sort();

test("every text of the Script editor is in English and in Italian, with the same placeholders", () => {
  const english = new Map(flatten(en));
  const italian = new Map(flatten(it));
  assert.deepEqual([...italian.keys()].sort(), [...english.keys()].sort());
  for (const [key, text] of english) {
    assert.deepEqual(placeholders(italian.get(key)), placeholders(text), key);
    assert.ok(text.trim(), key);
  }
  const same = [...english].filter(([key, text]) => italian.get(key) === text && !/^scriptEditor\.(undo|redo)$/.test(key) && /[a-z]{4}/i.test(text) && !/^\{/.test(text));
  assert.deepEqual(same.map(([key]) => key).filter((key) => !["scriptEditor.problems.goToLine"].includes(key)), [], "untranslated texts");
});
