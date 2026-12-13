/** Texts of the Copilot's scopes owned by the team work package (see `@/i18n/copilotScopes`): the title, summary, capabilities, examples and starters of each page's scope. */
const copilotScopesTeamEn = {
  copilotScopes: {
    scopes: {
      team: {
        title: "Team",
        summary: "The team of the book: its director, Brainstormer, ghostwriters, Provocateurs, Guardians, researchers, auditors, readers and squads. I explain who does what; changes are made on each member's page.",
        cap: {
          "explain-team": "Explain who is in the team and what each member does, and which page changes it.",
          "read-team": "Tell how many members each family has, who is on and who is the book's.",
          "open-member": "Open the page of a member of the team, to change it there.",
        },
        ex: {
          "explain-team": "Who is in my team and what do they do?",
          "read-team": "Who is on my team right now?",
        },
        starter: {
          who: {
            label: "Who is on the team?",
            prompt: "Tell me who is on the team of this book and what each member does.",
          },
          whereChange: {
            label: "Where do I change it?",
            prompt: "On which page do I change the Provocateurs, and what can you do there?",
          },
        },
        ctx: {
          members: "How many members each family of the team has, which are on, and which page changes each",
        },
      },
      readers: {
        title: "Simulated readers",
        summary: "The simulated readers of this book: I see who they are and propose changes you review before anything is saved.",
        cap: {
          "read-readers": "Tell who my readers are, what they like and dislike, and who is on.",
          "create-readers": "Create new readers, one or several at once, of the kind you describe.",
          "edit-readers": "Change a reader's profile, aspects or genres, or a whole group of them.",
          "toggle-readers": "Turn readers on or off.",
          "remove-readers": "Remove your own readers (a built-in reader is turned off instead).",
          "evaluate-readers": "Ask the readers to evaluate the open chapter or scene (it spends AI credits once you confirm).",
        },
        ex: {
          "read-readers": "Which of my readers dislike slow openings?",
          "create-readers": "Create three new readers who love thrillers",
        },
        starter: {
          list: {
            label: "Who are my readers?",
            prompt: "Tell me who my readers are and which ones are on.",
          },
          create: {
            label: "Create readers",
            prompt: "Create three new readers for this book.",
          },
          toggle: {
            label: "Turn some off",
            prompt: "Turn off the readers I do not need.",
          },
        },
        ctx: {
          profiles: "Every reader of the book with its profile and whether it is on",
        },
      },
      ghostwriters: {
        title: "Ghostwriters",
        summary: "The ghostwriters of this book, the voices that write its prose: I see them and propose changes you review before anything is saved.",
        cap: {
          "read-ghostwriters": "Tell who my ghostwriters are and what voice, tone and style each has.",
          "create-ghostwriter": "Create a new ghostwriter with the voice, tone and style you describe.",
          "edit-ghostwriter": "Change a ghostwriter's voice, tone, rhythm, influences or what it avoids.",
          "remove-ghostwriter": "Remove a ghostwriter (never the book's default, nor the last one).",
          "explain-ghostwriters": "Explain what a ghostwriter changes in the prose, and how the book and each chapter choose one.",
        },
        ex: {
          "read-ghostwriters": "Which ghostwriter has the driest tone?",
          "create-ghostwriter": "Create a ghostwriter with a warm, lyrical voice",
        },
        starter: {
          list: {
            label: "Who are my ghostwriters?",
            prompt: "Tell me who my ghostwriters are and how they differ.",
          },
          create: {
            label: "Create a ghostwriter",
            prompt: "Create a new ghostwriter for this book.",
          },
          tone: {
            label: "Change a tone",
            prompt: "Make my default ghostwriter's tone warmer.",
          },
        },
        ctx: {
          profiles: "Every ghostwriter of the book with its voice, and which is the default",
        },
      },
      director: {
        title: "Director",
        summary: "The directors of this book, your stand-ins who approve the plan and score each chapter: I read them, propose changes to their fields, create or choose a profile, and you review it all before anything is saved.",
        cap: {
          "read-director": "Tell how a director judges: its persona, strictness, approval score, priorities and red lines, and how the profiles of the book differ.",
          "edit-director": "Change a director's persona, strictness, approval score, priorities, taste, red lines or reader weights (autonomy \"full\", which lets it decide alone, only if you ask for it).",
          "create-director-profile": "Create a new director profile, from scratch or by copying one, without changing the one the book uses.",
          "select-director-profile": "Choose which director profile the book uses (it changes book.md, and you review it).",
          "remove-director-profile": "Delete a director profile of yours (the default one, and the one the book uses, stay).",
          "explain-director": "Explain what each director setting does.",
        },
        ex: {
          "read-director": "How strict is my director?",
          "edit-director": "Make the director stricter and set the approval score to 8",
          "create-director-profile": "Create a stricter director called Marta, with an approval score of 8",
          "select-director-profile": "Use the director Marta for this book",
        },
        starter: {
          describe: {
            label: "How does it judge?",
            prompt: "Describe how my director judges a chapter.",
          },
          stricter: {
            label: "Make it stricter",
            prompt: "Make the director stricter.",
          },
          redlines: {
            label: "Add a red line",
            prompt: "Add a red line to the director.",
          },
          newProfile: {
            label: "New director",
            prompt: "Create a new director profile for this book, a stricter one.",
          },
          useProfile: {
            label: "Use another director",
            prompt: "Which director profiles does the book have? Let me choose which one it uses.",
          },
        },
        ctx: {
          profile: "The director's file: who it is, how it judges and what it cares about",
        },
      },
      "evaluation-style": {
        title: "Evaluation style",
        summary: "The way this book is evaluated: its criteria, method and severity. I read them and propose changes you review criterion by criterion.",
        cap: {
          "read-criteria": "Tell which criteria the book is evaluated by and how.",
          "edit-criteria": "Add, reword or remove evaluation criteria.",
          "edit-method": "Rewrite the evaluation method and severity.",
          "explain-evaluation": "Explain how the evaluation style is used when chapters are evaluated.",
        },
        ex: {
          "read-criteria": "Which criteria count most in my evaluations?",
          "edit-criteria": "Add a criterion about dialogue rhythm",
        },
        starter: {
          list: {
            label: "What are the criteria?",
            prompt: "List the criteria this book is evaluated by.",
          },
          add: {
            label: "Add a criterion",
            prompt: "Add a new evaluation criterion.",
          },
          method: {
            label: "Change the method",
            prompt: "Make the evaluation method more demanding.",
          },
        },
        ctx: {
          criteria: "The evaluation style: every criterion with its description, and the method",
        },
      },
      assets: {
        title: "Images",
        summary: "The images of this book: the cover and those of chapters and scenes. I tell which are made and which are missing.",
        cap: {
          "read-assets": "Tell which images are made, which have a prompt and which are missing.",
          "explain-assets": "Explain how images and their prompts work.",
        },
        ex: {
          "read-assets": "Which chapters still have no image?",
        },
        starter: {
          missing: {
            label: "What is missing?",
            prompt: "Which images of the book are still missing?",
          },
        },
        ctx: {
          images: "Every image of the book: the cover, each chapter and scene, made or missing",
        },
      },
      provocateurs: {
        title: "Provocateurs",
        summary: "The Provocateurs of this book, the voices that challenge it and never give a score: I see them and propose changes you review before anything is saved.",
        cap: {
          "read-provocateurs": "Tell who my Provocateurs are and what each one does.",
          "create-provocateurs": "Create new Provocateurs, one or several at once, of the kind you describe.",
          "edit-provocateurs": "Change a Provocateur's profile, or a group of them.",
          "toggle-provocateurs": "Turn Provocateurs on or off.",
          "remove-provocateurs": "Remove your own Provocateurs (a built-in one is turned off instead).",
          "ask-provocateurs": "Ask the Provocateurs to challenge the open chapter or scene (it spends AI credits once you confirm).",
        },
        ex: {
          "read-provocateurs": "Which Provocateurs are on?",
          "create-provocateurs": "Create two Provocateurs who challenge the villain's logic",
        },
        starter: {
          list: {
            label: "Who are they?",
            prompt: "Tell me who my Provocateurs are.",
          },
          create: {
            label: "Create Provocateurs",
            prompt: "Create two new Provocateurs for this book.",
          },
          toggle: {
            label: "Turn some off",
            prompt: "Turn off the Provocateurs I do not need.",
          },
        },
        ctx: {
          profiles: "Every Provocateur of the book with its mandate and whether it is on",
        },
      },
      guardians: {
        title: "Guardians",
        summary: "The Guardians of this book, the voices that watch over its canon and never give a score: I see them and propose changes you review before anything is saved.",
        cap: {
          "read-guardians": "Tell who my Guardians are and what each one watches over.",
          "create-guardians": "Create new Guardians, one or several at once, of the kind you describe.",
          "edit-guardians": "Change a Guardian's profile, or a group of them.",
          "toggle-guardians": "Turn Guardians on or off.",
          "remove-guardians": "Remove your own Guardians (a built-in one is turned off instead).",
          "ask-guardians": "Ask the Guardians to defend and improve the open chapter or scene (it spends AI credits once you confirm).",
        },
        ex: {
          "read-guardians": "Which Guardians are on?",
          "create-guardians": "Create a Guardian for the timeline",
        },
        starter: {
          list: {
            label: "Who are they?",
            prompt: "Tell me who my Guardians are.",
          },
          create: {
            label: "Create Guardians",
            prompt: "Create a new Guardian for this book.",
          },
          toggle: {
            label: "Turn some off",
            prompt: "Turn off the Guardians I do not need.",
          },
        },
        ctx: {
          profiles: "Every Guardian of the book with its mandate and whether it is on",
        },
      },
    },
  },
};

export default copilotScopesTeamEn;
