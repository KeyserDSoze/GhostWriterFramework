import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { IDEA_STATUSES, SANDBOX_STATUSES } from "narrarium-engine";
import en from "../src/i18n/locales/en.ts";
import it from "../src/i18n/locales/it.ts";
import sandboxEn from "../src/i18n/locales/sandbox.en.ts";
import sandboxIt from "../src/i18n/locales/sandbox.it.ts";

function leaves(tree, prefix = "") {
  return Object.entries(tree).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));
}

const placeholders = (text) => [...String(text).matchAll(/\{\{\s*([\w]+)/g)].map((match) => match[1]).sort();
const SITE = new URL("../", import.meta.url);
const source = (path) => readFileSync(new URL(path, SITE), "utf8");
const english = new Map(leaves(sandboxEn));
const italian = new Map(leaves(sandboxIt));
// A key with a plural is written once for each form (and once for none): the code asks for the key without it.
const asked = (key) => english.has(key) || english.has(`${key}_one`) || english.has(`${key}_other`);
const branch = (path) => path.split(".").reduce((node, part) => (node && typeof node === "object" ? node[part] : undefined), sandboxEn);

const COMPONENTS = readdirSync(new URL("src/components/sandbox/", SITE)).filter((file) => file.endsWith(".tsx")).map((file) => `src/components/sandbox/${file}`);
const MODULES = readdirSync(new URL("src/sandbox/", SITE)).filter((file) => file.endsWith(".ts")).map((file) => `src/sandbox/${file}`);

test("the alternatives speak both languages, with the same keys and the same placeholders, and no text is empty", () => {
  assert.deepEqual([...italian.keys()].sort(), [...english.keys()].sort());
  for (const [key, value] of english) {
    assert.equal(typeof value, "string", key);
    assert.ok(value.trim(), `${key} is not empty`);
    assert.ok(String(italian.get(key)).trim(), `${key} is not empty in Italian`);
    assert.deepEqual(placeholders(italian.get(key)), placeholders(value), `${key}: placeholders`);
  }
});

test("the Italian is written in Italian, not copied from English", () => {
  assert.deepEqual([...english].filter(([key, value]) => italian.get(key) === value).map(([key]) => key), []);
});

test("every count has both plural forms in both languages", () => {
  for (const [name, tree] of Object.entries({ en: sandboxEn, it: sandboxIt })) {
    const keys = leaves(tree).map(([key]) => key);
    for (const key of keys.filter((entry) => entry.endsWith("_one"))) assert.ok(keys.includes(key.replace(/_one$/, "_other")), `${name}: ${key}`);
    for (const key of keys.filter((entry) => entry.endsWith("_other"))) assert.ok(keys.includes(key.replace(/_other$/, "_one")), `${name}: ${key}`);
    for (const key of keys.filter((entry) => entry.endsWith("_zero"))) assert.ok(keys.includes(key.replace(/_zero$/, "_other")), `${name}: ${key}`);
  }
});

test("the texts travel with the alternatives, not with the shell, and every component imports them", () => {
  for (const tree of [en, it]) assert.equal("sandbox" in tree, false);
  assert.match(source("src/i18n/sandbox.ts"), /registerTranslations\(sandboxEn, sandboxIt\)/);
  assert.ok(COMPONENTS.length >= 2, "the components of the alternatives exist");
  for (const file of COMPONENTS) assert.match(source(file), /import "@\/i18n\/sandbox";/, file);
});

test("every sandbox key the code asks for exists, with the plural forms it needs", () => {
  for (const file of [...COMPONENTS, ...MODULES]) {
    const text = source(file);
    for (const match of text.matchAll(/["'](sandbox\.[A-Za-z0-9._-]+)["']/g)) assert.ok(asked(match[1]), `${file}: ${match[1]}`);
    // A key composed from a value (`sandbox.status.${status}`): the family it names exists.
    for (const match of text.matchAll(/`(sandbox\.[A-Za-z0-9._-]+)\.\$\{/g)) {
      const family = branch(match[1]);
      assert.ok(family && typeof family === "object", `${file}: ${match[1]}`);
    }
  }
});

test("every status of an alternative, every kind of difference, every reason a file is never promoted and every status of an idea has its words", () => {
  for (const status of SANDBOX_STATUSES) assert.ok(english.has(`sandbox.status.${status}`), status);
  for (const kind of ["added", "changed", "deleted"]) assert.ok(english.has(`sandbox.files.kind.${kind}`), kind);
  for (const reason of ["editorial", "memory", "history", "machinery"]) assert.ok(english.has(`sandbox.files.reserved.${reason}`), reason);
  for (const status of IDEA_STATUSES) assert.ok(english.has(`sandbox.ideas.status.${status}`), status);
});
