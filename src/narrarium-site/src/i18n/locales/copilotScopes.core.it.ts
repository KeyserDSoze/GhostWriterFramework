/** I testi condivisi degli ambiti del Copilot: le modalità, le parole di «cosa posso fare qui?», gli spunti e le righe che ogni pagina ha (vedi `@/i18n/copilotScopes`). */
const copilotScopesCoreIt = {
  copilotScopes: {
    mode: {
      copilot: "Copilot",
      brainstorm: "Copilot · Brainstorm",
      tagline: { brainstorm: "Il Copilot potenziato per il grande disegno del libro" },
      toggle: { label: "Modalità del Copilot", brainstorm: "Brainstorm", copilot: "Copilot" },
    },
    help: {
      heading: "**{{mode}} · {{page}}** — cosa posso fare in questa pagina",
      kind: { explain: "Spiega", read: "Legge", propose: "Propone", run: "Esegue", navigate: "Apre" },
      note: { propose: "tu controlli e applichi; prima non cambia nulla", run: "usa crediti AI dopo la tua conferma" },
      off: { noBook: "serve un libro aperto", tools: "spento in Impostazioni → Strumenti del Copilota", pageEdits: "spento in Impostazioni → Strumenti del Copilota: Modifica questa pagina" },
      try: "Prova",
      everywhere: "In tutto il libro posso usare anche gli strumenti di questi gruppi: {{areas}} ({{count}} strumenti). Chiedimi «che strumenti hai?» per l'elenco completo.",
    },
    starters: {
      whatCanIDo: { label: "Cosa posso fare qui?", prompt: "Cosa posso fare con te qui?" },
      explain: { label: "Spiega questa pagina", prompt: "Spiegami a cosa serve questa pagina e come si usa." },
      next: { label: "E adesso?", prompt: "Cosa dovrei fare ora in questa pagina?" },
    },
    context: {
      page: "La pagina in cui sei e ciò che mostra",
      book: "I file del libro, entro ciò che i suoi segreti permettono",
    },
  },
};

export default copilotScopesCoreIt;
