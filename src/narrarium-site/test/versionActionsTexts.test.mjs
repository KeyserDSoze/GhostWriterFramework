import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { VERSION_LEVELS } from "narrarium-engine";
import en from "../src/i18n/locales/en.ts";
import it from "../src/i18n/locales/it.ts";
import actionsEn from "../src/i18n/locales/versionActions.en.ts";
import actionsIt from "../src/i18n/locales/versionActions.it.ts";

// The texts of the universal comparison's actions (the shared bar, merge, regenerate, the readers, the provenance) speak both languages, travel with
// their components (never with the shell: the startup bundle is not theirs) and every key the components ask for exists.

function leaves(tree, prefix = "") {
  return Object.entries(tree).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));
}

const placeholders = (text) => [...String(text).matchAll(/\{\{\s*([\w]+)/g)].map((match) => match[1]).sort();
const source = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const english = new Map(leaves(actionsEn));
const italian = new Map(leaves(actionsIt));

const COMPONENTS = ["components/compare/VersionActionBar.tsx", "components/compare/VersionInsights.tsx", "components/compare/SynopsisDraftCard.tsx", "components/compare/SynopsisDraftsCompare.tsx", "components/compare/BrainstormVersionsCompare.tsx"];

test("the texts of the universal comparison speak both languages, with the same keys and placeholders, and the Italian is not copied", () => {
  assert.deepEqual([...italian.keys()].sort(), [...english.keys()].sort());
  for (const [key, value] of english) {
    assert.ok(String(value).trim(), `${key} is not empty`);
    assert.ok(String(italian.get(key)).trim(), `${key} is not empty in Italian`);
    assert.deepEqual(placeholders(italian.get(key)), placeholders(value), `${key}: placeholders`);
  }
  // Single letters (A, B) are the same in both languages: everything else is translated.
  assert.deepEqual([...english].filter(([key, value]) => italian.get(key) === value && String(value).length > 1).map(([key]) => key), []);
});

test("the texts travel with the components of the comparison, not with the shell", () => {
  for (const tree of [en, it]) assert.equal("versionActions" in tree, false);
  assert.match(source("i18n/versionActions.ts"), /registerTranslations\(versionActionsEn, versionActionsIt\)/);
  for (const file of COMPONENTS) assert.match(source(file), /^import "@\/i18n\/versionActions";$/m, file);
});

/** Every source file of the app but the locales: the comparisons of every level mount the same bar and ask for its texts. */
function appSources(directory = new URL("../src/", import.meta.url)) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return entry.name === "locales" ? [] : appSources(new URL(`${entry.name}/`, directory));
    return /\.tsx?$/.test(entry.name) ? [fileURLToPath(new URL(entry.name, directory))] : [];
  });
}

test("every text the components ask for exists (the actions, the steps, the inputs and the criteria they compose from a value)", () => {
  let count = 0;
  for (const file of appSources()) {
    for (const [, key] of readFileSync(file, "utf8").matchAll(/"(versionActions\.[A-Za-z_.]+[A-Za-z_])"/g)) {
      count += 1;
      assert.ok(english.has(key), `${file}: ${key}`);
    }
  }
  assert.ok(count > 20);
  for (const action of ["keep", "use", "director", "readers", "regenerate", "merge"]) assert.ok(english.has(`versionActions.actions.${action}`), action);
  for (const step of ["instruct", "contribute", "materialize", "validate"]) assert.ok(english.has(`versionActions.progress.${step}`), step);
  // What a comparison of any level says when an action ends: composed from the status of the engine's result.
  for (const outcome of ["merged", "mergedIncomplete", "needsAuthor", "mergeStale", "mergeFailed", "regenerated", "regenerateFailed", "readers", "readersFailed", "readersStale"]) assert.ok(english.has(`versionActions.outcome.${outcome}`), outcome);
  // «Continue»: what each kind of operation that stopped is called.
  for (const kind of ["merge", "regeneration", "comparison"]) assert.ok(english.has(`versionActions.pending.kind.${kind}`), kind);
  for (const input of ["a", "b", "base", "director", "ghostwriter", "instructions"]) assert.ok(english.has(`versionActions.provenance.inputs.${input}`), input);
  assert.deepEqual([...VERSION_LEVELS], ["design", "scripting", "writing", "brainstorming"]);
});

test("the criteria of every level's rubric have their words", async () => {
  const { versionLevelAdapters } = await import("narrarium-engine");
  for (const adapter of Object.values(versionLevelAdapters())) {
    for (const criterion of adapter.rubric()) assert.ok(english.has(`versionActions.readers.criteria.${criterion.key}`), `${adapter.level}: ${criterion.key}`);
  }
});
