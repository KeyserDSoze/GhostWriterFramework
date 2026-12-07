/** Testi del canone che un volume eredita dalla saga (vedi `@/i18n/sagaCanon`). */
const sagaCanonIt = {
  sagaCanon: {
    title: "Dalla saga",
    summary_one: "«{{saga}}»: {{count}} voce condivisa con questo libro",
    summary_other: "«{{saga}}»: {{count}} voci condivise con questo libro",
    from: "Questo libro è un volume della saga «{{saga}}»: ne condivide il canone, ogni voce tenuta una volta sola, nella saga.",
    notMember: "La saga non elenca ancora questo libro tra i suoi volumi: non si eredita nulla finché non lo fa.",
    none: "La saga non ha ancora voci di canone.",
    where: "Nella saga: {{path}}",
    specialized: "Voci di questo libro che aggiungono a una della saga",
    specializes: "{{name}} aggiunge a {{of}}",
    conflicts: "Da risolvere: la saga e questo libro dicono cose diverse",
    kind: {
      character: "Personaggio",
      location: "Luogo",
      faction: "Fazione",
      item: "Oggetto",
      secret: "Segreto",
      "timeline-event": "Evento",
    },
  },
};

export default sagaCanonIt;
