/** Texts of the Copilot's scopes owned by the app work package (see `@/i18n/copilotScopes`): the title, summary, capabilities, examples and starters of each page's scope. */
const copilotScopesAppEn = {
  copilotScopes: {
    scopes: {
      books: {
        title: "Your books",
        summary: "Your list of books and sagas: I can explain how to open, add or connect a book, tell what your sagas hold, and plan a new saga with you: you confirm it and it is created at no cost.",
        cap: {
          "explain-books": "Explain how to open a book, add a new one or connect one from GitHub.",
          "read-sagas": "Tell which sagas you have and their volumes in reading order.",
          "create-saga": "Plan a new saga with you (what it is, its first volume, its audience, what the volumes share) and propose it: you see what will be created and confirm; nothing is created before, and no AI credits are used."
        },
        ex: {
          "explain-books": "How do I add a book from GitHub?",
          "read-sagas": "Which sagas do I have, and what is in them?",
          "create-saga": "Create a saga about people's names, one book per name, first volume Alessandro, for readers aged 8 to 13."
        },
        starter: {
          createSaga: {
            label: "Plan a new saga",
            prompt: "I want to create a new saga. Help me plan it: what is it about, who is it for, what is its first volume?"
          },
          listSagas: {
            label: "My sagas",
            prompt: "Which sagas do I have, and what is in them?"
          }
        }
      },
      "add-book": {
        title: "Add a book or a saga",
        summary: "The page that adds a book or a saga: I explain the choices and, for a saga, plan it with you and propose it: you confirm and it is created at no cost. A book (a volume) is made with this page's form: I guide you to it.",
        cap: {
          "explain-add-book": "Explain how to create a book, connect one from GitHub or start a saga.",
          "read-sagas": "Tell which sagas you have and their volumes in reading order.",
          "create-saga": "Plan a new saga with you (what it is, its first volume, its audience, what the volumes share) and propose it: you see what will be created and confirm; nothing is created before, and no AI credits are used."
        },
        ex: {
          "explain-add-book": "What is the difference between a local book and one on GitHub?",
          "read-sagas": "Which sagas do I have, and what is in them?",
          "create-saga": "Create a saga about people's names, one book per name, first volume Alessandro, for readers aged 8 to 13."
        },
        starter: {
          createSaga: {
            label: "Plan a new saga",
            prompt: "I want to create a new saga. Help me plan it: what is it about, who is it for, what is its first volume?"
          },
          howBook: {
            label: "How do I add a book?",
            prompt: "How do I add a new book?"
          }
        }
      },
      app: {
        title: "The app",
        summary: "Your guide to the Narrarium app: what each page is for, where to find things and how to get started.",
        cap: {
          "explain-app": "Explain what a page of the app is for and where to find a setting or a feature."
        },
        ex: {
          "explain-app": "Where do I change my chat history?"
        }
      },
      settings: {
        title: "Settings",
        summary: "Settings: I read what is set (never keys, tokens or passwords) and explain each tab. I only change one AI task's route, to a model you set up, when you confirm.",
        cap: {
          "read-config": "Tell what is configured: the AI integrations and models, which task has a route, the limits, the tools of the Copilot that are off. Keys only as set or not set.",
          "read-sync": "Tell the state of this book's sync with GitHub: what is not published yet, when GitHub was last checked.",
          "explain-settings": "Explain each Settings tab (AI integrations, router, tools, GitHub, speech…) and where to change what you want.",
          "change-route": "Change the model one AI task uses, among the integrations and models you already configured: I show the price difference, you confirm, and you can put it back. Never keys, new integrations, limits or tools."
        },
        ex: {
          "read-config": "Which model serves the Copilot?",
          "read-sync": "Is my book published on GitHub?",
          "explain-settings": "Which tab sets the model for the Copilot?",
          "change-route": "Use the cheaper model for the Provocateurs."
        },
        starter: {
          config: {
            label: "What is set?",
            prompt: "Cosa è impostato?"
          },
          router: {
            label: "Which model for which task?",
            prompt: "Quale modello per quale task?"
          },
          sync: {
            label: "Sync state",
            prompt: "Stato della sync"
          }
        },
        ctx: {
          config: "The settings, without any key or token"
        }
      },
      costs: {
        title: "Costs",
        summary: "Costs: I read what the AI spent and explain why, by task, model, book and day, against your budgets. Budgets and limits are yours to change; I can propose a cheaper model for one task, which you confirm.",
        cap: {
          "read-costs": "Tell what the AI spent and why: by source, task, model, book and day, and how the budgets stand.",
          "explain-budgets": "Explain how budgets, warnings and limits work, and what a cost line means.",
          "change-route": "Change the model one AI task uses, among the models you already configured, with the price difference shown; you confirm and can put it back."
        },
        ex: {
          "read-costs": "Why did I spend so much on the autopilot this month?",
          "explain-budgets": "What happens when a budget is reached?",
          "change-route": "Use a cheaper model for the audits."
        },
        starter: {
          month: {
            label: "This month",
            prompt: "Questo mese"
          },
          why: {
            label: "Why that much?",
            prompt: "Perché così tanto?"
          },
          budgets: {
            label: "My budgets",
            prompt: "I miei budget"
          }
        },
        ctx: {
          costs: "The ledger of what the AI spent, by source, task, model, book and day, and your budgets"
        }
      },
      "autopilot-hub": {
        title: "Autopilot",
        summary: "The autopilot overview across your books: I explain what it does and how to open a book's pilot.",
        cap: {
          "explain-autopilot-hub": "Explain what the autopilot does and which book's pilot to open."
        },
        ex: {
          "explain-autopilot-hub": "What does the autopilot do for my books?"
        }
      },
      overview: {
        title: "Book overview",
        summary: "The overview of this book: where it stands and what waits for you. I answer from your files and the pilot, and point you to the page where each thing is done.",
        cap: {
          "explain-overview": "Tell where the book stands and which page to open next.",
          "read-pilot": "Tell what the autopilot is doing: its stages, progress and what is left.",
          "read-next": "Tell what the book needs next, from the pilot's next step and what waits for you.",
          "search-book": "Search the book for a name, a scene or a fact.",
          "open-pages": "Open a page of the book."
        },
        ex: {
          "explain-overview": "Where does my book stand?",
          "read-pilot": "What is the autopilot doing?",
          "read-next": "What should I do next?"
        },
        starter: {
          next: {
            label: "What next?",
            prompt: "E ora?"
          },
          doing: {
            label: "The autopilot",
            prompt: "L'autopilota"
          }
        },
        ctx: {
          pilot: "The pilot of the autopilot: its stages, progress and next step"
        }
      },
      saga: {
        title: "Saga",
        summary: "The saga's page: I explain how its books relate, read its volumes and propose changes to it (its description, the status or role of a volume, the reading order, its Constitution) that you review and apply. A volume is a book with its own repository: you add or create it with the page's buttons, I guide you.",
        cap: {
          "explain-saga": "Explain how the books of a saga are linked and what the saga page shows.",
          "read-sagas": "Tell the volumes of this saga in reading order, and its description.",
          "change-saga": "Change the saga: its description, the status or role of a volume, the reading order, new items of its Constitution. You review the changes and apply them; nothing is written before.",
          "create-saga": "Plan another new saga and propose it: you confirm and it is created at no cost.",
          "open-pages": "Open a page of the book."
        },
        ex: {
          "explain-saga": "How are the books of my saga linked?",
          "read-sagas": "What are the volumes of this saga?",
          "change-saga": "Add to the Constitution that the protagonist is always the namesake of the volume.",
          "create-saga": "Plan a second saga about places."
        },
        starter: {
          volumes: {
            label: "Its volumes",
            prompt: "What are the volumes of this saga, in reading order?"
          },
          constitution: {
            label: "Fix the rules of the saga",
            prompt: "Help me write the rules that all the volumes of this saga share, and propose them for its Constitution."
          },
          firstVolume: {
            label: "Create a volume",
            prompt: "How do I create the next volume of this saga?"
          }
        }
      },
      memory: {
        title: "Book memory",
        summary: "The memory of the book, kept by the machine: I read and explain it, I never edit it.",
        cap: {
          "explain-memory": "Explain what the book memory holds and how it is kept.",
          "read-memory": "Read what was decided and why, for a chapter or a topic."
        },
        ex: {
          "explain-memory": "What does the book memory hold?",
          "read-memory": "What did we decide about the ending, and why?"
        }
      },
      annotations: {
        title: "Annotations",
        summary: "Your annotations on the book: I read them by chapter and status and change their status for you, one or many at once, in a review you can undo. I never delete or rewrite a note.",
        cap: {
          "explain-annotations": "Explain how annotations work.",
          "read-annotations": "List the annotations of the book or of a chapter by status or tag: what is open, set aside, handled or dismissed.",
          "set-annotation-status": "Change the status of one annotation or of many (for example all the open ones of a chapter) in one review; you apply it and can undo it.",
          "create-note": "Write a note on the book from your words (it uses AI credits)."
        },
        ex: {
          "explain-annotations": "How do I add a note to a chapter?",
          "read-annotations": "Which annotations of chapter 3 are still open?",
          "set-annotation-status": "Mark all the open annotations of chapter 3 as resolved.",
          "create-note": "Note that the harbor scene needs more fog."
        }
      },
      export: {
        title: "Export",
        summary: "Exporting the book: I explain the formats and the options.",
        cap: {
          "explain-export": "Explain the export formats and what each option does.",
          "open-pages": "Open a page of the book."
        },
        ex: {
          "explain-export": "Which format should I export for an e-reader?"
        }
      },
      reader: {
        title: "Reader",
        summary: "The reading view of the book, as readers see it: I explain how it is built and how to move in it.",
        cap: {
          "explain-reader": "Explain how the reading view works and how to move between chapters.",
          "open-pages": "Open a page of the book."
        },
        ex: {
          "explain-reader": "How do readers move between chapters?"
        }
      },
      "book-settings": {
        title: "Book settings",
        summary: "The settings of this book: I read what the book says of itself (title, language, description) and this device's options (never a token or a key), and I change the title, language and description in a review you apply and can undo. Connection, branch, export and audit options are changed on this page.",
        cap: {
          "explain-book-settings": "Explain the book's settings and which one to change for what you want.",
          "read-book-settings": "Tell the book's title, language and description, and this device's settings (audit, presentation); never a token or a key.",
          "change-book-settings": "Change the book's title, language or description; you review the change, apply it and can undo it.",
          "open-pages": "Open a page of the book."
        },
        ex: {
          "explain-book-settings": "Where do I change the language of the book?",
          "read-book-settings": "What are the title and language of the book?",
          "change-book-settings": "Change the title of the book to The Glass Harbor."
        }
      },
      audit: {
        title: "Audit",
        summary: "The audit of the book: its findings, their status and how to handle them.",
        cap: {
          "explain-audit": "Explain the audit and what each finding means.",
          "open-audit": "Show the findings of the audit (opens the Audit page, filtered by your words).",
          "read-findings": "List the findings of the saved reports by chapter, severity, category or status.",
          "run-audit": "Run or update the audit; it uses AI credits after you confirm.",
          "set-finding-status": "Mark a finding as fixed, accepted or open again; you confirm before it is saved.",
          "set-findings-status": "Change the status of many findings at once (for example the low-severity style ones of a chapter, as ignored) in one review; you apply it and can undo it."
        },
        ex: {
          "explain-audit": "What does this audit check?",
          "open-audit": "Show the open findings about continuity.",
          "read-findings": "How many findings of chapter 3 are still open, by severity?",
          "set-findings-status": "Mark as ignored all the low-severity style findings of chapter 3.",
          "run-audit": "Run the audit of this chapter."
        }
      },
      autopilot: {
        title: "Autopilot",
        summary: "The pilot of this book's autopilot: I read its stages, progress, plan and what it does next, and explain them. I never start, pause or stop it and never touch its consent settings; I can propose a change of its plan, which you confirm and the autopilot may still refuse.",
        cap: {
          "read-pilot": "Tell what the autopilot is doing: the six stages, their squads and progress, the plan's limits, what is left and what it may cost.",
          "read-next": "Tell what it does next: what the main button does, and whether it waits on you.",
          "change-plan": "Change the plan: switch a stage on or off, choose a stage's squad, where it stops, how it validates, whether it asks before each stage, or the chapters. You confirm; the engine may refuse, with its reason. Never the Director's consent or the budget.",
          "explain-where": "Say which button or tab starts, pauses or changes the plan; you press it, not me.",
          "open-pages": "Open the page of a stage (the Studio, Scripting or Writing)."
        },
        ex: {
          "change-plan": "Stop the autopilot after the design stage.",
          "read-pilot": "What is the autopilot doing and what will it do next?",
          "read-next": "What does the main button do?"
        },
        starter: {
          doing: {
            label: "What is it doing?",
            prompt: "Cosa sta facendo?"
          },
          next: {
            label: "What next?",
            prompt: "E dopo?"
          },
          left: {
            label: "What is left?",
            prompt: "Cosa resta?"
          },
          change: {
            label: "How do I change it?",
            prompt: "Come lo cambio?"
          }
        },
        ctx: {
          pilot: "The pilot: the stages, their squads and progress, the plan's limits and the next step; never the author's consent settings"
        }
      },
      research: {
        title: "Research",
        summary: "The research of this book: its notes and sources. I read them, edit or remove them in a review you can undo, look things up online and make canon entries from them, each with your confirmation.",
        cap: {
          "edit-research": "Change the title or the text of a research file, or add to it; you review the change and can undo it (a Wikipedia snapshot is never edited).",
          "remove-research": "Remove research files; each shows as a removed row in the review, which you apply and can undo.",
          "read-research": "Read a research file, or list the research of the book.",
          "search-book": "Find where the book already uses what a research note says.",
          "deep-research": "Look a topic up online and save a new research file; it uses AI credits after you confirm.",
          "create-from-research": "Make a character, location, faction or item from a research file; you review it first.",
          "open-pages": "Open a research file or another page of the book."
        },
        ex: {
          "edit-research": "Add to this research note that the guild met on Fridays.",
          "read-research": "Summarize this research note.",
          "search-book": "Where does the book mention the harbor guild?",
          "deep-research": "Research how a 19th-century harbor pilot worked.",
          "create-from-research": "Make a character from this research file."
        },
        starter: {
          summarize: {
            label: "Summarize this note",
            prompt: "Riassumi questa nota"
          },
          online: {
            label: "Look it up",
            prompt: "Cercalo online"
          },
          make: {
            label: "Make an entry",
            prompt: "Crea una scheda"
          },
          use: {
            label: "Use it in the story",
            prompt: "Usalo nella storia"
          }
        },
        ctx: {
          files: "The research files of the book (research/, with the Wikipedia snapshots) and the one that is open"
        }
      },
      "autopilot-settings": {
        title: "Autopilot settings",
        summary: "The settings of this book's autopilot: how it reviews, its budgets, pauses and where it publishes. I read and explain them; they are saved on this page, never by me.",
        cap: {
          "read-settings": "Tell what the autopilot's settings are now: its budgets, pauses and how it reviews.",
          "explain-where": "Say which tab of this page changes what you want."
        },
        ex: {
          "read-settings": "How much may the autopilot spend?"
        },
        starter: {
          describe: {
            label: "What is set?",
            prompt: "Cosa è impostato?"
          },
          where: {
            label: "Where do I change it?",
            prompt: "Dove lo cambio?"
          },
          budget: {
            label: "Its budget",
            prompt: "Il suo budget"
          }
        },
        ctx: {
          settings: "The autopilot's settings and the brief it reads from the Synopsis, never its plan or its secrets"
        }
      }
    }
  }
};

export default copilotScopesAppEn;
