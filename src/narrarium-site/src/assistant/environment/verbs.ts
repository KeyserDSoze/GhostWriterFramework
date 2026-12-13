import type { EnvironmentWriteToolId } from "./ids.ts";

/**
 * The verbs that make a request one of these changes, for the keyword rules of a model that cannot call tools (`classifyMutationIntent`): every tool that
 * writes has its own, so that «what would consolidating chapter 3 change?» is a question and «consolidate chapter 3» a request. The Italian infinitives
 * are there for the negations («non usare la proposta»), which use them.
 */
export const ENVIRONMENT_MUTATION_VERBS: Readonly<Record<EnvironmentWriteToolId, RegExp>> = {
  "consolidate-units": /\b(consolidate|approve|consolida|consolidare|consolidali|approva|approvare)\b/i,
  "reopen-units": /\b(reopen|unconsolidate|riapri|riaprire|riaprili|sconsolida|sconsolidare)\b/i,
  "set-instruction": /\b(add|set|save|keep|edit|change|disable|enable|aggiungi|aggiungere|imposta|impostare|salva|salvare|tieni|tenere|modifica|modificare|cambia|cambiare|disattiva|disattivare|attiva|attivare|riattiva|riattivare)\b/i,
  "decide-proposal": /\b(keep|use|adopt|mantieni|mantenere|tieni|tenere|usa|usare|adotta|adottare)\b/i,
  "start-editorial-run": /\b(start|run|launch|avvia|avviare|lancia|lanciare|esegui|eseguire)\b/i,
  "generate-script-proposal": /\b(generate|write|create|propose|genera|generare|scrivi|scrivere|crea|creare|proponi|proporre)\b/i,
  "generate-prose-proposal": /\b(generate|write|create|turn|genera|generare|scrivi|scrivere|crea|creare|trasforma|trasformare)\b/i,
  "regenerate-with-prompt": /\b(regenerate|redo|rewrite|rigenera|rigenerare|rifai|rifare|riscrivi|riscrivere)\b/i,
  "merge-versions": /\b(merge|combine|blend|fondi|fondere|unisci|unire|combina|combinare)\b/i,
  "ask-readers": /\b(ask|have|let|chiedi|chiedere|fai|fare|lascia|lasciare)\b/i,
  "ask-director": /\b(ask|have|let|chiedi|chiedere|fai|fare|lascia|lasciare)\b/i,
  "control-run": /\b(cancel|stop|abort|continue|carry on|resume|annulla|annullare|ferma|fermare|interrompi|continua|continuare|riprendi|riprendere)\b/i,
  "restore-design-version": /\b(restore|roll back|revert|ripristina|ripristinare|ripristini|ripristino|ritorna|torna)\b/i,
  "propose-memory-change": /\b(forget|promote|undo|dimentica|dimenticare|promuovi|promuovere|annulla|annullare)\b/i,
};
