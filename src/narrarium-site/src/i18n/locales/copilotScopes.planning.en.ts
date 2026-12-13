/** Texts of the Copilot's scopes owned by the Brainstorm work package (see `@/i18n/copilotScopes`): the title, summary, capabilities, examples and starters of each page's scope. */
const copilotScopesPlanningEn = {
  copilotScopes: {
    scopes: {
      "planning-synopsis": {
        title: "Planning · Synopsis",
        summary: "The Synopsis, chapter by chapter: I brainstorm with you the big design of the book and propose changes you review before anything is written.",
        cap: {
          "explain-planning-synopsis": "Explore the Synopsis with you: new ideas, structure, pacing and stakes, as proposals you review.",
          "read-synopsis": "Read the Synopsis, one chapter entry, the summary of a written chapter or an entry of the canon.",
          "edit-synopsis": "Propose edits to the Synopsis (add, move, merge or rewrite entries): you see the difference and what the autopilot will do before anything is applied.",
          "import-synopsis": "Turn a synopsis you pasted into chapter entries, reading it a few chapters at a time.",
          "check-synopsis": "Check the whole Synopsis for gaps, contradictions and loose ends.",
          "save-notes": "Save the notes of this brainstorm in the book, as a change you confirm.",
          "ask-room": "Ask the Provocateurs and the Guardians for a second opinion or a pre-mortem (it costs AI credits, and you see how much).",
        },
        ex: {
          "explain-planning-synopsis": "What if the middle of the book changed?",
          "read-synopsis": "What does chapter 4 say in the Synopsis?",
          "edit-synopsis": "Move chapter 3 before chapter 2",
          "check-synopsis": "Check the Synopsis for contradictions",
          "ask-room": "Ask the room for a pre-mortem of this design",
        },
      },
      "planning-bible": {
        title: "Planning · Bible",
        summary: "The Story Bible: themes, audience, world rules and threads. I help you decide them and propose what to record.",
        cap: {
          "explain-planning-bible": "Help settle and record the decisions of the Bible: themes, world rules and threads.",
          "edit-bible": "Propose changes to the shared Story Bible: themes, audience, world rules and threads, as a change you review.",
          "capture-decisions": "Capture what we settled as decisions of the book, with the questions left open, for you to lock in the Bible.",
          "read-bible-sources": "Read the Synopsis and the canon to ground the Bible in what the book already says.",
          "ask-room": "Ask the Provocateurs and the Guardians for a second opinion (it costs AI credits, and you see how much).",
        },
        ex: {
          "explain-planning-bible": "What are the world rules we have settled so far?",
          "edit-bible": "Add a world rule: magic always has a price",
          "capture-decisions": "Capture what we settled as decisions",
        },
      },
      "planning-studio": {
        title: "Planning · Studio",
        summary: "The Studio: the state of every chapter's design, the runs and the proposals waiting. I help you steer them, and every action asks your confirmation first.",
        cap: {
          "explain-planning-studio": "Explain the state of each chapter in the Studio and what you can do next with it.",
          "unit-state": "Show the state of each chapter's design and compare a waiting proposal with the current version.",
          "start-design-run": "Propose a Design run for a chapter or the whole book with a squad: the card shows the cost estimate and nothing runs until you confirm.",
          "consolidate-design": "Consolidate or reopen the design of chapters, and keep or use a waiting proposal, each as a change you confirm.",
          "design-instructions": "Add, edit or switch off a persistent instruction for the design of the book or a chapter.",
          "improve-proposals": "Regenerate a proposal with your prompt, or merge two versions (it costs AI credits, shown before you confirm).",
          "ask-judges": "Ask the simulated readers or the Director to judge a proposal against the current version (it costs AI credits, shown before you confirm).",
          "control-run": "Cancel, carry on or resume a Studio run: the card shows the run as it is now and as it will be, with the calls and money when it makes the agents work again.",
          "restore-design": "Restore a version of the Synopsis and the Bible from the Design history: the card lists every file that changes, before and after; the files as they are now are kept first.",
        },
        ex: {
          "explain-planning-studio": "Where does each chapter stand in the Studio?",
          "start-design-run": "Start a design run for chapter 2",
          "consolidate-design": "Consolidate the design of chapters 1 to 3",
          "control-run": "Resume the paused run of chapter 3",
          "restore-design": "Restore the last saved version of the Synopsis",
        },
      },
      "planning-network": {
        title: "Planning · Network",
        summary: "The narrative network: threads, setups, payoffs and who knows what. I read it and help you spot gaps.",
        cap: {
          "explain-planning-network": "Read the narrative network and point out loose threads and missing payoffs.",
          "read-network": "Read the narrative network around a chapter or a thread: setups, payoffs and who knows what.",
          "read-synopsis": "Read the Synopsis to compare the network with the plan.",
        },
        ex: {
          "explain-planning-network": "Which threads are still open?",
          "read-network": "Which threads of chapter 5 are still open?",
        },
      },
      "planning-memory": {
        title: "Planning · Memory",
        summary: "The memory of the book's design: what was decided and why. I read and explain it, and I can propose to forget a record, promote one to a run or undo an applied change, each on a card you confirm. The book memory itself, kept by the machine, I never edit.",
        cap: {
          "explain-planning-memory": "Read and explain what was decided and why, from the memory of the design.",
          "read-memory": "Read the editorial memory: the ideas and findings with what was decided about them and why.",
          "change-memory": "Propose to forget records of the editorial memory, to turn one into an editorial run (cost shown) or to undo an applied change-set: each on a card you confirm.",
        },
        ex: {
          "explain-planning-memory": "Why did we drop the second subplot?",
          "read-memory": "What did we decide about the second subplot?",
          "change-memory": "Forget the idea about the lighthouse",
        },
      },
    },
  },
};

export default copilotScopesPlanningEn;
