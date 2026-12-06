import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import en from "../src/i18n/locales/en.ts";
import it from "../src/i18n/locales/it.ts";
import localFirstEn from "../src/i18n/locales/localFirst.en.ts";
import localFirstIt from "../src/i18n/locales/localFirst.it.ts";
import conflictsEn from "../src/i18n/locales/repositoryConflicts.en.ts";
import conflictsIt from "../src/i18n/locales/repositoryConflicts.it.ts";

// The words of the one state of the repository (banner, pill, menu, window of recovery): both languages, every key asked for, and the same names for the same things.

const leaves = (tree, prefix = "") => Object.entries(tree).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));
const placeholders = (text) => [...String(text).matchAll(/\{\{\s*(\w+)/g)].map((match) => match[1]).sort();
const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const pack = (...trees) => new Map(trees.flatMap((tree) => leaves(tree)));
const english = pack(en, localFirstEn, conflictsEn);
const italian = pack(it, localFirstIt, conflictsIt);
const has = (map, key) => map.has(key) || map.has(`${key}_one`);

test("every text the banner, the top bar and the window of recovery ask for exists in English and Italian", () => {
  for (const file of ["src/components/layout/RepositorySyncBanner.tsx", "src/components/layout/Topbar.tsx", "src/components/repository/RepositorySyncConflictDialog.tsx", "src/components/layout/repositoryPill.ts"]) {
    for (const match of source(file).matchAll(/"((?:localFirst|repoStatus|repositoryConflicts)\.[A-Za-z.]+)"/g)) {
      assert.ok(has(english, match[1]), `${file}: ${match[1]} (en)`);
      assert.ok(has(italian, match[1]), `${file}: ${match[1]} (it)`);
    }
  }
});

test("each operation, each step of a sync and each way a check can end has words, with the same placeholders in both languages", () => {
  const operations = /kind: ([^;]+);\n\s*\/\*\* Why a `sync` started/.exec(source("src/store/repositorySyncStore.ts"))[1].match(/"([\w-]+)"/g).map((name) => name.slice(1, -1));
  assert.deepEqual(operations.sort(), ["apply", "check", "recover-github", "recover-local", "sync"]);
  const steps = /export type RepositorySyncStep = ([^;]+);/.exec(source("src/repository/repositoryService.ts"))[1].match(/"(\w+)"/g).map((name) => name.slice(1, -1));
  const keys = [
    ...operations.map((kind) => `repoStatus.pill.${kind}`),
    ...steps.flatMap((step) => [`repoStatus.step.${step}`, `repositoryConflicts.progress.step.${step}`]),
    ...["timeout", "cancelled", "failed"].flatMap((reason) => [`repositoryConflicts.check.${reason}`, `repositoryConflicts.check.${reason}Title`]),
    "repoStatus.pill.diverged", "repoStatus.pill.failed", "repoStatus.pill.needsRecovery",
  ];
  for (const key of keys) {
    assert.ok(english.has(key), key);
    assert.ok(italian.has(key), `${key} (it)`);
    assert.deepEqual(placeholders(italian.get(key)), placeholders(english.get(key)), `${key}: placeholders`);
    assert.notEqual(italian.get(key), english.get(key), `${key}: not translated`);
  }
});

test("the same things are called the same: GitHub, this device, a sync; never «remote», «repository» or «browser» in what the sync says", () => {
  const spoken = [...english].filter(([key]) => /^(repoStatus\.(pill|step|menuState|sync|syncBusy|syncLocalOnly|conflictBanner|openConflictResolver|checkAndFix|combineAndSync|recoveryOptions|behind|checking|unverified|staleChanged|remoteChanged|remoteUpToDate|quickActions)|localFirst\.(divergedBanner|divergedMergeableBanner|syncingBanner|syncingBannerPlain|checkingBanner|failedBanner|pending)|repositoryConflicts\.(title|recoveryTitle|check\.))/.test(key));
  assert.ok(spoken.length > 25);
  for (const [key, value] of spoken) assert.doesNotMatch(value, /\b(remote|repository|browser)\b/i, key);
  for (const [key, value] of [...italian].filter(([key]) => spoken.some(([name]) => name === key))) assert.doesNotMatch(value, /\b(remoto|repository|browser)\b/i, `${key} (it)`);
});

test("the check of GitHub tells its limit in the same number the window enforces", () => {
  const limit = Number(/CHECK_TIMEOUT_MS = (\d[\d_]*)/.exec(source("src/components/repository/RepositorySyncConflictDialog.tsx"))[1].replace(/_/g, "")) / 1000;
  assert.match(english.get("repositoryConflicts.check.timeout"), new RegExp(`\\b${limit} seconds\\b`));
  assert.match(italian.get("repositoryConflicts.check.timeout"), new RegExp(`\\b${limit} secondi\\b`));
});
