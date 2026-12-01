import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import en from "../src/i18n/locales/researchOrigin.en.ts";
import it from "../src/i18n/locales/researchOrigin.it.ts";

function leaves(tree, prefix = "") {
  return Object.entries(tree).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));
}
const placeholders = (text) => [...String(text).matchAll(/\{\{\s*([\w]+)/g)].map((match) => match[1]).sort();
const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const english = new Map(leaves(en));
const italian = new Map(leaves(it));
const asked = (key) => english.has(key) || english.has(`${key}_one`) || english.has(`${key}_other`);

test("where a research comes from is said in both languages, with the same placeholders, and the Italian is Italian", () => {
  assert.deepEqual([...italian.keys()].sort(), [...english.keys()].sort());
  for (const [key, value] of english) {
    assert.ok(String(value).trim(), key);
    assert.deepEqual(placeholders(italian.get(key)), placeholders(value), key);
    assert.notEqual(italian.get(key), value, `${key} is translated`);
  }
});

test("every key the components ask exists, and the texts travel with the components that use them", () => {
  for (const file of ["src/components/research/ResearchProvenance.tsx", "src/pages/DeepResearchPage.tsx"]) {
    for (const match of source(file).matchAll(/"(researchOrigin\.[A-Za-z.]+)"/g)) assert.ok(asked(match[1]), `${file}: ${match[1]}`);
  }
  for (const kind of ["author", "copilot", "director"]) assert.ok(english.has(`researchOrigin.kind.${kind}`), kind);
  assert.match(source("src/components/research/ResearchProvenance.tsx"), /import "@\/i18n\/researchOrigin";/);
});
