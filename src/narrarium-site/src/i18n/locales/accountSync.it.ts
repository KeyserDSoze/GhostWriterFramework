/** I testi della pagina Account e sync e delle sue finestre, caricati con loro (vedi `@/i18n/accountSync`): l'ingresso dell'app tiene l'indicatore della sincronizzazione e gli errori delle connessioni. */
export default {
  accountSync: {
    loading: "Caricamento delle connessioni locali…",
    local: {
      initializing: "Inizializzazione…",
      books_one: "{{count}} libro",
      books_other: "{{count}} libri",
      chats_one: "{{count}} chat",
      chats_other: "{{count}} chat",
    },
    card: {
      notConnected: "Non connesso",
      status: "Stato: {{state}}",
      lastSync: "Ultima sincronizzazione",
      dataSync: "Sincronizzazione dei dati dell'account",
      sync: "Sincronizza",
      reconnect: "Riconnetti",
      connect: "Connetti",
      connectOAuth: "Connetti con OAuth",
      disconnect: "Disconnetti",
      deleteRemote: "Elimina dati remoti",
      lastError: "Ultimo errore",
    },
    credentials: {
      longLived: "Credenziali durature: attive, si rinnovano da sole.",
      longLivedMemory: "Credenziali durature: attive finché questa scheda resta aperta. Questo dispositivo non ricorda la connessione, quindi dovrai riconnetterti dopo averla chiusa.",
      sessionGoogle: "Credenziali a sessione: dopo circa un'ora devi riconnetterti.",
      sessionMicrosoft: "Credenziali a sessione: dopo circa 24 ore devi riconnetterti.",
      sessionNoLongLivedGoogle: "Questa connessione dura circa un'ora perché su questo sito l'accesso duraturo non è ancora attivo. Ti verrà chiesto di riconnettere Google Drive.",
      sessionNoLongLivedMicrosoft: "Questa connessione dura circa un giorno perché su questo sito l'accesso duraturo non è ancora attivo. Ti verrà chiesto di riconnettere OneDrive.",
      explain: "Le credenziali durature si rinnovano da sole in background, così la sincronizzazione continua senza nuovi accessi. Le credenziali a sessione smettono di funzionare dopo poco tempo e chiedono di accedere di nuovo.",
      upgrade: "Passa a credenziali durature",
      googleNoRefresh: "Google ha collegato l'account, ma questa volta non ha rilasciato credenziali durature. Per ottenerle, rimuovi Narrarium dall'accesso di terze parti del tuo Account Google, poi scegli di nuovo «Passa a credenziali durature».",
      rememberHint: "Le credenziali durature restano su questo dispositivo solo finché questa opzione è attiva.",
      googleRevokes: "Scollegando, anche le credenziali durature vengono revocate presso Google.",
      microsoftNoRevoke: "Microsoft non permette di revocare l'accesso da qui: scollegando, le credenziali vengono dimenticate solo su questo dispositivo. Per revocare del tutto l'accesso usa la pagina delle autorizzazioni delle app del tuo account Microsoft.",
    },
    microsoftSignIn: {
      waiting: "In attesa della finestra di accesso Microsoft…",
      hint: "Completa l'accesso nella finestra che si è aperta. Se l'hai chiusa, premi di nuovo Connetti.",
    },
  },
};
