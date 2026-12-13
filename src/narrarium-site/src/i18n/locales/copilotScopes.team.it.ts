/** Testi degli ambiti del Copilot del pacchetto di lavoro team (vedi `@/i18n/copilotScopes`): titolo, sintesi, capacità, esempi e spunti dell'ambito di ogni pagina. */
const copilotScopesTeamIt = {
  copilotScopes: {
    scopes: {
      team: {
        title: "Team",
        summary: "Il team del libro: direttore, Brainstormer, ghostwriter, Provocatori, Guardiani, ricercatori, revisori, lettori e squadre. Spiego chi fa cosa; i cambiamenti si fanno nella pagina di ciascun membro.",
        cap: {
          "explain-team": "Spiegare chi c'è nel team e cosa fa ciascuno, e quale pagina lo cambia.",
          "read-team": "Dirti quanti membri ha ogni famiglia, chi è acceso e quale è quello del libro.",
          "open-member": "Aprire la pagina di un membro del team, per cambiarlo lì.",
        },
        ex: {
          "explain-team": "Chi c'è nel mio team e cosa fa?",
          "read-team": "Chi c'è nel mio team in questo momento?",
        },
        starter: {
          who: {
            label: "Chi c'è nel team?",
            prompt: "Dimmi chi c'è nel team di questo libro e cosa fa ogni membro.",
          },
          whereChange: {
            label: "Dove lo cambio?",
            prompt: "In quale pagina cambio i Provocatori, e cosa puoi fare lì?",
          },
        },
        ctx: {
          members: "Quanti membri ha ogni famiglia del team, quali sono accesi e quale pagina cambia ciascuno",
        },
      },
      readers: {
        title: "Lettori simulati",
        summary: "I lettori simulati di questo libro: vedo chi sono e propongo modifiche che controlli prima che si salvi qualcosa.",
        cap: {
          "read-readers": "Dirti chi sono i tuoi lettori, cosa amano e cosa non amano, e quali sono accesi.",
          "create-readers": "Creare nuovi lettori, uno o più alla volta, del tipo che descrivi.",
          "edit-readers": "Cambiare il profilo, gli aspetti o i generi di un lettore, o di un intero gruppo.",
          "toggle-readers": "Accendere o spegnere i lettori.",
          "remove-readers": "Rimuovere i tuoi lettori (un lettore predefinito viene spento).",
          "evaluate-readers": "Chiedere ai lettori di valutare il capitolo o la scena aperti (spende crediti AI dopo la tua conferma).",
        },
        ex: {
          "read-readers": "Quali dei miei lettori non amano gli inizi lenti?",
          "create-readers": "Crea tre nuovi lettori che amano i thriller",
        },
        starter: {
          list: {
            label: "Chi sono i miei lettori?",
            prompt: "Dimmi chi sono i miei lettori e quali sono accesi.",
          },
          create: {
            label: "Crea lettori",
            prompt: "Crea tre nuovi lettori per questo libro.",
          },
          toggle: {
            label: "Spegnine alcuni",
            prompt: "Spegni i lettori che non mi servono.",
          },
        },
        ctx: {
          profiles: "Ogni lettore del libro con il suo profilo e se è acceso",
        },
      },
      ghostwriters: {
        title: "Ghostwriter",
        summary: "I ghostwriter di questo libro, le voci che ne scrivono la prosa: li vedo e propongo modifiche che controlli prima che si salvi qualcosa.",
        cap: {
          "read-ghostwriters": "Dirti chi sono i tuoi ghostwriter e che voce, tono e stile ha ciascuno.",
          "create-ghostwriter": "Creare un nuovo ghostwriter con la voce, il tono e lo stile che descrivi.",
          "edit-ghostwriter": "Cambiare voce, tono, ritmo, influenze o ciò che un ghostwriter evita.",
          "remove-ghostwriter": "Rimuovere un ghostwriter (mai quello predefinito del libro, né l'ultimo).",
          "explain-ghostwriters": "Spiegare cosa cambia un ghostwriter nella prosa, e come il libro e ogni capitolo ne scelgono uno.",
        },
        ex: {
          "read-ghostwriters": "Quale ghostwriter ha il tono più asciutto?",
          "create-ghostwriter": "Crea un ghostwriter con una voce calda e lirica",
        },
        starter: {
          list: {
            label: "Chi sono i miei ghostwriter?",
            prompt: "Dimmi chi sono i miei ghostwriter e come si differenziano.",
          },
          create: {
            label: "Crea un ghostwriter",
            prompt: "Crea un nuovo ghostwriter per questo libro.",
          },
          tone: {
            label: "Cambia un tono",
            prompt: "Rendi più caldo il tono del mio ghostwriter predefinito.",
          },
        },
        ctx: {
          profiles: "Ogni ghostwriter del libro con la sua voce, e quale è quello predefinito",
        },
      },
      director: {
        title: "Direttore",
        summary: "I direttori di questo libro, i tuoi alter ego che approvano il piano e danno il voto a ogni capitolo: li leggo, propongo modifiche ai loro campi, creo o scelgo un profilo, e controlli tutto tu prima che si salvi qualcosa.",
        cap: {
          "read-director": "Dirti come giudica un direttore: persona, severità, punteggio di approvazione, priorità e linee rosse, e come differiscono i profili del libro.",
          "edit-director": "Cambiare persona, severità, punteggio di approvazione, priorità, gusti, linee rosse o pesi dei lettori di un direttore (l'autonomia \"full\", che lo lascia decidere da solo, solo se lo chiedi tu).",
          "create-director-profile": "Creare un nuovo profilo di direttore, da zero o copiandone uno, senza cambiare quello che usa il libro.",
          "select-director-profile": "Scegliere quale profilo di direttore usa il libro (cambia book.md e lo controlli tu).",
          "remove-director-profile": "Eliminare un tuo profilo di direttore (quello predefinito e quello in uso restano).",
          "explain-director": "Spiegare cosa fa ogni impostazione del direttore.",
        },
        ex: {
          "read-director": "Quanto è severo il mio direttore?",
          "edit-director": "Rendi il direttore più severo e porta il punteggio di approvazione a 8",
          "create-director-profile": "Crea un direttore più severo che si chiama Marta, con punteggio di approvazione 8",
          "select-director-profile": "Usa il direttore Marta per questo libro",
        },
        starter: {
          describe: {
            label: "Come giudica?",
            prompt: "Descrivimi come il mio direttore giudica un capitolo.",
          },
          stricter: {
            label: "Rendilo più severo",
            prompt: "Rendi il direttore più severo.",
          },
          redlines: {
            label: "Aggiungi una linea rossa",
            prompt: "Aggiungi una linea rossa al direttore.",
          },
          newProfile: {
            label: "Nuovo direttore",
            prompt: "Crea un nuovo profilo di direttore per questo libro, più severo.",
          },
          useProfile: {
            label: "Usa un altro direttore",
            prompt: "Che profili di direttore ha il libro? Fammi scegliere quale usa.",
          },
        },
        ctx: {
          profile: "Il file del direttore: chi è, come giudica e cosa gli sta a cuore",
        },
      },
      "evaluation-style": {
        title: "Stile di valutazione",
        summary: "Il modo in cui questo libro viene valutato: criteri, metodo e severità. Li leggo e propongo modifiche che controlli criterio per criterio.",
        cap: {
          "read-criteria": "Dirti con quali criteri il libro viene valutato e come.",
          "edit-criteria": "Aggiungere, riformulare o togliere criteri di valutazione.",
          "edit-method": "Riscrivere il metodo di valutazione e la severità.",
          "explain-evaluation": "Spiegare come lo stile di valutazione viene usato quando si valutano i capitoli.",
        },
        ex: {
          "read-criteria": "Quali criteri contano di più nelle mie valutazioni?",
          "edit-criteria": "Aggiungi un criterio sul ritmo dei dialoghi",
        },
        starter: {
          list: {
            label: "Quali sono i criteri?",
            prompt: "Elenca i criteri con cui questo libro viene valutato.",
          },
          add: {
            label: "Aggiungi un criterio",
            prompt: "Aggiungi un nuovo criterio di valutazione.",
          },
          method: {
            label: "Cambia il metodo",
            prompt: "Rendi il metodo di valutazione più esigente.",
          },
        },
        ctx: {
          criteria: "Lo stile di valutazione: ogni criterio con la sua descrizione, e il metodo",
        },
      },
      assets: {
        title: "Immagini",
        summary: "Le immagini di questo libro: la copertina e quelle di capitoli e scene. Dico quali sono fatte e quali mancano.",
        cap: {
          "read-assets": "Dirti quali immagini sono fatte, quali hanno un prompt e quali mancano.",
          "explain-assets": "Spiegare come funzionano le immagini e i loro prompt.",
        },
        ex: {
          "read-assets": "Quali capitoli non hanno ancora un'immagine?",
        },
        starter: {
          missing: {
            label: "Cosa manca?",
            prompt: "Quali immagini del libro mancano ancora?",
          },
        },
        ctx: {
          images: "Ogni immagine del libro: la copertina, ogni capitolo e scena, fatta o mancante",
        },
      },
      provocateurs: {
        title: "Provocatori",
        summary: "I Provocatori di questo libro, le voci che lo mettono alla prova e non danno mai un voto: li vedo e propongo modifiche che controlli prima che si salvi qualcosa.",
        cap: {
          "read-provocateurs": "Dirti chi sono i tuoi Provocatori e cosa fa ciascuno.",
          "create-provocateurs": "Creare nuovi Provocatori, uno o più alla volta, del tipo che descrivi.",
          "edit-provocateurs": "Cambiare il profilo di un Provocatore, o di un gruppo.",
          "toggle-provocateurs": "Accendere o spegnere i Provocatori.",
          "remove-provocateurs": "Rimuovere i tuoi Provocatori (uno predefinito viene spento).",
          "ask-provocateurs": "Chiedere ai Provocatori di mettere alla prova il capitolo o la scena aperti (spende crediti AI dopo la tua conferma).",
        },
        ex: {
          "read-provocateurs": "Quali Provocatori sono accesi?",
          "create-provocateurs": "Crea due Provocatori che mettono in discussione la logica del cattivo",
        },
        starter: {
          list: {
            label: "Chi sono?",
            prompt: "Dimmi chi sono i miei Provocatori.",
          },
          create: {
            label: "Crea Provocatori",
            prompt: "Crea due nuovi Provocatori per questo libro.",
          },
          toggle: {
            label: "Spegnine alcuni",
            prompt: "Spegni i Provocatori che non mi servono.",
          },
        },
        ctx: {
          profiles: "Ogni Provocatore del libro con il suo mandato e se è acceso",
        },
      },
      guardians: {
        title: "Guardiani",
        summary: "I Guardiani di questo libro, le voci che vegliano sul suo canone e non danno mai un voto: li vedo e propongo modifiche che controlli prima che si salvi qualcosa.",
        cap: {
          "read-guardians": "Dirti chi sono i tuoi Guardiani e su cosa veglia ciascuno.",
          "create-guardians": "Creare nuovi Guardiani, uno o più alla volta, del tipo che descrivi.",
          "edit-guardians": "Cambiare il profilo di un Guardiano, o di un gruppo.",
          "toggle-guardians": "Accendere o spegnere i Guardiani.",
          "remove-guardians": "Rimuovere i tuoi Guardiani (uno predefinito viene spento).",
          "ask-guardians": "Chiedere ai Guardiani di difendere e migliorare il capitolo o la scena aperti (spende crediti AI dopo la tua conferma).",
        },
        ex: {
          "read-guardians": "Quali Guardiani sono accesi?",
          "create-guardians": "Crea un Guardiano per la cronologia",
        },
        starter: {
          list: {
            label: "Chi sono?",
            prompt: "Dimmi chi sono i miei Guardiani.",
          },
          create: {
            label: "Crea Guardiani",
            prompt: "Crea un nuovo Guardiano per questo libro.",
          },
          toggle: {
            label: "Spegnine alcuni",
            prompt: "Spegni i Guardiani che non mi servono.",
          },
        },
        ctx: {
          profiles: "Ogni Guardiano del libro con il suo mandato e se è acceso",
        },
      },
    },
  },
};

export default copilotScopesTeamIt;
