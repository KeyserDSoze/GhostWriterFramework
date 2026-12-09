import type { SquadRoster } from "narrarium-engine";

/** A roster as a book with a Director called Nora, two Ghostwriters, five Provocateurs and six readers would give it. */
export function roster(overrides: Partial<SquadRoster> = {}): SquadRoster {
  return {
    language: "en",
    director: { id: "director:main", name: "Nora", approvalScore: 8.5, maxReviewRounds: 2 },
    brainstormers: [{ id: "brainstormer:main", name: "Bruno" }],
    ghostwriters: [{ slug: "dante", name: "Dante", selected: "book" }, { slug: "marta", name: "Marta", selected: null }, { slug: "ugo", name: "Ugo", selected: "chapter" }],
    provocateurs: [
      { id: "provocateur:devils-advocate", name: "Devil's advocate", enabled: true },
      { id: "provocateur:cliche-hunter", name: "Cliché hunter", enabled: true },
      { id: "provocateur:naive", name: "The naive one", enabled: true },
      { id: "provocateur:poet", name: "The poet", enabled: true },
      { id: "provocateur:subversive", name: "The subversive", enabled: false },
    ],
    guardians: [
      { id: "guardian:authors-advocate", name: "Author's advocate", enabled: true },
      { id: "guardian:weaver", name: "The weaver", enabled: true },
    ],
    auditors: [
      { id: "auditor:continuity", name: "Continuity", enabled: true },
      { id: "auditor:style", name: "Style", enabled: true },
      { id: "auditor:structure", name: "Structure", enabled: true },
      { id: "auditor:language", name: "Language", enabled: true },
      { id: "auditor:secrets", name: "Secrets", enabled: false },
    ],
    readers: [
      { slug: "anna", name: "Anna", enabled: true },
      { slug: "marco", name: "Marco", enabled: true },
      { slug: "luca", name: "Luca", enabled: true },
      { slug: "elena", name: "Elena", enabled: true },
      { slug: "standard-general", name: "General reader", enabled: true },
      { slug: "standard-plot", name: "Plot reader", enabled: true },
      { slug: "gianni", name: "Gianni", enabled: false },
    ],
    researchers: [{ id: "researcher:general", name: "General researcher", enabled: true }, { id: "researcher:deep", name: "Deep research", enabled: true }],
    ...overrides,
  };
}
