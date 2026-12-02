/** Testi dell'origine di una ricerca (vedi `@/i18n/researchOrigin`). */
const researchOriginIt = {
  researchOrigin: {
    title: "Da dove viene",
    kind: {
      author: "La tua ricerca",
      copilot: "Chiesta dal Copilot",
      director: "Chiesta dal Direttore",
      mcp: "Salvata tramite l'MCP",
      autopilot: "Chiesta dall'autopilota",
    },
    filter: "Chi l'ha chiesta",
    filterAll: "Tutti",
    reason: "Perché",
    questions: "Domande",
    run: "Giro editoriale",
    round: "turno {{round}}",
    scope: "Per",
    sources_one: "{{count}} fonte da cui è stata fatta la ricerca:",
    sources_other: "{{count}} fonti da cui è stata fatta la ricerca:",
    noSources: "La ricerca non elenca fonti strutturate: considera le sue affermazioni non verificate finché non le controlli.",
    mode: {
      deep: "Ricerca approfondita",
      "ai-only": "Solo AI",
      internal: "Fonti del libro",
    },
    status: {
      done: "Completata",
      insufficient: "Nessun risultato utile",
      failed: "Non riuscita",
    },
    researcher: "Ricercatore",
    researcherVersion: "{{name}} (versione {{version}})",
    unverified: "Analisi basata sul modello e sul contesto autorizzato, non verificata su fonti esterne: nessuna fonte è stata consultata.",
    noExternalSources: "Una ricerca solo AI non ha fonti: nulla in essa è stato verificato su una fonte.",
    insufficient: "La ricerca non ha trovato fonti per la domanda: nulla in questo report si basa su una fonte.",
    failed: "La ricerca non è riuscita prima di trovare fonti: il motivo è qui sotto.",
    snapshot: "Un'istantanea di una pagina di enciclopedia salvata tramite l'MCP.",
    deepenedFrom: "Approfondisce",
    unverifiedAddresses_one: "Il modello ha scritto {{count}} indirizzo che non è tra le fonti: è stato tolto dal testo.",
    unverifiedAddresses_other: "Il modello ha scritto {{count}} indirizzi che non sono tra le fonti: sono stati tolti dal testo.",
    secretsRead: "Ha letto i segreti del libro: tienila per te.",
    content: {
      "provider-text": "il testo del fornitore",
      page: "la pagina letta",
      snippet: "solo l'estratto",
      book: "il file del libro",
    },
  },
};

export default researchOriginIt;
