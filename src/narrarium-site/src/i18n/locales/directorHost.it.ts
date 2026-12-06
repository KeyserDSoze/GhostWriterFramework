/** Testi della scelta di dove gira un lavoro del Direttore, impacchettati con il componente (vedi `@/i18n/directorHost`). */
const directorHostIt = {
  directorHost: {
    legend: "Dove lavora il Direttore",
    now: "Il libro è su {{host}} adesso.",
    host: { browser: "questo browser", server: "il tuo server personale" },
    browser: {
      name: "Questo browser",
      help: "Tieni aperta questa scheda finché non finisce. Quello che il Direttore decide è salvato nella copia del libro di questo browser.",
    },
    server: {
      name: "Il mio server personale",
      help: "Puoi chiudere questa pagina: il lavoro continua. Quando finisce, le scelte del Direttore tornano in questo browser e vengono controllate.",
    },
    why: {
      "no-server": "Nessun server personale è configurato.",
      unverified: "Il server non ha ancora risposto o non è ancora verificato.",
      outdated: "Il tuo server è troppo vecchio per far girare il Direttore: aggiornalo prima.",
    },
    settings: "Apri Impostazioni → Server personale",
    moves: {
      server: "Il libro si sposta prima sul tuo server (viene pubblicato, il server lo prende e le due copie vengono controllate), poi parte il Direttore.",
      browser: "Il libro torna prima in questo browser (il server pubblica il suo lavoro, questo browser lo prende e le due copie vengono controllate), poi parte il Direttore.",
    },
    back: {
      server: "Rimetti il libro sul tuo server quando il Direttore ha finito",
      browser: "Rimetti il libro in questo browser quando il Direttore ha finito",
    },
    backHelp: {
      server: "Senza, il libro resta in questo browser finché non lo sposti di nuovo dalla pagina Autopilota.",
      browser: "Senza, il libro resta sul tuo server finché non lo sposti di nuovo dalla pagina Autopilota.",
    },
    steps: {
      checking: "Controllo il server…",
      moving: "Sposto il libro…",
      syncing: "Aggiorno la copia del server, perché giudichi le tue ultime bozze…",
      starting: "Avvio il Direttore…",
    },
    thenStart: "il Direttore parte da solo.",
    consent: {
      ai: "Il tuo server non ha ancora la tua configurazione AI, e non la riceve mai senza che tu lo chieda.",
      aiBox: "Invia la mia configurazione AI al mio server",
      github: "Il tuo server non ha ancora il token GitHub di questo libro, e non lo riceve mai senza che tu lo chieda.",
      githubBox: "Invia il token GitHub di questo libro al mio server",
      "github-connection": "Il server non è collegato a GitHub, quindi non può usare il suo collegamento per questo libro.",
      tryAgain: "Poi premi di nuovo Avvia.",
    },
    old: "Il tuo server personale è troppo vecchio per far girare il Direttore come fa questa versione di Narrarium.",
  },
};

export default directorHostIt;
