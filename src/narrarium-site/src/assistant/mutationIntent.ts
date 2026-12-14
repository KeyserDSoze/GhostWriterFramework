import { ENVIRONMENT_MUTATION_VERBS } from "./environment/verbs.ts";

export type MutationIntent = "positive" | "negated" | "read-only" | "ambiguous";

const MUTATION_VERBS: Record<string, RegExp> = {
  "switch-branch": /\b(switch|checkout|change|create|use|go to|cambia|cambiare|crea|creami|creane|creare|usa|usare|vai sul)\b/i,
  "import-attachments": /\b(import|attach|use|add|save|importa|importare|allega|allegare|usa|usare|aggiungi|aggiungimi|aggiungine|aggiungere|salva|salvare)\b/i,
  "create-chapter": /\b(create|add|write|draft|crea|creami|creane|creare|aggiungi|aggiungimi|aggiungine|aggiungere|scrivi|scrivimi|scrivere|genera|generare)\b/i,
  "create-paragraph": /\b(create|add|write|draft|crea|creami|creane|creare|aggiungi|aggiungimi|aggiungine|aggiungere|scrivi|scrivimi|scrivere|genera|generare)\b/i,
  "create-entity": /\b(create|add|define|crea|creami|creane|creare|aggiungi|aggiungimi|aggiungine|aggiungere|definisci|definire)\b/i,
  "create-script": /\b(create|add|write|draft|crea|creami|creane|creare|aggiungi|aggiungimi|aggiungine|aggiungere|scrivi|scrivimi|scrivere|genera|generare)\b/i,
  "create-draft": /\b(create|add|write|generate|crea|creami|creane|creare|aggiungi|aggiungimi|aggiungine|aggiungere|scrivi|scrivimi|scrivere|genera|generare)\b/i,
  "update-plot": /\b(update|refresh|write|save|sync|revise|aggiorna|aggiornare|scrivi|scrivimi|scrivere|salva|salvare|sincronizza|sincronizzare|rivedi|rivedere)\b/i,
  "write-resume": /\b(write|create|refresh|update|save|scrivi|scrivimi|scrivere|crea|creami|creane|creare|aggiorna|aggiornare|salva|salvare)\b/i,
  "write-evaluation": /\b(write|create|refresh|update|save|evaluate|review|scrivi|scrivimi|scrivere|crea|creami|creane|creare|aggiorna|aggiornare|salva|salvare|valuta|valutare|recensisci|recensire)\b/i,
  "evaluate-chapter-paragraphs": /\b(evaluate|review|run|write|valuta|valutare|recensisci|recensire|esegui|eseguire|scrivi|scrivimi|scrivere)\b/i,
  "create-note": /\b(create|add|write|save|take|append|crea|creami|creane|creare|aggiungi|aggiungimi|aggiungine|aggiungere|scrivi|scrivimi|scrivere|salva|salvare|annota|annotare)\b/i,
  "rewrite-current-paragraph": /\b(rewrite|revise|fix|improve|edit|riscrivi|riscrivere|rivedi|rivedere|correggi|correggere|migliora|migliorare|modifica|modificare)\b/i,
  "multi-file-edit": /\b(edit|update|change|rewrite|apply|modify|modifica|modificare|aggiorna|aggiornare|cambia|cambiare|riscrivi|riscrivere|applica|applicare)\b/i,
  "edit-outline": /\b(add|insert|move|delete|remove|change|update|edit|rewrite|rename|set|put|write|create|fill|swap|aggiungi|aggiungimi|aggiungine|aggiungere|inserisci|inserire|sposta|spostare|elimina|eliminare|cancella|cancellare|rimuovi|rimuovere|togli|togliere|cambia|cambiare|modifica|modificare|aggiorna|aggiornare|riscrivi|riscrivere|rinomina|rinominare|imposta|impostare|metti|mettere|scrivi|scrivimi|scrivere|crea|creami|creane|creare|riempi|riempire|scambia|scambiare)\b/i,
  "deep-research": /\b(run|start|conduct|perform|do|save|esegui|eseguire|avvia|avviare|fai|fare|conduci|condurre|salva|salvare)\b/i,
  "create-from-research": /\b(create|add|generate|crea|creami|creane|creare|aggiungi|aggiungimi|aggiungine|aggiungere|genera|generare)\b/i,
  "create-simulated-reader": /\b(create|add|define|crea|creami|creane|creare|aggiungi|aggiungimi|aggiungine|aggiungere|definisci|definire)\b/i,
  "edit-page": /\b(create|add|make|remove|delete|turn|enable|disable|change|edit|set|keep|tune|crea|creami|creare|aggiungi|aggiungimi|aggiungine|aggiungere|togli|togliere|leva|levare|rimuovi|rimuovere|elimina|eliminare|cancella|cancellare|spegni|spegnere|accendi|accendere|attiva|attivare|disattiva|disattivare|modifica|modificare|cambia|cambiare|rendi|rendere|imposta|impostare|metti|mettere|tieni|tenere)\b/i,
  "toggle-simulated-reader": /\b(enable|disable|activate|deactivate|toggle|abilita|abilitare|disabilita|disabilitare|attiva|attivare|disattiva|disattivare|riattiva|riattivare)\b/i,
  "evaluate-with-readers": /\b(evaluate|review|run|valuta|valutare|recensisci|recensire|esegui|eseguire|fai valutare|fare valutare)\b/i,
  "summarize-reader-evaluations": /\b(summarize|compare|write|save|sintetizza|sintetizzare|riassumi|riassumere|confronta|confrontare|scrivi|scrivimi|scrivere|salva|salvare)\b/i,
  "run-audit": /\b(run|start|execute|perform|audit|esegui|eseguire|avvia|avviare|fai|fare|controlla|controllare)\b/i,
  "update-audit": /\b(update|rerun|repeat|refresh|aggiorna|aggiornare|ripeti|ripetere|rifai|rifare)\b/i,
  "set-audit-finding-status": /\b(mark|set|change|resolve|ignore|segna|segnare|imposta|impostare|cambia|cambiare|risolvi|risolvere|ignora|ignorare|contrassegna|contrassegnare)\b/i,
  "create-pull-request": /\b(create|make|submit|crea|creami|creane|creare|apri|aprire|invia|inviare)\b/i,
  "delete-current-note": /\b(delete|remove|erase|elimina|eliminare|cancella|cancellare|rimuovi|rimuovere)\b/i,
  "delete-current-paragraph": /\b(delete|remove|erase|elimina|eliminare|cancella|cancellare|rimuovi|rimuovere)\b/i,
  "delete-current-entity": /\b(delete|remove|erase|elimina|eliminare|cancella|cancellare|rimuovi|rimuovere)\b/i,
  "delete-reader-evaluation": /\b(delete|remove|erase|elimina|eliminare|cancella|cancellare|rimuovi|rimuovere)\b/i,
  "delete-audit": /\b(delete|remove|erase|elimina|eliminare|cancella|cancellare|rimuovi|rimuovere)\b/i,
  // The changes of the three environments (consolidate, reopen, instructions, runs, proposals…): each proposes, and nothing happens before the author confirms.
  ...ENVIRONMENT_MUTATION_VERBS,
};

