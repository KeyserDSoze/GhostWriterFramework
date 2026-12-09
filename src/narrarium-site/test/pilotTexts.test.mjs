import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import test from "node:test";
import en from "../src/i18n/locales/en.ts";
import it from "../src/i18n/locales/it.ts";
import pilotEn from "../src/i18n/locales/pilot.en.ts";
import pilotIt from "../src/i18n/locales/pilot.it.ts";
import autopilotEn from "../src/i18n/locales/autopilot.en.ts";
import autopilotIt from "../src/i18n/locales/autopilot.it.ts";

// The texts of the pilot: both languages, the same keys and placeholders, every key the components ask for, they travel with the autopilot views (not the entry), and the old round-finished
// texts and the fixed «Resume the autopilot» are gone. The labels of the actions are the engine's, so they are not here.

function leaves(tree, prefix = "") {
  return Object.entries(tree).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));
}
const placeholders = (text) => [...String(text).matchAll(/\{\{\s*([\w]+)/g)].map((match) => match[1]).sort();
const english = new Map(leaves(pilotEn));
const italian = new Map(leaves(pilotIt));
const asked = (map, key) => map.has(key) || (map.has(`${key}_one`) && map.has(`${key}_other`));

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = `${dir}/${name}`;
    return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
  });
}

test("the pilot speaks English and Italian with the same keys and placeholders, and no text is empty", () => {
  assert.deepEqual([...italian.keys()].sort(), [...english.keys()].sort());
  for (const [key, value] of english) {
    assert.ok(String(value).trim() && String(italian.get(key)).trim(), key);
    assert.deepEqual(placeholders(italian.get(key)), placeholders(value), `${key}: placeholders`);
  }
});

test("every pilot key the components ask for is in the catalog, and the catalog is not in the entry", () => {
  for (const tree of [en, it]) assert.equal("pilot" in tree, false, "pilot is not in the entry");
  const known = (key) => asked(english, key) || [...english.keys()].some((candidate) => candidate.startsWith(`${key}.`));
  let count = 0;
  for (const dir of ["components/autopilot", "autopilot", "environment"]) {
    for (const path of files(new URL(`../src/${dir}`, import.meta.url).pathname)) {
      const code = readFileSync(path, "utf8");
      for (const [, key] of code.matchAll(/"(pilot\.[A-Za-z_.-]+[A-Za-z_])"/g)) {
        count += 1;
        assert.ok(known(`${key}`), `${path}: ${key}`);
      }
    }
  }
  assert.ok(count > 20, `the components ask for their texts (${count})`);
  assert.match(readFileSync(new URL("../src/i18n/pilot.ts", import.meta.url), "utf8"), /registerTranslations\(pilotEn, pilotIt\)/);
  assert.match(readFileSync(new URL("../src/i18n/autopilot.ts", import.meta.url), "utf8"), /pilot\.en/);
});

test("«Round finished» and «Resume the autopilot» are gone from every catalog", () => {
  const all = [...leaves(autopilotEn), ...leaves(autopilotIt), ...english, ...italian];
  for (const [key, value] of all) {
    assert.doesNotMatch(String(value), /Resume the autopilot|Riprendi l'autopilot/, key);
    assert.equal(key.startsWith("autopilot.roundDone"), false, key);
  }
  assert.equal("roundDone" in autopilotEn.autopilot, false);
  assert.equal("roundDone" in autopilotIt.autopilot, false);
});

test("the Configuration's tab is the Pilot plan in both languages, and the resolve dialog says its level in both", () => {
  assert.equal(autopilotEn.autopilot.config.tabs.pilot, "Pilot plan");
  assert.equal(autopilotIt.autopilot.config.tabs.pilot, "Piano del pilota");
  for (const tree of [autopilotEn, autopilotIt]) {
    assert.ok(tree.autopilot.resolve.dialog.level.scripting.does && tree.autopilot.resolve.dialog.level.writing.does && tree.autopilot.resolve.dialog.level.never);
  }
});
