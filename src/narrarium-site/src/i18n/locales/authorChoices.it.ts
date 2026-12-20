/** Le domande di trama del direttore all'autore: l'impostazione (impostazioni dell'autopilota, scheda Revisione), il pannello che chiede e la cronologia. */
const authorChoicesIt = {
  autopilot: {
    authorChoices: {
      setting: {
        title: "Scelte del direttore",
        intro: "Nei punti che scegli, il direttore può fermarsi e farti qualche domanda su dove va la storia. Ogni domanda ha risposte pronte (una consigliata, le altre valide o fuori dagli schemi) e un campo per la tua. L'esecuzione aspetta te; una domanda lasciata senza risposta vale come la risposta consigliata. Il direttore chiede solo quando c'è un vero bivio, quindi una fase può passare senza domande.",
        loopWord: "Un ciclo è un giro di «revisione, poi correzioni»: il direttore giudica e seguono le correzioni.",
        stages: {
          planning: "Pianificazione",
          scripting: "Sceneggiatura",
          writing: "Scrittura",
        },
        modes: {
          off: "Mai",
          chapter: "A fine capitolo",
          chapterPlanning: "Quando il piano è approvato",
          loop: "A ogni ciclo",
        },
        help: {
          off: "Il direttore decide da solo. È l'impostazione predefinita.",
          chapter: "Un gruppo di domande quando finisce la fase di quel capitolo, prima del passo successivo.",
          chapterPlanning: "Un gruppo di domande quando il piano è approvato, prima di scrivere qualsiasi capitolo.",
          loop: "Un gruppo di domande dopo ogni giro di revisione, prima delle correzioni, così la tua scelta le guida. Aspettati più fermate.",
        },
        live: "Puoi cambiarla mentre l'autopilota è in esecuzione: vale dal prossimo punto di controllo.",
        unsupported: "Questo server personale è troppo vecchio per fare queste domande. Aggiornalo (Impostazioni › Server personale) per usarle.",
        stageHint: {
          planning: "Il piano dei capitoli.",
          scripting: "Le scene di ogni capitolo.",
          writing: "La prosa e la sua revisione.",
        },
      },
      panel: {
        title: "Il direttore chiede le tue scelte",
        chapter: "capitolo {{chapter}}",
        round: "giro {{round}}",
        stage: { planning: "Pianificazione", scripting: "Sceneggiatura", writing: "Scrittura" },
        trigger: { loop: "fine di un ciclo", chapter: "fine del capitolo" },
        intro: "L'esecuzione aspetta te. Scegli una risposta per ogni domanda, o scrivi la tua; una domanda lasciata com'è vale come la risposta consigliata.",
        question: "Domanda {{number}} di {{total}}",
        kind: { recommended: "Consigliata", valid: "Valida", bold: "Fuori dagli schemi" },
        own: "Scrivi la tua risposta",
        ownLabel: "La tua risposta alla domanda {{number}}",
        ownHelp: "Le tue parole prevalgono sulle opzioni. Il direttore le segue come sono scritte.",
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
