/** Quello che il Copilot dice quando risponde a «come faccio a…?» dalle guide dell'app (vedi `@/assistant/howTo`), nella lingua della richiesta dell'autore. */
const copilotHowToIt = {
  copilotHowTo: {
    intro: "Dalle guide dell'app:",
    place: "Dove farlo: **{{label}}**: {{note}}",
    guide: "Guida **{{title}}**{{section}}:",
    more: "Apri la guida per il resto.",
    none: "Non ho trovato nessuna guida che risponda a questo. La documentazione elenca tutte le guide dell'app.",
    openGuide: "Apri la guida: {{title}}",
    openPlace: "Apri: {{label}}",
    openDocs: "Apri la documentazione",
    places: {
      "new-saga": { label: "Nuova saga", note: "il modulo per creare una saga: titolo, lingua e descrizione. La sua pagina si apre quando è creata." },
      saga: { label: "Nuova saga", note: "il modulo per creare una saga: titolo, lingua e descrizione." },
      "new-book": { label: "Aggiungi un libro", note: "crea un libro nuovo, o apri uno che hai già su GitHub." },
      models: { label: "Router AI", note: "quale modello usa ogni compito, e i suoi ripieghi." },
      integrations: { label: "Integrazioni AI", note: "i provider e i modelli che hai configurato." },
      github: { label: "Impostazioni GitHub", note: "l'account e i repository in cui sono conservati i tuoi libri." },
      costs: { label: "Costi", note: "quanto ha speso l'AI e i tuoi limiti." },
      tools: { label: "Strumenti del Copilot", note: "quali strumenti può usare il Copilot." },
    },
  },
};

export default copilotHowToIt;
