/** Texts of the canon a volume inherits from its saga (see `@/i18n/sagaCanon`). */
const sagaCanonEn = {
  sagaCanon: {
    title: "From the saga",
    summary_one: "«{{saga}}»: {{count}} entry shared with this book",
    summary_other: "«{{saga}}»: {{count}} entries shared with this book",
    from: "This book is a volume of the saga «{{saga}}»: it shares its canon, each entry kept once, in the saga.",
    notMember: "The saga does not list this book among its volumes yet: nothing is inherited until it does.",
    none: "The saga has no canon entries yet.",
    where: "In the saga: {{path}}",
    specialized: "Entries of this book that add to one of the saga",
    specializes: "{{name}} adds to {{of}}",
    conflicts: "To settle: the saga and this book say different things",
    kind: {
      character: "Character",
      location: "Place",
      faction: "Faction",
      item: "Item",
      secret: "Secret",
      "timeline-event": "Event",
    },
  },
};

export default sagaCanonEn;
