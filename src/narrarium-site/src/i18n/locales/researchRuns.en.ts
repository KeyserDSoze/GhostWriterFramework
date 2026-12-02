/** Texts of the research inside the editorial runs (see `@/i18n/researchRuns`). */
const researchRunsEn = {
  editorialRuns: {
    researchStatus: {
      insufficient: "Nothing found",
      refused: "Refused",
      needs_approval: "Waiting for your authorisation",
    },
  },
  researchRuns: {
    who: "{{researcher}} · {{mode}}",
    generalResearcher: "General researcher",
    mode: {
      deep: "external sources",
      "ai-only": "AI only, not verified",
      internal: "the book's sources",
    },
    period: "Period: {{text}}",
    place: "Place: {{text}}",
    output: "Output asked: {{text}}",
    constraints: "Constraints: {{text}}",
    adopted: "Its report was already in the archive when the run came back to it: adopted, not asked again.",
    cause: "Cause: {{kind}}",
    spent_one: "{{count}} model call · {{requests}} requests to the providers",
    spent_other: "{{count}} model calls · {{requests}} requests to the providers",
    record: "The record of this research",
    waiting: "The run waits for its research: it goes on as soon as the research ends, and a run resumed later takes the report it saved.",
    approval: {
      note: "Its researcher runs only with your authorisation: the run waits for your answer. Authorised, the research is made; refused, the Director goes on without it.",
      approve: "Authorise the research",
      refuse: "Refuse it",
      failed: "Your answer could not be saved: {{reason}}",
    },
  },
};

export default researchRunsEn;
