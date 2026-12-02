import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import en from "../src/i18n/locales/en.ts";
import it from "../src/i18n/locales/it.ts";
import teamEn from "../src/i18n/locales/team.en.ts";
import teamIt from "../src/i18n/locales/team.it.ts";

// The texts of the editorial team's Provocateurs and Guardians (mandate 2 §4, B35): both languages with the same keys and placeholders, in a namespace of
// their own that travels with their pages and never with the app entry; and the old container («Fuori dal coro», «Wildcards», «Sentinelle», «jolly») is
// named only where the migration says what the old profiles were.

function leaves(tree, prefix = "") {
  return Object.entries(tree).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));
}
const placeholders = (text) => [...String(text).matchAll(/\{\{\s*([\w]+)/g)].map((match) => match[1]).sort();
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const OLD_NAMES = /fuori dal coro|wildcards?\b|sentinell[ae]|sentinels?\b|\bjolly\b/i;

test("the team speaks both languages, with the same texts and placeholders, and travels with its pages, not with the app entry", () => {
  const english = new Map(leaves(teamEn));
  const italian = new Map(leaves(teamIt));
  assert.deepEqual([...italian.keys()].sort(), [...english.keys()].sort());
  for (const [key, value] of english) {
    assert.equal(typeof value, "string", key);
    assert.ok(value.trim(), `${key} is not empty`);
    assert.deepEqual(placeholders(italian.get(key)), placeholders(value), `${key}: placeholders`);
  }
  // «Scripting» is the name of the environment in both languages (the book menu says it so in Italian too).
  const same = new Set(["team.presets.pre-mortem", "team.toggle", "team.review.idea", "team.review.kind.idea", "team.source.saga", "team.workflows.scripting"]);
  assert.deepEqual(leaves(teamEn).filter(([key, value]) => !same.has(key) && italian.get(key) === value).map(([key]) => key), [], "the Italian is written in Italian");
  assert.equal("team" in en, false, "the always-loaded catalogue has none of them");
  assert.equal("wildcards" in en.nav, false, "the old entry of the book's menu is gone");
  assert.deepEqual([en.routing.task.provocateurs, en.routing.task.guardians, it.routing.task.provocateurs, it.routing.task.guardians], ["Provocateurs", "Guardians", "Provocatori", "Guardiani"], "the menu names the two families with the router's words");
  assert.match(read("../src/pages/TeamFamilyPage.tsx"), /^import "@\/i18n\/team";$/m);
  assert.match(read("../src/router.tsx"), /path: "books\/:bookId\/provocateurs", lazy: appPage\("TeamFamilyPage", "ProvocateursPage"\)/);
  assert.match(read("../src/router.tsx"), /path: "books\/:bookId\/guardians", lazy: appPage\("TeamFamilyPage", "GuardiansPage"\)/);
  assert.match(read("../src/router.tsx"), /path: "books\/:bookId\/wildcards", element: <Navigate to="\.\.\/provocateurs" relative="path" replace \/>/, "the old address leads to the Provocateurs");
});

test("the old container is named only by the migration, which says what the old profiles were", () => {
  for (const [key, value] of [...leaves(teamEn), ...leaves(teamIt)]) {
    if (key === "team.migration.description") assert.match(value, /Fuori dal coro/, "the migration says where the profiles come from");
    else assert.doesNotMatch(value, OLD_NAMES, key);
  }
  const shell = [...leaves(en), ...leaves(it)].filter(([key]) => !key.startsWith("settings.copilotTools.tools.ask-wildcards"));
  assert.deepEqual(shell.filter(([, value]) => typeof value === "string" && /fuori dal coro|\bjolly\b|sentinell[ae]/i.test(value)).map(([key]) => key), [], "the shell's texts name the families");
  for (const name of ["editorial", "auditors", "memory", "costs", "brainstorm", "outline", "aiRouter"]) {
    for (const language of ["en", "it"]) {
      const text = read(`../src/i18n/locales/${name}.${language}.ts`);
      assert.doesNotMatch(text.replace(/\s+(?:sentinel|weaver): "[^"]*",?/g, ""), /fuori dal coro|\bjolly\b|\bsentinell[ae]\b/i, `${name}.${language}`);
    }
  }
});
