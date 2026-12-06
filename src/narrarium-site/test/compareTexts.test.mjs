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

const COMPONENTS = [
  "components/compare/SynopsisDraftsCompare.tsx",
  "components/compare/SynopsisDraftCard.tsx",
  "components/compare/SynopsisCombineEditor.tsx",
  "components/compare/SynopsisBulkBar.tsx",
  "components/compare/VersionColumns.tsx",
  "components/compare/DirectorRecommendation.tsx",
  "components/compare/ProseDraftsCompare.tsx",
  "components/compare/PendingDraftsSummary.tsx",
  "components/compare/DraftPairDialog.tsx",
  "components/compare/DraftPairPane.tsx",
  "components/compare/RedoJobBanner.tsx",
];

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
  // Composed from a value: the state of an item, who proposed it, what was chosen and by whom, the fields of a design, the filters, why a draft is skipped or an action is off.
  for (const state of [...EDITORIAL_CHOICE_ITEM_STATES, "superseded", "previous_version"]) assert.ok(english.has(`compare.state.${state}`), state);
  for (const origin of new Set([...SYNOPSIS_CANDIDATE_ORIGINS, ...PROSE_CANDIDATE_ORIGINS, "unknown"])) assert.ok(english.has(`compare.origin.${origin}`), origin);
  for (const choice of SYNOPSIS_CHOICE_ACTIONS) assert.ok(english.has(`compare.history.action.${choice}`), choice);
  for (const who of ["author", "director"]) assert.ok(english.has(`compare.history.who.${who}`), who);
  for (const key of OUTLINE_DESIGN_KEYS) assert.ok(english.has(`compare.design.${key}`), key);
  const model = source("compare/synopsisCompareModel.ts");
  const filters = /SYNOPSIS_FILTERS = \[([^\]]+)\]/.exec(model);
  assert.ok(filters, "the model declares its filters");
  for (const [, filter] of filters[1].matchAll(/"(\w+)"/g)) assert.ok(english.has(`compare.filter.${filter}`), filter);
  const skips = /export type BulkSkip =([^;]+);/.exec(model);
  assert.ok(skips, "the model declares why a draft is skipped");
  for (const [, reason] of skips[1].matchAll(/"(\w+)"/g)) assert.ok(english.has(`compare.bulk.skip.${reason}`), reason);
  const disabled = /export type DisabledReason =([^;]+);/.exec(model);
  assert.ok(disabled, "the model declares why an action is off");
  for (const [, reason] of disabled[1].matchAll(/"(\w+)"/g)) assert.ok(english.has(`compare.disabled.${reason}`), reason);
  for (const action of ["keep", "use", "director"]) {
    assert.ok(asked(`compare.bulk.summary.${action}`), `summary.${action}`);
    assert.ok(english.has(`compare.bulk.actions.${action}`), `actions.${action}`);
  }
  for (const outcome of ["kept", "used", "skipped", "failed", "recommended", "unusable"]) assert.ok(english.has(`compare.bulk.outcome.${outcome}`), outcome);
  for (const choice of ["current", "draft", "needs_author"]) assert.ok(english.has(`compare.director.choice.${choice}`), choice);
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
  for (const plural of ["compare.bulk.calls", "compare.bulk.selected", "compare.pending.synopsis", "compare.pending.prose", "compare.pending.stale", "compare.prose.stale", "compare.view.toDecide", "compare.view.groupDrafts", "compare.view.showDrafts", "compare.filter.drafts"]) {
    assert.ok(english.has(`${plural}_one`) && english.has(`${plural}_other`), plural);
    assert.ok(italian.has(`${plural}_one`) && italian.has(`${plural}_other`), plural);
  }
});

test("no text of the comparison is smaller than the minimum size", () => {
  for (const file of COMPONENTS) assert.doesNotMatch(source(file), /text-\[(?:[0-9]|1[01])px\]/, file);
});
