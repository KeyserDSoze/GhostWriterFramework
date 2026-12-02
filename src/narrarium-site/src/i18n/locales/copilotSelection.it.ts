/**
 * Le voci del Copilot nel menu di una selezione (mandato 2 §10): come si chiamano, e la richiesta che ciascuna mette nel compositore del Copilot. Si caricano
 * con l'estensione del menu, quando la pagina è inattiva (`@/i18n/copilotSelection`), mai con la shell.
 */
const copilotSelectionIt = {
  copilotSelection: {
    group: "Copilot",
    ask: "Chiedi al Copilot di questo",
    explain: "Spiega questo",
    edit: "Modifica con un prompt…",
    regenerate: "Rigenera con un prompt…",
    merge: "Fondi con un prompt…",
    request: {
      ask: "A proposito di questo passaggio:\n«{{text}}»\n\n",
      explain: "Spiega questo passaggio: cosa fa qui, e perché.\n«{{text}}»",
      edit: "Proponi una nuova versione di questo passaggio (una proposta accanto al testo: non si sovrascrive nulla).\n«{{text}}»\nCome: ",
      regenerate: "Rifai la versione a cui appartiene questo passaggio, con questo prompt.\n«{{text}}»\nPrompt: ",
      merge: "Fondi la proposta con la versione attuale, tenendo questo passaggio.\n«{{text}}»\nCos'altro tenere: ",
    },
  },
};

export default copilotSelectionIt;
