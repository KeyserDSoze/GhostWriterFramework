/** Texts of the Copilot's scopes owned by the squads work package (see `@/i18n/copilotScopes`): the title, summary, capabilities, examples and starters of each page's scope. */
const copilotScopesTeam2En = {
  copilotScopes: {
    scopes: {
      squads: {
        title: "Editorial squads",
        summary: "The squads of the book: the lineups of the team for design, scripting and writing. I explain them and propose changes you review before anything is saved; only valid squads are proposed.",
        cap: {
          "read-squads": "Tell who is available for a squad (my readers, auditors, Provocateurs…) and what each squad contains.",
          "describe-round": "Explain a squad's round in plain words and estimate what it costs.",
          "create-squad": "Create a squad for design, scripting or writing, from scratch or starting from another one.",
          "edit-squad": "Duplicate, rename and edit a squad of yours: who sits in it, the rounds and the score targets (the built-in ones are duplicated, never changed).",
          "default-squad": "Choose which squad is the default of each family.",
          "delete-squad": "Delete my own squads (the built-in ones stay).",
        },
        ex: {
          "read-squads": "Which readers can I put in a squad?",
          "describe-round": "Explain the round of my writing squad",
          "create-squad": "Create a squad for scripting with three readers and two rounds",
          "edit-squad": "Duplicate the Light writing squad and add one more Guardian",
        },
        starter: {
          "list": { label: "Which squads do I have?", prompt: "Tell me which squads this book has and which one is the default of each family." },
          "round": { label: "Explain a round", prompt: "Explain in plain words the round of the default writing squad and what it costs." },
          "create": { label: "Create a squad", prompt: "Create a squad for scripting with three readers and two rounds." },
          "default": { label: "Change the default", prompt: "Make my own writing squad the default one." },
        },
        ctx: {
          "squads": "Every squad of the book with its lineups, the default of each family, and who is available to sit in one",
        },
      },
      brainstormer: {
        title: "Brainstormer",
        summary: "The Brainstormer of the book: the co-author that proposes bold ideas in design runs. I read its profile and propose changes you review before anything is saved.",
        cap: {
          "read-brainstormer": "Tell how the Brainstormer is set up: its persona, boldness, priorities and what it avoids.",
          "edit-brainstormer": "Change how bold or conservative the Brainstormer is, its persona, its priorities and what it refuses.",
          "profile-brainstormer": "Create or duplicate a Brainstormer profile, choose which one the book uses, or delete one of mine.",
          "explain-brainstormer": "Explain what the Brainstormer does in squads and design runs (it is not the Brainstorm chat of the Planning page).",
        },
        ex: {
          "read-brainstormer": "How bold is my Brainstormer?",
          "edit-brainstormer": "Make the Brainstormer bolder and have it avoid chosen-one plots",
          "profile-brainstormer": "Create a cautious Brainstormer profile and use it",
        },
        starter: {
          "boldness": { label: "Make it bolder", prompt: "Make the Brainstormer bolder and have it avoid clichés." },
          "profiles": { label: "My profiles", prompt: "Tell me which Brainstormer profiles the book has and which one it uses." },
          "explain": { label: "What does it do?", prompt: "Explain what the Brainstormer does in this book." },
        },
        ctx: {
          "profiles": "The Brainstormer profiles of the book, the one it uses and the one open on the page",
        },
      },
      researchers: {
        title: "Researchers",
        summary: "The researchers of the book: the profiles that look things up. I read them and propose changes to the book's layer that you review before anything is saved.",
        cap: {
          "read-researchers": "Tell who my researchers are, what they know, how deep they go and who is on.",
          "create-researchers": "Create a researcher: its domain, how deep it goes and which sources it uses.",
          "edit-researchers": "Change a researcher's mandate, domains, depth, limits or approval.",
          "toggle-researchers": "Turn researchers on or off, or remove my own (a built-in one is turned off instead).",
          "explain-researchers": "Explain what the researchers do and who they work for in squads. Account and saga layers, providers and secrets are changed on the page.",
        },
        ex: {
          "read-researchers": "Which researchers are on?",
          "create-researchers": "Create a researcher for medieval history that goes deep",
        },
        starter: {
          "list": { label: "Who are my researchers?", prompt: "Tell me which researchers this book has and which ones are on." },
          "create": { label: "Create a researcher", prompt: "Create a researcher for Renaissance history that goes deep." },
          "toggle": { label: "Turn some on", prompt: "Turn on the researcher that fits a historical novel." },
        },
        ctx: {
          "profiles": "The researchers in force for the book: built-in, account, saga and book layers, with their state",
        },
      },
      auditors: {
        title: "Auditors",
        summary: "The auditors of the book: the specialists that check it for problems. I read them and propose changes you review before anything is saved.",
        cap: {
          "read-auditors": "Tell what each auditor checks, where it runs and who is on.",
          "create-auditors": "Create an auditor for a check of yours, from scratch or copying another.",
          "edit-auditors": "Change an auditor's mandate, methodology, severity, findings limit or weight.",
          "toggle-auditors": "Turn auditors on or off, or remove my own (a built-in one is turned off instead).",
          "explain-auditors": "Explain what the auditors check and when they run. Their secrets access and the editorial evaluation criteria are changed on their own pages.",
        },
        ex: {
          "read-auditors": "What does each auditor check?",
          "create-auditors": "Create an auditor that checks the timeline of events",
          "toggle-auditors": "Turn off the auditors about style",
        },
        starter: {
          "list": { label: "What do they check?", prompt: "Tell me which auditors this book has and what each checks." },
          "toggle": { label: "Turn some off", prompt: "Turn off the auditors I do not need." },
          "create": { label: "Create an auditor", prompt: "Create an auditor that checks the timeline of events." },
        },
        ctx: {
          "profiles": "Every auditor in force for the book with its state, scopes and limits",
        },
      },
    },
  },
};

export default copilotScopesTeam2En;
