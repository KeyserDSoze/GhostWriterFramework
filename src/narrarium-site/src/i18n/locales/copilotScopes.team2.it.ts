/** Texts of the Copilot's scopes owned by the squads work package (see `@/i18n/copilotScopes`): the title, summary, capabilities, examples and starters of each page's scope. */
const copilotScopesTeam2It = {
  copilotScopes: {
    scopes: {
      squads: {
        title: "Squadre editoriali",
        summary: "Le squadre del libro: le formazioni del team per ideazione, script e scrittura. Te le spiego e propongo modifiche che rivedi prima di salvare; propongo solo squadre valide.",
        cap: {
          "read-squads": "Dirti chi è disponibile per una squadra (i miei lettori, revisori, Provocatori…) e cosa contiene ogni squadra.",
          "describe-round": "Spiegare a parole il round di una squadra e stimare quanto costa.",
          "create-squad": "Creare una squadra per ideazione, script o prosa, da zero o partendo da un'altra.",
          "edit-squad": "Duplicare, rinominare e modificare una tua squadra: chi ne fa parte, i giri e i punteggi da raggiungere (quelle predefinite si duplicano, non si cambiano).",
          "default-squad": "Scegliere quale squadra è quella predefinita di ogni famiglia.",
          "delete-squad": "Eliminare le mie squadre (quelle predefinite restano).",
        },
        ex: {
          "read-squads": "Quali lettori posso mettere in una squadra?",
          "describe-round": "Spiegami il round della mia squadra di scrittura",
          "create-squad": "Crea una squadra per gli script con tre lettori e due giri",
          "edit-squad": "Duplica la squadra di scrittura Leggera e aggiungi un Guardiano",
        },
        starter: {
          "list": { label: "Che squadre ho?", prompt: "Dimmi quali squadre ha questo libro e qual è quella predefinita di ogni famiglia." },
          "round": { label: "Spiega un round", prompt: "Spiegami a parole il round della squadra di scrittura predefinita e quanto costa." },
          "create": { label: "Crea una squadra", prompt: "Crea una squadra per gli script con tre lettori e due giri." },
          "default": { label: "Cambia la predefinita", prompt: "Rendi la mia squadra di scrittura quella predefinita." },
        },
        ctx: {
          "squads": "Ogni squadra del libro con le sue formazioni, la predefinita di ogni famiglia e chi è disponibile per una squadra",
        },
      },
      brainstormer: {
        title: "Brainstormer",
        summary: "Il Brainstormer del libro: il coautore che propone idee audaci nelle sessioni di ideazione. Leggo il suo profilo e propongo modifiche che rivedi prima di salvare.",
        cap: {
          "read-brainstormer": "Dirti come è impostato il Brainstormer: persona, audacia, priorità e cosa evita.",
          "edit-brainstormer": "Cambiare quanto è audace o prudente il Brainstormer, la sua persona, le priorità e cosa rifiuta.",
          "profile-brainstormer": "Creare o duplicare un profilo di Brainstormer, scegliere quale usa il libro o eliminarne uno mio.",
          "explain-brainstormer": "Spiegare cosa fa il Brainstormer nelle squadre e nell'ideazione (non è la chat Brainstorm della pagina Pianificazione).",
        },
        ex: {
          "read-brainstormer": "Quanto è audace il mio Brainstormer?",
          "edit-brainstormer": "Rendi il Brainstormer più audace e fagli evitare le trame dell'eletto",
          "profile-brainstormer": "Crea un profilo di Brainstormer prudente e usalo",
        },
        starter: {
          "boldness": { label: "Più audace", prompt: "Rendi il Brainstormer più audace e fagli evitare i cliché." },
          "profiles": { label: "I miei profili", prompt: "Dimmi quali profili di Brainstormer ha il libro e quale usa." },
          "explain": { label: "Cosa fa?", prompt: "Spiegami cosa fa il Brainstormer in questo libro." },
        },
        ctx: {
          "profiles": "I profili di Brainstormer del libro, quello in uso e quello aperto nella pagina",
        },
      },
      researchers: {
        title: "Ricercatori",
        summary: "I ricercatori del libro: i profili che cercano informazioni. Li leggo e propongo modifiche al livello del libro che rivedi prima di salvare.",
        cap: {
          "read-researchers": "Dirti chi sono i miei ricercatori, cosa conoscono, quanto vanno a fondo e chi è acceso.",
          "create-researchers": "Creare un ricercatore: il suo ambito, quanto approfondisce e quali fonti usa.",
          "edit-researchers": "Cambiare mandato, ambiti, profondità, limiti o approvazione di un ricercatore.",
          "toggle-researchers": "Accendere o spegnere i ricercatori, o rimuovere i miei (uno predefinito viene spento).",
          "explain-researchers": "Spiegare cosa fanno i ricercatori e per chi lavorano nelle squadre. Livelli account e saga, provider e segreti si cambiano nella pagina.",
        },
        ex: {
          "read-researchers": "Quali ricercatori sono accesi?",
          "create-researchers": "Crea un ricercatore di storia medievale che approfondisca",
        },
        starter: {
          "list": { label: "Chi sono i miei ricercatori?", prompt: "Dimmi quali ricercatori ha questo libro e quali sono accesi." },
          "create": { label: "Crea un ricercatore", prompt: "Crea un ricercatore di storia rinascimentale che approfondisca." },
          "toggle": { label: "Accendine alcuni", prompt: "Accendi il ricercatore adatto a un romanzo storico." },
        },
        ctx: {
          "profiles": "I ricercatori in vigore per il libro: livelli predefinito, account, saga e libro, con il loro stato",
        },
      },
      auditors: {
        title: "Revisori",
        summary: "I revisori del libro: gli specialisti che lo controllano in cerca di problemi. Li leggo e propongo modifiche che rivedi prima di salvare.",
        cap: {
          "read-auditors": "Dirti cosa controlla ogni revisore, dove agisce e chi è acceso.",
          "create-auditors": "Creare un revisore per un tuo controllo, da zero o copiandone un altro.",
          "edit-auditors": "Cambiare mandato, metodologia, gravità, limite di segnalazioni o peso di un revisore.",
          "toggle-auditors": "Accendere o spegnere i revisori, o rimuovere i miei (uno predefinito viene spento).",
          "explain-auditors": "Spiegare cosa controllano i revisori e quando agiscono. L'accesso ai segreti e i criteri della valutazione editoriale si cambiano nelle loro pagine.",
        },
        ex: {
          "read-auditors": "Cosa controlla ogni revisore?",
          "create-auditors": "Crea un revisore che controlli la cronologia degli eventi",
          "toggle-auditors": "Spegni i revisori sullo stile",
        },
        starter: {
          "list": { label: "Cosa controllano?", prompt: "Dimmi quali revisori ha questo libro e cosa controlla ciascuno." },
          "toggle": { label: "Spegnine alcuni", prompt: "Spegni i revisori che non mi servono." },
          "create": { label: "Crea un revisore", prompt: "Crea un revisore che controlli la cronologia degli eventi." },
        },
        ctx: {
          "profiles": "Ogni revisore in vigore per il libro con stato, ambiti e limiti",
        },
      },
    },
  },
};

export default copilotScopesTeam2It;
