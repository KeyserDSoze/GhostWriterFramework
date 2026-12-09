import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import roundEn from "../src/i18n/locales/squadRound.en.ts";
import roundIt from "../src/i18n/locales/squadRound.it.ts";
import scriptingEn from "../src/i18n/locales/scripting.en.ts";
import scriptingIt from "../src/i18n/locales/scripting.it.ts";
import writingEn from "../src/i18n/locales/writing.en.ts";
import writingIt from "../src/i18n/locales/writing.it.ts";

function leaves(tree, prefix = "") {
  return Object.entries(tree).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));
}
const placeholders = (text) => [...String(text).matchAll(/\{\{\s*([\w]+)/g)].map((match) => match[1]).sort();
const SITE = new URL("../", import.meta.url);
const source = (path) => readFileSync(new URL(path, SITE), "utf8");
const en = new Map(leaves(roundEn));
const it_ = new Map(leaves(roundIt));
const has = (map, key) => map.has(key) || map.has(`${key}_one`) || map.has(`${key}_other`);
const FILES = [
  "src/components/squads/SquadRoundDialog.tsx",
  "src/components/script/ScriptScoreBadge.tsx",
  "src/components/script/ScriptEvaluations.tsx",
  "src/components/script/ScriptingHubActions.tsx",
  "src/components/editorial/StudioSquadBlock.tsx",
  "src/pages/ScriptingChapterPage.tsx",
  "src/pages/WritingHubPage.tsx",
];

test("the texts of the squad round speak both languages, with the same keys and placeholders", () => {
  assert.deepEqual([...it_.keys()].sort(), [...en.keys()].sort());
  for (const [key, value] of en) {
    assert.ok(String(value).trim(), key);
    assert.ok(String(it_.get(key)).trim(), `${key} (it)`);
    assert.deepEqual(placeholders(it_.get(key)), placeholders(value), key);
  }
});

test("the Italian of the squad round is written in Italian, not copied from English", () => {
  const same = new Set(["squadRound.estimate", "scriptScore.sceneVote", "scriptScore.unknown"]);
  assert.deepEqual([...en].filter(([key, value]) => it_.get(key) === value && !same.has(key)).map(([key]) => key), []);
});

test("the launcher texts added to Scripting and Writing exist in both languages", () => {
  const scripting = (tree) => new Map(leaves(tree));
  for (const key of ["scripting.actions.writeWithSquad", "scripting.actions.generate", "scripting.actions.generateNote", "scripting.hub.squad", "scripting.hub.squadHint"]) {
    assert.ok(scripting(scriptingEn).has(key) && scripting(scriptingIt).has(key), key);
  }
  assert.equal(scripting(scriptingEn).get("scripting.actions.generate"), "Quick: Ghostwriter alone");
  assert.equal(scripting(scriptingEn).get("scripting.actions.writeWithSquad"), "Write the Scripts with the editorial squad");
  assert.equal(scripting(scriptingIt).get("scripting.actions.writeWithSquad"), "Scrivi gli Script con la squadra editoriale");
  for (const key of ["writing.actions.writeWithSquad", "writing.actions.quickNote", "writing.actions.hubSquad", "writing.score.title", "writing.score.none"]) {
    assert.ok(scripting(writingEn).has(key) && scripting(writingIt).has(key), key);
  }
});

test("every static key the launchers ask for is in the catalogue, in both languages, and the pages load the texts", () => {
  for (const file of FILES) {
    const code = source(file);
    for (const match of code.matchAll(/\bt\(\s*"((?:squadRound|scriptScore|studioSquad)\.[\w.-]+)"/g)) {
      assert.ok(has(en, match[1]), `${file}: ${match[1]} (en)`);
      assert.ok(has(it_, match[1]), `${file}: ${match[1]} (it)`);
    }
    if (/["`](squadRound|scriptScore|studioSquad)\./.test(code)) assert.match(code, /import "@\/i18n\/squadRound";/, file);
  }
  assert.match(source("src/i18n/squadRound.ts"), /registerTranslations\(squadRoundEn, squadRoundIt\)/);
});

test("the squad round is a lazy chunk of the pages that open it, not part of their code", () => {
  for (const file of ["src/pages/ScriptingChapterPage.tsx", "src/pages/WritingHubPage.tsx", "src/components/script/ScriptingHubActions.tsx"]) {
    assert.match(source(file), /lazy\(\(\) => import\("@\/components\/squads\/SquadRoundDialog"\)\)/, file);
  }
  assert.match(source("src/components/editorial/EditorialRunDialog.tsx"), /lazy\(\(\) => import\("@\/components\/editorial\/StudioSquadBlock"\)\)/);
});

test("nothing of the launchers calls a profile's account data or starts the classic chapter pipeline", () => {
  const code = source("src/narrarium/squadRound.ts");
  assert.match(code, /preparePilotRuns/);
  assert.doesNotMatch(code, /prepareEnvironmentRuns|editorialTemplates/);
});
