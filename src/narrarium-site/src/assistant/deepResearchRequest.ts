import type { ResearcherProfile } from "narrarium-engine";

export type DeepResearchDepth = "low" | "medium" | "high";
export type DeepResearchIntent = "auto" | "news" | "encyclopedia" | "internet";
/** The modes a request in words can ask (the research's default, `deep`, is the researcher's own when none is asked). */
export type DeepResearchMode = "ai-only" | "internal";

const AI_ONLY = /\b(without (?:the )?(?:web|internet)|no web|ai[- ]only|offline research|senza (?:il )?(?:web|internet)|solo (?:ai|ia|intelligenza artificiale))\b/gi;
const INTERNAL = /\b(internal research|in the book(?:'s material)? only|only (?:in|from) the book|from the canon only|ricerca interna|solo (?:nel|dal) libro|solo (?:nel|dal) canone|nel materiale del libro)\b/gi;

/**
 * What a Copilot prompt asks of a research: its question, its depth, its intents, and its mode when the author says it — `ai-only` («without the web»,
 * «AI only», «senza web», «solo AI»: the research then never searches nor fetches anything), `internal` («only in the book», «ricerca interna»: the book's
 * own material, never the web).
 */
export function resolveDeepResearchRequest(prompt: string): { query: string; depth: DeepResearchDepth; intents: DeepResearchIntent[]; mode?: DeepResearchMode } | null {
  const depth: DeepResearchDepth = /\b(deep research|high depth|ricerca approfondita|profondit[aà] alta)\b/i.test(prompt) ? "high" : /\b(quick research|brief research|low depth|ricerca rapida|ricerca breve|profondit[aà] bassa)\b/i.test(prompt) ? "low" : "medium";
  const aiOnly = new RegExp(AI_ONLY.source, "i").test(prompt);
  const internal = !aiOnly && new RegExp(INTERNAL.source, "i").test(prompt);
  const intents: DeepResearchIntent[] = [];
  const stripped = prompt.replace(AI_ONLY, " ").replace(INTERNAL, " ");
  if (/\b(news|notizie|attualit[aà])\b/i.test(stripped)) intents.push("news");
  if (/\b(wikipedia|encyclopedia|enciclopedia)\b/i.test(stripped)) intents.push("encyclopedia");
  if (/\b(internet|web)\b/i.test(stripped)) intents.push("internet");
  const query = stripped.replace(/\b(run|start|conduct|perform|do|save|esegui|avvia|fai|conduci|una|un)\b/gi, " ").replace(/\b(deep research|quick research|brief research|ricerca approfondita|ricerca rapida|ricerca breve|research|ricerca)\b/gi, " ").replace(/\b(?:at|with)\s+(?:high|low|medium)\s+depth\b|\bprofondit[aà]\s+(?:alta|bassa|media)\b/gi, " ").replace(/\b(on|about|for|su|riguardo|circa|using|con)\b/gi, " ").replace(/\b(news|notizie|wikipedia|encyclopedia|enciclopedia|internet|web)\b/gi, " ").replace(/\s+/g, " ").replace(/^[\s:,-]+|[\s:,-]+$/g, "").trim();
  return query ? { query, depth, intents: intents.length ? [...new Set(intents)] : ["auto"], ...(aiOnly ? { mode: "ai-only" as const } : internal ? { mode: "internal" as const } : {}) } : null;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The researcher a prompt names — by its id (`researcher:historian`, `researcher:custom:…`), or by its name or slug right after «researcher» /
 * «ricercatore» («with the researcher Historian», «con il ricercatore "Storico"») or before it («the Historian researcher») — among the book's
 * researchers, and the prompt without the mention (what is left is the question). `null` when it names none.
 */
export function researcherInPrompt<T extends Pick<ResearcherProfile, "id" | "slug" | "name">>(prompt: string, researchers: readonly T[]): { researcher: T; prompt: string } | null {
  const byId = /\bresearcher:(?:custom:)?[a-z0-9][a-z0-9-]*\b/i.exec(prompt);
  if (byId) {
    const researcher = researchers.find((entry) => entry.id.toLowerCase() === byId[0].toLowerCase());
    if (researcher) return { researcher, prompt: `${prompt.slice(0, byId.index)} ${prompt.slice(byId.index + byId[0].length)}`.replace(/\s+/g, " ").trim() };
  }
  const word = "(?:researcher|ricercat(?:ore|rice))";
  const lead = "(?:(?:with|using|via|by|ask|con|tramite|usando|chiedi(?:\\s+al)?)\\s+)?(?:(?:the|il|lo|la|al)\\s+)?";
  // The longest names first: «Scientific researcher» before a name it contains.
  const candidates = researchers.flatMap((researcher) => [researcher.name, researcher.slug].filter((name) => name.trim().length >= 3).map((name) => ({ researcher, name: name.trim() }))).sort((left, right) => right.name.length - left.name.length);
  for (const { researcher, name } of candidates) {
    const quoted = `[«"“]?${escape(name)}[»"”]?`;
    const match = new RegExp(`${lead}${word}\\s+${quoted}(?![\\p{L}\\p{N}])|${lead}${quoted}\\s+${word}\\b`, "iu").exec(prompt) ?? (new RegExp(`${word}`, "i").test(name) ? new RegExp(`${lead}${quoted}(?![\\p{L}\\p{N}])`, "iu").exec(prompt) : null);
    if (match) return { researcher, prompt: `${prompt.slice(0, match.index)} ${prompt.slice(match.index + match[0].length)}`.replace(/\s+/g, " ").trim() };
  }
  return null;
}
