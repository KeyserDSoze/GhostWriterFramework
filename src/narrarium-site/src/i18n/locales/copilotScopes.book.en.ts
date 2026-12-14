/** Texts of the Copilot's scopes owned by the book work package (see `@/i18n/copilotScopes`): the title, summary, capabilities, examples and starters of each page's scope. */
const copilotScopesBookEn = {
  copilotScopes: {
    scopes: {
      secrets: {
        title: "Secrets",
        summary: "The secret you have open: I read it for you and check it against the chapters. I only read here: a secret and its reveal threshold are changed on this page. I never reveal a secret before the chapter where it may be known.",
        cap: {
          "read-secret": "Tell what this secret says, when it is yours to see (this page, or a secret whose threshold the story has reached).",
          "check-threshold": "Check that no chapter before the reveal threshold mentions this secret.",
          "open-page": "Open the page of a secret or of another part of the book.",
          "explain-secrets": "Explain how secrets and their reveal thresholds work.",
        },
        ex: {
          "read-secret": "What does this secret say?",
          "check-threshold": "Does any chapter before the reveal mention this secret?",
          "explain-secrets": "When may readers learn this secret?",
        },
        starter: {
          when: { label: "When is it known?", prompt: "From which chapter is this secret known, and where is it revealed?" },
          mentions: { label: "Check the threshold", prompt: "Check that no chapter before the reveal threshold mentions this secret." },
        },
        ctx: {
          secret: "The open secret only, and only what its threshold allows (never another secret)",
        },
      },
      timeline: {
        title: "Timeline",
        summary: "The timeline event you have open: I read it and check its dates against the chapters. I only read here: events are changed on this page.",
        cap: {
          "read-event": "Tell what this timeline event says, or another event by name.",
          "check-dates": "Check that the dates and the order of events agree with the chapters.",
          "open-page": "Open the page of an event or of another part of the book.",
          "explain-timeline": "Explain how the timeline events and their dates work.",
        },
        ex: {
          "read-event": "What happens in this event, and who is in it?",
          "check-dates": "Do the chapters agree with the date of this event?",
          "explain-timeline": "How do I place an event on the timeline?",
        },
        starter: {
          event: { label: "Describe this event", prompt: "Describe this timeline event: when, who, what follows." },
          dates: { label: "Check the dates", prompt: "Check that the dates of the timeline agree with the chapters." },
        },
      },
      scripting: {
        title: "Scripting",
        summary: "The Scripting of this book: the scripts of every chapter. I tell where each chapter stands and prepare changes, proposals and runs that you confirm, with their cost, before anything happens.",
        cap: {
          status: "Tell where each chapter's script stands: to do, in progress, in review, consolidated, what is stale or waiting.",
          "script-proposals": "Have the Ghostwriter write the script of chapters from their Synopsis, or run a team round (you confirm, and see the cost).",
          consolidate: "Consolidate the scripts you approved, or reopen them.",
          instructions: "Add, change or turn off persistent instructions for the book, a chapter or a scene.",
          compare: "Compare a proposal with the current script, scene by scene.",
          decide: "Keep the current script or use a waiting proposal.",
          merge: "Merge two versions with your prompt, or make a proposal again.",
          ask: "Ask your readers or the Director to judge a version (you confirm, and see the cost).",
          "read-aloud": "Read a chapter or a scene aloud, or read the last stanzas again.",
          "voice-rewrite": "Rewrite the last stanzas you heard, or give a synonym for a word: I read the proposal back and change the text only after your yes (it spends AI credits).",
          "explain-scripting": "Explain the Scripting environment and how its chapters move forward.",
        },
        ex: {
          status: "Where do the chapters stand?",
          "script-proposals": "Write the scripts of chapters 3 to 5",
          consolidate: "Consolidate the scripts I approved",
          instructions: "From now on, keep scenes under 600 words",
          "read-aloud": "Read chapter 3 aloud",
          "explain-scripting": "How do I write the script of chapter 3?",
        },
        starter: {
          scripts: { label: "Write scripts", prompt: "Write the scripts of chapters 3 to 5." },
          consolidate: { label: "Consolidate", prompt: "Consolidate what is approved." },
          status: { label: "Where do we stand?", prompt: "Where do the chapters stand in Scripting?" },
          instruct: { label: "Add an instruction", prompt: "Add a persistent instruction for the scripts of this book." },
        },
        ctx: {
          units: "Where the chapters of this environment stand, as the environment itself reads it (no prose)",
        },
      },
      writing: {
        title: "Writing",
        summary: "The Writing of this book: the prose of every chapter. I tell where each chapter stands and prepare changes, proposals and runs that you confirm, with their cost, before anything happens.",
        cap: {
          status: "Tell where each chapter's prose stands: to do, in progress, in review, consolidated, what is stale or waiting.",
          "prose-proposals": "Have the Ghostwriter write the prose of chapters from their draft or script, or run a team round (you confirm, and see the cost).",
          consolidate: "Consolidate the prose you approved, or reopen it.",
          instructions: "Add, change or turn off persistent instructions for the book, a chapter or a scene.",
          compare: "Compare a proposal with the current prose, scene by scene.",
          decide: "Keep the current prose or use a waiting proposal.",
          merge: "Merge two versions with your prompt, or make a proposal again.",
          ask: "Ask your readers or the Director to judge a version (you confirm, and see the cost).",
          "read-aloud": "Read a chapter or a scene aloud, or read the last stanzas again.",
          "voice-rewrite": "Rewrite the last stanzas you heard, or give a synonym for a word: I read the proposal back and change the text only after your yes (it spends AI credits).",
          "explain-writing": "Explain the Writing environment and how its chapters move forward.",
        },
        ex: {
          status: "Where does the prose stand?",
          "prose-proposals": "Write the prose of chapter 4 from its script",
          consolidate: "Consolidate chapters 1 to 3",
          instructions: "From now on, no adverbs in dialogue tags",
          "read-aloud": "Read chapter 3 aloud",
          "explain-writing": "How does a chapter go from draft to approved?",
        },
        starter: {
          prose: { label: "Write prose", prompt: "Write the prose of chapter 4 from its script." },
          consolidate: { label: "Consolidate", prompt: "Consolidate what is approved." },
          status: { label: "Where do we stand?", prompt: "Where do the chapters stand in Writing?" },
          instruct: { label: "Add an instruction", prompt: "Add a persistent instruction for the prose of this book." },
        },
        ctx: {
          units: "Where the chapters of this environment stand, as the environment itself reads it (no prose)",
        },
      },
      chapter: {
        title: "Chapter",
        summary: "The chapter you are on: I tell where it stands, change its title, summary and ghostwriter (you review every change; a frozen chapter says so), and write or evaluate it with the tools that own those jobs.",
        cap: {
          "write-chapter": "Write this chapter, or a new one, from its Synopsis entry (you confirm, and see the cost).",
          "add-scenes": "Add a scene (paragraph) to this chapter.",
          "edit-chapter": "Change the chapter's title, summary or ghostwriter.",
          "resume-evaluation": "Write its resume and its evaluation; ask the readers, the Provocateurs or the Guardians.",
          "where-it-stands": "Tell where it stands: frozen or not, consolidated, what is waiting, its scenes and their size.",
          audit: "Audit the chapter.",
          "open-audit": "Open the findings of its audit.",
          "read-aloud": "Read a chapter or a scene aloud, or read the last stanzas again.",
          "voice-rewrite": "Rewrite the last stanzas you heard, or give a synonym for a word: I read the proposal back and change the text only after your yes (it spends AI credits).",
          "explain-chapter": "Explain what this chapter page shows and what you can do with the chapter.",
        },
        ex: {
          "write-chapter": "Write this chapter from its Synopsis entry",
          "add-scenes": "Add a scene where Mara reaches the quay",
          "edit-chapter": "Rename this chapter and give it the Lyric ghostwriter",
          "resume-evaluation": "Write the resume of this chapter",
          "where-it-stands": "Is this chapter frozen? What is waiting?",
          audit: "Audit this chapter",
          "read-aloud": "Read chapter 3 aloud",
          "explain-chapter": "What can I do with this chapter?",
        },
        starter: {
          write: { label: "Write it", prompt: "Write this chapter from its Synopsis entry." },
          status: { label: "Where does it stand?", prompt: "Tell me where this chapter stands." },
          resume: { label: "Write its resume", prompt: "Write the resume of this chapter." },
          retitle: { label: "Change title or voice", prompt: "Change the title of this chapter." },
        },
        ctx: {
          chapter: "The chapter's title, summary, ghostwriter, freeze, Synopsis entry and scenes with their size (the prose only when you ask for it)",
        },
      },
      paragraph: {
        title: "Scene",
        summary: "The scene (paragraph) you are on: I polish, continue or rewrite it keeping the scenes around it consistent, and propose the new text for you to review. I also do what I do for its chapter.",
        cap: {
          polish: "Rewrite or polish this scene (or the text you selected), continue it, or change its tone or point of view, keeping the facts.",
          "scene-context": "Tell what comes before and after this scene, so that it stays consistent.",
          script: "Write a script for this scene.",
          draft: "Create a draft of this scene to work on.",
          "evaluate-scene": "Evaluate this scene with your readers.",
          split: "Open the page that splits this scene in two.",
          "delete-scene": "Delete this scene (you confirm; off by default in Settings).",
          "explain-paragraph": "Explain what this scene page shows and what you can do with the scene.",
        },
        ex: {
          polish: "Make this scene tighter, keeping every fact",
          "scene-context": "What happens before and after this scene?",
          script: "Write a script for this scene",
          "explain-paragraph": "What can I do with this scene?",
        },
        starter: {
          polish: { label: "Polish it", prompt: "Polish this scene, keeping every fact." },
          continue: { label: "Continue it", prompt: "Continue this scene." },
          tone: { label: "Change tone", prompt: "Rewrite this scene in a colder, tenser tone." },
          script: { label: "Write its script", prompt: "Write a script for this scene." },
        },
        ctx: {
          scene: "The scene open, and the summaries of the scenes before and after it (never a later chapter)",
        },
      },
      "canon-entity": {
        title: "Canon entry",
        summary: "The character, place, faction or item you have open: I read it, propose changes to its facts and description, and create new entries, all for you to review. Secrets and the timeline have their own pages.",
        cap: {
          "read-entry": "Tell what the canon says about this entry, or about another one by name.",
          "edit-entry": "Change the facts, aliases or description of this entry.",
          "create-entries": "Create new characters, locations, factions or items, from a short brief (up to 8 at a time).",
          "from-research": "Create an entry from a research file of the book.",
          "check-facts": "Check a fact of this entry against the chapters.",
          "explain-canon": "Explain how canon entries relate to the chapters.",
        },
        ex: {
          "read-entry": "What do we know about this character's past?",
          "edit-entry": "Add an alias and tighten the description",
          "create-entries": "Create a character: Ilan, a fisherman who owes Mara a favor",
          "from-research": "Create a location from my research on the old harbor",
          "check-facts": "Do the chapters agree on this character's age?",
        },
        starter: {
          describe: {
            label: "Describe it",
            prompt: "Describe this entry to me as the canon has it.",
          },
          facts: {
            label: "Fix a fact",
            prompt: "Change a fact of this entry.",
          },
          aliases: {
            label: "Add an alias",
            prompt: "Add an alias to this entry.",
          },
          create: {
            label: "Create a new entry",
            prompt: "Create a new character for the canon: ",
          },
        },
        ctx: {
          entry: "The open entry whole, and others of the canon by name (never a secret)",
        },
      },
    },
  },
};

export default copilotScopesBookEn;
