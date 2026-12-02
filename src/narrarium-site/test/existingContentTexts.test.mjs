import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import en from "../src/i18n/locales/existingContent.en.ts";
import it from "../src/i18n/locales/existingContent.it.ts";

function leaves(tree, prefix = "") {
  return Object.entries(tree).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));
}
const english = new Map(leaves(en));
const italian = new Map(leaves(it));
const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("the choices for what exists speak both languages, the Italian written in Italian", () => {
  assert.deepEqual([...italian.keys()].sort(), [...english.keys()].sort());
  for (const [key, value] of english) {
    assert.ok(String(value).trim(), key);
    assert.notEqual(italian.get(key), value, key);
  }
});

test("every policy of the engine has its name and its consequence, and the card asks only keys that exist", () => {
  for (const policy of ["keep", "draft", "draft-director", "delegate", "replace"]) {
    assert.ok(english.has(`existingContent.policy.${policy}`), policy);
    assert.ok(english.has(`existingContent.help.${policy}`), policy);
  }
  for (const file of ["src/components/autopilot/config/ExistingContentCard.tsx", "src/components/autopilot/config/ExistingContentRun.tsx"]) {
    const card = source(file);
    for (const match of card.matchAll(/"(existingContent\.[A-Za-z.]+)"/g)) assert.ok(english.has(match[1]), `${file}: ${match[1]}`);
    assert.match(card, /import "@\/i18n\/existingContent";/);
  }
  for (const kind of ["synopsis", "prose"]) assert.ok(english.has(`existingContent.run.item.${kind}`), kind);
  for (const apply of ["never", "ask", "delegate", "replace"]) assert.ok(english.has(`existingContent.run.apply.${apply}`), apply);
});
