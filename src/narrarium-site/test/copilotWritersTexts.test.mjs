import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import writersEn from "../src/i18n/locales/copilotWriters.en.ts";
import writersIt from "../src/i18n/locales/copilotWriters.it.ts";
import eagerEn from "../src/i18n/locales/en.ts";
import shellEn from "../src/i18n/locales/shell.en.ts";
import localFirstEn from "../src/i18n/locales/localFirst.en.ts";

// What the Copilot's immediate writers say is in the author's language: a lazy bundle of its own (the app shell is at its size limit), complete in both languages,
// and every key the writers use exists.

const leaves = (tree, prefix = "") => Object.entries(tree).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));
const placeholders = (text) => [...String(text).matchAll(/\{\{\s*(\w+)/g)].map((match) => match[1]).sort();
// The same in both languages: a word that is one in both.
const SAME = new Set(["copilotWriters.gate.conflictTarget", "copilotWriters.auditReport.label"]);

test("the writers' texts have the same keys and placeholders in English and Italian, none empty, the Italian in Italian", () => {
  const italian = new Map(leaves(writersIt));
  assert.deepEqual([...italian.keys()].sort(), leaves(writersEn).map(([key]) => key).sort());
  for (const [key, value] of leaves(writersEn)) {
    assert.ok(String(value).trim(), key);
    assert.ok(String(italian.get(key)).trim(), `${key} (it)`);
    assert.deepEqual(placeholders(italian.get(key)), placeholders(value), `${key}: placeholders`);
    if (!SAME.has(key)) assert.notEqual(italian.get(key), value, `${key}: not translated`);
  }
});

test("the writers' texts never redefine a key of the always-loaded texts, and live under copilotWriters", () => {
  const ours = leaves(writersEn).map(([key]) => key);
  for (const locale of [eagerEn, shellEn, localFirstEn]) {
    const other = new Set(leaves(locale).map(([key]) => key));
    assert.deepEqual(ours.filter((key) => other.has(key)), []);
  }
  assert.deepEqual(ours.filter((key) => !key.startsWith("copilotWriters.")), []);
});

test("every key the writers ask for exists in both languages", () => {
  const keys = new Set(leaves(writersEn).map(([key]) => key.replace(/^copilotWriters\./, "")));
  const files = ["scriptMutationResult.ts"].map((file) => `../src/assistant/${file}`).concat(readdirSync(new URL("../src/assistant/writers/", import.meta.url)).filter((file) => file.endsWith(".ts")).map((file) => `../src/assistant/writers/${file}`));
  const missing = [];
  for (const file of files) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    for (const match of source.matchAll(/\bt\(\s*"([A-Za-z]+(?:\.[A-Za-z]+)+|noAi|noBook)"/g)) if (!keys.has(match[1])) missing.push(`${file}: ${match[1]}`);
    for (const match of source.matchAll(/\)\("([A-Za-z]+(?:\.[A-Za-z]+)*)"/g)) if (!keys.has(match[1]) && /writerText\(input\)/.test(source)) missing.push(`${file}: ${match[1]}`);
  }
  assert.deepEqual(missing, []);
});

test("no immediate writer keeps an English sentence of its own for the author", () => {
  // (audit.ts: only its set-finding-status writer was moved; the tools that run and open audits propose for review.) The writers of the catalogue that write at once: their success and refusal sentences come from the bundle, whatever the language.
  const sentences = /(?:makeAssistantMessage\("assistant",|mutationMessage\()\s*[`"](?:I (?:created|wrote|saved|updated|imported|could not)|Open |Tell me|Saved |Created |Updated |No (?:matching|saved)|At least two)/;
  for (const file of ["create.ts", "edit.ts", "evaluation.ts", "notes.ts", "readers.ts", "resume.ts", "immediate.ts"]) {
    const source = readFileSync(new URL(`../src/assistant/writers/${file}`, import.meta.url), "utf8");
    const offenders = source.split("\n").map((line, index) => ({ number: index + 1, line })).filter(({ line }) => sentences.test(line));
    // The writers that only read, or propose for review, keep their own words: only a line of a writer of IMMEDIATE_WRITER_IDS counts, and those were moved.
    assert.deepEqual(offenders.filter(({ line }) => !/(open reader|navigate|Opening)/.test(line)).map(({ number }) => `${file}:${number}`), [], file);
  }
});

test("no handler of the catalogue returns an English sentence of its own to the author: the navigation, the branches, the pull requests, the reads of the book and the search all speak from the bundle", () => {
  // A literal that starts a sentence in English: the message of a handler (`makeAssistantMessage`, `mutationMessage`) or the `text` of one. The text of a model (its prompt) is not the author's.
  const sentence = /(?:makeAssistantMessage\("assistant",|mutationMessage\(|\btext:)\s*[`"][A-Z][a-z]+ [a-z]/;
  const offenders = [];
  for (const file of readdirSync(new URL("../src/assistant/writers/", import.meta.url)).filter((name) => name.endsWith(".ts"))) {
    const source = readFileSync(new URL(`../src/assistant/writers/${file}`, import.meta.url), "utf8");
    source.split("\n").forEach((line, index) => { if (sentence.test(line) && !/\/\//.test(line.split(sentence)[0] ?? "")) offenders.push(`${file}:${index + 1}`); });
  }
  assert.deepEqual(offenders, []);
});

test("the words the navigation, the branches and the reads of the book say exist in Italian as in English, and the fallback of the navigation is not the English sentence", () => {
  for (const key of ["navigate.none", "navigate.opening", "navigate.reader", "navigate.noRead", "branch.missing", "branch.diff", "branch.prReview", "live.nothing", "info.noChapter", "info.secretHidden", "search.results", "auditReport.noModel", "feedback.found", "edit.noParagraph", "targets.chapterMissing", "noModelFor"]) {
    const english = key.split(".").reduce((node, part) => node?.[part], writersEn.copilotWriters);
    const italian = key.split(".").reduce((node, part) => node?.[part], writersIt.copilotWriters);
    assert.equal(typeof english, "string", key);
    assert.notEqual(italian, english, key);
  }
  assert.equal(writersEn.copilotWriters.navigate.none, "Tell me where to go, for example: open the reader, go to chapter 3, or open research.");
});
