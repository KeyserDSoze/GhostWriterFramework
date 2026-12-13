/** Testi degli ambiti del Copilot del pacchetto di lavoro app (vedi `@/i18n/copilotScopes`): titolo, sintesi, capacità, esempi e spunti dell'ambito di ogni pagina. */
const copilotScopesAppIt = {
  copilotScopes: {
    scopes: {
      books: {
        title: "I tuoi libri",
        summary: "L'elenco dei tuoi libri: posso spiegarti come aprire, aggiungere o collegare un libro.",
        cap: {
          "explain-books": "Spiegare come aprire un libro, aggiungerne uno nuovo o collegarne uno da GitHub."
        },
        ex: {
          "explain-books": "Come aggiungo un libro da GitHub?"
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
        summary: "Impostazioni: leggo ciò che è impostato (mai chiavi, token o password) e spiego ogni scheda. Non cambio io le impostazioni.",
        cap: {
          "read-config": "Dirti cosa è configurato: integrazioni e modelli AI, quale task ha una rotta, i limiti, gli strumenti del Copilot spenti. Le chiavi solo come impostate o no.",
          "read-sync": "Dirti lo stato della sincronizzazione di questo libro con GitHub: cosa non è ancora pubblicato, quando è stato controllato GitHub l'ultima volta.",
          "explain-settings": "Spiegare ogni scheda delle Impostazioni (integrazioni AI, router, strumenti, GitHub, voce…) e dove cambiare ciò che vuoi."
        },
        ex: {
          "read-config": "Quale modello serve il Copilot?",
          "read-sync": "Il mio libro è pubblicato su GitHub?",
          "explain-settings": "Quale scheda imposta il modello del Copilot?"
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
        summary: "Costi: leggo cosa ha speso l'AI e spiego perché, per task, modello, libro e giorno, rispetto ai tuoi budget. Spiego soltanto: budget e limiti li cambi tu.",
        cap: {
          "read-costs": "Dirti cosa ha speso l'AI e perché: per origine, task, modello, libro e giorno, e a che punto sono i budget.",
          "explain-budgets": "Spiegare come funzionano budget, avvisi e limiti, e cosa significa una riga di costo."
        },
        ex: {
          "read-costs": "Perché ho speso così tanto con l'autopilota questo mese?",
          "explain-budgets": "Cosa succede quando si raggiunge un budget?"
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
        summary: "La panoramica di questo libro: a che punto è e cosa ti aspetta. Rispondo dai tuoi file e dal pilota, e ti indico la pagina dove si fa ogni cosa.",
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
        summary: "La vista saga dei tuoi libri: spiego come sono legati i libri di una serie.",
        cap: {
          "explain-saga": "Spiegare come sono legati i libri di una saga e cosa mostra la pagina della saga.",
          "open-pages": "Aprire una pagina del libro."
        },
        ex: {
          "explain-saga": "Come sono legati i libri della mia saga?"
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
        summary: "Le tue note sul libro: spiego come funzionano e posso aiutarti ad annotarne una.",
        cap: {
          "explain-annotations": "Spiegare come funzionano le annotazioni.",
          "create-note": "Scrivere una nota sul libro dalle tue parole (usa crediti AI)."
        },
        ex: {
          "explain-annotations": "Come aggiungo una nota a un capitolo?",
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
        summary: "Le impostazioni di questo libro (titolo, lingua, predefiniti, repository): te le spiego. Le modifiche si fanno in questa pagina.",
        cap: {
          "explain-book-settings": "Spiegare le impostazioni del libro e quale cambiare per ciò che vuoi.",
          "open-pages": "Aprire una pagina del libro."
        },
        ex: {
          "explain-book-settings": "Dove cambio la lingua del libro?"
        }
      },
      audit: {
        title: "Audit",
        summary: "L'audit del libro: i rilievi, il loro stato e come trattarli.",
        cap: {
          "explain-audit": "Spiegare l'audit e cosa significa ogni rilievo.",
          "open-audit": "Mostrare i rilievi dell'audit (apre la pagina Audit, filtrata dalle tue parole).",
          "run-audit": "Eseguire o aggiornare l'audit; usa crediti AI dopo la tua conferma.",
          "set-finding-status": "Segnare un rilievo come risolto, accettato o di nuovo aperto; confermi tu prima che venga salvato."
        },
        ex: {
          "explain-audit": "Cosa controlla questo audit?",
          "open-audit": "Mostrami i rilievi aperti sulla continuità.",
          "run-audit": "Esegui l'audit di questo capitolo."
        }
      },
      autopilot: {
        title: "Autopilota",
        summary: "Il pilota dell'autopilota di questo libro: ne leggo fasi, avanzamento, piano e cosa farà dopo, e li spiego. Non lo avvio, non lo fermo e non lo cambio mai, e non tocco le sue impostazioni di consenso.",
        cap: {
          "read-pilot": "Dirti cosa sta facendo l'autopilota: le sei fasi, le loro squadre e l'avanzamento, i limiti del piano, cosa resta e quanto può costare.",
          "read-next": "Dirti cosa farà dopo: cosa fa il pulsante principale e se aspetta te.",
          "explain-where": "Dire quale pulsante o scheda avvia, mette in pausa o cambia il piano; lo premi tu, non io.",
          "open-pages": "Aprire la pagina di una fase (lo Studio, Scripting o Scrittura)."
        },
        ex: {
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
        summary: "La ricerca di questo libro: note e fonti. Le leggo, cerco cose online e ne ricavo schede di canone, ogni volta con la tua conferma.",
        cap: {
          "read-research": "Leggere un file di ricerca, o elencare la ricerca del libro.",
          "search-book": "Trovare dove il libro usa già ciò che dice una nota di ricerca.",
          "deep-research": "Cercare un argomento online e salvare un nuovo file di ricerca; usa crediti AI dopo la tua conferma.",
          "create-from-research": "Ricavare un personaggio, un luogo, una fazione o un oggetto da un file di ricerca; lo rivedi prima.",
          "open-pages": "Aprire un file di ricerca o un'altra pagina del libro."
        },
        ex: {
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