const LETTER = "(?<![\\p{L}\\p{N}_])";
const END = "(?![\\p{L}\\p{N}_])";
/** Whole words or phrases, in either language: `\\b` is blind to accents (`è`, `però`), so these rules look at letters instead. */
const words = (alternatives: string): RegExp => new RegExp(`${LETTER}(?:${alternatives})${END}`, "iu");

const NEGATION = words("no|not|never|don't|dont|do not|without|avoid|stop|except|excluding|non|mai|senza|evita|evitare|smetti|smettere|ferma|fermati|basta|tranne|eccetto|escludendo|non voglio");
const EXCLUSION = words("except|excluding|tranne|eccetto|escludendo");
const MUTATION_OBJECTS: Record<string, RegExp> = {
  "create-chapter": /\b(chapter|capitolo)\b/i, "create-paragraph": /\b(paragraph|scene|paragrafo|scena)\b/i,
  "create-entity": /\b(character|location|faction|item|secret|event|personaggio|luogo|fazione|oggetto|segreto|evento)\b/i,
  "update-plot": /\bplot|trama\b/i, "rewrite-current-paragraph": /\b(paragraph|scene|paragrafo|scena)\b/i,
  "create-note": /\b(note|memo|appunto)\b/i, "delete-current-note": /\b(note|memo|appunto|nota)\b/i,
  "delete-current-paragraph": /\b(paragraph|scene|paragrafo|scena)\b/i,
};
/** What a tool is about, for a request that refuses it without naming its verb: «don't touch the plot», "non voglio un nuovo capitolo». */
const TOOL_NOUNS: Record<string, RegExp> = {
  ...MUTATION_OBJECTS,
  "write-resume": words("resume|riassunt[oi]"), "write-evaluation": words("evaluations?|valutazion[ei]"), "create-script": words("scripts?"),
  "create-draft": words("drafts?|bozz[ae]"),
};
/** A refusal that has no verb of the tool to stand beside: «don't want», «non toccare», «ferma», «stop». */
const REFUSAL_LEAD = words("(?:do\\s+not|don't|dont|never|non|mai)\\s+(?:want|wish|need|touch|change|modify|do|make|voglio|vorrei|serve|bisogno|toccare|tocca|modificare|cambiare|fare|fai)|stop|ferma|fermati|smetti|basta|evita|avoid");
const READ_ONLY = words("what|which|who|where|when|how|tell me|explain|describe|show|list|read|get|contents?|qual[ei]?|chi|dove|quando|come|dimmi|parlami|spiega|descrivi|mostra|elenca|leggi|cosa contiene|cos'è|cos e|vorrei sapere");
const DIRECT_REQUEST = words("can you|could you|would you|will you|please|puoi|potresti|vorresti|per favore|ti prego");
const DELIBERATIVE = words("should i|should we|do i|do we|can i|can we|may i|must i|shall i|is it possible|is it worth|would it make sense|does it make sense|makes sense|could i|could we|what if|dovrei|dovremmo|devo|dobbiamo|posso|possiamo|potrei|potremmo|e possibile|è possibile|vale la pena|ha senso|avrebbe senso|cosa succede se");
const CLAUSE_BOUNDARY = new RegExp(`[.!?;]\\s*|${LETTER}(?:but|however|instead|ma|però|invece)${END}`, "iu");
const LEADING_NEGATION = /^\s*(?:do\s+not|don't|dont|never|non|mai)(?![\p{L}\p{N}_])/iu;

/**
 * The inflections of the verbs a request may use, for the refusals and the questions only (never to ask for a change): «updating», «creating» (gerunds, after
 * «without», «avoid», «stop»). The Italian infinitives are already in the lists; «aggiorniamo», «creiamo» (let's) are a request, as «let's update» is.
 */
function inflected(verbs: RegExp): { loose: RegExp; strict: RegExp } {
  const alternatives = /^\\b\((.*)\)\\b$/.exec(verbs.source)?.[1]?.split("|") ?? [];
  const forms = new Set<string>();
  const hortative = new Set<string>();
  for (const alternative of alternatives) {
    const [first, ...rest] = alternative.split(" ");
    if (!first || !/^[a-z]+$/i.test(first)) continue;
    const tail = rest.length ? ` ${rest.join(" ")}` : "";
    const word = first.toLowerCase();
    if (/(?:are|ere|ire)$/.test(word)) continue;
    if (/[aei]$/.test(word) && word.length > 3) {
      const stem = word.slice(0, -1);
      hortative.add(`${stem}${stem.endsWith("i") ? "amo" : "iamo"}${tail}`);
    }
    const stem = word.endsWith("e") ? word.slice(0, -1) : word;
    forms.add(`${stem}ing${tail}`);
    if (/[^aeiou][aeiou][bdgmnprt]$/.test(word)) forms.add(`${word}${word.slice(-1)}ing${tail}`);
  }
  const strictSource = [...alternatives, ...hortative].join("|");
  return { strict: words(strictSource), loose: words([...alternatives, ...hortative, ...forms].join("|")) };
}
const INFLECTED = new Map<string, { loose: RegExp; strict: RegExp }>();
function verbsOf(toolId: string): { loose: RegExp; strict: RegExp } | null {
  const verbs = MUTATION_VERBS[toolId];
  if (!verbs) return null;
  let found = INFLECTED.get(toolId);
  if (!found) { found = inflected(verbs); INFLECTED.set(toolId, found); }
  return found;
}

export function mutatingToolIds(): string[] {
  return Object.keys(MUTATION_VERBS);
}

/** Whether the request names the verb of a tool in any of its forms (a gerund, an infinitive, «let's»): to tell which tool a request is about, never whether it asks for it. */
export function mentionsMutationVerb(prompt: string, toolId: string): boolean {
  return Boolean(verbsOf(toolId)?.loose.test(prompt.replace(/[’‘]/g, "'")));
}

export function classifyMutationIntent(prompt: string, toolId: string): MutationIntent {
  const verbs = verbsOf(toolId);
  if (!verbs) return "ambiguous";

  const normalizedPrompt = prompt.replace(/[’‘]/g, "'");
  const isQuestion = /\?\s*$/.test(normalizedPrompt.trim());
  if (!CLAUSE_BOUNDARY.test(normalizedPrompt) && LEADING_NEGATION.test(normalizedPrompt) && verbs.strict.test(normalizedPrompt)) return "negated";

  let foundNegatedMutation = false;
  let foundPositiveMutation = false;
  let foundReadOnlyMutation = false;
  for (const clause of normalizedPrompt.split(CLAUSE_BOUNDARY)) {
    const strictMatch = verbs.strict.exec(clause);
    const verbMatch = strictMatch ?? verbs.loose.exec(clause);
    const noun = TOOL_NOUNS[toolId];
    if (!verbMatch) {
      // «Don't touch the plot», «non voglio un nuovo capitolo»: a refusal about the thing the tool changes, with none of its verbs.
      if (REFUSAL_LEAD.test(clause) && noun?.test(clause)) foundNegatedMutation = true;
      continue;
    }
    const beforeVerb = clause.slice(0, verbMatch.index);
    const afterVerb = clause.slice(verbMatch.index + verbMatch[0].length);
    const object = MUTATION_OBJECTS[toolId];
    const excludedObject = EXCLUSION.test(afterVerb) && (!object || object.test(afterVerb.slice(afterVerb.search(EXCLUSION))));
    const leadingNegation = LEADING_NEGATION.test(clause);
    if (leadingNegation || NEGATION.test(beforeVerb) || excludedObject) foundNegatedMutation = true;
    else if (READ_ONLY.test(beforeVerb)) foundReadOnlyMutation = true;
    else if (!strictMatch) continue;
    else if (DIRECT_REQUEST.test(beforeVerb) || verbMatch.index === 0) foundPositiveMutation = true;
    else if (DELIBERATIVE.test(beforeVerb) || (isQuestion && READ_ONLY.test(normalizedPrompt))) foundReadOnlyMutation = true;
    else foundPositiveMutation = true;
  }

  if (foundNegatedMutation) return "negated";
  if (foundPositiveMutation) return "positive";
  if (foundReadOnlyMutation || READ_ONLY.test(normalizedPrompt) || isQuestion) return "read-only";
  return "ambiguous";
}
