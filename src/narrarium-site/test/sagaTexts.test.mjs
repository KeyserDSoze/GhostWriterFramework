import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import en from "../src/i18n/locales/en.ts";
import it from "../src/i18n/locales/it.ts";
import sagaEn from "../src/i18n/locales/saga.en.ts";
import sagaIt from "../src/i18n/locales/saga.it.ts";

function leaves(tree, prefix = "") {
  return Object.entries(tree).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));
}

const placeholders = (text) => [...String(text).matchAll(/\{\{\s*([\w]+)/g)].map((match) => match[1]).sort();
const SITE = new URL("../", import.meta.url);
const source = (path) => readFileSync(new URL(path, SITE), "utf8");
const english = new Map(leaves(sagaEn));
const italian = new Map(leaves(sagaIt));
// A key with a plural is written once for each form: the code asks for the key without it.
const asked = (key) => english.has(key) || (english.has(`${key}_one`) && english.has(`${key}_other`));
// The keys of the sagas: «saga.md» is a file, not a key.
const KEY = /"(saga\.(?:kind|status|relation|library|create|join|page|dashboard)(?:\.[A-Za-z]+)*)"/g;

/** The files that show the texts of the sagas: the pages, the components of the sagas and the module that words their results. */
const files = [
  "src/pages/SagaPage.tsx",
  "src/pages/BooksPage.tsx",
  "src/pages/AddBookPage.tsx",
  ...readdirSync(new URL("src/components/saga/", SITE)).filter((name) => name.endsWith(".tsx")).map((name) => `src/components/saga/${name}`),
  ...readdirSync(new URL("src/saga/", SITE)).filter((name) => name.endsWith(".ts")).map((name) => `src/saga/${name}`),
];

test("the sagas speak both languages, with the same keys, no empty text and the same placeholders", () => {
  assert.deepEqual([...italian.keys()].sort(), [...english.keys()].sort());
  for (const [key, value] of english) {
    assert.equal(typeof value, "string", key);
    assert.ok(value.trim(), `${key} is not empty`);
    assert.ok(String(italian.get(key)).trim(), `${key} is not empty in Italian`);
    assert.deepEqual(placeholders(italian.get(key)), placeholders(value), `${key}: placeholders`);
  }
});

test("the Italian of the sagas is written in Italian, not copied from English", () => {
  // «Saga», «Prequel» and «Volume» are Italian words too; «{{book}}»: {{text}} has no word to translate; «Marta» is the name of an example book.
  const same = new Set(["saga.kind", "saga.page.eyebrow", "saga.relation.prequel", "saga.page.count_one", "saga.page.volumes.place", "saga.page.issues.about", "saga.page.add.newPlaceholder"]);
  assert.deepEqual([...english].filter(([key, value]) => !same.has(key) && italian.get(key) === value).map(([key]) => key), []);
  assert.equal(sagaIt.saga.library.newSaga, "Nuova saga");
  assert.equal(sagaIt.saga.library.newBook, "Nuovo libro");
});

test("the texts travel with the pages and the components of the sagas, never with the app entry", () => {
  for (const tree of [en, it]) assert.equal("saga" in tree, false, "the always-loaded catalogue has none of them");
  assert.match(source("src/i18n/saga.ts"), /registerTranslations\(sagaEn, sagaIt\)/);
  for (const file of files.filter((path) => path.endsWith(".tsx"))) {
    if ([...source(file).matchAll(KEY)].length) assert.match(source(file), /^import "@\/i18n\/saga";$/m, `${file} loads its catalogue`);
  }
});

test("every saga key the code asks for exists, with the plural forms it needs", () => {
  let found = 0;
  for (const file of files) {
    for (const match of source(file).matchAll(KEY)) {
      found += 1;
      assert.ok(asked(match[1]), `${file}: ${match[1]}`);
    }
  }
  assert.ok(found > 40, `the code asks for the texts of the sagas (${found} found)`);
  // Keys composed from a value: the status of a volume, its relation to the main story, the language of a new saga.
  for (const status of ["planned", "writing", "written", "published"]) assert.ok(english.has(`saga.status.${status}`), status);
  for (const relation of ["none", "main", "prequel", "sequel", "interquel", "parallel", "standalone"]) assert.ok(english.has(`saga.relation.${relation}`), relation);
  for (const language of ["en", "it"]) assert.ok(english.has(`saga.create.languages.${language}`), language);
});
