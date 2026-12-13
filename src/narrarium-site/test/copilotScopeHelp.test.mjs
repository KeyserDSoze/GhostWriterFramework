import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { asksForAllTools, helpQuestionLanguage, isScopeHelpQuestion } from "../src/assistant/scopes/helpQuestion.ts";
import { capabilitiesAnswer, scopeHelp, scopeInstruction } from "../src/assistant/scopes/describe.ts";
import { scopeById } from "../src/assistant/scopes/index.ts";
import { capabilityStatus } from "../src/assistant/scopes/enabled.ts";
import coreEn from "../src/i18n/locales/copilotScopes.core.en.ts";
import coreIt from "../src/i18n/locales/copilotScopes.core.it.ts";
import teamEn from "../src/i18n/locales/copilotScopes.team.en.ts";
import teamIt from "../src/i18n/locales/copilotScopes.team.it.ts";
import bookEn from "../src/i18n/locales/copilotScopes.book.en.ts";
import bookIt from "../src/i18n/locales/copilotScopes.book.it.ts";
import appEn from "../src/i18n/locales/copilotScopes.app.en.ts";
import appIt from "../src/i18n/locales/copilotScopes.app.it.ts";
import planningEn from "../src/i18n/locales/copilotScopes.planning.en.ts";
import planningIt from "../src/i18n/locales/copilotScopes.planning.it.ts";

const deep = (target, source) => {
  for (const [key, value] of Object.entries(source)) value && typeof value === "object" ? deep((target[key] ??= {}), value) : (target[key] = value);
  return target;
};
const translator = (...trees) => {
  const tree = trees.reduce(deep, {});
  return (key, vars = {}) => {
    const text = key.split(".").reduce((node, part) => node?.[part], tree);
    assert.equal(typeof text, "string", key);
    return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, name) => String(vars[name]));
  };
};
const en = translator({}, coreEn, teamEn, appEn, planningEn, bookEn);
const it = translator({}, coreIt, teamIt, appIt, planningIt, bookIt);
const everything = { hasBook: true, pageEditsEnabled: true, toolEnabled: () => true };

test("the help question is recognised in English and in Italian, with any punctuation", () => {
  for (const prompt of [
    "What can I do with you?", "what can i do here", "What can you do?", "what can you do here?!", "How can you help", "What are you for?", "help", "/help", "Help!",
    "cosa posso fare con te?", "Cosa posso fare qui", "cosa puoi fare", "Cosa puoi fare qui?", "cosa sai fare?", "come mi puoi aiutare?", "che strumenti hai?", "a cosa servi", "aiuto", "come funzioni?",
  ]) assert.equal(isScopeHelpQuestion(prompt), true, prompt);
});

test("the phrases of the old capability question still match", () => {
  for (const prompt of ["cosa puoi fare", "che strumenti hai", "come mi puoi aiutare", "quali funzionalita supporti", "quali funzionalità supporti", "what can you do", "what tools do you have", "how can you help"]) {
    assert.equal(isScopeHelpQuestion(prompt), true, prompt);
  }
});

test("a request that names an action, or is long, is not a help question", () => {
  for (const prompt of ["can you create a squad with three readers?", "create a new reader", "help me rewrite the second paragraph of chapter three so that it flows into the scene with the harbour and the storm", "what can you tell me about Mira?", "crea un lettore", "cosa succede nel capitolo 3?"]) {
    assert.equal(isScopeHelpQuestion(prompt), false, prompt);
  }
});

test("the language of the answer follows the phrase, else the app's", () => {
  assert.equal(helpQuestionLanguage("cosa puoi fare", "en"), "it");
  assert.equal(helpQuestionLanguage("what can you do", "it"), "en");
  assert.equal(helpQuestionLanguage("help", "it"), "en");
  assert.equal(helpQuestionLanguage("aiuto", "en"), "it");
  assert.equal(asksForAllTools("what tools do you have?"), true);
  assert.equal(asksForAllTools("what can I do with you?"), false);
});

test("the answer on a page lists that page's capabilities, in the language asked, with what the author reviews", () => {
  const readers = capabilitiesAnswer(scopeById("readers"), en, everything, "EVERYWHERE");
  assert.match(readers, /^\*\*Copilot · Simulated readers\*\* — what I can do on this page/);
  assert.match(readers, /🔎 \*\*Reads\*\* — Tell who my readers are/);
  assert.match(readers, /✏️ \*\*Proposes\*\* — Create new readers.*you review and apply; nothing changes before/);
  assert.match(readers, /Try: «Which of my readers dislike slow openings\?»/);
  assert.match(readers, /EVERYWHERE$/);
  const italian = capabilitiesAnswer(scopeById("director"), it, everything);
  assert.match(italian, /^\*\*Copilot · Direttore\*\* — cosa posso fare in questa pagina/);
  assert.match(italian, /✏️ \*\*Propone\*\*/);
  const planning = capabilitiesAnswer(scopeById("planning-studio"), en, everything);
  assert.match(planning, /^\*\*Copilot · Brainstorm · Planning · Studio\*\*/);
  const settings = capabilitiesAnswer(scopeById("settings"), en, everything);
  // The one thing Settings proposes: the route of one task, with the price difference (a confirm card); it runs nothing.
  assert.match(settings, /✏️ \*\*Proposes\*\* — Change the model one AI task uses.*price difference/);
  assert.doesNotMatch(settings, /Runs/);
  assert.doesNotMatch(capabilitiesAnswer(scopeById("app"), en, everything), /Proposes|Runs/);
});

test("a capability that is off, or has no book, says why instead of being listed as on", () => {
  const off = { hasBook: true, pageEditsEnabled: false, toolEnabled: () => false };
  const answer = capabilitiesAnswer(scopeById("readers"), en, off);
  assert.match(answer, /~~Create new readers.*~~ _\(off in Settings → Tools for Copilot: Change This Page\)_/);
  assert.match(answer, /Reads/, "reading a page is not a switch");
  assert.doesNotMatch(answer, /Try: .*Create three/);
  const noBook = capabilitiesAnswer(scopeById("readers"), en, { ...everything, hasBook: false });
  assert.match(noBook, /needs an open book/);
  assert.equal(capabilityStatus(scopeById("app"), scopeById("app").capabilities[0], { ...everything, hasBook: false }).on, true, "an explanation needs nothing");
});

test("the help and the model's instruction are made without a model: the modules import no router or client", () => {
  for (const file of ["describe", "helpQuestion", "enabled", "index", "define"]) {
    const source = readFileSync(new URL(`../src/assistant/scopes/${file}.ts`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /@\/assistant\/router|@\/assistant\/llm|fetch\(|copilotAi/, file);
  }
  const help = scopeHelp(scopeById("paragraph"), en, everything);
  assert.ok(help.capabilities.length >= 1 && help.title === "Scene");
  const instruction = scopeInstruction(scopeById("director"), en);
  assert.match(instruction, /THE SCOPE\. The author is on the page «Director» \(Copilot\)/);
  assert.match(instruction, /propose_director_changes/);
});
