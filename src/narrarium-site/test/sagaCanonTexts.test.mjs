import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import en from "../src/i18n/locales/sagaCanon.en.ts";
import it from "../src/i18n/locales/sagaCanon.it.ts";

function leaves(tree, prefix = "") {
  return Object.entries(tree).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));
}
const english = new Map(leaves(en));
const italian = new Map(leaves(it));
const placeholders = (text) => [...String(text).matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]).sort();

test("the canon inherited from a saga is said in both languages, with the same placeholders, the Italian in Italian", () => {
  assert.deepEqual([...italian.keys()].sort(), [...english.keys()].sort());
  for (const [key, value] of english) {
    assert.ok(String(value).trim(), key);
    assert.notEqual(italian.get(key), value, key);
    assert.deepEqual(placeholders(italian.get(key)), placeholders(value), key);
  }
});

test("the section asks only keys that exist, for every kind of canon, and loads its bundle", () => {
  const source = readFileSync(new URL("../src/components/outline/bible/SagaCanonSection.tsx", import.meta.url), "utf8");
  // A key with a plural is written once for each form: the code asks for the key without it.
  for (const match of source.matchAll(/"(sagaCanon\.[A-Za-z.]+)"/g)) assert.ok(english.has(match[1]) || (english.has(`${match[1]}_one`) && english.has(`${match[1]}_other`)), match[1]);
  for (const kind of ["character", "location", "faction", "item", "secret", "timeline-event"]) assert.ok(english.has(`sagaCanon.kind.${kind}`), kind);
  assert.match(source, /import "@\/i18n\/sagaCanon";/);
});
