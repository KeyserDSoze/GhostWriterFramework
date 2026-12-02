import type { ResearchIntent, ResearchRoutableIntent } from "./types.js";

const NEWS_HINTS = ["today", "news", "recent", "latest", "breaking", "this week", "this year", "oggi", "attual", "cronaca", "ultim", "recenti", "notizi", "trend"];
const ENCYCLOPEDIA_HINTS = ["who is", "who was", "what is", "what was", "when was", "history", "histor", "biography", "definition", "where is", "wik", "date", "city of", "era", "empire", "impero", "babilonia", "enciclop", "storia", "storic", "biografia", "definiz", "luogo", "chi era", "chi è", "cos'è", "quando"];

/** The intents a research asks: those chosen, or — `auto`, or none — those the words of the question suggest (`resolveAutoResearchIntents`). */
export function resolveResearchIntents(query: string, selected: readonly ResearchIntent[] | undefined): ResearchRoutableIntent[] {
  const unique = [...new Set(selected ?? [])];
  if (unique.length === 0 || unique.includes("auto")) return resolveAutoResearchIntents(query);
  return unique.filter((intent): intent is ResearchRoutableIntent => intent !== "auto");
}

/**
 * The intents of a question by its words: news only when it asks for what is recent (GDELT holds about the last three months: a question about the
 * past has nothing to find there, and its limit of one request every five seconds is not spent for nothing); the encyclopedia and the web otherwise.
 */
export function resolveAutoResearchIntents(query: string): ResearchRoutableIntent[] {
  const lowered = query.toLowerCase();
  const isNews = NEWS_HINTS.some((hint) => lowered.includes(hint));
  const isEncyclopedia = ENCYCLOPEDIA_HINTS.some((hint) => lowered.includes(hint));
  if (isNews && isEncyclopedia) return ["news", "encyclopedia", "internet"];
  if (isNews) return ["news", "internet"];
  return ["encyclopedia", "internet"];
}
