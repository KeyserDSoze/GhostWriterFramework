/** Texts of the Copilot's scopes: the panel (info button, empty state, working-on line), bundled with the Copilot panel (see `@/i18n/copilotScopes`). */
const copilotScopesUiEn = {
  copilotScopes: {
    shortcut: "Open the Copilot (Ctrl+/ or ⌘/)",
    info: {
      label: "What the Copilot can do on {{page}}",
      capabilities: "What I can do here",
      reads: "It reads",
      try: "Try",
      tools: "Tools for Copilot (Settings)",
      showAll: "Show all tools",
      elsewhere: "The tools of the other pages are not listed here: I look them up when a request needs them.",
      close: "Close",
      showAllPrompt: "What tools do you have?",
    },
    empty: {
      label: "Starting points",
      hint: "Pick one to fill in your message, or ask what I can do on this page.",
      ask: "What can I do here?",
    },
  },
};

export default copilotScopesUiEn;
