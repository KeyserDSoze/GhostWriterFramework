/** Testi della ricerca dentro i giri editoriali (vedi `@/i18n/researchRuns`). */
const researchRunsIt = {
  editorialRuns: {
    researchStatus: {
      insufficient: "Nulla trovato",
      refused: "Rifiutata",
    },
  },
  researchRuns: {
    who: "{{researcher}} · {{mode}}",
    generalResearcher: "Ricercatore generale",
    mode: {
      deep: "fonti esterne",
      "ai-only": "solo IA, non verificata",
      internal: "fonti del libro",
    },
    period: "Periodo: {{text}}",
    place: "Luogo: {{text}}",
    output: "Risultato richiesto: {{text}}",
    constraints: "Vincoli: {{text}}",
    adopted: "Il suo report era già nell'archivio quando il giro vi è tornato: adottato, non richiesto di nuovo.",
    cause: "Causa: {{kind}}",
    spent_one: "{{count}} chiamata al modello · {{requests}} richieste ai provider",
    spent_other: "{{count}} chiamate al modello · {{requests}} richieste ai provider",
    record: "Il resoconto di questa ricerca",
    waiting: "Il giro attende la sua ricerca: riprende appena la ricerca finisce, e un giro ripreso più tardi usa il report che ha salvato.",
  },
};

export default researchRunsIt;
