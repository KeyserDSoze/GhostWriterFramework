import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import en from "../src/i18n/locales/en.ts";
import it from "../src/i18n/locales/it.ts";
import shellEn from "../src/i18n/locales/shell.en.ts";
import shellIt from "../src/i18n/locales/shell.it.ts";

// The menu of a book and the routes of the app agree: every page of a book that is not a page of a chapter or of the canon is a row of the menu or a member of one, once, and every name
// the menu uses is in the always-loaded texts in both languages.

const SITE = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, SITE), "utf8");
const menu = read("src/components/layout/bookMenu.ts");
const router = read("src/router.tsx");

const menuHrefs = [...menu.matchAll(/href: `\$\{root\}([\w/-]*)`/g)].map((match) => match[1]);
const bookRoutes = [...router.matchAll(/path: "books\/:bookId([\w/-]*)"/g)].map((match) => match[1]);

// Pages of a book that are not pages of the menu: the overview is the root, the rest is reached from inside the page they belong to (a chapter, a canon entry).
const NOT_IN_THE_MENU = new Set(["/saga", "/chapters/:chapterId", "/canon/:section/:slug", "/research/:researchSlug", "/scripting/:chapterId", "/writing/:chapterId"]);

test("the menu lists no address twice", () => {
  assert.equal(new Set(menuHrefs).size, menuHrefs.length, `an address is in two places: ${menuHrefs.filter((href, index) => menuHrefs.indexOf(href) !== index)}`);
});

test("every page of a book that is not a page of a chapter is in the menu", () => {
  const pages = bookRoutes.filter((route) => route !== "" && !route.startsWith("/chapters/") && !NOT_IN_THE_MENU.has(route));
  const missing = pages.filter((route) => !menuHrefs.includes(route));
  assert.deepEqual(missing, [], "a page that no entry of the menu opens");
});

test("every address of the menu is a route of the app", () => {
  const unknown = menuHrefs.filter((href) => href !== "" && !bookRoutes.includes(href));
  assert.deepEqual(unknown, [], "an entry of the menu that opens nothing");
});

test("the names of the menu are in both languages, and the old group names are gone", () => {
  const keys = [...new Set([...menu.matchAll(/(?:labelKey|titleKey): "([\w.]+)"/g)].map((match) => match[1]))];
  // The menu is drawn before any page loads its own texts: its names are in the entry's catalogue or in the shell's.
  const get = (trees, key) => trees.map((tree) => key.split(".").reduce((node, part) => node?.[part], tree)).find((value) => typeof value === "string");
  for (const key of keys) {
    for (const [language, trees] of [["en", [en, shellEn]], ["it", [it, shellIt]]]) assert.equal(typeof get(trees, key), "string", `${language}: ${key}`);
  }
  for (const old of ["groupProfiles", "groupEvaluation", "groupTools", "groupMemory", "groupPlanning", "scriptingHub", "writingHub", "planning"]) {
    assert.equal(old in en.nav || old in it.nav, false, `nav.${old} is not used any more`);
  }
  assert.deepEqual([en.nav.team, it.nav.team, en.nav.groupCheck, it.nav.groupCheck, en.nav.groupMaterials, it.nav.groupMaterials], ["Team", "Squadra", "Check & publish", "Verifica e pubblicazione", "Materials", "Materiali"]);
});

test("the page of Design is called as its group is, in both languages", () => {
  const outline = (language) => read(`src/i18n/locales/outline.${language}.ts`).match(/title: "([^"]+)"/)?.[1];
  assert.equal(outline("en"), en.nav.groupDesign);
  assert.equal(outline("it"), it.nav.groupDesign);
});
