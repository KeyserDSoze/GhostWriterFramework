/** What the Copilot says when it answers «how do I…?» from the guides of the app (see `@/assistant/howTo`), in the language of the author's request. */
const copilotHowToEn = {
  copilotHowTo: {
    intro: "From the app's guides:",
    place: "Where to do it: **{{label}}**: {{note}}",
    guide: "Guide **{{title}}**{{section}}:",
    more: "Open the guide for the rest.",
    none: "I found no guide that answers this. The documentation lists every guide of the app.",
    openGuide: "Open the guide: {{title}}",
    openPlace: "Open: {{label}}",
    openDocs: "Open the documentation",
    places: {
      "new-saga": { label: "New saga", note: "the form to create a saga: its title, language and description. Its page opens when it is created." },
      saga: { label: "New saga", note: "the form to create a saga: its title, language and description." },
      "new-book": { label: "Add a book", note: "create a new book, or open one you already have on GitHub." },
      models: { label: "AI Router", note: "which model each task uses, and its fallbacks." },
      integrations: { label: "AI integrations", note: "the providers and the models you have configured." },
      github: { label: "GitHub settings", note: "the account and the repositories your books are kept in." },
      costs: { label: "Costs", note: "what the AI spent and your limits." },
      tools: { label: "Tools for Copilot", note: "which tools the Copilot may use." },
    },
  },
};

export default copilotHowToEn;
