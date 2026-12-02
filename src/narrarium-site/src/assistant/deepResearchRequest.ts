export type DeepResearchDepth = "low" | "medium" | "high";
export type DeepResearchIntent = "auto" | "news" | "encyclopedia" | "internet";

/**
 * What a Copilot prompt asks of a research: its question, its depth, its intents, and `ai-only` when the author says it must not use the web
 * («without the web», «AI only», «senza web», «solo AI»): the research then never searches nor fetches anything.
 */
export function resolveDeepResearchRequest(prompt: string): { query: string; depth: DeepResearchDepth; intents: DeepResearchIntent[]; mode?: "ai-only" } | null {
  const depth: DeepResearchDepth = /\b(deep research|high depth|ricerca approfondita|profondit[aà] alta)\b/i.test(prompt) ? "high" : /\b(quick research|brief research|low depth|ricerca rapida|ricerca breve|profondit[aà] bassa)\b/i.test(prompt) ? "low" : "medium";
  const aiOnly = /\b(without (?:the )?(?:web|internet)|no web|ai[- ]only|offline research|senza (?:il )?(?:web|internet)|solo (?:ai|ia|intelligenza artificiale))\b/i.test(prompt);
  const intents: DeepResearchIntent[] = [];
  const stripped = prompt.replace(/\b(without (?:the )?(?:web|internet)|no web|ai[- ]only|offline research|senza (?:il )?(?:web|internet)|solo (?:ai|ia|intelligenza artificiale))\b/gi, " ");
  if (/\b(news|notizie|attualit[aà])\b/i.test(stripped)) intents.push("news");
  if (/\b(wikipedia|encyclopedia|enciclopedia)\b/i.test(stripped)) intents.push("encyclopedia");
  if (/\b(internet|web)\b/i.test(stripped)) intents.push("internet");
  const query = stripped.replace(/\b(run|start|conduct|perform|do|save|esegui|avvia|fai|conduci|una|un)\b/gi, " ").replace(/\b(deep research|quick research|brief research|ricerca approfondita|ricerca rapida|ricerca breve|research|ricerca)\b/gi, " ").replace(/\b(?:at|with)\s+(?:high|low|medium)\s+depth\b|\bprofondit[aà]\s+(?:alta|bassa|media)\b/gi, " ").replace(/\b(on|about|for|su|riguardo|circa|using|con)\b/gi, " ").replace(/\b(news|notizie|wikipedia|encyclopedia|enciclopedia|internet|web)\b/gi, " ").replace(/\s+/g, " ").replace(/^[\s:,-]+|[\s:,-]+$/g, "").trim();
  return query ? { query, depth, intents: intents.length ? [...new Set(intents)] : ["auto"], ...(aiOnly ? { mode: "ai-only" as const } : {}) } : null;
}
