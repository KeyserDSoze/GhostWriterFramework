/** I testi della pagina Squadra di un libro: il punto da cui si apre ogni membro della squadra, insieme a essa (vedi `@/i18n/teamHub`). */
const teamHubIt = {
  teamHub: {
    title: "Squadra",
    description: "Tutti quelli che lavorano a questo libro oltre a te. Ogni membro ha una pagina con i suoi profili: chi è, come lavora e dove valgono le sue modifiche.",
    open: "Apri",
    sections: {
      steering: "Guida",
      writing: "Scrittura",
      challenge: "Mettere alla prova e difendere",
      evaluation: "Valutazione",
    },
    members: {
      director: "Ti sostituisce quando l'autopilot lavora da solo, e dà il suo parere sul libro, su un capitolo o su una scena.",
      brainstormer: "Propone idee nuove e altre versioni della Sinossi, della Bibbia e dei capitoli.",
      ghostwriters: "Le voci che scrivono la prosa: scegline una per il libro, un capitolo o una scena.",
      researchers: "Rispondono a domande di fatto con le fonti: un luogo, un'epoca, come funzionano le cose.",
      provocateurs: "Mettono alla prova l'opera con idee divergenti, obiezioni e domande.",
      guardians: "Difendono ciò che funziona e contestano le modifiche che lo peggiorano.",
      auditors: "Controllano il testo con regole e coerenza, e riportano ciò che trovano.",
      "evaluation-style": "Come si giudicano capitoli e scene: i criteri, la scala e il tono.",
      "simulated-readers": "Lettori con gusti propri, che leggono i capitoli e li giudicano.",
    },
  },
} as const;

export default teamHubIt;
