/** Testi degli ambiti del Copilot del pacchetto di lavoro Brainstorm (vedi `@/i18n/copilotScopes`): titolo, sintesi, capacità, esempi e spunti dell'ambito di ogni pagina. */
const copilotScopesPlanningIt = {
  copilotScopes: {
    scopes: {
      "planning-synopsis": {
        title: "Pianificazione · Sinossi",
        summary: "La Sinossi, capitolo per capitolo: ragiono con te sul grande disegno del libro e propongo modifiche che controlli prima che si scriva qualcosa.",
        cap: {
          "explain-planning-synopsis": "Esplorare con te la Sinossi: idee nuove, struttura, ritmo e posta in gioco, come proposte da controllare.",
          "read-synopsis": "Leggere la Sinossi, una voce di capitolo, il riassunto di un capitolo scritto o una voce del canone.",
          "edit-synopsis": "Proporre modifiche alla Sinossi (aggiungere, spostare, unire o riscrivere voci): vedi la differenza e cosa farà l'autopilot prima di applicare.",
          "import-synopsis": "Trasformare in voci di capitolo una sinossi incollata, leggendola pochi capitoli alla volta.",
          "check-synopsis": "Controllare tutta la Sinossi per buchi, contraddizioni e fili lasciati aperti.",
          "save-notes": "Salvare nel libro gli appunti di questo brainstorming, come modifica che confermi.",
          "ask-room": "Chiedere ai Provocatori e ai Guardiani un secondo parere o un pre-mortem (costa crediti AI, e vedi quanto).",
        },
        ex: {
          "explain-planning-synopsis": "E se cambiasse la parte centrale del libro?",
          "read-synopsis": "Cosa dice la Sinossi del capitolo 4?",
          "edit-synopsis": "Sposta il capitolo 3 prima del capitolo 2",
          "check-synopsis": "Controlla la Sinossi cercando contraddizioni",
          "ask-room": "Chiedi alla stanza un pre-mortem di questo disegno",
        },
      },
      "planning-bible": {
        title: "Pianificazione · Bibbia",
        summary: "La Bibbia della storia: temi, pubblico, regole del mondo e fili. Ti aiuto a decidere e propongo cosa registrare.",
        cap: {
          "explain-planning-bible": "Aiutare a stabilire e registrare le decisioni della Bibbia: temi, regole del mondo e fili.",
          "edit-bible": "Proporre modifiche alla Bibbia condivisa: temi, pubblico, regole del mondo e fili, come modifica da controllare.",
          "capture-decisions": "Registrare ciò che abbiamo stabilito come decisioni del libro, con le domande rimaste aperte, perché le blocchi tu nella Bibbia.",
          "read-bible-sources": "Leggere la Sinossi e il canone per fondare la Bibbia su ciò che il libro dice già.",
          "ask-room": "Chiedere ai Provocatori e ai Guardiani un secondo parere (costa crediti AI, e vedi quanto).",
        },
        ex: {
          "explain-planning-bible": "Quali regole del mondo abbiamo fissato finora?",
          "edit-bible": "Aggiungi una regola del mondo: la magia ha sempre un prezzo",
          "capture-decisions": "Registra come decisioni ciò che abbiamo stabilito",
        },
      },
      "planning-studio": {
        title: "Pianificazione · Studio",
        summary: "Lo Studio: lo stato dell'ideazione di ogni capitolo, le esecuzioni e le proposte in attesa. Ti aiuto a guidarle, e ogni azione chiede prima la tua conferma.",
        cap: {
          "explain-planning-studio": "Spiegare lo stato di ogni capitolo nello Studio e cosa puoi fare dopo.",
          "unit-state": "Mostrare lo stato del progetto di ogni capitolo e confrontare una proposta in attesa con la versione attuale.",
          "start-design-run": "Proporre un giro di Ideazione per un capitolo o per tutto il libro con una squadra: la scheda mostra la stima dei costi e nulla parte finché non confermi.",
          "consolidate-design": "Consolidare o riaprire il progetto dei capitoli, e mantenere o usare una proposta in attesa, ogni volta con una modifica che confermi.",
          "design-instructions": "Aggiungere, modificare o disattivare un'istruzione persistente per il progetto del libro o di un capitolo.",
          "improve-proposals": "Rigenerare una proposta con le tue indicazioni, o unire due versioni (costa crediti AI, mostrati prima della conferma).",
          "ask-judges": "Chiedere ai lettori simulati o al Direttore di giudicare una proposta rispetto alla versione attuale (costa crediti AI, mostrati prima della conferma).",
          "control-run": "Annullare, continuare o riprendere un'esecuzione dello Studio: la scheda mostra l'esecuzione com'è ora e come sarà, con chiamate e costo quando fa lavorare di nuovo gli agenti.",
          "restore-design": "Ripristinare una versione della Sinossi e della Bibbia dalla cronologia del design: la scheda elenca ogni file che cambia, prima e dopo; i file attuali vengono prima conservati.",
        },
        ex: {
          "explain-planning-studio": "A che punto è ogni capitolo nello Studio?",
          "start-design-run": "Avvia un giro di ideazione per il capitolo 2",
          "consolidate-design": "Consolida il progetto dei capitoli da 1 a 3",
          "control-run": "Riprendi l'esecuzione in pausa del capitolo 3",
          "restore-design": "Ripristina l'ultima versione salvata della Sinossi",
        },
      },
      "planning-network": {
        title: "Pianificazione · Rete",
        summary: "La rete narrativa: fili, preparazioni, risoluzioni e chi sa cosa. La leggo e ti aiuto a vedere le lacune.",
        cap: {
          "explain-planning-network": "Leggere la rete narrativa e indicare fili sciolti e risoluzioni mancanti.",
          "read-network": "Leggere la rete narrativa intorno a un capitolo o a un filo: preparazioni, risoluzioni e chi sa cosa.",
          "read-synopsis": "Leggere la Sinossi per confrontare la rete con il piano.",
        },
        ex: {
          "explain-planning-network": "Quali fili sono ancora aperti?",
          "read-network": "Quali fili del capitolo 5 sono ancora aperti?",
        },
      },
      "planning-memory": {
        title: "Pianificazione · Memoria",
        summary: "La memoria del disegno del libro: cosa si è deciso e perché. La leggo e la spiego, e posso proporre di dimenticare un record, promuoverne uno a esecuzione o annullare una modifica applicata, ogni volta con una scheda che confermi. La memoria del libro, tenuta dalla macchina, non la modifico mai.",
        cap: {
          "explain-planning-memory": "Leggere e spiegare cosa si è deciso e perché, dalla memoria del disegno.",
          "read-memory": "Leggere la memoria editoriale: idee e rilievi con ciò che si è deciso e perché.",
          "change-memory": "Proporre di dimenticare record della memoria editoriale, di trasformarne uno in un'esecuzione editoriale (costo mostrato) o di annullare un insieme di modifiche applicato: ogni volta con una scheda che confermi.",
        },
        ex: {
          "explain-planning-memory": "Perché abbiamo lasciato la seconda sottotrama?",
          "read-memory": "Cosa abbiamo deciso sulla seconda sottotrama?",
          "change-memory": "Dimentica l'idea sul faro",
        },
      },
    },
  },
};

export default copilotScopesPlanningIt;
