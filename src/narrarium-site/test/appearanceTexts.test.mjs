import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import appearanceEn from "../src/i18n/locales/appearance.en.ts";
import appearanceIt from "../src/i18n/locales/appearance.it.ts";
import entryEn from "../src/i18n/locales/en.ts";
import entryIt from "../src/i18n/locales/it.ts";
import shellEn from "../src/i18n/locales/shell.en.ts";
import shellIt from "../src/i18n/locales/shell.it.ts";
import { COLOUR_PRESETS } from "../src/theme/palettePresets.ts";

/** @typedef {Record<string, any>} Tree */

/** The texts every key of a catalogue holds, by their path. @param {Tree} tree @param {string} [prefix] @returns {Map<string, string>} */
function leaves(tree, prefix = "", into = new Map()) {
  for (const [key, child] of Object.entries(tree ?? {})) {
    if (child && typeof child === "object") leaves(child, `${prefix}${key}.`, into);
    else into.set(`${prefix}${key}`, String(child));
  }
  return into;
}

const placeholders = (/** @type {string} */ text) => Array.from(text.matchAll(/\{\{\s*([\w.]+)\s*(?:,[^}]*)?\}\}/g), (match) => match[1]).sort();
const en = leaves(appearanceEn);
const it = leaves(appearanceIt);
/** Words that are the same in both languages: a name that is borrowed, and texts made of placeholders alone. */
const SAME_IN_BOTH = new Set(["appearance.presets.lime", "appearance.source.account.swatch", "appearance.picker.named"]);

test("the texts of Settings › Appearance say the same things in English and in Italian: the same keys, the same placeholders, none empty, each translated", () => {
  assert.deepEqual(Object.keys(appearanceEn), ["appearance"]);
  assert.deepEqual(Object.keys(appearanceIt), ["appearance"]);
  assert.deepEqual([...en.keys()].sort(), [...it.keys()].sort(), "a key is in one language and not in the other");
  assert.ok(en.size > 60, `the catalogue is not empty (${en.size} texts)`);
  for (const [key, text] of en) {
    assert.ok(text.trim(), `${key} is empty in English`);
    assert.ok((it.get(key) ?? "").trim(), `${key} is empty in Italian`);
    assert.deepEqual(placeholders(it.get(key) ?? ""), placeholders(text), `${key} names other values in Italian than in English`);
    if (!SAME_IN_BOTH.has(key)) assert.notEqual(it.get(key), text, `${key} is not translated`);
  }
});

test("the texts travel with the views that show them: none is in the app entry, and the module registers both catalogues", async () => {
  for (const [language, entry] of [["en", entryEn], ["it", entryIt]]) assert.equal(/** @type {Record<string, unknown>} */ (entry).appearance, undefined, `the entry (${language}) carries no appearance text`);
  const module = await readFile(new URL("../src/i18n/appearance.ts", import.meta.url), "utf8");
  assert.match(module, /registerTranslations\(appearanceEn, appearanceIt\)/);
});

test("the name of the section in the menu is in the shell, in both languages, and is the name of the page", () => {
  assert.equal(shellEn.nav.appearance, "Appearance");
  assert.equal(shellIt.nav.appearance, "Aspetto");
  assert.equal(/** @type {Record<string, any>} */ (entryEn).nav.appearance, undefined, "the entry does not grow for it");
});

test("a text that is told in the plural has both forms, in both languages", () => {
  for (const catalogue of [en, it]) {
    for (const key of catalogue.keys()) {
      if (key.endsWith("_one")) assert.ok(catalogue.has(`${key.slice(0, -4)}_other`), `${key} has no _other`);
      if (key.endsWith("_other")) assert.ok(catalogue.has(`${key.slice(0, -6)}_one`), `${key} has no _one`);
    }
  }
});

test("every text the components ask for exists in both languages, and every text of the catalogue is asked for by one", async () => {
  const files = ["src/components/settings/AppearanceSettingsBody.tsx", "src/components/settings/ColourPicker.tsx", "src/components/settings/PalettePreview.tsx", "src/pages/SettingsPage.tsx"];
  const asked = new Set();
  const missing = [];
  for (const path of files) {
    const source = await readFile(new URL(`../${path}`, import.meta.url), "utf8");
    // A key is any string of the sources that names one: asked for with `t("…")`, or kept in a table the component reads.
    for (const match of source.matchAll(/"(appearance\.[\w.]+)"/g)) {
      asked.add(match[1]);
      if (!en.has(match[1])) missing.push(`${path}: ${match[1]} (English)`);
      if (!it.has(match[1])) missing.push(`${path}: ${match[1]} (Italian)`);
    }
    // The keys built from a word: `appearance.source.${key}.title`, `appearance.presets.${id}`, `appearance.preview.samples.${name}`…
    for (const match of source.matchAll(/`(appearance\.[\w.]*)\$\{[^}]*\}([\w.]*)`/g)) {
      const prefix = match[1];
      const suffix = match[2];
      const keys = [...en.keys()].filter((key) => key.startsWith(prefix) && key.endsWith(suffix) && key.slice(prefix.length, key.length - suffix.length).length > 0);
      assert.ok(keys.length > 0, `${path}: ${match[0]} builds no key of the catalogue`);
      for (const key of keys) asked.add(key);
    }
  }
  assert.deepEqual(missing, []);
  const unused = [...en.keys()].filter((key) => !asked.has(key));
  assert.deepEqual(unused, [], "a text nobody asks for is dead weight in a bundle");
});

test("every ready-made colour has a name in both languages, and every name belongs to one", () => {
  const named = [...en.keys()].filter((key) => key.startsWith("appearance.presets.")).map((key) => key.slice("appearance.presets.".length)).sort();
  assert.deepEqual(COLOUR_PRESETS.map((preset) => preset.id).sort(), named);
  assert.equal(COLOUR_PRESETS.length, 12);
});
