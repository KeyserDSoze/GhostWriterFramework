import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { GHOSTWRITER_LEVELS } from "narrarium-engine";
import en from "../src/i18n/locales/en.ts";
import it from "../src/i18n/locales/it.ts";
import writingEn from "../src/i18n/locales/writing.en.ts";
import writingIt from "../src/i18n/locales/writing.it.ts";

// The texts of the Writing environment's requests to the Ghostwriter (the dialog, the chapter's Drafts page): both languages, the same keys and
// placeholders, written in Italian, travelling with their components, and every text the components ask for exists.

function leaves(tree, prefix = "") {
  return Object.entries(tree).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));
}

const placeholders = (text) => [...String(text).matchAll(/\{\{\s*([\w]+)/g)].map((match) => match[1]).sort();
const source = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const english = new Map(leaves(writingEn));
const italian = new Map(leaves(writingIt));
const asked = (key) => english.has(key) || (english.has(`${key}_one`) && english.has(`${key}_other`));
const COMPONENTS = ["components/writing/GhostwriterProposalDialog.tsx", "pages/ChapterStageIndexPage.tsx", "pages/WorkspaceDocPage.tsx", "pages/ParagraphPage.tsx", "pages/WritingHubPage.tsx", "components/writing/WritingMaintenancePanel.tsx"];

test("the texts of the Writing requests speak both languages, with the same keys and placeholders", () => {
  assert.deepEqual([...italian.keys()].sort(), [...english.keys()].sort());
  for (const [key, value] of english) {
    assert.ok(String(value).trim(), key);
    assert.ok(String(italian.get(key)).trim(), `${key} in Italian`);
    assert.deepEqual(placeholders(italian.get(key)), placeholders(value), `${key}: placeholders`);
  }
  // Names that are the same in both languages (the Ghostwriter, the Scripting, Brainstorming, a file) and a pure placeholder line are not translations to make.
  assert.deepEqual([...english].filter(([key, value]) => italian.get(key) === value && !/\.(ghostwriter|scripting|brainstorming|plot)$/.test(key) && !/^(\{\{\w+\}\}[ ·]*)+$/.test(String(value))).map(([key]) => key), [], "written in Italian");
});

test("they travel with their components, and every text a component asks for exists", () => {
  for (const tree of [en, it]) assert.equal("writing" in tree, false);
  assert.match(source("i18n/writing.ts"), /registerTranslations\(writingEn, writingIt\)/);
  let count = 0;
  for (const file of COMPONENTS) {
    const code = source(file);
    assert.match(code, /^import "@\/i18n\/writing";$/m, file);
    for (const [, key] of code.matchAll(/"(writing\.[A-Za-z_.]+[A-Za-z_])"/g)) {
      count += 1;
      assert.ok(asked(key), `${file}: ${key}`);
    }
  }
  assert.ok(count > 20, `texts read: ${count}`);
  // Composed from a value: the title and the intro of each kind of request, the level of the Ghostwriter.
  for (const kind of ["draft", "script", "scriptFinal", "final"]) for (const part of ["title", "intro"]) assert.ok(english.has(`writing.dialog.${part}.${kind}`), `${part}.${kind}`);
  const dialog = source("components/writing/GhostwriterProposalDialog.tsx");
  for (const level of GHOSTWRITER_LEVELS) assert.match(dialog, new RegExp(`(?:^|\\s|")${level.replace("-", "\\-")}"?: "writing\\.dialog\\.level\\.`, "m"), level);
});
