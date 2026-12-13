/** The shared texts of the Copilot's scopes: the modes, the words of «what can I do here?», the starters and the lines every page has (see `@/i18n/copilotScopes`). */
const copilotScopesCoreEn = {
  copilotScopes: {
    mode: {
      copilot: "Copilot",
      brainstorm: "Copilot · Brainstorm",
      tagline: { brainstorm: "The Copilot, powered up for the big design of the book" },
      toggle: { label: "Mode of the Copilot", brainstorm: "Brainstorm", copilot: "Copilot" },
    },
    help: {
      heading: "**{{mode}} · {{page}}** — what I can do on this page",
      kind: { explain: "Explains", read: "Reads", propose: "Proposes", run: "Runs", navigate: "Opens" },
      note: { propose: "you review and apply; nothing changes before", run: "spends AI credits after you confirm" },
      off: { noBook: "needs an open book", tools: "off in Settings → Tools for Copilot", pageEdits: "off in Settings → Tools for Copilot: Change This Page" },
      try: "Try",
      everywhere: "Everywhere in this book I can also use the tools of these groups: {{areas}} ({{count}} tools). Ask “what tools do you have?” for the whole list.",
    },
    starters: {
      whatCanIDo: { label: "What can I do here?", prompt: "What can I do with you here?" },
      explain: { label: "Explain this page", prompt: "Explain to me what this page is for and how to use it." },
      next: { label: "What next?", prompt: "What should I do next on this page?" },
    },
    context: {
      page: "The page you are on and what it shows",
      book: "The files of the book, within what its secrets allow",
    },
  },
};

export default copilotScopesCoreEn;
