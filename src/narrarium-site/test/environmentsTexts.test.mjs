import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { CONSOLIDATION_SKIP_REASONS, INSTRUCTION_AUTHORS, INSTRUCTION_SCOPES, UNIT_PHASES } from "narrarium-engine";
import en from "../src/i18n/locales/en.ts";
import it from "../src/i18n/locales/it.ts";
import environmentsEn from "../src/i18n/locales/environments.en.ts";
import environmentsIt from "../src/i18n/locales/environments.it.ts";
import switcherEn from "../src/i18n/locales/environmentSwitcher.en.ts";
import switcherIt from "../src/i18n/locales/environmentSwitcher.it.ts";
import selectiveEn from "../src/i18n/locales/selectiveRun.en.ts";
import selectiveIt from "../src/i18n/locales/selectiveRun.it.ts";
import readinessEn from "../src/i18n/locales/readiness.en.ts";
import readinessIt from "../src/i18n/locales/readiness.it.ts";
import { ENVIRONMENT_PHASES } from "narrarium-engine";

// The texts of the three environments (the hubs of Scripting and Writing, the consolidation of the Synopsis, the persistent instructions): both languages,
// the same keys and placeholders, every key the components ask for, and they travel with the pages that show them; the menu's and the switcher's are the
// entry's (`nav.*`), drawn before any page loads.

function leaves(tree, prefix = "") {
  return Object.entries(tree).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));
}

