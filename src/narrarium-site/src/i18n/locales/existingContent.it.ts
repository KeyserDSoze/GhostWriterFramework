/** Testi delle scelte dell'autopilot per ciò che esiste già (vedi `@/i18n/existingContent`). */
const existingContentIt = {
  existingContent: {
    title: "Ciò che esiste già",
    hint: "Cosa fa l'autopilot con la descrizione, la Sinossi e la prosa che esistono già, tue o scritte da un giro precedente. Ciò che manca si fa sempre come al solito; nulla di attivo viene sovrascritto se non scegli «Sostituisci».",
    oldServer: "Il tuo server personale è troppo vecchio per lavorare su ciò che esiste con i giri editoriali: aggiornalo per scegliere qui.",
    synopsis: "Descrizione e Sinossi",
    prose: "Prosa dei capitoli scritti",
    policy: {
      keep: "Mantieni",
      draft: "Alternativa nelle bozze, scelgo io",
      "draft-director": "Alternativa nelle bozze, sceglie il Direttore quando lo chiedo",
      delegate: "Sceglie il Direttore",
      replace: "Sostituisci con la versione dell'autopilot",
    },
    help: {
      keep: "Nulla di ciò che esiste viene riscritto e nessuno scrittore viene chiamato per farlo: si fa solo ciò che manca.",
      draft: "Si prepara un'alternativa nelle bozze accanto alla versione attiva; le confronti fianco a fianco e scegli dopo. La scelta sicura per una revisione.",
      "draft-director": "Come sopra; dopo il giro un pulsante chiede al Direttore di confrontare e scegliere, e tu confermi.",
      delegate: "Quando l'alternativa esiste, il Direttore la confronta con la versione attiva e sceglie motivando, entro i tuoi vincoli e i capitoli congelati; la versione non scelta resta recuperabile.",
      replace: "Autorizzi la versione finale valida a sostituire quella attiva senza confronto: l'originale viene archiviato e resta recuperabile, una versione non valida non sostituisce nulla.",
    },
    frozen: "Un capitolo congelato non viene mai toccato da queste scelte: decidi tu, dai capitoli congelati.",
    run: {
      title: "Lavora su ciò che esiste",
      hint: "Avvia giri editoriali sulle parti che scegli, con le scelte qui sopra. Qui non si scrive nulla di ciò che manca: è il lavoro ordinario dell'autopilot.",
      targets: "Su cosa lavorare",
      synopsis: "La Sinossi (ogni voce che esiste)",
      chapters: "Capitoli scritti",
      chapter: "Capitolo {{number}}: {{title}}",
      all: "Seleziona tutti",
      none: "Deseleziona tutti",
      noProse: "Nessun capitolo è ancora scritto.",
      prepare: "Mostra il piano",
      summary: "{{count}} giri editoriali, da {{min}} a {{max}} chiamate in tutto.",
      nothing: "Con queste scelte non si lavora su nulla: «Mantieni» lascia com'è ciò che esiste.",
      item: {
        synopsis: "Il progetto del capitolo {{chapter}}: {{policy}} ({{min}}–{{max}} chiamate).",
        prose: "La prosa del capitolo {{chapter}}: {{policy}} ({{min}}–{{max}} chiamate).",
      },
      apply: {
        never: "resta com'è",
        ask: "un'alternativa nelle bozze che scegli tu",
        delegate: "un'alternativa che il Direttore sceglie per te",
        replace: "sostituita dalla versione finale valida, l'originale archiviato",
      },
      held: "I capitoli congelati non vengono toccati: {{chapters}}.",
      authorise: "Alcuni risultati verranno applicati senza la tua scelta (quella del Direttore, o la sostituzione che hai scelto): lo autorizzo. Gli originali restano archiviati e recuperabili; decisioni bloccate e capitoli congelati non vengono mai toccati.",
      start: "Avvia {{count}} giri",
      started: "{{count}} giri editoriali avviati: seguili nello Studio e nell'autopilot.",
      conflict: "Il libro è cambiato mentre il piano veniva preparato: non è stato scritto nulla. Mostra di nuovo il piano.",
      again: "Mostra di nuovo il piano",
      refused: "I giri sono salvati nel libro, ma l'autopilot non è partito: {{detail}} Puoi continuarli dallo Studio.",
    },
  },
};

export default existingContentIt;
