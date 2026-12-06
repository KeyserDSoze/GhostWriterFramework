import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { EDITORIAL_CHOICE_ITEM_STATES, OUTLINE_DESIGN_KEYS, PROSE_CANDIDATE_ORIGINS, SYNOPSIS_CANDIDATE_ORIGINS, SYNOPSIS_CANDIDATE_STATUSES, SYNOPSIS_CHOICE_ACTIONS } from "narrarium-engine";
import en from "../src/i18n/locales/en.ts";
import it from "../src/i18n/locales/it.ts";
import compareEn from "../src/i18n/locales/compare.en.ts";
import compareIt from "../src/i18n/locales/compare.it.ts";

function leaves(tree, prefix = "") {
  return Object.entries(tree).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));
}

const placeholders = (text) => [...String(text).matchAll(/\{\{\s*([\w]+)/g)].map((match) => match[1]).sort();
const source = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const english = new Map(leaves(compareEn));
const italian = new Map(leaves(compareIt));
// A key with a plural is written once for each form: the code asks for the key without it.
const asked = (key) => english.has(key) || (english.has(`${key}_one`) && english.has(`${key}_other`));
// A key that exists only in its plural forms: asked for without a count, i18next finds neither form and shows the key itself.
const pluralOnly = (key) => !english.has(key) && english.has(`${key}_one`) && english.has(`${key}_other`);

const COMPONENTS = [
  "components/compare/SynopsisDraftsCompare.tsx",
  "components/compare/SynopsisDraftCard.tsx",
  "components/compare/SynopsisCombineEditor.tsx",
  "components/compare/SynopsisBulkBar.tsx",
  "components/compare/DirectorJobConfirm.tsx",
  "components/compare/VersionColumns.tsx",
  "components/compare/DirectorRecommendation.tsx",
  "components/compare/ProseDraftsCompare.tsx",
  "components/compare/DraftPairDialog.tsx",
  "components/compare/DraftPairPane.tsx",
  "components/compare/RedoJobBanner.tsx",
];

/**
 * Every direct call `t("compare.…", …)` of a source: its key and the text of its options (what follows the key up to the closing parenthesis of the call), read by matching the
 * brackets and skipping what is inside strings and template literals.
 */
function compareCalls(code) {
  const calls = [];
  for (const match of code.matchAll(/\bt\(\s*"(compare\.[A-Za-z_.]+[A-Za-z_])"/g)) {
    let depth = 1;
    let index = match.index + match[0].length;
    let quote = null;
    const start = index;
    for (; index < code.length && depth > 0; index += 1) {
      const char = code[index];
      if (quote) {
        if (char === "\\") index += 1;
        else if (char === quote) quote = null;
        continue;
      }
      if (char === '"' || char === "'" || char === "`") quote = char;
      else if (char === "(" || char === "{" || char === "[") depth += 1;
      else if (char === ")" || char === "}" || char === "]") depth -= 1;
    }
    calls.push({ key: match[1], options: code.slice(start, index - 1), line: code.slice(0, match.index).split("\n").length });
  }
  return calls;
}

/** Whether the options of a call pass a `count` (`count: …`, or `{ count }` written short). */
const passesCount = (options) => /(^|[{,\s])count\s*(:|,|\})/.test(options);

test("the texts of the comparison of drafts speak both languages, with the same keys and the same placeholders", () => {
  assert.deepEqual([...italian.keys()].sort(), [...english.keys()].sort());
  for (const [key, value] of english) {
    assert.equal(typeof value, "string", key);
    assert.ok(value.trim(), `${key} is not empty`);
    assert.ok(italian.get(key).trim(), `${key} is not empty in Italian`);
    assert.deepEqual(placeholders(italian.get(key)), placeholders(value), `${key}: placeholders`);
  }
});

test("the Italian is written in Italian, not copied from English", () => {
  assert.deepEqual([...english].filter(([key, value]) => italian.get(key) === value).map(([key]) => key), []);
});

test("the texts travel with the components of the comparison, not with the shell", () => {
  for (const tree of [en, it]) assert.equal("compare" in tree, false);
  assert.match(source("i18n/compare.ts"), /registerTranslations\(compareEn, compareIt\)/);
  for (const file of COMPONENTS) assert.match(source(file), /^import "@\/i18n\/compare";$/m, file);
});

test("every text the components ask for exists, with the plural forms and the keys they compose from a value", () => {
  let count = 0;
  for (const file of COMPONENTS) {
    const code = source(file);
    for (const [, key] of code.matchAll(/"(compare\.[A-Za-z_.]+[A-Za-z_])"/g)) {
      count += 1;
      assert.ok(asked(key), `${file}: ${key}`);
    }
  }
  assert.ok(count > 80, `texts read: ${count}`);
  // Composed from a value: the state of an item, who proposed it, what was chosen and by whom, the fields of a design, the views and the history, why a draft is skipped or an action is off.
  for (const state of [...EDITORIAL_CHOICE_ITEM_STATES, "superseded", "previous_version"]) assert.ok(english.has(`compare.state.${state}`), state);
  for (const origin of new Set([...SYNOPSIS_CANDIDATE_ORIGINS, ...PROSE_CANDIDATE_ORIGINS, "unknown"])) assert.ok(english.has(`compare.origin.${origin}`), origin);
  for (const choice of SYNOPSIS_CHOICE_ACTIONS) assert.ok(english.has(`compare.history.action.${choice}`), choice);
  for (const who of ["author", "director"]) assert.ok(english.has(`compare.history.who.${who}`), who);
  for (const key of OUTLINE_DESIGN_KEYS) assert.ok(english.has(`compare.design.${key}`), key);
  const model = source("compare/synopsisCompareModel.ts");
  const views = /DRAFTS_VIEWS = \[([^\]]+)\]/.exec(model);
  assert.ok(views, "the model declares the views of the drafts");
  for (const [, view] of views[1].matchAll(/"(\w+)"/g)) {
    assert.ok(english.has(`compare.view.modes.${view}`), view);
    assert.ok(english.has(`compare.view.empty.${view}`), view);
  }
  const history = /DRAFTS_HISTORY = \[([^\]]+)\]/.exec(model);
  assert.ok(history, "the model declares the parts of the history");
  for (const [, part] of history[1].matchAll(/"(\w+)"/g)) assert.ok(english.has(`compare.maintenance.modes.${part}`), part);
  const skips = /export type BulkSkip =([^;]+);/.exec(model);
  assert.ok(skips, "the model declares why a draft is skipped");
  for (const [, reason] of skips[1].matchAll(/"(\w+)"/g)) assert.ok(english.has(`compare.bulk.skip.${reason}`), reason);
  const disabled = /export type DisabledReason =([^;]+);/.exec(model);
  assert.ok(disabled, "the model declares why an action is off");
  for (const [, reason] of disabled[1].matchAll(/"(\w+)"/g)) assert.ok(english.has(`compare.disabled.${reason}`), reason);
  // The choices for the drafts selected: each says what it does before it does it; the Director's is a resolution of the proposals, with a confirmation of its own.
  for (const action of ["keep", "use", "director", "readers", "redo"]) assert.ok(english.has(`compare.bulk.actions.${action}`), `actions.${action}`);
  for (const action of ["keep", "use", "readers", "redo"]) assert.ok(asked(`compare.bulk.summary.${action}`), `summary.${action}`);
  assert.equal(asked("compare.bulk.summary.director"), false, "the Director's choice for several is not a call of this browser any more");
  for (const outcome of ["kept", "used", "skipped", "failed", "judged"]) assert.ok(english.has(`compare.bulk.outcome.${outcome}`), outcome);
  for (const gone of ["recommended", "unusable"]) assert.equal(english.has(`compare.bulk.outcome.${gone}`), false, gone);
  for (const choice of ["current", "draft", "needs_author"]) assert.ok(english.has(`compare.director.choice.${choice}`), choice);
  // Who asked the Director, on its recommendation: this browser, or a resolution of the proposals in this browser or on the personal server.
  for (const asker of ["browser", "jobBrowser", "jobServer"]) assert.ok(english.has(`compare.director.from.${asker}`), asker);
  const left = /export type DirectorJobLeft =([^;]+);/.exec(model);
  assert.ok(left, "the model declares what the Director leaves to the author without a call");
  for (const [, reason] of left[1].matchAll(/"(\w+)"/g)) assert.ok(english.has(`compare.directorJob.leftReason.${reason}`), reason);
  const jobSkip = /export type DirectorJobSkip = Extract<BulkSkip,([^>]+)>;/.exec(model);
  assert.ok(jobSkip, "the model declares what the Director does not judge");
  for (const [, reason] of jobSkip[1].matchAll(/"(\w+)"/g)) assert.ok(english.has(`compare.bulk.skip.${reason}`), reason);
  for (const by of ["director", "directorBrainstormer"]) for (const key of [`compare.directorJob.by.${by}`, `compare.directorJob.byHelp.${by}`]) assert.ok(english.has(key), key);
  for (const mode of ["review", "preapproved"]) for (const key of [`compare.directorJob.adopt.${mode}`, `compare.directorJob.adoptHelp.${mode}`]) assert.ok(english.has(key), key);
  // Why the draft of a chapter cannot be used, and where the drafts of the Synopsis it assumed stand.
  const prose = source("compare/proseCompareModel.ts");
  const blocks = /export type ProseBlock =([^;]+);/.exec(prose);
  assert.ok(blocks, "the model of the prose declares why a draft cannot be used");
  for (const [, block] of blocks[1].matchAll(/"(\w+)"/g)) assert.ok(english.has(`compare.prose.disabled.${block}`), block);
  for (const status of [...SYNOPSIS_CANDIDATE_STATUSES, "missing"]) assert.ok(english.has(`compare.status.${status}`), status);
  // The popup that compares two drafts: where a chapter stands, why a decision is off, and the two sides it names.
  const pair = source("compare/draftPair.ts");
  const statuses = /PAIR_STATUSES = \[([^\]]+)\]/.exec(pair);
  assert.ok(statuses, "the model declares where a pair stands");
  for (const [, status] of statuses[1].matchAll(/"(\w+)"/g)) assert.ok(english.has(`compare.pair.status.${status}`), status);
  const pairBlocks = /export type PairBlock =([^;]+);/.exec(pair);
  assert.ok(pairBlocks, "the model declares why a decision of a pair is off");
  for (const [, reason] of pairBlocks[1].matchAll(/"(\w+)"/g)) assert.ok(english.has(`compare.pair.block.${reason}`) || english.has(`compare.disabled.${reason}`), reason);
  for (const side of ["a", "b"]) for (const key of [`compare.pair.sides.${side}`, `compare.pair.pane.${side}`]) assert.ok(english.has(key), key);
  for (const plural of ["compare.pair.merged.more"]) assert.ok(english.has(`${plural}_one`) && english.has(`${plural}_other`) && italian.has(`${plural}_one`) && italian.has(`${plural}_other`), plural);
  for (const plural of [
    "compare.bulk.selected", "compare.bulk.applyDirector", "compare.bulk.advice.ready", "compare.bulk.advice.others", "compare.synopsis.prose", "compare.prose.stale", "compare.view.groupDrafts", "compare.view.chapters",
    "compare.maintenance.keepNewest.title", "compare.maintenance.cleanup.action", "compare.maintenance.cleanup.confirmTitle", "compare.maintenance.cleanup.previous", "compare.maintenance.cleanup.pending",
    "compare.maintenance.cleanup.run", "compare.maintenance.cleanup.done", "compare.maintenance.cleanup.kept",
    "compare.directorJob.title", "compare.directorJob.judged", "compare.directorJob.several", "compare.directorJob.skipped", "compare.directorJob.left", "compare.directorJob.calls", "compare.directorJob.started",
  ]) {
    assert.ok(english.has(`${plural}_one`) && english.has(`${plural}_other`), plural);
    assert.ok(italian.has(`${plural}_one`) && italian.has(`${plural}_other`), plural);
  }
});

