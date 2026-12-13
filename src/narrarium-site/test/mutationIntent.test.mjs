import assert from "node:assert/strict";
import test from "node:test";
import { classifyMutationIntent, mutatingToolIds } from "../src/assistant/mutationIntent.ts";

const cases = [
  ["switch-branch", "switch to branch draft", "cambia branch in draft", "which branch is active?", "do not switch branch"],
  ["import-attachments", "import the attachments", "importa gli allegati", "what is in the attachments?", "non importare gli allegati"],
  ["create-chapter", "create a chapter", "crea un capitolo", "what is this chapter?", "do not create a chapter"],
  ["create-paragraph", "add a paragraph", "aggiungi un paragrafo", "tell me about this paragraph", "non aggiungere un paragrafo"],
  ["create-entity", "create a character", "crea un personaggio", "parlami del personaggio Lyra", "non creare un personaggio"],
  ["create-script", "write a script", "scrivi uno script", "what does the script contain?", "non scrivere uno script"],
  ["create-draft", "generate a draft", "genera una bozza", "cosa contiene questa bozza?", "non generare una bozza"],
  ["update-plot", "update the plot", "aggiorna il plot", "qual e il plot?", "non aggiornare il plot, spiegamelo"],
  ["write-resume", "write the resume", "scrivi il riassunto", "show me the resume", "non scrivere il riassunto"],
  ["write-evaluation", "evaluate this chapter", "valuta questo capitolo", "what is this evaluation?", "non valutare questo capitolo"],
  ["evaluate-chapter-paragraphs", "evaluate every paragraph", "valuta tutti i paragrafi", "which paragraphs were evaluated?", "do not evaluate every paragraph"],
  ["create-note", "save a note", "salva un appunto", "read this note", "non salvare un appunto"],
  ["rewrite-current-paragraph", "rewrite this paragraph", "riscrivi questo paragrafo", "how would you rewrite this paragraph?", "do not rewrite this paragraph"],
  ["multi-file-edit", "update multiple files", "aggiorna più file", "which files would change?", "do not update multiple files"],
  ["edit-outline", "move chapter 5 in the outline", "sposta il capitolo 5 nella scaletta", "what is in the outline?", "do not change the outline"],
  ["deep-research", "run deep research", "fai una ricerca approfondita", "tell me about this research", "non fare una ricerca approfondita"],
  ["create-from-research", "create from research", "crea dalla ricerca", "what came from this research?", "non creare dalla ricerca"],
  ["create-simulated-reader", "create a simulated reader", "crea un lettore simulato", "which simulated reader is this?", "non creare un lettore simulato"],
  ["toggle-simulated-reader", "disable this reader", "disabilita questo lettore", "is this reader enabled?", "do not disable this reader"],
  ["evaluate-with-readers", "evaluate with readers", "valuta con i lettori", "what did the readers evaluate?", "non valutare con i lettori"],
  ["summarize-reader-evaluations", "summarize reader evaluations", "riassumi le valutazioni dei lettori", "show reader evaluations", "do not summarize reader evaluations"],
  ["run-audit", "run an audit", "esegui un audit", "show the audit", "non eseguire un audit"],
  ["update-audit", "update the audit", "aggiorna l'audit", "when was the audit updated?", "do not update the audit"],
  ["set-audit-finding-status", "mark finding resolved", "segna il finding risolto", "what is the finding status?", "non segnare il finding"],
  ["create-pull-request", "create a pull request", "crea una pull request", "list open pull requests", "do not create a pull request"],
  ["delete-current-note", "delete this note", "elimina questa nota", "what is in this note?", "non eliminare questa nota"],
  ["delete-current-paragraph", "delete this paragraph", "elimina questo paragrafo", "read this paragraph", "non eliminare questo paragrafo"],
  ["delete-current-entity", "delete this character", "elimina questo personaggio", "who is this character?", "non eliminare questo personaggio"],
  ["delete-reader-evaluation", "delete reader evaluation", "elimina la valutazione del lettore", "show reader evaluation", "non eliminare la valutazione del lettore"],
  ["delete-audit", "delete the audit", "elimina l'audit", "show the audit", "non eliminare l'audit"],
  ["edit-page", "turn off all the default readers", "spegni tutti i lettori di default", "which readers are on?", "non spegnere i lettori"],
  // The changes of the three environments: each proposes a card, and nothing is written or spent before the author confirms it.
  ["consolidate-units", "consolidate chapter 3", "consolida il capitolo 3", "which chapters are consolidated?", "do not consolidate chapter 3"],
  ["reopen-units", "reopen chapter 3", "riapri il capitolo 3", "which chapters were reopened?", "non riaprire il capitolo 3"],
  ["set-instruction", "add an instruction for chapter 5 that Mira whispers", "aggiungi un'istruzione al capitolo 5 che Mira sussurra", "which instructions apply to chapter 5?", "do not add an instruction for chapter 5"],
  ["decide-proposal", "use the proposal of chapter 2", "usa la proposta del capitolo 2", "which proposal is waiting?", "non usare la proposta del capitolo 2"],
  ["start-editorial-run", "start an editorial run on chapter 4", "avvia una sessione editoriale sul capitolo 4", "which editorial runs are active?", "do not start an editorial run on chapter 4"],
  ["generate-script-proposal", "write the script of chapter 2", "scrivi lo script del capitolo 2", "what does the script of chapter 2 say?", "non scrivere lo script del capitolo 2"],
  ["generate-prose-proposal", "generate the consolidated text from the draft", "genera il consolidato dalla bozza", "what is in the draft of chapter 2?", "do not generate the consolidated text from the draft"],
  ["regenerate-with-prompt", "regenerate the proposal with a darker tone", "rigenera la proposta con un tono più cupo", "which proposals were regenerated?", "non rigenerare la proposta"],
  ["merge-versions", "merge the proposal with the current version", "fondi la proposta con la versione attuale", "which versions were merged?", "do not merge the proposal with the current version"],
  ["ask-readers", "ask the readers about the proposal", "chiedi ai lettori della proposta", "what did the readers say about the proposal?", "non chiedere ai lettori della proposta"],
  ["ask-director", "let the director choose between the versions", "lascia scegliere al direttore tra le versioni", "what did the director choose?", "do not let the director choose between the versions"],
  ["control-run", "cancel the run of chapter 3", "annulla il run del capitolo 3", "which run was cancelled?", "do not cancel the run of chapter 3"],
  ["restore-design-version", "restore the synopsis version of yesterday", "ripristina la versione di ieri della sinossi", "which versions of the synopsis are saved?", "do not restore the synopsis version of yesterday"],
  ["propose-memory-change", "forget the idea about the lighthouse", "dimentica l'idea sul faro", "which ideas were forgotten?", "do not forget the idea about the lighthouse"],
];