const placeholders = (text) => [...String(text).matchAll(/\{\{\s*([\w]+)/g)].map((match) => match[1]).sort();
const source = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const english = new Map(leaves(environmentsEn));
const italian = new Map(leaves(environmentsIt));
const asked = (key) => english.has(key) || (english.has(`${key}_one`) && english.has(`${key}_other`));
/** Words Italian takes from English as they are. */
const LOANWORDS = new Set(["environments.hub.scriptingTitle", "environments.level.scripting", "environments.phase.design.review", "environments.phase.scripting.review", "environments.phase.writing.review", "environments.writing.drafts_one", "environments.writing.drafts_other"]);

const COMPONENTS = [
  "pages/EnvironmentHubPage.tsx",
  "pages/OutlinePage.tsx",
  "pages/ScriptingChapterPage.tsx",
  "components/outline/OutlineEntryCard.tsx",
  "components/environment/UnitPhaseChip.tsx",
  "components/environment/UnitInstructionsPanel.tsx",
  "components/environment/ConsolidateDesignCard.tsx",
  "components/environment/ApproveEntriesDialog.tsx",
  "components/environment/ConsolidationOutcomes.tsx",
  "components/outline/RegenerateEntryDialog.tsx",
];

test("the texts of the environments speak both languages, with the same keys and the same placeholders", () => {
  assert.deepEqual([...italian.keys()].sort(), [...english.keys()].sort());
  for (const [key, value] of english) {
    assert.equal(typeof value, "string", key);
    assert.ok(value.trim(), `${key} is not empty`);
    assert.ok(italian.get(key).trim(), `${key} is not empty in Italian`);
    assert.deepEqual(placeholders(italian.get(key)), placeholders(value), `${key}: placeholders`);
  }
  assert.deepEqual([...english].filter(([key, value]) => italian.get(key) === value && !LOANWORDS.has(key)).map(([key]) => key), [], "the Italian is written in Italian");
});

test("every phase, skip reason, scope and author of the engine has its words", () => {
  for (const level of ["design", "scripting", "writing"]) for (const phase of UNIT_PHASES) assert.ok(english.has(`environments.phase.${level}.${phase}`), `${level}.${phase}`);
  for (const reason of CONSOLIDATION_SKIP_REASONS) assert.ok(english.has(`environments.consolidation.outcome.skipped.${reason}`), reason);
  for (const outcome of ["consolidated", "reconsolidated", "reopened"]) assert.ok(english.has(`environments.consolidation.outcome.${outcome}`), outcome);
  // The states the Synopsis is filtered by, from the page and from its address.
  for (const filter of ["all", "toApprove", "decision", "consolidated", "modified", "reopened", "todo"]) assert.ok(english.has(`environments.consolidation.filter.${filter}`), filter);
  for (const scope of INSTRUCTION_SCOPES) assert.ok(english.has(`environments.instructions.scope.${scope}`), scope);
  for (const author of INSTRUCTION_AUTHORS) assert.ok(english.has(`environments.instructions.by.${author}`), author);
});

test("the texts travel with the pages of the environments and with the switcher (which loads only there); only the menu's labels are the entry's", () => {
  for (const tree of [en, it]) {
    assert.equal("environments" in tree, false);
    assert.equal("environmentSwitcher" in tree, false);
    for (const key of ["groupDesign", "groupScripting", "groupWriting", "scriptingHub", "writingHub"]) assert.ok(tree.nav[key], `nav.${key}`);
    assert.deepEqual(Object.keys(tree.nav).filter((key) => key.startsWith("environment")), [], "the switcher's texts are not in the entry");
    assert.ok(tree.ctx.menuLabel, "ctx.menuLabel");
  }
  assert.equal(en.nav.groupDesign, "Design");
  assert.equal(it.nav.groupDesign, "Progettazione");
  assert.match(source("i18n/environments.ts"), /registerTranslations\(environmentsEn, environmentsIt\)/);
  assert.match(source("i18n/environmentSwitcher.ts"), /registerTranslations\(environmentSwitcherEn, environmentSwitcherIt\)/);
  assert.deepEqual(Object.keys(switcherIt.environmentSwitcher).sort(), Object.keys(switcherEn.environmentSwitcher).sort());
  assert.match(source("components/environment/EnvironmentSwitcher.tsx"), /^import "@\/i18n\/environmentSwitcher";$/m);
  assert.match(source("components/layout/Shell.tsx"), /const EnvironmentSwitcher = lazy\(/, "the shell loads the switcher lazily");
});

test("every text the components ask for exists, with the plural forms", () => {
  let count = 0;
  for (const file of COMPONENTS) {
    const code = source(file);
    for (const [, key] of code.matchAll(/"(environments\.[A-Za-z_.]+[A-Za-z_])"/g)) {
      count += 1;
      assert.ok(asked(key), `${file}: ${key}`);
    }
  }
  assert.ok(count > 40, `the components ask for their texts (${count})`);
});

test("«Work on chosen units» and the readiness of the Dashboard speak both languages, every key their components ask for, and travel with them", () => {
  for (const [enTree, itTree, name, files] of /** @type {Array<[Record<string, unknown>, Record<string, unknown>, string, string[]]>} */ ([[selectiveEn, selectiveIt, "selectiveRun", ["components/autopilot/config/SelectiveRun.tsx"]], [readinessEn, readinessIt, "readiness", ["pages/BookDashboardPage.tsx"]]])) {
    const english = new Map(leaves(enTree));
    const italian = new Map(leaves(itTree));
    assert.deepEqual([...italian.keys()].sort(), [...english.keys()].sort(), name);
    for (const [key, value] of english) {
      assert.ok(String(value).trim() && String(italian.get(key)).trim(), key);
      assert.deepEqual(placeholders(italian.get(key)), placeholders(value), `${key}: placeholders`);
    }
    for (const tree of [en, it]) assert.equal(name in tree, false, `${name} is not in the entry`);
    assert.match(source(`i18n/${name}.ts`), new RegExp(`registerTranslations\\(${name}En, ${name}It\\)`));
    for (const file of files) {
      const code = source(file);
      assert.match(code, new RegExp(`^import "@/i18n/${name}";$`, "m"), `${file} loads its texts`);
      for (const [, key] of code.matchAll(new RegExp(`"(${name}\\.[A-Za-z_.]+[A-Za-z_])"`, "g"))) assert.ok(english.has(key), `${file}: ${key}`);
    }
  }
  const english = new Map(leaves(selectiveEn));
  for (const phase of ENVIRONMENT_PHASES) assert.ok(english.has(`selectiveRun.phase.${phase}`), phase);
  for (const reason of ["consolidated", "decision", "frozen", "keep", "upstream-decision", "upstream-open", "unwritten", "unavailable", "unreadable", "invalid", "script-open", "script-decision"]) assert.ok(english.has(`selectiveRun.reason.${reason}`), reason);
  for (const source of ["draft", "script"]) assert.ok(english.has(`selectiveRun.source.${source}`), source);
  assert.match(source("components/autopilot/config/SetupCard.tsx"), /const SelectiveRun = lazy\(/, "the tab loads it lazily");
});

// Two different things, named apart: what happened to the DRAFTS of a chapter (to decide / decided) and the ENTRY in Design (approved / not approved / changed since approved / reopened).
test("the drafts are «decided» and the entry is «approved», in both languages, and the held chapters are said with a link text", async () => {
  const shellEn = (await import("../src/i18n/locales/shell.en.ts")).default;
  const shellIt = (await import("../src/i18n/locales/shell.it.ts")).default;
  const compareEn = (await import("../src/i18n/locales/compare.en.ts")).default;
  const compareIt = (await import("../src/i18n/locales/compare.it.ts")).default;
  assert.match(shellEn.studioNavigator.states.decided, /^Drafts decided$/);
  assert.match(shellIt.studioNavigator.states.decided, /^Bozze decise$/);
  for (const key of ["approved", "notApproved", "modified", "reopened"]) {
    assert.match(compareEn.compare.entry[key], /^Entry /, key);
    assert.match(compareIt.compare.entry[key], /^Voce /, key);
  }
  assert.doesNotMatch(compareEn.compare.entry.approved, /decided/i);
  for (const key of ["environments.approval.openFirst", "environments.approval.which", "environments.approval.how.title", "environments.approval.how.now", "environments.consolidation.openDrafts"]) {
    assert.ok(english.has(key) && italian.has(key), key);
    assert.deepEqual(placeholders(english.get(key)), placeholders(italian.get(key)), key);
  }
  assert.ok(english.has("environments.approval.openFirst") && /\{\{number\}\}/.test(english.get("environments.approval.openFirst")) && /\{\{count\}\}/.test(italian.get("environments.approval.openFirst")));
  assert.ok(english.has("environments.consolidation.blockedDrafts_one") && italian.has("environments.consolidation.blockedDrafts_other"));
});
