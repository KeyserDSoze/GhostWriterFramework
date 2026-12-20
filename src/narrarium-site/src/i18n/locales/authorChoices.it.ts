/** Le domande di trama del direttore all'autore: l'impostazione (impostazioni dell'autopilota, scheda Revisione), il pannello che chiede e la cronologia. */
const authorChoicesIt = {
  autopilot: {
    authorChoices: {
      setting: {
        title: "Scelte del direttore",
        intro: "Nei punti che scegli, il Direttore ferma l'esecuzione e ti fa qualche domanda su dove va la storia. Ogni domanda ha risposte pronte (una consigliata, le altre valide o fuori dagli schemi) e un campo per la tua. L'esecuzione aspetta te, senza limite di tempo. Una domanda lasciata senza risposta vale come la risposta consigliata; una risposta diversa, o le tue parole, fa fare all'unità un altro giro che segue la tua scelta. Il Direttore chiede solo quando c'è un vero bivio, quindi un punto di controllo può passare senza domande.",
        loopWord: "Un ciclo è un giro del lavoro su un'unità: si fa una versione e la si controlla, poi decide il Direttore.",
        stages: {
          planning: "Progettazione",
          scripting: "Sceneggiature",
          writing: "Scrittura",
        },
        modes: {
          off: "Mai",
          loop: "A ogni ciclo",
          chapterPlanning: "A fine di ogni progetto",
          chapterScripting: "A fine delle Sceneggiature di ogni capitolo",
          chapterWriting: "A fine della prosa di ogni capitolo",
        },
        help: {
          off: "Il Direttore decide da solo. È l'impostazione predefinita.",
          loop: "Dopo il verdetto del Direttore di ogni giro, prima che parta il successivo, così la tua scelta lo guida. Aspettati più fermate.",
          chapterPlanning: "Una volta per ogni unità (la Sinossi, poi il progetto di ogni capitolo), quando i suoi giri sono finiti e prima che il risultato sia applicato.",
          chapterScripting: "Una volta per le Sceneggiature di ogni capitolo, quando i suoi giri sono finiti e prima che il risultato sia applicato.",
          chapterWriting: "Una volta per la prosa di ogni capitolo, quando i suoi giri sono finiti e prima che il risultato sia applicato.",
        },
        live: "Puoi cambiarla mentre l'autopilota è in esecuzione: vale dal prossimo punto di controllo.",
        unsupported: "Questo server personale è troppo vecchio per fare queste domande. Aggiornalo (Impostazioni › Server personale) per usarle.",
        stageHint: {
          planning: "La Sinossi e il progetto di ogni capitolo.",
          scripting: "Le Sceneggiature di ogni capitolo.",
          writing: "La prosa di ogni capitolo.",
        },
      },
      panel: {
        title: "Il direttore chiede le tue scelte",
        chapter: "capitolo {{chapter}}",
        round: "giro {{round}}",
        stage: { planning: "Progettazione", scripting: "Sceneggiature", writing: "Scrittura" },
        trigger: { loop: "dopo il verdetto del Direttore", chapter: "i suoi giri sono finiti" },
        intro: "L'esecuzione aspetta te. Scegli una risposta per ogni domanda, o scrivi la tua; una domanda lasciata com'è vale come la risposta consigliata. Una risposta diversa fa fare a questa unità un altro giro che segue la tua scelta.",
        question: "Domanda {{number}} di {{total}}",
        kind: { recommended: "Consigliata", valid: "Valida", bold: "Fuori dagli schemi" },
        own: "Scrivi la tua risposta",
        ownLabel: "La tua risposta alla domanda {{number}}",
        ownHelp: "Le tue parole prevalgono sulle opzioni. Il giro successivo le segue come sono scritte.",
        ownRequired: "Scrivi la tua risposta, oppure scegli una delle opzioni.",
        problems: "Domanda {{numbers}}: scrivi la tua risposta o scegli un'opzione prima di inviare.",
        send: "Invia le mie scelte",
        sending: "Invio…",
        acceptAll: "Accetta tutte le consigliate",
        acceptAllHelp: "Risponde a ogni domanda con l'opzione consigliata e lascia proseguire l'autopilota.",
        sent: "Scelte inviate: l'autopilota prosegue.",
        closed: "Queste domande non sono più aperte: la pagina è stata aggiornata. Le risposte che hai scritto restano, ma non verranno inviate.",
        failed: "Non è stato possibile inviare le scelte: {{reason}} Quello che hai scritto resta.",
        refresh: "Aggiorna",
        open: "Apri le domande",
        recommendedAnswer: "Consigliata: {{label}}",
      },
      history: {
        title: "Le tue scelte ({{count}})",
        applied: "Applicata",
        notApplied: "Nessuna modifica",
        kind: { recommended: "Consigliata", valid: "Valida", bold: "Fuori dagli schemi", free: "Le tue parole" },
      },
    },
  },
};

export default authorChoicesIt;
