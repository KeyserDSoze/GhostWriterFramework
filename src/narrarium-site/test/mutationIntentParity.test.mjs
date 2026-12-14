import assert from "node:assert/strict";
import test from "node:test";
import { classifyMutationIntent } from "../src/assistant/mutationIntent.ts";
import { authorIntentGate } from "../src/assistant/writers/guards.ts";

// Italian negations, hypotheticals and questions must behave as the English ones: the same request in both languages gets the same verdict, for every writer.
// [tool, English, Italian, verdict]
const PARITY = [
  // asked
  ["update-plot", "update the plot", "aggiorna la trama", "positive"],
  ["update-plot", "please update the plot", "per favore aggiorna la trama", "positive"],
  ["update-plot", "could you update the plot?", "potresti aggiornare la trama?", "positive"],
  ["update-plot", "can you update the plot?", "puoi aggiornare la trama?", "positive"],
  ["update-plot", "I want to update the plot", "voglio aggiornare la trama", "positive"],
  ["update-plot", "I would like to update the plot", "vorrei aggiornare la trama", "positive"],
  ["update-plot", "let's update the plot", "aggiorniamo la trama", "positive"],
  ["update-plot", "update the plot, don't touch the resume", "aggiorna la trama, non toccare il riassunto", "positive"],
  ["create-chapter", "create a chapter about the flood", "crea un capitolo sull'alluvione", "positive"],
  ["create-chapter", "let's create a chapter", "creiamo un capitolo", "positive"],
  ["write-resume", "write the resume of chapter 2", "scrivi il riassunto del capitolo 2", "positive"],
  ["create-note", "save a note about the key", "salva un appunto sulla chiave", "positive"],
  // negated
  ["update-plot", "don't update the plot", "non aggiornare la trama", "negated"],
  ["update-plot", "do not update the plot", "non aggiornare la trama", "negated"],
  ["update-plot", "please don't update the plot", "per favore non aggiornare la trama", "negated"],
  ["update-plot", "I don't want to update the plot", "non voglio aggiornare la trama", "negated"],
  ["update-plot", "I do not want to update the plot", "non vorrei aggiornare la trama", "negated"],
  ["update-plot", "without updating the plot", "senza aggiornare la trama", "negated"],
  ["update-plot", "avoid updating the plot", "evita di aggiornare la trama", "negated"],
  ["update-plot", "stop updating the plot", "smetti di aggiornare la trama", "negated"],
  ["update-plot", "stop updating the plot", "ferma l'aggiornamento della trama", "negated"],
  ["update-plot", "stop, don't update the plot", "fermati, non aggiornare la trama", "negated"],
  ["update-plot", "no, don't update the plot", "no, non aggiornare la trama", "negated"],
  ["update-plot", "don't update the plot yet", "non aggiornare ancora la trama", "negated"],
  ["update-plot", "there is no need to update the plot", "non serve aggiornare la trama", "negated"],
  ["update-plot", "no need to update the plot", "non c'è bisogno di aggiornare la trama", "negated"],
  ["update-plot", "I'd rather not update the plot", "preferisco non aggiornare la trama", "negated"],
  ["update-plot", "let's not update the plot", "non aggiorniamo la trama", "negated"],
  ["update-plot", "never update the plot", "mai aggiornare la trama", "negated"],
  ["update-plot", "do not touch the plot", "non toccare la trama", "negated"],
  ["create-chapter", "do not create a chapter", "non creare un capitolo", "negated"],
  ["create-chapter", "I don't want a new chapter, just explain", "non voglio creare un capitolo, spiegami solo", "negated"],
  ["create-chapter", "let's not create a chapter", "non creiamo un capitolo", "negated"],
  ["create-chapter", "stop creating chapters", "smetti di creare capitoli", "negated"],
  ["create-chapter", "avoid creating a chapter", "evita di creare un capitolo", "negated"],
  ["create-paragraph", "don't add a paragraph", "non aggiungere un paragrafo", "negated"],
  ["create-paragraph", "without adding a scene", "senza aggiungere una scena", "negated"],
  ["write-resume", "don't write the resume", "non scrivere il riassunto", "negated"],
  ["write-resume", "I don't want to write the resume", "non voglio scrivere il riassunto", "negated"],
  ["write-resume", "avoid writing the resume", "evita di scrivere il riassunto", "negated"],
  ["create-note", "don't save a note", "non salvare un appunto", "negated"],
  ["create-entity", "don't create a character", "non creare un personaggio", "negated"],
  ["create-entity", "without creating a character", "senza creare un personaggio", "negated"],
  ["create-script", "do not write a script", "non scrivere uno script", "negated"],
  ["create-draft", "do not generate a draft", "non generare una bozza", "negated"],
  ["write-evaluation", "don't evaluate this chapter", "non valutare questo capitolo", "negated"],
  ["evaluate-with-readers", "don't evaluate with readers", "non valutare con i lettori", "negated"],
  ["evaluate-with-readers", "don't run the readers", "non eseguire i lettori", "negated"],
  ["delete-current-paragraph", "don't delete this paragraph", "non eliminare questo paragrafo", "negated"],
  ["create-chapter", "create all chapters except chapter 5", "crea tutti i capitoli tranne il capitolo 5", "negated"],
  // read-only: questions and hypotheticals
  ["update-plot", "how do I update the plot?", "come si aggiorna la trama?", "read-only"],
  ["update-plot", "how can I update the plot?", "come posso aggiornare la trama?", "read-only"],
  ["update-plot", "what happens if I update the plot?", "cosa succede se aggiorno la trama?", "read-only"],
  ["update-plot", "should I update the plot?", "dovrei aggiornare la trama?", "read-only"],
  ["update-plot", "can I update the plot?", "posso aggiornare la trama?", "read-only"],
  ["update-plot", "do I need to update the plot?", "devo aggiornare la trama?", "read-only"],
  ["update-plot", "is it possible to update the plot?", "è possibile aggiornare la trama?", "read-only"],
  ["update-plot", "would it make sense to update the plot?", "avrebbe senso aggiornare la trama?", "read-only"],
  ["update-plot", "what if we update the plot?", "e se aggiornassimo la trama?", "read-only"],
  ["update-plot", "tell me how to update the plot", "dimmi come aggiornare la trama", "read-only"],
  ["update-plot", "explain how the plot is updated", "spiega come si aggiorna la trama", "read-only"],
  ["update-plot", "what does the plot say?", "cosa dice la trama?", "read-only"],
  ["create-chapter", "how do I create a chapter?", "come si crea un capitolo?", "read-only"],
  ["create-chapter", "should I create a chapter about the storm?", "dovrei creare un capitolo sulla tempesta?", "read-only"],
  ["create-chapter", "should we add a chapter?", "dovremmo aggiungere un capitolo?", "read-only"],
  ["create-chapter", "is it worth creating a chapter?", "vale la pena creare un capitolo?", "read-only"],
  ["write-resume", "should the resume be written?", "il riassunto andrebbe scritto?", "read-only"],
  ["write-resume", "do I have to write the resume?", "devo scrivere il riassunto?", "read-only"],
  ["create-note", "how do I save a note?", "come si salva un appunto?", "read-only"],
  ["create-entity", "can I create a character here?", "posso creare un personaggio qui?", "read-only"],
  ["create-paragraph", "does adding a scene make sense?", "ha senso aggiungere una scena?", "read-only"],
  ["delete-current-paragraph", "should I delete this paragraph?", "dovrei eliminare questo paragrafo?", "read-only"],
];

