const NAVIGATION_VERBS = /\b(apri|apre|aprimi|vai|va'|vammi|portami|mostra|mostrami|naviga|open|go to|goto|show me|show|navigate|take me|jump to)\b/i;

/** A request longer than this is a brief or a story, not an order to go somewhere: it is never read as a navigation. */
const NAVIGATION_MAX_WORDS = 24;

/**
 * Whether a request asks HOW to do something in the app («come faccio a creare una saga?», «how do I create a book?», «dove cambio il modello?»): a sentence of it opens with a
 * how-to phrase in the first person («come posso…», «how do I…») and ends with a question mark: a question about the story («where is Mara?», «how would she react?») is not one. Such a question is for the guides (the `help-how-to` tool) or the model, never for a tool that does the thing it names:
 * the keywords of that tool (open, research, create…) are in the sentence only because the author names what they want to learn.
 */
const HOW_TO_OPENER = /^(?:(?:ok|okay|ma|e|allora|quindi|scusa|scusami|senti|ciao|hey|ehi|dimmi|please|so|and|but|well|hi|hello)[\s,]+)*(?:come (?:faccio|posso|possiamo|devo|dobbiamo|dovrei|creo|cambio|imposto|configuro|aggiungo|collego|esporto|salvo|attivo|disattivo|uso|si (?:fa|può|crea|cambia|imposta|configura|aggiorna|salva|esporta|collega|aggiunge|apre|usa|attiva|disattiva))|dove (?:faccio|posso|possiamo|devo|dobbiamo|cambio|imposto|configuro)|in che modo (?:posso|possiamo|devo|dobbiamo)|how (?:do|can|could|should) (?:i|we)\b|how to\b|where (?:do|can|could|should) (?:i|we)\b|what(?:'s| is) the (?:best |easiest )?way to\b)/iu;

/** The sentences of a request that ask how to do something: what the guides are searched for when the request is long and tells a story before it asks. */
export function howToSentences(prompt: string): string[] {
  const text = prompt.replace(/[’‘]/g, "'").trim();
  if (!text.includes("?")) return [];
  return text.split(/(?<=[.!?\n])\s+/).map((sentence) => sentence.trim()).filter((sentence) => sentence.endsWith("?") && HOW_TO_OPENER.test(sentence));
}

export function isHowToQuestion(prompt: string): boolean {
  return howToSentences(prompt).length > 0;
}

/**
 * A request that orders the app to go somewhere: a navigation verb, in a request that is short, is not a question of how to do something. Whether it names a place is
 * decided by the resolver of destinations (`resolveNavigateAction`); this only keeps a brief, or a question, from being taken for an order.
 */
export function isExplicitNavigationPrompt(prompt: string): boolean {
  if (!NAVIGATION_VERBS.test(prompt) || isHowToQuestion(prompt)) return false;
  return prompt.trim().split(/\s+/).length <= NAVIGATION_MAX_WORDS;
}

export function isReaderEvaluationsNavigationPrompt(prompt: string): boolean {
  if (!isExplicitNavigationPrompt(prompt)) return false;
  return /\b(reader evaluations?|reader reviews?|evaluations? (?:from|by) readers?|valutazioni (?:dei |del )?lettori|valutazioni (?:del )?lettore)\b/i.test(prompt);
}

/** Match a tool keyword as a complete token or phrase, never as a substring. */
export function matchesToolKeyword(prompt: string, keyword: string): boolean {
  const normalized = keyword.trim().toLocaleLowerCase();
  if (!normalized) return false;
  const escaped = normalized.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^\\p{L}\\p{N}_])${escaped}(?:$|[^\\p{L}\\p{N}_])`, "iu").test(prompt);
}
