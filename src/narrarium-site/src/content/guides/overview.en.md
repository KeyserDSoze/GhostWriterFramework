# How Narrarium works

Narrarium is a browser application for writing books whose repository is the source of truth.

## Where data lives

- **GitHub repository:** book metadata, canon, chapters, paragraphs, drafts, scripts, evaluations, research, assets, ghostwriters, simulated readers and reader evaluations, and the editorial files: the proposals waiting for your choice, the consolidation records, your persistent instructions, the profiles of the Provocateurs, the Guardians and the Researchers.
- **Local browser repository:** the active working copy used for fast local-first editing, commits, pulls and pushes.
- **Google Drive or OneDrive:** private application settings, AI credentials, connected books, Copilot chats, clipboard and cost ledger.
- **AI providers:** requests are sent directly from the browser using integrations configured by the user.

## Main capabilities

- structured book and canon management;
- three environments: Design (the Synopsis), Scripting (the Script of each scene) and Writing (the draft, the consolidated text and the proposals);
- chapter and paragraph writing, by hand or with the Ghostwriter;
- one comparison for every level: keep, use, ask the Director or the readers, regenerate or merge with a prompt;
- ghostwriter prose contracts and evaluation-style contracts;
- Copilot and Fantasmino with a configurable Tool Registry;
- Router-based AI tasks, retries and fallbacks;
- Researchers, deep research and promotion into canon;
- editorial and simulated-reader evaluations;
- reader preview and DOCX, PDF and EPUB export;
- local Git working copy with commit, pull, push, branch and PR operations.

## The three environments

A book is planned in **Design**, directed scene by scene in **Scripting** and written in **Writing**. Each environment has its own pages, its own states (to do, in progress, in review, awaiting a decision, consolidated, reopened) and its own approved result, and the switcher at the top of its pages takes you to the same chapter in the others. Nothing needs the autopilot: see the guide *The three environments*.

## The menu of a book

When a book is open, the menu groups its pages: **Book** (Overview, Dashboard, Book memory, the Saga when the book has one, **Book settings**), **Design** (Synopsis, Bible, Studio, Narrative network, Decision register), **Scripting** and **Writing** (one page each), **Autopilot** (Live, Configuration), **Team** (one page that opens the Director, Brainstormer, Ghostwriters, Researchers, Provocateurs, Guardians, Auditors, Evaluation style and Simulated readers), **Check & publish** (Reader, Audit, Export) and **Materials** (Research, Annotations, Assets). The canon comes after them. The title of a group opens and closes it: **Check & publish** and **Materials** start closed, this device remembers what you opened or closed, and the group of the page you are on is always open. At the top of the menu, **Needs you** lists what waits for you (the drafts to choose, the entries to approve, what the autopilot asks) and disappears when nothing does, and **Go to…** (Ctrl/Cmd+K, or the search button in the top bar) finds a page, a chapter by number or title, a scene, a canon entry or a research.
