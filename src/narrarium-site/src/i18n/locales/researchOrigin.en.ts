/** Texts of the origin of a research report (see `@/i18n/researchOrigin`). */
const researchOriginEn = {
  researchOrigin: {
    title: "Where it comes from",
    kind: {
      author: "Your research",
      copilot: "Asked by the Copilot",
      director: "Asked by the Director",
      mcp: "Saved through the MCP",
      autopilot: "Asked by the autopilot",
    },
    filter: "Who asked",
    filterAll: "Everyone",
    reason: "Why",
    questions: "Questions",
    run: "Editorial run",
    round: "round {{round}}",
    scope: "For",
    sources_one: "{{count}} source the report was made from:",
    sources_other: "{{count}} sources the report was made from:",
    noSources: "The report lists no structured sources: treat its claims as unverified until you check them.",
    mode: {
      deep: "Deep research",
      "ai-only": "AI-only",
      internal: "Book sources",
    },
    status: {
      done: "Done",
      insufficient: "Found nothing",
      failed: "Failed",
    },
    researcher: "Researcher",
    researcherVersion: "{{name}} (version {{version}})",
    unverified: "Analysis based on the model and the authorised context, not verified against external sources: no source was consulted.",
    noExternalSources: "An AI-only research has no sources: nothing in it was checked against a source.",
    insufficient: "The research found no source for the question: nothing in this report rests on a source.",
    failed: "The research failed before it found sources: see why below.",
    snapshot: "A snapshot of one encyclopedia page saved through the MCP.",
    deepenedFrom: "Deepens",
    unverifiedAddresses_one: "The model wrote {{count}} address that is not among the sources: it was taken out of the text.",
    unverifiedAddresses_other: "The model wrote {{count}} addresses that are not among the sources: they were taken out of the text.",
    secretsRead: "It read the book's secrets: keep it to yourself.",
    content: {
      "provider-text": "the provider's own text",
      page: "the page read",
      snippet: "snippet only",
      book: "the book's file",
    },
  },
};

export default researchOriginEn;
