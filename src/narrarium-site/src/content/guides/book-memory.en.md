# The book memory

The **Book memory** is a living, compact state of the *facts* of your book, kept by the machine. It says who the characters are now, which threads are open, what is established, the timeline and the style rules, so that the agents (the Director, the Brainstormer, the Provocateurs, the Guardians, the readers) read two thousand tokens instead of the whole book. Every entry says where it comes from: a chapter, a scene, a locked decision.

It lives in the **Book** group of the menu; the **Decision register** is a page of **Design**. They are two different things:

- the **Book memory** is the state of the facts: *what is true of the book now*;
- the **Decision register** (the editorial memory) is the history of the proposals: *who proposed what, and what was decided of it*.

The memory is also not the **description of the book**. That is yours, in the Synopsis. The memory is seeded from it and may only *propose* a better one, as a draft of the Synopsis that you keep, use or discard like any other.

## What it holds

Seven sections, each with a fixed budget so that it stays small:

- **Premise**, from the description of the book;
- **Characters now**, as they are at the last chapter;
- **Open threads and promises**, until they are resolved;
- **Established facts**;
- **Timeline**;
- **Style rules**;
- **Locked decisions**, one entry for each locked decision of the Bible, by its id (the ideas of the register are never copied).

It is made from the summaries of the chapters (the resumes the app already keeps), the locked decisions, the Constitution, the description and the index of the canon: never from the raw text of the chapters.

## Always on

There is no switch. After a chapter is approved, summaries are refreshed, a draft of the Synopsis is used, a decision is locked, the design changes or an editorial run ends, a cheap model reads only what changed and proposes a small patch: add an entry, change one, remove one. The memory is never rewritten whole, except when you press **Rebuild from scratch**. Each update is one commit, with its entry in the **Update log**: the event, what changed and what it cost. The summaries have a hash, so the app knows exactly what is stale.

## Your word wins

On the page you can **Edit** an entry (it becomes yours), **Pin** it, **Exclude** it or **Add** one:

- an entry you **pinned**, wrote or edited is never touched by an update, and survives a rebuild;
- an entry you **excluded** is never told to an agent and never added again;
- your edits are recorded in the log as yours.

The **Locked decisions** section is kept by the engine: change the decisions in the Bible.

## Secrets

The memory is the author's, and it knows secrets. An entry that depends on a secret is marked with the chapter from which a reader may know it (**Secret: a reader may know it from chapter N**, or **only you may know it** when no chapter reveals it). Agents with the author's access (the Director, the Brainstormer, the auditors that see secrets) get your view of the memory; the Provocateurs, the Guardians without secrets and the simulated readers get the view *at a chapter*: only what a reader may know at the end of that chapter, never a secret before its `known_from` or `reveal_in`, and never an entry from a later chapter. If a secret moves, the marks move with it, with no model.

## Two sizes

The same memory is given in two sizes: **compact** (about two thousand tokens, what most agents read) and **extended**, with the detail. The page shows the size of both. An entry says whether it belongs to the compact one.

## The budget

The updates cost little, and you can still put a ceiling on them. In **Budget** you set a **monthly limit** and a **limit of one update**, in the currency of your settings; empty is no limit. You see what the updates cost this month, the last update and, if a limit stopped them, how many events the memory is **behind by**. When the limit is reached the memory stops updating, says how far behind it is and resumes next month, when you raise the limit, or when you press **Update now**. A limit never blocks your writing or a run.

## Rebuild from scratch

**Rebuild from scratch** asks the model to build the memory again from all the summaries. Before it starts you see an estimate of what it reads and what it costs, and you confirm. What you pinned, wrote or excluded stays. It is the only time the memory is rewritten whole, and its cost counts in the month.

## For your other tools

A client connected to the book's MCP reads the memory with `book_memory`: your view without arguments, or the view at a chapter with `chapter`; `size` is `compact` or `extended`. See the guide *MCP server of a book*.
