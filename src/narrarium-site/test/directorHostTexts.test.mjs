import assert from "node:assert/strict";
import test from "node:test";
import directorHostEn from "../src/i18n/locales/directorHost.en.ts";
import directorHostIt from "../src/i18n/locales/directorHost.it.ts";
import bookStatusEn from "../src/i18n/locales/bookStatus.en.ts";
import bookStatusIt from "../src/i18n/locales/bookStatus.it.ts";
import conflictsEn from "../src/i18n/locales/githubConflicts.en.ts";
import conflictsIt from "../src/i18n/locales/githubConflicts.it.ts";
import autopilotEn from "../src/i18n/locales/autopilot.en.ts";
import autopilotIt from "../src/i18n/locales/autopilot.it.ts";

const leaves = (node, path = "") => (typeof node === "string" ? [path] : Object.entries(node).flatMap(([key, value]) => leaves(value, path ? `${path}.${key}` : key)));
const get = (tree, path) => path.split(".").reduce((node, key) => (node && typeof node === "object" ? node[key] : undefined), tree);
const placeholders = (text) => [...text.matchAll(/\{\{\s*([\w.]+)[\s,}]/g)].map((match) => match[1]).sort();

// The words of the choice of where the Director works, of the one status of a book, and of the conflicts settled where they stopped something: each in both languages, written in Italian, with the same values to fill in.
const BUNDLES = [
  ["directorHost", directorHostEn.directorHost, directorHostIt.directorHost],
  ["bookStatus", bookStatusEn.bookStatus, bookStatusIt.bookStatus],
  ["githubConflicts.inline", conflictsEn.githubConflicts.inline, conflictsIt.githubConflicts.inline],
  ["autopilot.problem", autopilotEn.autopilot.problem, autopilotIt.autopilot.problem],
  ["autopilot.resolve.truth", autopilotEn.autopilot.resolve.truth, autopilotIt.autopilot.resolve.truth],
  ["autopilot.quick.handover.retryNext", autopilotEn.autopilot.quick.handover.retryNext, autopilotIt.autopilot.quick.handover.retryNext],
];

for (const [name, english, italian] of BUNDLES) {
  test(`${name}: every text is in both languages, Italian is not English, and the values to fill in are the same`, () => {
    const keys = leaves(english);
    assert.ok(keys.length >= 2, `${name} has texts`);
    assert.deepEqual(leaves(italian).sort(), keys.sort(), "the same keys");
    for (const key of keys) {
      assert.ok(get(english, key).trim() && get(italian, key).trim(), `${name}.${key} is not empty`);
      assert.deepEqual(placeholders(get(italian, key)), placeholders(get(english, key)), `${name}.${key}`);
    }
    const copied = keys.filter((key) => get(italian, key) === get(english, key));
    assert.deepEqual(copied, [], "texts copied from English");
  });
}

test("the words of a conflict say that nothing is lost and what happens next, never «open this page to resolve it»", () => {
  for (const text of [autopilotEn.autopilot.errors.githubConflict_other, autopilotIt.autopilot.errors.githubConflict_other, autopilotEn.autopilot.errors.moveBack["github-conflict"], autopilotIt.autopilot.errors.moveBack["github-conflict"]]) {
    assert.match(text, /nothing (is|was) lost|non si è perso nulla/i);
    assert.doesNotMatch(text, /Open the Autopilot page|Apri la pagina Autopilot/);
  }
});
