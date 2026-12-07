import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import en from "../src/i18n/locales/en.ts";
import it from "../src/i18n/locales/it.ts";
import templatesEn from "../src/i18n/locales/editorialTemplates.en.ts";
import templatesIt from "../src/i18n/locales/editorialTemplates.it.ts";
import editorialEn from "../src/i18n/locales/editorial.en.ts";
import editorialIt from "../src/i18n/locales/editorial.it.ts";

function leaves(tree, prefix = "") {
  return Object.entries(tree).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));
}

const placeholders = (text) => [...String(text).matchAll(/\{\{\s*([\w]+)/g)].map((match) => match[1]).sort();
const SITE = new URL("../", import.meta.url);
const source = (path) => readFileSync(new URL(path, SITE), "utf8");
const english = new Map(leaves(templatesEn));
const italian = new Map(leaves(templatesIt));
const runs = new Map(leaves(editorialEn));
const asked = (map, key) => map.has(key) || map.has(`${key}_one`) || map.has(`${key}_other`);
const FILES = [
  "src/pages/EditorialTemplatesPage.tsx",
  "src/components/editorial/templates/TemplateEditor.tsx",
  "src/components/editorial/templates/TemplateEstimate.tsx",
  "src/components/autopilot/config/TemplateChooser.tsx",
  "src/components/editorial/EditorialRunDialog.tsx",
];

test("the texts of the run presets speak both languages, with the same keys and placeholders", () => {
  assert.deepEqual([...italian.keys()].sort(), [...english.keys()].sort());
  for (const [key, value] of english) {
    assert.equal(typeof value, "string", key);
    assert.ok(value.trim(), `${key} is not empty`);
    assert.ok(italian.get(key).trim(), `${key} is not empty in Italian`);
    assert.deepEqual(placeholders(italian.get(key)), placeholders(value), `${key}: placeholders`);
  }
});

test("the Italian is written in Italian, not copied from English", () => {
  assert.deepEqual([...english].filter(([key, value]) => italian.get(key) === value).map(([key]) => key), []);
});

test("the texts travel with the views that show them; only the menu entry is in the shell", () => {
  for (const tree of [en, it]) assert.equal("editorialTemplates" in tree, false);
  assert.equal(en.nav.runPresets, "Run presets");
  assert.equal(it.nav.runPresets, "Giri preimpostati");
  assert.match(source("src/i18n/editorialTemplates.ts"), /registerTranslations\(editorialTemplatesEn, editorialTemplatesIt\)/);
  for (const file of FILES) assert.match(source(file), /import "@\/i18n\/editorialTemplates";/, file);
});

test("every key the code asks for exists, with the plural forms it needs", () => {
  for (const file of FILES) {
    for (const match of source(file).matchAll(/"(editorialTemplates\.[A-Za-z_.-]+)"/g)) assert.ok(asked(english, match[1].replace(/^editorialTemplates\./, "editorialTemplates.")), `${file}: ${match[1]}`);
    for (const match of source(file).matchAll(/`(editorialTemplates\.[A-Za-z_.]+)\.\$\{/g)) assert.ok([...english.keys()].some((key) => key.startsWith(`${match[1]}.`)), `${file}: ${match[1]}.*`);
  }
});

test("the problems the page says exist for every problem the engine's template checks name, and the texts the autopilot says for every field it names", () => {
  for (const key of ["id", "nameMissing", "nameLong", "descriptionLong", "kindsMissing", "kindUnknown", "kindsTwice"]) assert.ok(english.has(`editorialTemplates.problems.${key}`), key);
  for (const key of ["target", "rounds", "readerRounds", "readers", "specialists", "provocateurs", "guardians", "researcher", "limits", "apply", "objective", "mode", "inputs"]) assert.ok(english.has(`editorialTemplates.autopilot.fields.${key}`), key);
  // The launcher's problems are the ones of the launcher: the page reuses them.
  assert.ok(runs.has("editorialRuns.problems.rounds") && editorialIt.editorialRuns.problems.rounds);
});

test("the nav entry, the route and the page are registered", () => {
  assert.match(source("src/router.tsx"), /books\/:bookId\/planning\/presets", lazy: appPage\("EditorialTemplatesPage"\)/);
  assert.match(source("src/routes/appPages.ts"), /EditorialTemplatesPage: \(\) => import\("@\/pages\/EditorialTemplatesPage"\)/);
  // Not a row of the menu: a page under the Studio, opened from the launcher of a run.
  assert.match(source("src/components/layout/bookMenu.ts"), /id: "presets", labelKey: "nav\.runPresets", href: `\$\{root\}\/planning\/presets`/);
});
