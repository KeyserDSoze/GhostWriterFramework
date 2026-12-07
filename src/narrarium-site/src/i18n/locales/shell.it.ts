/**
 * Testi del guscio su un telefono (il menu a cassetto), della barra di salvataggio delle impostazioni e del pulsante dell'autopilot (quanti autopilot
 * sono in esecuzione e quanti aspettano l'autore), caricati con il guscio dell'app (vedi `@/i18n/shell`).
 */
const shellIt = {
  pwaUpdate: {
    title: "App e aggiornamenti",
    description: "Quale versione gira su questo dispositivo, quale serve il sito, cosa stanno facendo i file dell'app, e un modo sicuro per avere la versione più recente.",
    chip: "Aggiorna",
    chipLabel: "Aggiornamento disponibile: v{{version}}. Apri l'aggiornamento.",
    chipStale: "Ricarica",
    chipStaleLabel: "Questa pagina non è aggiornata. Apri l'aggiornamento.",
    menuCheck: "Controlla gli aggiornamenti",
  },
  shortcuts: {
    items: {
      annotate: "Annota il passaggio selezionato nel reader",
    },
  },
  nav: {
    annotations: "Annotazioni",
    annotationTags: "Etichette delle annotazioni",
    appearance: "Aspetto",
    bookAnnotations: "Appunti",
  },
  shell: {
    navMenu: "Menu di navigazione",
    moreLabel: "Altro: costi, ramo, repository, pannelli",
    moreTitle: "Altro",
    moreCosts: "Costi",
    moreBranch: "Ramo",
    moreRepository: "Repository",
    morePanels: "Pannelli e strumenti",
    tools: "Strumenti: azioni del libro, autopilot, Copilot",
    openStudio: "Apri lo Studio",
  },
  studioNavigator: {
    open: "Apri il navigatore dei capitoli dello Studio",
    close: "Chiudi il navigatore dei capitoli dello Studio",
    label: "Navigazione dei capitoli dello Studio",
    title: "Capitoli",
    progress: "Bozze decise: {{decided}} di {{total}}",
    view: "Vista dei capitoli",
    all: "Tutti i capitoli",
    one: "Un capitolo",
    chapters: "Capitoli dello Studio e stati",
    book: "libro",
    chapterState: "{{chapter}} · {{title}} · {{state}}",
    states: { active: "Il Direttore ci lavora", queued: "In coda per il Direttore", waiting: "Aspetta te", pending: "Da decidere", decided: "Bozze decise", untouched: "Nessuna bozza" },
    legend: "Cosa dicono i pallini",
    previous: "Precedente",
    next: "Successivo",
    jump: "Vai al numero del capitolo",
    go: "Vai",
    nextChoice: "Decidi ora / prossima scelta",
    followLive: "Segui in diretta le decisioni del Direttore",
  },
  settingsBar: {
    label: "Salvataggio delle impostazioni",
    unsaved: "Modifiche non salvate",
    saving: "Salvataggio…",
    saved: "Tutte le modifiche salvate",
    failed: "Non salvato: {{reason}}",
  },
  autopilot: {
    launcherRunning_one: "{{count}} autopilot in esecuzione",
    launcherRunning_other: "{{count}} autopilot in esecuzione",
    launcherAttention_one: "{{count}} ti aspetta",
    launcherAttention_other: "{{count}} ti aspettano",
  },
};

export default shellIt;
