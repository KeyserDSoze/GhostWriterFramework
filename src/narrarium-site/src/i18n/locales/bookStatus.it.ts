/** Testi dello stato unico di un libro (dove vive, cosa ci lavora, cosa aspetta, cosa serve a te), impacchettati con il componente (vedi `@/i18n/bookStatus`). */
const bookStatusIt = {
  bookStatus: {
    label: "Stato del libro",
    lives: { label: "Vive su", browser: "questo browser", server: "il tuo server personale" },
    works: {
      label: "Al lavoro",
      idle: "niente",
      autopilot: "l'autopilota",
      director: "il Direttore",
      moving: "spostamento del libro",
      syncing: "sincronizzazione",
    },
    waiting: {
      label: "In attesa",
      none: "niente",
      "server-to-github": { failed: "il lavoro del server non è ancora su GitHub", pending: "il lavoro del server per GitHub", syncing: "il lavoro del server sta andando su GitHub" },
      "browser-to-server": { failed: "le modifiche di questo browser non sono ancora sul server", pending: "le modifiche di questo browser per il server", syncing: "le modifiche di questo browser stanno andando sul server" },
      "server-to-browser": { failed: "le scelte del server non sono ancora in questo browser", pending: "il lavoro del server per questo browser", syncing: "le scelte del server stanno arrivando in questo browser" },
    },
    needs: {
      label: "Serve a te",
      none: "niente",
      githubConflict_one: "{{count}} file cambiato su GitHub e sul server",
      githubConflict_other: "{{count}} file cambiati su GitHub e sul server",
      githubConflictUnknown: "GitHub e il server hanno cambiato gli stessi file",
      fileConflicts_one: "{{count}} file cambiato su questo dispositivo e sul server",
      fileConflicts_other: "{{count}} file cambiati su questo dispositivo e sul server",
      notInBrowser: "le scelte del Direttore sono sul server, non qui",
    },
    resolve: "Risolvi ora",
    hide: "Nascondi",
    sync: "Sincronizza ora",
    next: "il libro va avanti da solo.",
  },
};

export default bookStatusIt;
