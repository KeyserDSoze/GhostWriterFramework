import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import en from "../src/i18n/locales/en.ts";
import it from "../src/i18n/locales/it.ts";
import squadsEn from "../src/i18n/locales/squads.en.ts";
import squadsIt from "../src/i18n/locales/squads.it.ts";
import teamHubEn from "../src/i18n/locales/teamHub.en.ts";
import teamHubIt from "../src/i18n/locales/teamHub.it.ts";
import pilotEn from "../src/i18n/locales/pilot.en.ts";
import pilotIt from "../src/i18n/locales/pilot.it.ts";
import squadRoundEn from "../src/i18n/locales/squadRound.en.ts";
import squadRoundIt from "../src/i18n/locales/squadRound.it.ts";
import scriptingEn from "../src/i18n/locales/scripting.en.ts";
import scriptingIt from "../src/i18n/locales/scripting.it.ts";
import writingEn from "../src/i18n/locales/writing.en.ts";
import writingIt from "../src/i18n/locales/writing.it.ts";
import mcpToolsEn from "../src/i18n/locales/mcpBookTools.en.ts";
import mcpToolsIt from "../src/i18n/locales/mcpBookTools.it.ts";

function leaves(tree, prefix = "") {
  return Object.entries(tree).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));
}

const placeholders = (text) => [...String(text).matchAll(/\{\{\s*([\w]+)/g)].map((match) => match[1]).sort();
const SITE = new URL("../", import.meta.url);
const source = (path) => readFileSync(new URL(path, SITE), "utf8");
const english = new Map(leaves(squadsEn));
const italian = new Map(leaves(squadsIt));
const hubEnglish = new Map(leaves(teamHubEn));
const hubItalian = new Map(leaves(teamHubIt));
// A key with a plural is written once for each form: the code asks for the key without it.
const has = (map, key) => map.has(key) || map.has(`${key}_one`) || map.has(`${key}_other`);
const COMPONENTS = readdirSync(new URL("src/components/squads/", SITE)).filter((name) => name.endsWith(".tsx")).map((name) => `src/components/squads/${name}`);
const FILES = ["src/pages/SquadsPage.tsx", "src/pages/TeamHubPage.tsx", ...COMPONENTS];

test("the texts of the squads speak both languages, with the same keys and placeholders", () => {
  assert.deepEqual([...italian.keys()].sort(), [...english.keys()].sort());
  for (const [key, value] of english) {
    assert.equal(typeof value, "string", key);
    assert.ok(value.trim() || key.endsWith(".budget.unknown"), `${key} is not empty`);
    if (!key.endsWith(".budget.unknown")) assert.ok(italian.get(key).trim(), `${key} is not empty in Italian`);
    assert.deepEqual(placeholders(italian.get(key)), placeholders(value), `${key}: placeholders`);
  }
});

test("the Italian of the squads is written in Italian, not copied from English", () => {
  // A word that is the same in both languages (a name, a format, a bare number) is not a copy.
  const same = new Set([
    "squads.editor.problems.engine", "squads.editor.problems.other", "squads.editor.brainstormer", "squads.editor.ghostwriter", "squads.round.budget.unknown",
    "squads.round.cost", "squads.round.costAbout", "squads.card.stageTitle", "squads.editor.room.pre-mortem",
  ]);
  assert.deepEqual([...english].filter(([key, value]) => italian.get(key) === value && !same.has(key)).map(([key]) => key), []);
});

test("the Active-on-this-book lines of the Team page speak both languages, with the same keys and placeholders", () => {
  const active = (map) => [...map].filter(([key]) => key.startsWith("teamHub.active"));
  assert.deepEqual(active(hubItalian).map(([key]) => key).sort(), active(hubEnglish).map(([key]) => key).sort());
  for (const [key, value] of active(hubEnglish)) assert.deepEqual(placeholders(hubItalian.get(key)), placeholders(value), key);
  assert.equal(hubEnglish.get("teamHub.activeLabel"), "Active on this book");
});

test("the lines of the Active section cover every key the logic can produce", () => {
  const logic = source("src/team/active.ts");
  const keys = [...logic.matchAll(/key: "(\w+)"/g)].map((match) => match[1]);
  const withSquads = [...logic.matchAll(/withSquads\("(\w+)"/g)].map((match) => match[1]);
  for (const key of [...keys, ...withSquads.flatMap((name) => [name, `${name}None`])]) assert.ok(has(hubEnglish, `teamHub.active.${key}`), `en teamHub.active.${key}`);
  for (const key of [...keys, ...withSquads.flatMap((name) => [name, `${name}None`])]) assert.ok(has(hubItalian, `teamHub.active.${key}`), `it teamHub.active.${key}`);
});

test("the texts travel with the pages and components that show them; only the menu entry is in the shell", () => {
  for (const tree of [en, it]) assert.equal("squads" in tree, false);
  assert.equal(en.nav.squads, "Editorial squads");
  assert.equal(it.nav.squads, "Squadre editoriali");
  assert.notEqual(it.nav.squads, it.nav.team);
  assert.match(source("src/i18n/squads.ts"), /registerTranslations\(squadsEn, squadsIt\)/);
  for (const file of FILES) {
    if (/["`]squads\./.test(source(file))) assert.match(source(file), /import "@\/i18n\/squads";/, file);
  }
});

test("every static key the squads code asks for is in the catalogue, in both languages", () => {
  for (const file of FILES) {
    for (const match of source(file).matchAll(/\bt\(\s*"(squads\.[\w.-]+)"/g)) {
      assert.ok(has(english, match[1]), `${file}: ${match[1]} (en)`);
      assert.ok(has(italian, match[1]), `${file}: ${match[1]} (it)`);
    }
    for (const match of source(file).matchAll(/\bt\(\s*"(teamHub\.[\w.-]+)"/g)) {
      assert.ok(has(hubEnglish, match[1]), `${file}: ${match[1]} (en)`);
    }
  }
});

test("the dynamic keys of the squads code are covered: families, kinds, stages, roles, rooms, problems, criteria", () => {
  const families = ["design", "scripting", "writing"];
  for (const family of families) for (const key of [`squads.family.${family}`, `squads.familyNoun.${family}`]) assert.ok(english.has(key), key);
  for (const kind of ["create", "validate"]) for (const key of [`squads.kind.${kind}`, `squads.editor.${kind}Note`]) assert.ok(english.has(key), key);
  for (const family of families) for (const kind of ["create", "validate"]) assert.ok(english.has(`squads.stage.${family}-${kind}`), `${family}-${kind}`);
  for (const role of ["makes", "discusses", "votes", "checks", "decides", "target", "rounds", "shortfall", "then"]) assert.ok(english.has(`squads.round.role.${role}`), role);
  for (const room of ["creative-room", "pre-mortem", "defence"]) assert.ok(english.has(`squads.editor.room.${room}`), room);
  const engine = source("../../packages/engine/src/squads/validate.ts");
  const codes = new Set([...engine.matchAll(/\badd\([^,]+,\s*"([\w-]+)"/g), ...engine.matchAll(/code: "([\w-]+)"/g)].map((match) => match[1]));
  assert.ok(codes.size >= 15, "the problem codes of the engine were found");
  for (const code of codes) if (code !== "engine") assert.ok(english.has(`squads.editor.problems.${code}`), `a problem code of the engine without words: ${code}`);
  const criteria = source("src/components/squads/squadDraft.ts");
  for (const key of [...criteria.matchAll(/"([a-z_]+)"/g)].map((match) => match[1]).filter((word) => word.includes("_") || ["events", "staging", "tension", "credibility"].includes(word))) assert.ok(english.has(`squads.editor.criteria.${key}`), `criterion ${key}`);
});

test("the new pages are routed and the squads belong to the team menu, once", () => {
  assert.match(source("src/router.tsx"), /path: "books\/:bookId\/team\/squads", lazy: appPage\("SquadsPage"\)/);
  assert.match(source("src/routes/appPages.ts"), /SquadsPage: \(\) => import\("@\/pages\/SquadsPage"\)/);
  const menu = source("src/components/layout/bookMenu.ts");
  assert.equal((menu.match(/team\/squads/g) ?? []).length, 1);
  assert.match(menu, /\{ id: "squads", labelKey: "nav\.squads"/);
});

test("the squads surfaces keep to the design rules: text of 12px at least, touch targets of 44px, a reduced-motion-safe spin, the border layer on raised surfaces", () => {
  for (const file of FILES) {
    const text = source(file);
    assert.doesNotMatch(text, /text-\[(?:[0-9]|1[01])(?:\.\d+)?px\]/, `${file}: text under 12px`);
    assert.doesNotMatch(text, /(?<!motion-safe:)animate-spin/, `${file}: a spinner that ignores reduced motion`);
    for (const literal of text.match(/"[^"\n]*\bshadow-sm\b[^"\n]*"/g) ?? []) assert.match(literal, /border-layer/, `${file}: a raised surface without the border layer: ${literal}`);
  }
  assert.match(source("src/components/squads/StageCards.tsx"), /h-11 sm:h-9/);
  assert.match(source("src/pages/SquadsPage.tsx"), /h-11 sm:h-9/);
  assert.match(source("src/components/squads/fields.tsx"), /min-h-11/);
});

test("the configurations are the «editorial squads» («squadre editoriali») everywhere, and «Squadra» stays the name of the Team group", () => {
  const trees = { squads: [squadsEn, squadsIt], pilot: [pilotEn, pilotIt], squadRound: [squadRoundEn, squadRoundIt], scripting: [scriptingEn, scriptingIt], writing: [writingEn, writingIt], teamHub: [teamHubEn, teamHubIt], mcp: [mcpToolsEn, mcpToolsIt] };
  // The Team group is «Squadra» in Italian: its page, and the eyebrow of the squads page that sits under it, name it as such.
  const GROUP = new Set(["squads.page.eyebrow", "teamHub.title"]);
  for (const [name, [english, italian]] of Object.entries(trees)) {
    for (const [key, value] of leaves(english)) {
      if (typeof value !== "string") continue;
      const bare = [...value.matchAll(/(^|[^\w`.\-/$])([Ss]quads?)(?![-_\w])/g)].filter((match) => !/editorial $/i.test(value.slice(0, match.index + match[1].length)));
      assert.deepEqual(bare.map((match) => match[2]), [], `${name}.${key} (en) says «${value}»: an editorial squad is never just a squad`);
    }
    for (const [key, value] of leaves(italian)) {
      if (typeof value !== "string" || GROUP.has(`${name}.${key}`) || GROUP.has(key)) continue;
      const bare = [...value.matchAll(/\b[Ss]quadr[ae]\b(?! editorial[ei])/g)].filter((match) => !/pagina $/.test(value.slice(0, match.index)));
      assert.deepEqual(bare.map((match) => match[0]), [], `${name}.${key} (it) says «${value}»: a squad is «squadra editoriale», «Squadra» is the Team`);
    }
  }
  assert.equal(en.nav.team, "Team");
  assert.equal(it.nav.team, "Squadra");
  assert.equal(squadsIt.squads.page.eyebrow, "Squadra");
  assert.equal(teamHubIt.teamHub.title, "Squadra");
  assert.equal(squadsEn.squads.page.title, "Editorial squads");
  assert.equal(squadsIt.squads.page.title, "Squadre editoriali");
});
