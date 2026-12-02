import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import en from "../src/i18n/locales/en.ts";
import it from "../src/i18n/locales/it.ts";
import auditorsEn from "../src/i18n/locales/auditors.en.ts";
import auditorsIt from "../src/i18n/locales/auditors.it.ts";

function leaves(tree, prefix = "") {
  return Object.entries(tree).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));
}

const placeholders = (text) => [...String(text).matchAll(/\{\{\s*([\w]+)/g)].map((match) => match[1]).sort();
const SITE = new URL("../", import.meta.url);
const source = (path) => readFileSync(new URL(path, SITE), "utf8");
const english = new Map(leaves(auditorsEn));
const italian = new Map(leaves(auditorsIt));
// A key with a plural is written once for each form: the code asks for the key without it.
const asked = (key) => english.has(key) || english.has(`${key}_one`) || english.has(`${key}_other`);
const COMPONENTS = readdirSync(new URL("src/components/auditors/", SITE)).filter((name) => name.endsWith(".tsx")).map((name) => `src/components/auditors/${name}`);
const FILES = ["src/pages/AuditorsPage.tsx", "src/pages/AuditPage.tsx", ...COMPONENTS];

test("the texts of the Auditors and of the Audit with auditors speak both languages, with the same keys and placeholders", () => {
  assert.deepEqual([...italian.keys()].sort(), [...english.keys()].sort());
  for (const [key, value] of english) {
    assert.equal(typeof value, "string", key);
    assert.ok(value.trim(), `${key} is not empty`);
    assert.ok(italian.get(key).trim(), `${key} is not empty in Italian`);
    assert.deepEqual(placeholders(italian.get(key)), placeholders(value), `${key}: placeholders`);
  }
});

test("the Italian is written in Italian, not copied from English", () => {
  // A word that is the same in both languages («Audit», «Saga», «Auditor», the name of the app) or a format without words is not a copy.
  const same = new Set([
    "auditors.preview.modes.standalone", "auditors.summary.standalone", "auditors.scopes.saga", "auditors.audit.filters.auditor", "auditors.audit.filters.versionValue",
    "auditors.audit.finding.auditor", "auditors.audit.finding.by.system",
  ]);
  assert.deepEqual([...english].filter(([key, value]) => italian.get(key) === value && !same.has(key)).map(([key]) => key), []);
});

test("the texts travel with the pages and the components that show them, not with the shell", () => {
  for (const tree of [en, it]) assert.equal("auditors" in tree, false);
  assert.match(source("src/i18n/auditors.ts"), /registerTranslations\(auditorsEn, auditorsIt\)/);
  for (const file of FILES) {
    if (/"auditors\./.test(source(file))) assert.match(source(file), /import "@\/i18n\/auditors";/, file);
  }
  assert.match(source("src/pages/AuditorsPage.tsx"), /import "@\/i18n\/auditors";/);
  assert.match(source("src/pages/AuditPage.tsx"), /import "@\/i18n\/auditors";/);
});

test("every auditors key the code asks for exists, with the plural forms it needs", () => {
  for (const file of FILES) {
    for (const match of source(file).matchAll(/"(auditors\.[A-Za-z_.-]+)"/g)) assert.ok(asked(match[1]), `${file}: ${match[1]}`);
  }
  // Keys composed from a value of the engine: an origin, a scope, a content type, what a finding must carry, the access to the secrets, a mode, why an
  // auditor is left out of a run, the status, the kind and the staleness of a finding.
  for (const origin of ["builtin", "changed", "custom", "evaluation-style"]) assert.ok(english.has(`auditors.origin.${origin}`), origin);
  for (const scope of ["saga", "book", "chapter", "scene", "paragraph"]) assert.ok(english.has(`auditors.scopes.${scope}`), scope);
  for (const type of ["synopsis", "design", "prose", "research", "script"]) assert.ok(english.has(`auditors.contentTypes.${type}`), type);
  for (const evidence of ["quote", "reference", "general"]) assert.ok(english.has(`auditors.evidence.${evidence}`), evidence);
  for (const access of ["threshold", "author"]) assert.ok(english.has(`auditors.secrets.${access}`), access);
  for (const mode of ["verify", "verify_and_propose"]) assert.ok(english.has(`auditors.modes.${mode}`), mode);
  for (const mode of ["standalone", "loop"]) assert.ok(english.has(`auditors.preview.modes.${mode}`), mode);
  for (const reason of ["disabled", "invalid", "not_applicable", "not_in_mode", "budget", "unknown"]) assert.ok(english.has(`auditors.preview.reasons.${reason}`), reason);
  // An auditor never covers a Guardian (B37): the engine gives no such reason, and no words are left for it.
  assert.equal(english.has("auditors.preview.reasons.covered"), false);
  for (const status of ["open", "accepted", "dismissed", "false_positive", "intentional", "deferred", "in_resolution", "proposed_fix", "fixed_pending_verification", "verified", "stale", "reopened", "resolved", "needs-review"]) {
    assert.ok(english.has(`auditors.audit.status.${status}`), status);
  }
  for (const kind of ["deterministic", "semantic", "style", "creative_suggestion"]) assert.ok(english.has(`auditors.audit.kinds.${kind}`), kind);
  for (const reason of ["passage_removed", "text_changed", "auditor_changed", "contract_changed", "passage_edited"]) assert.ok(english.has(`auditors.audit.staleReasons.${reason}`), reason);
  for (const actor of ["author", "director", "auditor", "agent", "system"]) assert.ok(english.has(`auditors.audit.finding.by.${actor}`), actor);
  for (const status of ["dismissed", "false_positive", "intentional", "deferred", "reopened"]) assert.ok(english.has(`auditors.audit.reason.titles.${status}`), status);
  for (const action of ["accept", "dismiss", "falsePositive", "intentional", "defer", "markFixed", "reopen", "verify"]) assert.ok(english.has(`auditors.audit.actions.${action}`), action);
  for (const kind of ["conflict", "working-copy"]) assert.ok(english.has(`auditors.audit.runErrors.${kind}`), kind);
  for (const key of ["nameRequired", "scopesRequired", "contentTypesRequired", "maxFindings", "weight", "order"]) assert.ok(english.has(`auditors.errors.${key}`), key);
});
