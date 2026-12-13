const WORD = "(?<![\\p{L}])";
const END = "(?![\\p{L}])";

const ENGLISH = [
  "what can i do(?: with you| here)?",
  "what can you do(?: here| for me)?",
  "how can you help(?: me)?",
  "what are you for",
  "what tools do you have",
  "what features do you support",
  "how do you work",
];

const ITALIAN = [
  "cosa posso fare(?: con te| qui)?",
  "cosa puoi fare(?: qui| per me)?",
  "cosa sai fare",
  "come mi puoi aiutare",
  "come puoi aiutarmi",
  "che strumenti hai",
  "quali funzionalit(?:a|à) supporti",
  "a cosa servi",
  "come funzioni",
];

const english = new RegExp(`${WORD}(?:${ENGLISH.join("|")})${END}`, "iu");
const italian = new RegExp(`${WORD}(?:${ITALIAN.join("|")})${END}`, "iu");
const bare = /^\s*\/?(?:help|aiuto)\s*[?!.]*\s*$/iu;
const FULL_LIST = /(?<![\p{L}])(?:what tools do you have|che strumenti hai|quali funzionalit(?:a|à) supporti|what features do you support)(?![\p{L}])/iu;

/** Words at most (a longer request is about something, and the model answers it). */
const MAX_WORDS = 12;

const clean = (prompt: string): string => prompt.replace(/[’‘`´]/g, "'").trim();

/** «What can I do with you?» in English or Italian, however it is punctuated: answered from the scope, with no model. */
export function isScopeHelpQuestion(prompt: string): boolean {
  const text = clean(prompt);
  if (bare.test(text)) return true;
  if (text.split(/\s+/).filter(Boolean).length > MAX_WORDS) return false;
  return english.test(text) || italian.test(text);
}

/** The language of the help: the phrase's own when it is one of the two languages' phrases, else `fallback` (the app's). */
export function helpQuestionLanguage(prompt: string, fallback: "en" | "it"): "en" | "it" {
  const text = clean(prompt);
  if (italian.test(text) || /^\s*aiuto\s*[?!.]*\s*$/iu.test(text)) return "it";
  if (english.test(text) || /^\s*\/?help\s*[?!.]*\s*$/iu.test(text)) return "en";
  return fallback;
}

/** The author asked for the tools themselves («what tools do you have?»): the whole list of the catalogue follows the scope's answer. */
export function asksForAllTools(prompt: string): boolean {
  return FULL_LIST.test(clean(prompt));
}