test("a text written only in its plural forms is always asked for with a count: without one the screen shows the key", () => {
  // The check itself: a call that forgets the count is caught, one that passes it (written out or short) is not.
  assert.deepEqual(compareCalls('t("compare.view.groupDrafts", { current: 1, total: 3 })').map((call) => passesCount(call.options)), [false]);
  assert.deepEqual(compareCalls('t("compare.view.groupDrafts", { count: state.drafts }); t("compare.view.groupDrafts", { count }); t("compare.view.groupDrafts", { drafts, count, other: `a${"b"}` })').map((call) => passesCount(call.options)), [true, true, true]);
  assert.deepEqual(compareCalls('t("compare.view.groupDrafts")').map((call) => passesCount(call.options)), [false]);
  assert.deepEqual(compareCalls('t("compare.view.groupDrafts", { what: t("compare.version.draft"), counted: 2 })').map((call) => [call.key, passesCount(call.options)]), [["compare.view.groupDrafts", false], ["compare.version.draft", false]]);
  let plural = 0;
  const missing = [];
  for (const file of COMPONENTS) {
    for (const call of compareCalls(source(file))) {
      if (!pluralOnly(call.key)) continue;
      plural += 1;
      if (!passesCount(call.options)) missing.push(`${file}:${call.line}: ${call.key}`);
    }
  }
  assert.ok(plural > 10, `plural texts read: ${plural}`);
  assert.deepEqual(missing, []);
});

test("the tidying up of the drafts and the Director's resolution never speak of approving or consolidating: those words are the approval of the entries in Design", () => {
  const words = /approv|consolid/i;
  for (const tree of [english, italian]) {
    const said = [...tree].filter(([key, value]) => /^compare\.(maintenance|directorJob|bulk\.advice)\./.test(key) && words.test(value)).map(([key]) => key);
    assert.deepEqual(said, []);
  }
});

test("no text of the comparison is smaller than the minimum size", () => {
  for (const file of COMPONENTS) assert.doesNotMatch(source(file), /text-\[(?:[0-9]|1[01])px\]/, file);
});
