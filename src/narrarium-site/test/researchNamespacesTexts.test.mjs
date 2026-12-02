import test from "node:test";
import assert from "node:assert/strict";
import eagerEn from "../src/i18n/locales/en.ts";
import eagerIt from "../src/i18n/locales/it.ts";
import deepResearchEn from "../src/i18n/locales/deepResearch.en.ts";
import deepResearchIt from "../src/i18n/locales/deepResearch.it.ts";
import researchRunsEn from "../src/i18n/locales/researchRuns.en.ts";
import researchRunsIt from "../src/i18n/locales/researchRuns.it.ts";
import webAccessEn from "../src/i18n/locales/webAccess.en.ts";
import webAccessIt from "../src/i18n/locales/webAccess.it.ts";
import settingsEn from "../src/i18n/locales/settings.en.ts";
import settingsIt from "../src/i18n/locales/settings.it.ts";

// The texts of the research travel with the views that show them (the app's entry is over its budget): the Deep Research page, the research of an
// editorial run, the declaration of a model that browses. The entry keeps only what the menu, the shell and the context menus show. EN and IT alike.

const keys = (value, prefix = "") => Object.entries(value).flatMap(([key, entry]) => (entry && typeof entry === "object" ? keys(entry, `${prefix}${key}.`) : [`${prefix}${key}`])).sort();

test("each namespace of the research has the same keys in English and Italian, none empty", () => {
  for (const [en, it] of [[deepResearchEn, deepResearchIt], [researchRunsEn, researchRunsIt], [webAccessEn, webAccessIt]]) {
    assert.deepEqual(keys(en), keys(it));
    for (const key of keys(en)) assert.ok(String(key.split(".").reduce((node, part) => node[part], en)).trim(), key);
  }
});

test("the app's entry keeps only the research texts the shell shows; the page's and the run's travel with them", () => {
  const shell = ["contextMenuResearch", "contextMenuResearchSelection", "contextMenuSearchSaved", "creating", "llmLabel", "llmRouter", "title"];
  assert.deepEqual(Object.keys(eagerEn.research).sort(), shell);
  assert.deepEqual(Object.keys(eagerIt.research).sort(), shell);
  for (const key of Object.keys(deepResearchEn.research)) assert.equal(key in eagerEn.research, false, key);
  assert.equal("researchRuns" in eagerEn, false);
  assert.equal("webAccess" in eagerEn, false);
  // The settings' texts travel with the settings now (`settings.<lang>.ts`): the obsolete content proxy setting is in neither catalogue.
  for (const catalogue of [eagerEn, eagerIt, settingsEn, settingsIt]) {
    const deepSearch = /** @type {Record<string, unknown>} */ (/** @type {Record<string, unknown>} */ (catalogue).deepSearch ?? {});
    assert.equal("contentProxy" in deepSearch, false, "the obsolete content proxy setting is gone");
    assert.equal("contentProxyHint" in deepSearch, false);
  }
});
