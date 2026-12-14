/** Testi degli ambiti del Copilot del pacchetto di lavoro book (vedi `@/i18n/copilotScopes`): titolo, sintesi, capacità, esempi e spunti dell'ambito di ogni pagina. */
const copilotScopesBookIt = {
  copilotScopes: {
    scopes: {
      secrets: {
        title: "Segreti",
        summary: "Il segreto che hai aperto: lo leggo per te e lo confronto con i capitoli. Qui posso solo leggere: un segreto e la sua soglia di rivelazione si cambiano in questa pagina. Non rivelo mai un segreto prima del capitolo in cui può essere noto.",
        cap: {
          "read-secret": "Dirti cosa dice questo segreto, quando puoi vederlo (questa pagina, o un segreto di cui la storia ha raggiunto la soglia).",
          "check-threshold": "Controllare che nessun capitolo prima della soglia di rivelazione citi questo segreto.",
          "open-page": "Aprire la pagina di un segreto o di un'altra parte del libro.",
          "explain-secrets": "Spiegare come funzionano i segreti e le loro soglie di rivelazione.",
        },
        ex: {
          "read-secret": "Cosa dice questo segreto?",
          "check-threshold": "Qualche capitolo prima della rivelazione cita questo segreto?",
          "explain-secrets": "Quando i lettori possono scoprire questo segreto?",
        },
        starter: {
          when: { label: "Da quando è noto?", prompt: "Da quale capitolo è noto questo segreto, e dove viene rivelato?" },
          mentions: { label: "Controlla la soglia", prompt: "Controlla che nessun capitolo prima della soglia di rivelazione citi questo segreto." },
        },
        ctx: {
          secret: "Solo il segreto aperto, e solo quanto la sua soglia permette (mai un altro segreto)",
        },
      },
      timeline: {
        title: "Cronologia",
        summary: "L'evento della cronologia che hai aperto: lo leggo e confronto le sue date con i capitoli. Qui posso solo leggere: gli eventi si cambiano in questa pagina.",
        cap: {
          "read-event": "Dirti cosa dice questo evento della cronologia, o un altro evento per nome.",
          "check-dates": "Controllare che date e ordine degli eventi siano coerenti con i capitoli.",
          "open-page": "Aprire la pagina di un evento o di un'altra parte del libro.",
          "explain-timeline": "Spiegare come funzionano gli eventi della cronologia e le loro date.",
        },
        ex: {
          "read-event": "Cosa succede in questo evento, e chi c'è?",
          "check-dates": "I capitoli sono coerenti con la data di questo evento?",
          "explain-timeline": "Come colloco un evento sulla cronologia?",
        },
        starter: {
          event: { label: "Descrivi l'evento", prompt: "Descrivimi questo evento della cronologia: quando, chi, cosa segue." },
          dates: { label: "Controlla le date", prompt: "Controlla che le date della cronologia siano coerenti con i capitoli." },
        },
      },
      scripting: {
        title: "Scripting",
        summary: "Lo Scripting di questo libro: gli script di ogni capitolo. Ti dico a che punto è ogni capitolo e preparo modifiche, proposte ed esecuzioni che confermi, con il loro costo, prima che accada qualcosa.",
        cap: {
          status: "Dirti a che punto è lo script di ogni capitolo: da fare, in corso, in revisione, consolidato, cosa è da rivedere o in attesa.",
          "script-proposals": "Far scrivere al Ghostwriter gli script dei capitoli a partire dalla Sinossi, o avviare un giro di squadra (confermi tu, e vedi il costo).",
          consolidate: "Consolidare gli script che hai approvato, o riaprirli.",
          instructions: "Aggiungere, cambiare o spegnere istruzioni persistenti per il libro, un capitolo o una scena.",
          compare: "Confrontare una proposta con lo script attuale, scena per scena.",
          decide: "Tenere lo script attuale o usare una proposta in attesa.",
          merge: "Unire due versioni con il tuo prompt, o rifare una proposta.",
          ask: "Chiedere ai tuoi lettori o al Direttore di giudicare una versione (confermi tu, e vedi il costo).",
          "read-aloud": "Leggere ad alta voce un capitolo o una scena, o rileggere le ultime strofe.",
          "voice-rewrite": "Riscrivere le ultime strofe che hai sentito, o dare un sinonimo di una parola: ti rileggo la proposta e cambio il testo solo dopo il tuo sì (consuma crediti AI).",
          "explain-scripting": "Spiegare l'ambiente Scripting e come avanzano i suoi capitoli.",
        },
        ex: {
          status: "A che punto sono i capitoli?",
          "script-proposals": "Scrivi gli script dei capitoli da 3 a 5",
          consolidate: "Consolida gli script che ho approvato",
          instructions: "D'ora in poi, scene sotto le 600 parole",
          "read-aloud": "Leggi ad alta voce il capitolo 3",
          "explain-scripting": "Come scrivo lo script del capitolo 3?",
        },
        starter: {
          scripts: { label: "Scrivi gli script", prompt: "Scrivi gli script dei capitoli da 3 a 5." },
          consolidate: { label: "Consolida", prompt: "Consolida ciò che è approvato." },
          status: { label: "A che punto siamo?", prompt: "A che punto sono i capitoli nello Scripting?" },
          instruct: { label: "Aggiungi un'istruzione", prompt: "Aggiungi un'istruzione persistente per gli script di questo libro." },
        },
        ctx: {
          units: "A che punto sono i capitoli di questo ambiente, come li legge l'ambiente stesso (niente prosa)",
        },
      },
      writing: {
        title: "Scrittura",
        summary: "La Scrittura di questo libro: la prosa di ogni capitolo. Ti dico a che punto è ogni capitolo e preparo modifiche, proposte ed esecuzioni che confermi, con il loro costo, prima che accada qualcosa.",
        cap: {
          status: "Dirti a che punto è la prosa di ogni capitolo: da fare, in corso, in revisione, consolidata, cosa è da rivedere o in attesa.",
          "prose-proposals": "Far scrivere al Ghostwriter la prosa dei capitoli a partire dalla bozza o dallo script, o avviare un giro di squadra (confermi tu, e vedi il costo).",
          consolidate: "Consolidare la prosa che hai approvato, o riaprirla.",
          instructions: "Aggiungere, cambiare o spegnere istruzioni persistenti per il libro, un capitolo o una scena.",
          compare: "Confrontare una proposta con la prosa attuale, scena per scena.",
          decide: "Tenere la prosa attuale o usare una proposta in attesa.",
          merge: "Unire due versioni con il tuo prompt, o rifare una proposta.",
          ask: "Chiedere ai tuoi lettori o al Direttore di giudicare una versione (confermi tu, e vedi il costo).",
          "read-aloud": "Leggere ad alta voce un capitolo o una scena, o rileggere le ultime strofe.",
          "voice-rewrite": "Riscrivere le ultime strofe che hai sentito, o dare un sinonimo di una parola: ti rileggo la proposta e cambio il testo solo dopo il tuo sì (consuma crediti AI).",
          "explain-writing": "Spiegare l'ambiente Scrittura e come avanzano i suoi capitoli.",
        },
        ex: {
          status: "A che punto è la prosa?",
          "prose-proposals": "Scrivi la prosa del capitolo 4 a partire dal suo script",
          consolidate: "Consolida i capitoli da 1 a 3",
          instructions: "D'ora in poi, niente avverbi nelle battute di dialogo",
          "read-aloud": "Leggi ad alta voce il capitolo 3",
          "explain-writing": "Come passa un capitolo da bozza ad approvato?",
        },
        starter: {
          prose: { label: "Scrivi la prosa", prompt: "Scrivi la prosa del capitolo 4 a partire dal suo script." },
          consolidate: { label: "Consolida", prompt: "Consolida ciò che è approvato." },
          status: { label: "A che punto siamo?", prompt: "A che punto sono i capitoli nella Scrittura?" },
          instruct: { label: "Aggiungi un'istruzione", prompt: "Aggiungi un'istruzione persistente per la prosa di questo libro." },
        },
        ctx: {
          units: "A che punto sono i capitoli di questo ambiente, come li legge l'ambiente stesso (niente prosa)",
        },
      },
      chapter: {
        title: "Capitolo",
        summary: "Il capitolo in cui ti trovi: ti dico a che punto è, cambio titolo, riassunto e ghostwriter (rivedi ogni modifica; un capitolo congelato lo dice) e lo scrivo o lo valuto con gli strumenti che se ne occupano.",
        cap: {
          "write-chapter": "Scrivere questo capitolo, o uno nuovo, a partire dalla sua voce di Sinossi (confermi tu, e vedi il costo).",
          "add-scenes": "Aggiungere una scena (paragrafo) a questo capitolo.",
          "edit-chapter": "Cambiare titolo, riassunto o ghostwriter del capitolo.",
          "resume-evaluation": "Scrivere il riassunto e la valutazione; chiedere ai lettori, ai Provocatori o ai Guardiani.",
          "where-it-stands": "Dirti a che punto è: congelato o no, consolidato, cosa aspetta, le sue scene e la loro lunghezza.",
          audit: "Fare un audit del capitolo.",
          "open-audit": "Aprire i risultati del suo audit.",
          "read-aloud": "Leggere ad alta voce un capitolo o una scena, o rileggere le ultime strofe.",
          "voice-rewrite": "Riscrivere le ultime strofe che hai sentito, o dare un sinonimo di una parola: ti rileggo la proposta e cambio il testo solo dopo il tuo sì (consuma crediti AI).",
          "explain-chapter": "Spiegare cosa mostra questa pagina del capitolo e cosa puoi farci.",
        },
        ex: {
          "write-chapter": "Scrivi questo capitolo dalla sua voce di Sinossi",
          "add-scenes": "Aggiungi una scena in cui Mara arriva al molo",
          "edit-chapter": "Rinomina questo capitolo e dagli il ghostwriter Lyric",
          "resume-evaluation": "Scrivi il riassunto di questo capitolo",
          "where-it-stands": "Questo capitolo è congelato? Cosa aspetta?",
          audit: "Fai un audit di questo capitolo",
          "read-aloud": "Leggi ad alta voce il capitolo 3",
          "explain-chapter": "Cosa posso fare con questo capitolo?",
        },
        starter: {
          write: { label: "Scrivilo", prompt: "Scrivi questo capitolo a partire dalla sua voce di Sinossi." },
          status: { label: "A che punto è?", prompt: "Dimmi a che punto è questo capitolo." },
          resume: { label: "Scrivi il riassunto", prompt: "Scrivi il riassunto di questo capitolo." },
          retitle: { label: "Cambia titolo o voce", prompt: "Cambia il titolo di questo capitolo." },
        },
        ctx: {
          chapter: "Titolo, riassunto, ghostwriter, congelamento, voce di Sinossi e scene del capitolo con la loro lunghezza (la prosa solo se la chiedi)",
        },
      },
      paragraph: {
        title: "Scena",
        summary: "La scena (paragrafo) in cui ti trovi: la rifinisco, la continuo o la riscrivo tenendo coerenti le scene intorno, e ti propongo il nuovo testo da rivedere. Faccio anche ciò che faccio per il suo capitolo.",
        cap: {
          polish: "Riscrivere o rifinire questa scena (o il testo che hai selezionato), continuarla, o cambiarne tono o punto di vista, mantenendo i fatti.",
          "scene-context": "Dirti cosa viene prima e dopo questa scena, perché resti coerente.",
          script: "Scrivere uno script per questa scena.",
          draft: "Creare una bozza di questa scena su cui lavorare.",
          "evaluate-scene": "Valutare questa scena con i tuoi lettori.",
          split: "Aprire la pagina che divide questa scena in due.",
          "delete-scene": "Eliminare questa scena (confermi tu; di norma spento nelle Impostazioni).",
          "explain-paragraph": "Spiegare cosa mostra questa pagina della scena e cosa puoi farci.",
        },
        ex: {
          polish: "Rendi questa scena più asciutta, mantenendo ogni fatto",
          "scene-context": "Cosa succede prima e dopo questa scena?",
          script: "Scrivi uno script per questa scena",
          "explain-paragraph": "Cosa posso fare con questa scena?",
        },
        starter: {
          polish: { label: "Rifiniscila", prompt: "Rifinisci questa scena, mantenendo ogni fatto." },
          continue: { label: "Continuala", prompt: "Continua questa scena." },
          tone: { label: "Cambia tono", prompt: "Riscrivi questa scena con un tono più freddo e teso." },
          script: { label: "Scrivi lo script", prompt: "Scrivi uno script per questa scena." },
        },
        ctx: {
          scene: "La scena aperta, e i riassunti delle scene prima e dopo (mai un capitolo successivo)",
        },
      },
      "canon-entity": {
        title: "Scheda del canone",
        summary: "Il personaggio, luogo, fazione o oggetto che hai aperto: lo leggo, propongo modifiche ai suoi fatti e alla sua descrizione e creo nuove schede, sempre da rivedere. I segreti e la cronologia hanno le loro pagine.",
        cap: {
          "read-entry": "Dirti cosa dice il canone su questa scheda, o su un'altra per nome.",
          "edit-entry": "Cambiare i fatti, gli alias o la descrizione di questa scheda.",
          "create-entries": "Creare nuovi personaggi, luoghi, fazioni o oggetti da un breve schema (fino a 8 per volta).",
          "from-research": "Creare una scheda a partire da un file di ricerca del libro.",
          "check-facts": "Controllare un fatto di questa scheda con i capitoli.",
          "explain-canon": "Spiegare come le schede del canone si collegano ai capitoli.",
        },
        ex: {
          "read-entry": "Cosa sappiamo del passato di questo personaggio?",
          "edit-entry": "Aggiungi un alias e asciuga la descrizione",
          "create-entries": "Crea un personaggio: Ilan, un pescatore che deve un favore a Mara",
          "from-research": "Crea un luogo dalla mia ricerca sul vecchio porto",
          "check-facts": "I capitoli sono coerenti sull'età di questo personaggio?",
        },
        starter: {
          describe: {
            label: "Descrivilo",
            prompt: "Descrivimi questa scheda come la riporta il canone.",
          },
          facts: {
            label: "Correggi un fatto",
            prompt: "Cambia un fatto di questa scheda.",
          },
          aliases: {
            label: "Aggiungi un alias",
            prompt: "Aggiungi un alias a questa scheda.",
          },
          create: {
            label: "Crea una nuova scheda",
            prompt: "Crea un nuovo personaggio per il canone: ",
          },
        },
        ctx: {
          entry: "La scheda aperta per intero, e altre del canone per nome (mai un segreto)",
        },
      },
    },
  },
};

export default copilotScopesBookIt;
