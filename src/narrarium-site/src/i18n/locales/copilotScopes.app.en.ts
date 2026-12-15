/** Texts of the Copilot's scopes owned by the app work package (see `@/i18n/copilotScopes`): the title, summary, capabilities, examples and starters of each page's scope. */
const copilotScopesAppEn = {
  copilotScopes: {
    scopes: {
      books: {
        title: "Your books",
        summary: "Your library of projects, books and sagas: I list them with their ids and language, explain how to open, add or connect a book, and create with you a new project (a book, or a saga with its first volumes, in ONE step you confirm). Nothing is created before you confirm and no AI credits are used.",
        cap: {
          "explain-books": "Explain how to open a book, add a new one or connect one from GitHub.",
          "read-projects": "Tell which projects you have, with their books and sagas (names, folders, language, reading order).",
          "read-sagas": "Tell which sagas you have and their volumes in reading order.",
          "create-project": "Create a new project with a book, or several, as ONE card you confirm; nothing is created before, and no AI credits are used.",
          "create-saga": "Plan a new saga with you (what it is, its first volumes, its audience, what the volumes share) and propose the saga WITH its first volume(s) as ONE card: you see what will be created and confirm."
        },
        ex: {
          "explain-books": "How do I add a book from GitHub?",
          "read-projects": "Which projects do I have, and what is in them?",
          "read-sagas": "Which sagas do I have, and what is in them?",
          "create-project": "Create a new book called Alessandro, in Italian.",
          "create-saga": "Create a saga The Story of Names with the first volume Alessandro, for readers aged 8 to 13."
        },
        starter: {
          createSaga: {
            label: "Create a saga with its first volume",
            prompt: "I want to create a new saga with its first volume. Help me plan it: what is it about, who is it for, what is the first volume called?"
          },
          listProjects: {
            label: "My projects",
            prompt: "Which projects do I have, and what is in them?"
          }
        }
      },
      "add-book": {
        title: "Add a book or a saga",
        summary: "The page that adds a book or a saga: I explain the choices and create with you a new project (a book, or a saga with its first volumes) as ONE card you confirm, at no cost. To add a book or a volume to a project that exists, open the project or the saga and ask me there.",
        cap: {
          "explain-add-book": "Explain how to create a book, connect one from GitHub or start a saga.",
          "read-projects": "Tell which projects you have, with their books and sagas (names, folders, language, reading order).",
          "read-sagas": "Tell which sagas you have and their volumes in reading order.",
          "create-project": "Create a new project with a book, or several, as ONE card you confirm; nothing is created before, and no AI credits are used.",
          "create-saga": "Plan a new saga with you (what it is, its first volumes, its audience, what the volumes share) and propose the saga WITH its first volume(s) as ONE card: you see what will be created and confirm."
        },
        ex: {
          "explain-add-book": "What is the difference between a local book and one on GitHub?",
          "read-projects": "Which projects do I have, and what is in them?",
          "read-sagas": "Which sagas do I have, and what is in them?",
          "create-project": "Create a new book called Alessandro, in Italian.",
          "create-saga": "Create a saga The Story of Names with the first volume Alessandro, for readers aged 8 to 13."
        },
        starter: {
          createSaga: {
            label: "Create a saga with its first volume",
            prompt: "I want to create a new saga with its first volume. Help me plan it: what is it about, who is it for, what is the first volume called?"
          },
          howBook: {
            label: "How do I add a book?",
            prompt: "How do I add a new book?"
          }
        }
      },
      project: {
        title: "Project",
        summary: "A project is one repository that holds books and sagas. Here I read it (names, ids, folders, language, reading order) and, in one step you confirm, add a book or a saga to it, add a book to a saga, take a volume out of a saga (the book stays) or rename a book or a saga. What I add uses the project's language.",
        cap: {
          "explain-project": "Explain what a project is and what its books and sagas are.",
          "read-projects": "Tell the books and sagas of this project with their folders, language and reading order.",
          "add-book": "Add a new book to the project (or a new volume to a saga) as a card you confirm: its folder, its files and the project's list change in one change, in the project's language.",
          "add-saga": "Add a new saga to the project as a card you confirm.",
          "add-volume": "Make a book of the project that is in no saga a volume of a saga.",
          "remove-volume": "Take a volume out of a saga: the book and its files stay. You confirm; by voice I ask twice.",
          rename: "Change the title of a book or a saga: its file, the project's list and your library change together; the folder keeps its name.",
          "open-pages": "Open a page of the project, a book or a saga."
        },
        ex: {
          "explain-project": "What is a project?",
          "read-projects": "What books and sagas does this project have?",
          "add-book": "Add a book called Marta to this project.",
          "add-saga": "Add a saga called Places to this project.",
          "add-volume": "Make the book Marta the next volume of the saga.",
          "remove-volume": "Take the volume Marta out of the saga.",
          rename: "Rename the book Marta to Marta and the River."
        },
        starter: {
          whatIn: {
            label: "What is in this project?",
            prompt: "What books and sagas does this project have, and in what order?"
          },
          addBook: {
            label: "Add a book",
            prompt: "I want to add a new book to this project. Help me: what is it called, and is it a volume of a saga?"
          },
          addSaga: {
            label: "Add a saga",
            prompt: "I want to add a new saga to this project."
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
        summary: "The overview of this book: where it stands and what waits for you. I answer from your files and the pilot, and point you to the page where each thing is done. I can also add a book or a saga to this book's project, or a volume to a saga, as a card you confirm (ask me).",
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
        summary: "The saga's page: I read its volumes, add a new volume or an existing book to it, take a volume out (the book stays), rename it, and propose changes to the saga itself (its description, the status or role of a volume, the reading order, its Constitution) that you review and apply. A volume is a book of the saga's project, in the project's language.",
        cap: {
          "explain-saga": "Explain how the books of a saga are linked and what the saga page shows.",
          "read-sagas": "Tell the volumes of this saga in reading order, and its description.",
          "change-saga": "Change the saga: its description, the status or role of a volume, the reading order, new items of its Constitution. You review the changes and apply them; nothing is written before.",
          "add-book": "Add a new volume: a new book in this saga's project, as a card you confirm (its folder, its files and the lists change in one change).",
          "add-volume": "Make a book of the project that is in no saga a volume of this saga.",
          "remove-volume": "Take a volume out of the saga: the book and its files stay. You confirm; by voice I ask twice.",
          rename: "Change the title of the saga or of a volume.",
          "create-saga": "Plan another new saga (with its first volume) and propose it as one card: you confirm and it is created at no cost.",
          "open-pages": "Open a page of the book."
        },
        ex: {
          "explain-saga": "How are the books of my saga linked?",
          "read-sagas": "What are the volumes of this saga?",
          "change-saga": "Add to the Constitution that the protagonist is always the namesake of the volume.",
          "add-book": "Add a second volume called Marta.",
          "add-volume": "Add the book Giulia, which is already in the project, as a volume of this saga.",
          "remove-volume": "Take the volume Marta out of this saga.",
          rename: "Rename the saga to The Story of Names.",
          "create-saga": "Plan a second saga about places, with the first volume Roma."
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
            label: "Add a volume",
            prompt: "Add a new volume to this saga. Ask me its title."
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
