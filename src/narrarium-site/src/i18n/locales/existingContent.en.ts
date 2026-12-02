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
    run: {
      title: "Work on what exists",
      hint: "Starts editorial runs on the parts you choose, with the choices above. Nothing missing is written here: that is the autopilot's ordinary work.",
      targets: "What to work on",
      synopsis: "The Synopsis (every entry that exists)",
      chapters: "Written chapters",
      chapter: "Chapter {{number}}: {{title}}",
      all: "Select all",
      none: "Select none",
      noProse: "No chapter is written yet.",
      prepare: "Show the plan",
      summary: "{{count}} editorial runs, from {{min}} to {{max}} calls in all.",
      nothing: "With these choices nothing is worked on: «Keep it» leaves what exists as it is.",
      item: {
        synopsis: "The design of chapter {{chapter}}: {{policy}} ({{min}}–{{max}} calls).",
        prose: "The prose of chapter {{chapter}}: {{policy}} ({{min}}–{{max}} calls).",
      },
      apply: {
        never: "kept as it is",
        ask: "an alternative in drafts that you choose",
        delegate: "an alternative the Director chooses for you",
        replace: "replaced by the final valid version, the original archived",
      },
      held: "Frozen chapters are not touched: {{chapters}}.",
      authorise: "Some results will be applied without your choice (the Director's, or the replacement you chose): I authorise it. The originals stay archived and recoverable; locked decisions and frozen chapters are never touched.",
      start: "Start {{count}} runs",
      started: "{{count}} editorial runs started: follow them in the Studio and in the autopilot.",
      conflict: "The book changed while the plan was prepared: nothing was written. Show the plan again.",
      again: "Show the plan again",
      refused: "The runs are saved in the book, but the autopilot did not start: {{detail}} You can continue them from the Studio.",
    },
  },
};

export default existingContentEn;
