import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import en from "../src/i18n/locales/en.ts";
import it from "../src/i18n/locales/it.ts";
import designEn from "../src/i18n/locales/design.en.ts";
import designIt from "../src/i18n/locales/design.it.ts";
import synopsisReviewEn from "../src/i18n/locales/synopsisReview.en.ts";
import synopsisReviewIt from "../src/i18n/locales/synopsisReview.it.ts";
import reviewRewriteEn from "../src/i18n/locales/reviewRewrite.en.ts";
import reviewRewriteIt from "../src/i18n/locales/reviewRewrite.it.ts";
import designReviewEn from "../src/i18n/locales/designReview.en.ts";
import designReviewIt from "../src/i18n/locales/designReview.it.ts";

// #131: the texts of the Synopsis before and after a run of the design, in both languages, with the section that shows them.

function leaves(tree, prefix = "") {
  return Object.entries(tree).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));
}

const placeholders = (text) => [...String(text).matchAll(/\{\{\s*([\w]+)/g)].map((match) => match[1]).sort();
const SITE = new URL("../", import.meta.url);
const source = (path) => readFileSync(new URL(path, SITE), "utf8");
const english = new Map(leaves(synopsisReviewEn));
const italian = new Map(leaves(synopsisReviewIt));
const asked = (key) => english.has(key) || english.has(`${key}_one`) || english.has(`${key}_other`);
const FILES = ["src/components/outline/studio/SynopsisReview.tsx", "src/components/outline/studio/SynopsisReviewChapter.tsx", "src/components/outline/studio/SynopsisReviewPrompt.tsx", "src/components/outline/studio/SynopsisReviewVersions.tsx"];

test("the texts of the comparison speak both languages, with the same keys and the same placeholders", () => {
  assert.deepEqual([...italian.keys()].sort(), [...english.keys()].sort());
  for (const [key, value] of english) {
    assert.equal(typeof value, "string", key);
    assert.ok(value.trim(), `${key} is not empty`);
    assert.deepEqual(placeholders(italian.get(key)), placeholders(value), `${key}: placeholders`);
  }
});

test("the Italian is written in Italian, not copied from English", () => {
  assert.deepEqual([...english].filter(([key, value]) => italian.get(key) === value).map(([key]) => key), []);
});

test("the texts travel with the section of the Studio, never with the shell", () => {
  for (const tree of [en, it]) assert.equal("synopsisReview" in tree, false);
  assert.match(source(FILES[0]), /import "@\/i18n\/synopsisReview";/);
  assert.match(source("src/components/outline/studio/StudioTab.tsx"), /lazy\(\(\) => import\("@\/components\/outline\/studio\/SynopsisReview"\)\)/);
});

test("every key the section asks for exists, with the forms composed from a value", () => {
  for (const file of FILES) {
    for (const match of source(file).matchAll(/"(synopsisReview\.[A-Za-z.]+)"/g)) assert.ok(asked(match[1]), `${file}: ${match[1]}`);
  }
  for (const kind of ["changed", "added", "removed"]) {
    assert.ok(english.has(`synopsisReview.kind.${kind}`), kind);
    assert.ok(english.has(`synopsisReview.files.kind.${kind}`), `files ${kind}`);
  }
  for (const kind of ["added", "removed"]) assert.ok(english.has(`synopsisReview.kindHint.${kind}`), kind);
  for (const state of ["undecided", "old", "new", "prompt", "proposed", "working", "stale"]) assert.ok(english.has(`synopsisReview.state.${state}`), state);
  for (const choice of ["old", "new", "prompt", "failed", "conflict"]) assert.ok(english.has(`synopsisReview.choice.${choice}`), choice);
  for (const outcome of ["kept", "thrown", "applied", "prompts", "used"]) assert.ok(asked(`synopsisReview.outcome.${outcome}`), outcome);
  for (const outcome of ["conflict", "failed", "discarded", "notStarted"]) assert.ok(english.has(`synopsisReview.outcome.${outcome}`), outcome);
  for (const what of ["keepAll", "throwAll", "restore", "prompts", "useAll", "useReview"]) assert.ok(asked(`synopsisReview.confirm.${what}`), what);
  // Phase 3: one more pass, and the review's versions of the author's chapters.
  for (const outcome of ["reviewUsed"]) assert.ok(asked(`synopsisReview.outcome.${outcome}`), outcome);
  for (const outcome of ["reviewDiscarded", "passStarted", "passNotStarted"]) assert.ok(english.has(`synopsisReview.outcome.${outcome}`), outcome);
  for (const reason of ["running", "designing", "server"]) assert.ok(english.has(`synopsisReview.pass.blocked.${reason}`), reason);
});

test("#131, Phase 3: the texts of a review that rewrites speak both languages, travel with the fields that ask for one, and every key asked exists", () => {
  for (const [english, italian] of [[new Map(leaves(reviewRewriteEn)), new Map(leaves(reviewRewriteIt))], [new Map(leaves(designReviewEn.designReview.request)), new Map(leaves(designReviewIt.designReview.request))]]) {
    assert.deepEqual([...italian.keys()].sort(), [...english.keys()].sort());
    for (const [key, value] of english) {
      assert.ok(String(value).trim(), key);
      assert.deepEqual(placeholders(italian.get(key)), placeholders(value), `${key}: placeholders`);
      if (/[a-z]{3}/i.test(String(value).replace(/\{\{[^}]*\}\}/g, ""))) assert.notEqual(italian.get(key), value, `${key} is written in Italian`);
    }
  }
  for (const tree of [en, it]) assert.equal("reviewRewrite" in tree, false, "never with the shell");
  const fields = "src/components/outline/studio/ReviewRewriteFields.tsx";
  assert.match(source(fields), /import "@\/i18n\/reviewRewrite";/);
  const rewrite = new Map(leaves(reviewRewriteEn));
  const request = new Map(leaves(designReviewEn));
  const has = (map, key) => map.has(key) || map.has(`${key}_one`) || map.has(`${key}_other`);
  for (const file of [fields, "src/components/outline/studio/ReviewRequest.tsx", "src/components/outline/studio/StudioReviews.tsx"]) {
    for (const match of source(file).matchAll(/"(reviewRewrite\.[A-Za-z.]+)"/g)) assert.ok(has(rewrite, match[1]), `${file}: ${match[1]}`);
    for (const match of source(file).matchAll(/"(designReview\.request\.[A-Za-z.]+)"/g)) assert.ok(has(request, match[1]), `${file}: ${match[1]}`);
  }
});

test("the list of the versions names the one kept when a run began, in both languages", () => {
  assert.equal(designEn.design.history.reason.run, "when a run of the design began");
  assert.ok(designIt.design.history.reason.run);
  assert.notEqual(designIt.design.history.reason.run, designEn.design.history.reason.run);
});
