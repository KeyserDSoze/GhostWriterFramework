/** Testi degli ambiti del Copilot: il pannello (pulsante info, stato vuoto, riga «Sto lavorando su»), caricati con il pannello del Copilot (vedi `@/i18n/copilotScopes`). */
const copilotScopesUiIt = {
  copilotScopes: {
    shortcut: "Apri il Copilot (Ctrl+/ o ⌘/)",
    info: {
      label: "Cosa può fare il Copilot in {{page}}",
      capabilities: "Cosa posso fare qui",
      reads: "Legge",
      try: "Prova",
      tools: "Strumenti per il Copilot (Impostazioni)",
      showAll: "Mostra tutti gli strumenti",
      elsewhere: "Gli strumenti delle altre pagine non sono elencati qui: li cerco quando una richiesta ne ha bisogno.",
      close: "Chiudi",
      showAllPrompt: "Che strumenti hai?",
    },
    empty: {
      label: "Punti di partenza",
      hint: "Scegline uno per compilare il messaggio, oppure chiedimi cosa posso fare in questa pagina.",
      ask: "Cosa posso fare qui?",
    },
  },
};

export default copilotScopesUiIt;
