/**
 * The Copilot's items of the menu of a selection (mandate 2 §10): what they are called, and the request each one puts in the Copilot's composer. They load
 * with the menu's extension, once the page is idle (`@/i18n/copilotSelection`), never with the shell.
 */
const copilotSelectionEn = {
  copilotSelection: {
    group: "Copilot",
    ask: "Ask the Copilot about this",
    explain: "Explain this",
    edit: "Edit with a prompt…",
    regenerate: "Regenerate with a prompt…",
    merge: "Merge with a prompt…",
    request: {
      ask: "About this passage:\n«{{text}}»\n\n",
      explain: "Explain this passage: what it does here, and why.\n«{{text}}»",
      edit: "Propose a new version of this passage (a proposal beside the text: nothing is overwritten).\n«{{text}}»\nHow: ",
      regenerate: "Make the version this passage belongs to again, with this prompt.\n«{{text}}»\nPrompt: ",
      merge: "Merge the proposal with the current version, keeping this passage.\n«{{text}}»\nWhat else to keep: ",
    },
  },
};

export default copilotSelectionEn;
