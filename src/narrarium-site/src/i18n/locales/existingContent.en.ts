/** Texts of the autopilot's choices for what already exists (see `@/i18n/existingContent`). */
const existingContentEn = {
  existingContent: {
    title: "What already exists",
    hint: "What the autopilot does with the description, the Synopsis and the prose that already exist, yours or written by an earlier run. What is missing is always made as usual; nothing active is overwritten unless you choose «Replace».",
    oldServer: "Your personal server is too old to work on what exists with editorial runs: update it to choose here.",
    synopsis: "Description and Synopsis",
    prose: "Prose of the written chapters",
    policy: {
      keep: "Keep it",
      draft: "Alternative in drafts, I choose",
      "draft-director": "Alternative in drafts, the Director chooses when I ask",
      delegate: "The Director chooses",
      replace: "Replace with the autopilot's version",
    },
    help: {
      keep: "Nothing that exists is rewritten and no writer is called for it: only what is missing is made.",
      draft: "An alternative is made in drafts next to the active version; you compare them side by side and choose later. The safe choice for a revision.",
      "draft-director": "As before; after the run a button asks the Director to compare and choose, and you confirm.",
      delegate: "Once the alternative exists, the Director compares it with the active version and chooses with its reasons, within your locks and frozen chapters; the version not chosen stays recoverable.",
      replace: "You authorise the final valid version to replace the active one without a comparison: the original is archived and recoverable, an invalid version replaces nothing.",
    },
    frozen: "A frozen chapter is never touched by these choices: you decide about it with the frozen chapters.",
  },
};

export default existingContentEn;