test("the mutation policy covers every mutating built-in tool", () => {
  assert.deepEqual(mutatingToolIds().sort(), cases.map(([toolId]) => toolId).sort());
});

test("every mutating tool requires positive bilingual action intent", () => {
  for (const [toolId, positiveEn, positiveIt, readOnly, negated] of cases) {
    assert.equal(classifyMutationIntent(positiveEn, toolId), "positive", `${toolId}: English positive`);
    assert.equal(classifyMutationIntent(positiveIt, toolId), "positive", `${toolId}: Italian positive`);
    assert.equal(classifyMutationIntent(readOnly, toolId), "read-only", `${toolId}: read-only collision`);
    assert.equal(classifyMutationIntent(negated, toolId), "negated", `${toolId}: negation`);
    assert.equal(classifyMutationIntent(`how would I ${positiveEn}?`, toolId), "read-only", `${toolId}: English read-only`);
    assert.equal(classifyMutationIntent(`come potrei ${positiveIt}?`, toolId), "read-only", `${toolId}: Italian read-only`);
    assert.equal(classifyMutationIntent(`do not ${positiveEn}`, toolId), "negated", `${toolId}: English negation`);
    assert.equal(classifyMutationIntent(`non ${positiveIt}`, toolId), "negated", `${toolId}: Italian negation`);
  }
});

test("bare mutation nouns require confirmation and instructional questions stay read-only", () => {
  assert.equal(classifyMutationIntent("plot", "update-plot"), "ambiguous");
  assert.equal(classifyMutationIntent("bozza", "create-draft"), "ambiguous");
  assert.equal(classifyMutationIntent("how do I update the plot?", "update-plot"), "read-only");
  assert.equal(classifyMutationIntent("come posso creare un personaggio?", "create-entity"), "read-only");
  assert.equal(classifyMutationIntent("should I update the plot?", "update-plot"), "read-only");
  assert.equal(classifyMutationIntent("e possibile aggiornare il plot?", "update-plot"), "read-only");
  assert.equal(classifyMutationIntent("to update the plot, what would you change?", "update-plot"), "read-only");
  assert.equal(classifyMutationIntent("can you update the plot?", "update-plot"), "positive");
  assert.equal(classifyMutationIntent("puoi aggiornare il plot?", "update-plot"), "positive");
});

test("typographic apostrophes, exclusions, and unknown mutating tools fail safely", () => {
  assert.equal(classifyMutationIntent("don’t update the plot", "update-plot"), "negated");
  assert.equal(classifyMutationIntent("do everything except create a chapter", "create-chapter"), "negated");
  assert.equal(classifyMutationIntent("update everything except the plot", "update-plot"), "negated");
  assert.equal(classifyMutationIntent("update the plot. Actually, do not update it", "update-plot"), "negated");
  assert.equal(classifyMutationIntent("fai tutto tranne eliminare la nota", "delete-current-note"), "negated");
  assert.equal(classifyMutationIntent("execute it", "future-mutating-tool"), "ambiguous");
});

test("a positive instruction in a separate contrast clause remains actionable", () => {
  assert.equal(classifyMutationIntent("do not explain it, but update the plot", "update-plot"), "positive");
  assert.equal(classifyMutationIntent("non spiegarmelo, ma aggiorna il plot", "update-plot"), "positive");
});

test("constraints on generated content do not negate the requested mutation", () => {
  assert.equal(classifyMutationIntent("create a chapter without revealing the secret", "create-chapter"), "positive");
  assert.equal(classifyMutationIntent("crea un capitolo senza rivelare il segreto", "create-chapter"), "positive");
  assert.equal(classifyMutationIntent("create everything except a chapter", "create-chapter"), "negated");
});
