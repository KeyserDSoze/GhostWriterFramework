/** Testi degli ambiti del Copilot del pacchetto di lavoro app (vedi `@/i18n/copilotScopes`): titolo, sintesi, capacità, esempi e spunti dell'ambito di ogni pagina. */
const copilotScopesAppIt = {
  copilotScopes: {
    scopes: {
      books: {
        title: "I tuoi libri",
        summary: "La tua libreria di progetti, libri e saghe: te li elenco con i loro id e la lingua, ti spiego come aprire, aggiungere o collegare un libro e creo con te un nuovo progetto (un libro, o una saga con i suoi primi volumi, in UN solo passo che confermi). Non viene creato nulla prima della tua conferma e non si usano crediti AI.",
        cap: {
          "explain-books": "Spiegare come aprire un libro, aggiungerne uno nuovo o collegarne uno da GitHub.",
          "read-projects": "Dirti quali progetti hai, con i loro libri e le loro saghe (nomi, cartelle, lingua, ordine di lettura).",
          "read-sagas": "Dirti quali saghe hai e i loro volumi in ordine di lettura.",
          "create-project": "Creare un nuovo progetto con un libro, o più libri, in UNA sola scheda che confermi; non viene creato nulla prima, e non si usano crediti AI.",
          "create-saga": "Pianificare con te una nuova saga (cos'è, i suoi primi volumi, il pubblico, cosa condividono i volumi) e proporre la saga CON il suo primo volume (o i primi) in UNA sola scheda: vedi cosa verrà creato e confermi."
        },
        ex: {
          "explain-books": "Come aggiungo un libro da GitHub?",
          "read-projects": "Quali progetti ho, e cosa c'è dentro?",
          "read-sagas": "Quali saghe ho, e cosa c'è dentro?",
          "create-project": "Crea un nuovo libro che si chiama Alessandro, in italiano.",
          "create-saga": "Crea una saga La storia dei nomi con il primo volume Alessandro, per lettori dagli 8 ai 13 anni."
        },
        starter: {
          createSaga: {
            label: "Crea una saga con il primo volume",
            prompt: "Voglio creare una nuova saga con il suo primo volume. Aiutami a pianificarla: di cosa parla, per chi è, come si chiama il primo volume?"
          },
          listProjects: {
            label: "I miei progetti",
            prompt: "Quali progetti ho, e cosa c'è dentro?"
          }
        }
      },
      "add-book": {
        title: "Aggiungi un libro o una saga",
        summary: "La pagina che aggiunge un libro o una saga: ti spiego le scelte e creo con te un nuovo progetto (un libro, o una saga con i suoi primi volumi) in UNA sola scheda che confermi, senza costi. Per aggiungere un libro o un volume a un progetto che esiste, apri il progetto o la saga e chiedimelo lì.",
        cap: {
          "explain-add-book": "Spiegare come creare un libro, collegarne uno da GitHub o iniziare una saga.",
          "read-projects": "Dirti quali progetti hai, con i loro libri e le loro saghe (nomi, cartelle, lingua, ordine di lettura).",
          "read-sagas": "Dirti quali saghe hai e i loro volumi in ordine di lettura.",
          "create-project": "Creare un nuovo progetto con un libro, o più libri, in UNA sola scheda che confermi; non viene creato nulla prima, e non si usano crediti AI.",
          "create-saga": "Pianificare con te una nuova saga (cos'è, i suoi primi volumi, il pubblico, cosa condividono i volumi) e proporre la saga CON il suo primo volume (o i primi) in UNA sola scheda: vedi cosa verrà creato e confermi."
        },
        ex: {
          "explain-add-book": "Che differenza c'è tra un libro locale e uno su GitHub?",
          "read-projects": "Quali progetti ho, e cosa c'è dentro?",
          "read-sagas": "Quali saghe ho, e cosa c'è dentro?",
          "create-project": "Crea un nuovo libro che si chiama Alessandro, in italiano.",
          "create-saga": "Crea una saga La storia dei nomi con il primo volume Alessandro, per lettori dagli 8 ai 13 anni."
        },
        starter: {
          createSaga: {
            label: "Crea una saga con il primo volume",
            prompt: "Voglio creare una nuova saga con il suo primo volume. Aiutami a pianificarla: di cosa parla, per chi è, come si chiama il primo volume?"
          },
          howBook: {
            label: "Come aggiungo un libro?",
            prompt: "Come aggiungo un nuovo libro?"
          }
        }
      },
      project: {
        title: "Progetto",
        summary: "Un progetto è un solo repository che contiene libri e saghe. Qui lo leggo (nomi, id, cartelle, lingua, ordine di lettura) e, in un passo che confermi, ci aggiungo un libro o una saga, aggiungo un libro a una saga, tolgo un volume da una saga (il libro resta) o rinomino un libro o una saga. Quello che aggiungo usa la lingua del progetto.",
        cap: {
          "explain-project": "Spiegare cos'è un progetto e cosa sono i suoi libri e le sue saghe.",
          "read-projects": "Dirti i libri e le saghe di questo progetto con cartelle, lingua e ordine di lettura.",
          "add-book": "Aggiungere un nuovo libro al progetto (o un nuovo volume a una saga) con una scheda che confermi: la sua cartella, i suoi file e l'elenco del progetto cambiano in un solo cambiamento, nella lingua del progetto.",
          "add-saga": "Aggiungere una nuova saga al progetto con una scheda che confermi.",
          "add-volume": "Rendere volume di una saga un libro del progetto che non è in nessuna saga.",
          "remove-volume": "Togliere un volume da una saga: il libro e i suoi file restano. Confermi tu; a voce chiedo due volte.",
          rename: "Cambiare il titolo di un libro o di una saga: il suo file, l'elenco del progetto e la tua libreria cambiano insieme; la cartella mantiene il suo nome.",
          "open-pages": "Aprire una pagina del progetto, di un libro o di una saga."
        },
        ex: {
          "explain-project": "Cos'è un progetto?",
          "read-projects": "Che libri e che saghe ha questo progetto?",
          "add-book": "Aggiungi a questo progetto un libro che si chiama Marta.",
          "add-saga": "Aggiungi a questo progetto una saga che si chiama Luoghi.",
          "add-volume": "Fai del libro Marta il prossimo volume della saga.",
          "remove-volume": "Togli il volume Marta dalla saga.",
          rename: "Rinomina il libro Marta in Marta e il fiume."
        },
        starter: {
          whatIn: {
            label: "Cosa c'è in questo progetto?",
            prompt: "Che libri e che saghe ha questo progetto, e in che ordine?"
          },
          addBook: {
            label: "Aggiungi un libro",
            prompt: "Voglio aggiungere un nuovo libro a questo progetto. Aiutami: come si chiama, ed è un volume di una saga?"
          },
          addSaga: {
            label: "Aggiungi una saga",
            prompt: "Voglio aggiungere una nuova saga a questo progetto."
          }
        }
      },
      app: {
        title: "L'app",
        summary: "La tua guida all'app Narrarium: a cosa serve ogni pagina, dove trovare le cose e come cominciare.",
        cap: {
          "explain-app": "Spiegare a cosa serve una pagina dell'app e dove trovare un'impostazione o una funzione."
        },
        ex: {
          "explain-app": "Dove trovo la cronologia delle chat?"
        }
      },
      settings: {
        title: "Impostazioni",
        summary: "Impostazioni: leggo ciò che è impostato (mai chiavi, token o password) e spiego ogni scheda. Cambio solo la rotta di un task AI, verso un modello che hai configurato, se confermi.",
        cap: {
          "read-config": "Dirti cosa è configurato: integrazioni e modelli AI, quale task ha una rotta, i limiti, gli strumenti del Copilot spenti. Le chiavi solo come impostate o no.",
          "read-sync": "Dirti lo stato della sincronizzazione di questo libro con GitHub: cosa non è ancora pubblicato, quando è stato controllato GitHub l'ultima volta.",
          "explain-settings": "Spiegare ogni scheda delle Impostazioni (integrazioni AI, router, strumenti, GitHub, voce…) e dove cambiare ciò che vuoi.",
          "change-route": "Cambiare il modello che usa un task AI, tra le integrazioni e i modelli che hai già configurato: ti mostro la differenza di prezzo, confermi tu e puoi rimettere com'era. Mai chiavi, nuove integrazioni, limiti o strumenti."
        },
        ex: {
          "read-config": "Quale modello serve il Copilot?",
          "read-sync": "Il mio libro è pubblicato su GitHub?",
          "explain-settings": "Quale scheda imposta il modello del Copilot?",
          "change-route": "Usa il modello più economico per i Provocatori."
        },
        starter: {
          config: {
            label: "Tell me how my AI integrations and router are set up now.",
            prompt: "Dimmi come sono impostati ora le mie integrazioni AI e il router."
          },
          router: {
            label: "Which model does each task of the AI router use?",
            prompt: "Quale modello usa ogni task del router AI?"
          },
          sync: {
            label: "Is everything of this book published to GitHub?",
            prompt: "È tutto pubblicato su GitHub per questo libro?"
          }
        },
        ctx: {
          config: "Le impostazioni, senza alcuna chiave o token"
        }
      },
      costs: {
        title: "Costi",
        summary: "Costi: leggo cosa ha speso l'AI e spiego perché, per task, modello, libro e giorno, rispetto ai tuoi budget. Budget e limiti li cambi tu; posso proporre un modello più economico per un task, che confermi tu.",
        cap: {
          "read-costs": "Dirti cosa ha speso l'AI e perché: per origine, task, modello, libro e giorno, e a che punto sono i budget.",
          "explain-budgets": "Spiegare come funzionano budget, avvisi e limiti, e cosa significa una riga di costo.",
          "change-route": "Cambiare il modello che usa un task AI, tra quelli che hai già configurato, mostrando la differenza di prezzo; confermi tu e puoi rimettere com'era."
        },
        ex: {
          "read-costs": "Perché ho speso così tanto con l'autopilota questo mese?",
          "explain-budgets": "Cosa succede quando si raggiunge un budget?",
          "change-route": "Usa un modello più economico per gli audit."
        },
        starter: {
          month: {
            label: "How much did the AI spend this month, and on what?",
            prompt: "Quanto ha speso l'AI questo mese, e per cosa?"
          },
          why: {
            label: "Why did I spend so much? Which task and model cost the most?",
            prompt: "Perché ho speso così tanto? Quale task e quale modello sono costati di più?"
          },
          budgets: {
            label: "How do my budgets stand right now?",
            prompt: "A che punto sono i miei budget ora?"
          }
        },
        ctx: {
          costs: "Il registro di ciò che ha speso l'AI, per origine, task, modello, libro e giorno, e i tuoi budget"
        }
      },
      "autopilot-hub": {
        title: "Autopilota",
        summary: "La panoramica dell'autopilota sui tuoi libri: spiego cosa fa e come aprire il pilota di un libro.",
        cap: {
          "explain-autopilot-hub": "Spiegare cosa fa l'autopilota e quale pilota di un libro aprire."
        },
        ex: {
          "explain-autopilot-hub": "Cosa fa l'autopilota per i miei libri?"
        }
      },
      overview: {
        title: "Panoramica del libro",
        summary: "La panoramica di questo libro: a che punto è e cosa ti aspetta. Rispondo dai tuoi file e dal pilota, e ti indico la pagina dove si fa ogni cosa. Posso anche aggiungere un libro o una saga al progetto di questo libro, o un volume a una saga, con una scheda che confermi (chiedimelo).",
        cap: {
          "explain-overview": "Dire a che punto è il libro e quale pagina aprire dopo.",
          "read-pilot": "Dirti cosa sta facendo l'autopilota: le fasi, l'avanzamento e cosa resta.",
          "read-next": "Dirti di cosa ha bisogno ora il libro, dal prossimo passo del pilota e da ciò che ti aspetta.",
          "search-book": "Cercare nel libro un nome, una scena o un fatto.",
          "open-pages": "Aprire una pagina del libro."
        },
        ex: {
          "explain-overview": "A che punto è il mio libro?",
          "read-pilot": "Cosa sta facendo l'autopilota?",
          "read-next": "Cosa devo fare adesso?"
        },
        starter: {
          next: {
            label: "What should I do next on this book?",
            prompt: "Cosa devo fare adesso su questo libro?"
          },
          doing: {
            label: "What is the autopilot doing and what will it do next?",
            prompt: "Cosa sta facendo l'autopilota e cosa farà dopo?"
          }
        },
        ctx: {
          pilot: "Il pilota dell'autopilota: le fasi, l'avanzamento e il prossimo passo"
        }
      },
      saga: {
        title: "Saga",
        summary: "La pagina della saga: ne leggo i volumi, aggiungo un nuovo volume o un libro che c'è già, tolgo un volume (il libro resta), la rinomino, e propongo modifiche alla saga stessa (la descrizione, lo stato o il ruolo di un volume, l'ordine di lettura, la Costituzione) che rivedi e applichi. Un volume è un libro del progetto della saga, nella lingua del progetto.",
        cap: {
          "explain-saga": "Spiegare come sono collegati i libri di una saga e cosa mostra la pagina della saga.",
          "read-sagas": "Dirti i volumi di questa saga in ordine di lettura, e la sua descrizione.",
          "change-saga": "Cambiare la saga: la descrizione, lo stato o il ruolo di un volume, l'ordine di lettura, nuove voci della Costituzione. Rivedi le modifiche e le applichi; non viene scritto nulla prima.",
          "add-book": "Aggiungere un nuovo volume: un nuovo libro nel progetto di questa saga, con una scheda che confermi (la sua cartella, i suoi file e gli elenchi cambiano in un solo cambiamento).",
          "add-volume": "Rendere volume di questa saga un libro del progetto che non è in nessuna saga.",
          "remove-volume": "Togliere un volume dalla saga: il libro e i suoi file restano. Confermi tu; a voce chiedo due volte.",
          rename: "Cambiare il titolo della saga o di un volume.",
          "create-saga": "Pianificare un'altra nuova saga (con il suo primo volume) e proporla in una sola scheda: confermi e viene creata senza costi.",
          "open-pages": "Aprire una pagina del libro."
        },
        ex: {
          "explain-saga": "Come sono collegati i libri della mia saga?",
          "read-sagas": "Quali sono i volumi di questa saga?",
          "change-saga": "Aggiungi alla Costituzione che il protagonista è sempre l'omonimo del volume.",
          "add-book": "Aggiungi un secondo volume che si chiama Marta.",
          "add-volume": "Aggiungi come volume di questa saga il libro Giulia, che c'è già nel progetto.",
          "remove-volume": "Togli il volume Marta da questa saga.",
          rename: "Rinomina la saga in La storia dei nomi.",
          "create-saga": "Pianifica una seconda saga sui luoghi, con il primo volume Roma."
        },
        starter: {
          volumes: {
            label: "I suoi volumi",
            prompt: "Quali sono i volumi di questa saga, in ordine di lettura?"
          },
          constitution: {
            label: "Fissa le regole della saga",
            prompt: "Aiutami a scrivere le regole che tutti i volumi di questa saga condividono, e proponile per la sua Costituzione."
          },
          firstVolume: {
            label: "Aggiungi un volume",
            prompt: "Aggiungi un nuovo volume a questa saga. Chiedimi il titolo."
          }
        }
      },
      memory: {
        title: "Memoria del libro",
        summary: "La memoria del libro, tenuta dalla macchina: la leggo e la spiego, non la modifico mai.",
        cap: {
          "explain-memory": "Spiegare cosa contiene la memoria del libro e come viene tenuta.",
          "read-memory": "Leggere cosa è stato deciso e perché, per un capitolo o un tema."
        },
        ex: {
          "explain-memory": "Cosa contiene la memoria del libro?",
          "read-memory": "Cosa abbiamo deciso sul finale, e perché?"
        }
      },
      annotations: {
        title: "Annotazioni",
        summary: "Le tue annotazioni sul libro: le leggo per capitolo e stato e ne cambio lo stato per te, una o tante insieme, in una revisione che puoi annullare. Non cancello né riscrivo mai una nota.",
        cap: {
          "explain-annotations": "Spiegare come funzionano le annotazioni.",
          "read-annotations": "Elencare le annotazioni del libro o di un capitolo per stato o etichetta: cosa è aperto, rimandato, gestito o scartato.",
          "set-annotation-status": "Cambiare lo stato di un'annotazione o di molte (per esempio tutte quelle aperte di un capitolo) in un'unica revisione; la applichi tu e puoi annullarla.",
          "create-note": "Scrivere una nota sul libro dalle tue parole (usa crediti AI)."
        },
        ex: {
          "explain-annotations": "Come aggiungo una nota a un capitolo?",
          "read-annotations": "Quali annotazioni del capitolo 3 sono ancora aperte?",
          "set-annotation-status": "Segna come risolte tutte le annotazioni aperte del capitolo 3.",
          "create-note": "Annota che la scena del porto vuole più nebbia."
        }
      },
      export: {
        title: "Esporta",
        summary: "Esportare il libro: spiego i formati e le opzioni.",
        cap: {
          "explain-export": "Spiegare i formati di esportazione e cosa fa ogni opzione.",
          "open-pages": "Aprire una pagina del libro."
        },
        ex: {
          "explain-export": "Quale formato devo esportare per un e-reader?"
        }
      },
      reader: {
        title: "Lettore",
        summary: "La vista di lettura del libro, come la vedono i lettori: spiego com'è fatta e come muoversi.",
        cap: {
          "explain-reader": "Spiegare come funziona la vista di lettura e come muoversi tra i capitoli.",
          "open-pages": "Aprire una pagina del libro."
        },
        ex: {
          "explain-reader": "Come si spostano i lettori tra i capitoli?"
        }
      },
      "book-settings": {
        title: "Impostazioni del libro",
        summary: "Le impostazioni di questo libro: leggo ciò che il libro dice di sé (titolo, lingua, descrizione) e le opzioni di questo dispositivo (mai un token o una chiave), e cambio titolo, lingua e descrizione in una revisione che applichi e puoi annullare. Connessione, ramo, esportazione e opzioni dell'audit si cambiano in questa pagina.",
        cap: {
          "explain-book-settings": "Spiegare le impostazioni del libro e quale cambiare per ciò che vuoi.",
          "read-book-settings": "Dirti titolo, lingua e descrizione del libro, e le impostazioni di questo dispositivo (audit, presentazione); mai un token o una chiave.",
          "change-book-settings": "Cambiare titolo, lingua o descrizione del libro; rivedi la modifica, la applichi e puoi annullarla.",
          "open-pages": "Aprire una pagina del libro."
        },
        ex: {
          "explain-book-settings": "Dove cambio la lingua del libro?",
          "read-book-settings": "Quali sono il titolo e la lingua del libro?",
          "change-book-settings": "Cambia il titolo del libro in Il porto di vetro."
        }
      },
      audit: {
        title: "Audit",
        summary: "L'audit del libro: i rilievi, il loro stato e come trattarli.",
        cap: {
          "explain-audit": "Spiegare l'audit e cosa significa ogni rilievo.",
          "open-audit": "Mostrare i rilievi dell'audit (apre la pagina Audit, filtrata dalle tue parole).",
          "read-findings": "Elencare i rilievi dei rapporti salvati per capitolo, gravità, categoria o stato.",
          "run-audit": "Eseguire o aggiornare l'audit; usa crediti AI dopo la tua conferma.",
          "set-finding-status": "Segnare un rilievo come risolto, accettato o di nuovo aperto; confermi tu prima che venga salvato.",
          "set-findings-status": "Cambiare lo stato di molti rilievi insieme (per esempio quelli di stile a bassa gravità di un capitolo, come ignorati) in un'unica revisione; la applichi tu e puoi annullarla."
        },
        ex: {
          "explain-audit": "Cosa controlla questo audit?",
          "open-audit": "Mostrami i rilievi aperti sulla continuità.",
          "read-findings": "Quanti rilievi del capitolo 3 sono ancora aperti, per gravità?",
          "set-findings-status": "Segna come ignorati tutti i rilievi di stile a bassa gravità del capitolo 3.",
          "run-audit": "Esegui l'audit di questo capitolo."
        }
      },
      autopilot: {
        title: "Autopilota",
        summary: "Il pilota dell'autopilota di questo libro: ne leggo fasi, avanzamento, piano e cosa farà dopo, e li spiego. Non lo avvio, non lo metto in pausa e non lo fermo mai, e non tocco le sue impostazioni di consenso; posso proporre una modifica del suo piano, che confermi tu e che l'autopilota può comunque rifiutare.",
        cap: {
          "read-pilot": "Dirti cosa sta facendo l'autopilota: le sei fasi, le loro squadre e l'avanzamento, i limiti del piano, cosa resta e quanto può costare.",
          "read-next": "Dirti cosa farà dopo: cosa fa il pulsante principale e se aspetta te.",
          "change-plan": "Cambiare il piano: accendere o spegnere una fase, scegliere la squadra di una fase, dove si ferma, come valida, se chiede prima di ogni fase, o i capitoli. Confermi tu; il motore può rifiutare, con il suo motivo. Mai il consenso del Direttore né il budget.",
          "explain-where": "Dire quale pulsante o scheda avvia, mette in pausa o cambia il piano; lo premi tu, non io.",
          "open-pages": "Aprire la pagina di una fase (lo Studio, Scripting o Scrittura)."
        },
        ex: {
          "change-plan": "Fermati dopo la fase di progetto.",
          "read-pilot": "Cosa sta facendo l'autopilota e cosa farà dopo?",
          "read-next": "Cosa fa il pulsante principale?"
        },
        starter: {
          doing: {
            label: "What is the autopilot doing right now?",
            prompt: "Cosa sta facendo l'autopilota in questo momento?"
          },
          next: {
            label: "What will the autopilot do next, and does it wait on me?",
            prompt: "Cosa farà dopo l'autopilota, e aspetta me?"
          },
          left: {
            label: "How much is left to do, and what could it cost?",
            prompt: "Quanto resta da fare, e quanto potrebbe costare?"
          },
          change: {
            label: "How do I change the plan of the autopilot?",
            prompt: "Come cambio il piano dell'autopilota?"
          }
        },
        ctx: {
          pilot: "Il pilota: le fasi, le loro squadre e l'avanzamento, i limiti del piano e il prossimo passo; mai le impostazioni di consenso dell'autore"
        }
      },
      research: {
        title: "Ricerca",
        summary: "La ricerca di questo libro: note e fonti. Le leggo, le modifico o le rimuovo in una revisione che puoi annullare, cerco cose online e ne ricavo schede di canone, ogni volta con la tua conferma.",
        cap: {
          "edit-research": "Cambiare il titolo o il testo di un file di ricerca, o aggiungervi qualcosa; rivedi la modifica e puoi annullarla (un'istantanea di Wikipedia non si modifica mai).",
          "remove-research": "Rimuovere file di ricerca; ognuno compare come riga rimossa nella revisione, che applichi tu e puoi annullare.",
          "read-research": "Leggere un file di ricerca, o elencare la ricerca del libro.",
          "search-book": "Trovare dove il libro usa già ciò che dice una nota di ricerca.",
          "deep-research": "Cercare un argomento online e salvare un nuovo file di ricerca; usa crediti AI dopo la tua conferma.",
          "create-from-research": "Ricavare un personaggio, un luogo, una fazione o un oggetto da un file di ricerca; lo rivedi prima.",
          "open-pages": "Aprire un file di ricerca o un'altra pagina del libro."
        },
        ex: {
          "edit-research": "Aggiungi a questa nota di ricerca che la gilda si riuniva il venerdì.",
          "read-research": "Riassumi questa nota di ricerca.",
          "search-book": "Dove il libro cita la gilda del porto?",
          "deep-research": "Cerca come lavorava un pilota di porto dell'Ottocento.",
          "create-from-research": "Crea un personaggio da questo file di ricerca."
        },
        starter: {
          summarize: {
            label: "Summarize this research note for me.",
            prompt: "Riassumimi questa nota di ricerca."
          },
          online: {
            label: "Research this topic online and save what you find.",
            prompt: "Cerca online questo argomento e salva ciò che trovi."
          },
          make: {
            label: "Make a canon entry from this research file.",
            prompt: "Crea una scheda di canone da questo file di ricerca."
          },
          use: {
            label: "Where does the book already use what this note says?",
            prompt: "Dove il libro usa già ciò che dice questa nota?"
          }
        },
        ctx: {
          files: "I file di ricerca del libro (research/, con le copie di Wikipedia) e quello aperto"
        }
      },
      "autopilot-settings": {
        title: "Impostazioni dell'autopilota",
        summary: "Le impostazioni dell'autopilota di questo libro: come revisiona, i budget, le pause e dove pubblica. Le leggo e le spiego; si salvano in questa pagina, mai da me.",
        cap: {
          "read-settings": "Dirti come sono impostate ora l'autopilota: budget, pause e come revisiona.",
          "explain-where": "Dire quale scheda di questa pagina cambia ciò che vuoi."
        },
        ex: {
          "read-settings": "Quanto può spendere l'autopilota?"
        },
        starter: {
          describe: {
            label: "Tell me how the autopilot is set up now.",
            prompt: "Dimmi come è impostato ora l'autopilota."
          },
          where: {
            label: "Which tab sets the autopilot's review rounds?",
            prompt: "Quale scheda imposta i round di revisione dell'autopilota?"
          },
          budget: {
            label: "How much money may the autopilot spend?",
            prompt: "Quanto denaro può spendere l'autopilota?"
          }
        },
        ctx: {
          settings: "Le impostazioni dell'autopilota e il brief che legge dalla Sinossi, mai il suo piano o i suoi segreti"
        }
      }
    }
  }
};

export default copilotScopesAppIt;
