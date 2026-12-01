/** Testi di una revisione del progetto su richiesta che riscrive ciò che resta sotto l'obiettivo (#131): obiettivo, giri e costo, nello Studio e in «Prima e dopo». */
const reviewRewriteIt = {
  reviewRewrite: {
    toggle: "Riscrivi i capitoli sotto l'obiettivo",
    toggleHint: "I capitoli dell'autopilot vengono riscritti dalla versione conservata prima dell'ultimo giro del progetto e dal capitolo di adesso, poi giudicati di nuovo. I tuoi non vengono mai riscritti: la loro nuova versione ti aspetta in Prima e dopo.",
    target: "Obiettivo",
    targetDirector: "Il voto di approvazione del direttore",
    targetOption: "{{score}} su 10",
    rounds: "Quante volte al massimo si giudica un capitolo",
    roundsOption_one: "{{count}} volta",
    roundsOption_other: "{{count}} volte",
    finalDecision: {
      label: "Chiudi con una decisione finale obbligatoria",
      hint: "Dentro i giudizi scelti, mai uno in più: l'ultima riscrittura è quella decisiva del Brainstormer e l'ultimo giudizio decide il risultato. Con un solo giudizio, la riscrittura e la sua verifica ne fanno parte.",
      oldServer: "Questo server personale è più vecchio della {{version}}: aggiornalo per usare il giro di decisione finale.",
    },
    estimate: "Circa {{calls}} chiamate · {{cost}}",
    noPrice: "nessun prezzo per questo modello",
    blocked: "Questo server personale non può riscrivere i capitoli (serve la versione {{version}} o successiva): aggiornalo, o chiedi la revisione senza riscrivere.",
  },
};

export default reviewRewriteIt;