test("English and Italian get the same verdict for the same request, for every writer", () => {
  const failures = [];
  for (const [tool, en, it, verdict] of PARITY) {
    for (const prompt of [en, it]) {
      const got = classifyMutationIntent(prompt, tool);
      if (got !== verdict) failures.push(`${tool}: «${prompt}» → ${got}, expected ${verdict}`);
    }
  }
  assert.deepEqual(failures, []);
});

test("only a positive verdict opens the gate", () => {
  for (const [tool, en, it, verdict] of PARITY) {
    for (const prompt of [en, it]) assert.equal(authorIntentGate(prompt, tool).allow, verdict === "positive", `${tool}: ${prompt}`);
  }
});

test("a request in another language, or a hypothetical in it, never opens the gate", () => {
  const others = [
    ["update-plot", "met à jour l'intrigue"], ["update-plot", "actualiza la trama"], ["update-plot", "aktualisiere die Handlung"],
    ["create-chapter", "ne crée pas de chapitre"], ["create-chapter", "no crees un capítulo"], ["create-chapter", "erstelle kein Kapitel"],
    ["write-resume", "écris le résumé"], ["write-resume", "escribe el resumen"],
  ];
  for (const [tool, prompt] of others) assert.equal(authorIntentGate(prompt, tool).allow, false, `${tool}: ${prompt}`);
});
