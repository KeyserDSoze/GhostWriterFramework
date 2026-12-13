# Copilot, Fantasmino and tools

Copilot and the voice assistant share the same orchestration engine. The difference is the input/output channel.

## Tool Registry

Tools are discoverable and individually configurable under **Settings → Tools for Copilot**. The orchestrator prefers local/no-LLM tools when possible and uses Router tasks only when generation or reasoning is required.

Capabilities include creation and editing, search, navigation, read-aloud, canon, research, notes, Git branches/diffs/commits/PRs, evaluations, reader personas and exports.

## Chat

Chat renders Markdown, streams conversational responses, supports Shift+Enter submission, formatted/Markdown copy, saving to notes and PDF/Markdown download or Drive upload.

A long text you paste (a synopsis, an analysis, a chapter) is material to read, not your request: what you ask is the line you write before or after it, and the words of the text never decide it, so a request that is not clearly a refusal is always answered by the model, which reads the text as data. **Use this text as material**, under the box when a text is long, sets it apart as an attachment in one click and leaves in the box only the line that asks. When a request had to be cut to fit the context window of a model, the reply says so, how much was sent and where to set the window; a text you set apart as material is never cut by the limits of the attachments, and when those cut the text of the files you attached, the reply says how much was read.

Next to **Send** a ring shows how much of the model's context window the next message takes, with its state in words too (getting full, compacting, over the window); hovered or focused it says the numbers and where the window comes from (the model's configuration in **AI Integrations**, or the default of 128,000 tokens). Pressed, it shows what the next message carries part by part (instructions and tools, canon and files, the page, attachments and material, the compacted summary, the conversation, your message), the share a provider may serve from its cache and the share it reported for the last request, and the cost at the model's prices. When the next message would reach 90% of the window the chat compacts by itself: the older part of the conversation is summarised (by the **Chat resume** task of the AI Router, or from the messages themselves when it does not answer) and the requests carry the summary and the recent messages, while every message stays in the chat. The marker in the chat shows the summary, and **Undo for the next message** sends what it summarised as it is, once. `/compact` compacts now and `/context` prints what the next message carries, as a note of the chat that is never sent; typing `/` opens the list of commands. A message that does not fit even after the compaction is not sent: the chat says so with the numbers and offers to attach it as material, to shorten it or to choose a model with a larger window. The switch and the threshold are in **Settings → Tools for Copilot → Context of the chats**.

## The page you are on

On some pages the Copilot works on the page first: the line above its composer says which («Working on: Simulated readers»). It sees what the page shows, not only where you are: on **Simulated readers**, every reader of the book (the built-in ones included) with whether it is on, its type, its severity and the genres it likes, and the filter and the reader you have open. The pages that work this way are **Simulated readers**, **Ghostwriters**, **Director**, **Evaluation style**, the autopilot's **Configuration**, **Assets**, **Provocateurs**, **Guardians**, and the page of a character, a location, a faction or an item. A request that could be about the page is about it. Each request carries only the tools of the page you are on, which keeps the Copilot fast and cheap; the tools of the other pages are still there, and the Copilot looks them up when a request crosses pages (for example «change the director's profile» from a chapter). Ask «what can I do here?» or «what tools do you have?» to see them yourself.

When the model of the Copilot's route can call tools, it chooses its tools itself, the page's first, in a short loop: it reads what it needs, answers you, or proposes a change; a tool of the catalogue runs with your own words. A model marked as without tool calls in **AI Integrations** is helped by the keyword rules, as before, with the page's own rule first.

## The Copilot on each page

Every page has its own Copilot scope, so the Copilot knows where it is and what it can do there.

- **The pill** at the bottom right opens the Copilot (**Ctrl+/**, or **⌘/**, opens it too, or puts the focus in its box when it is open). The line above the box says what it works on («Working on: Director»), and a page that holds several things (a chapter, a squad, a research) says which.
- **The ⓘ button** in the header lists, for this page, **What I can do here**, what the Copilot **reads**, a few requests to **Try** and the link to **Tools for Copilot** in Settings; **Show all tools** asks for the complete list. It lists the tools of the page only: those of the other pages are looked up when a request needs them, so you can ask for something on another page without leaving this one.
- **What can I do here?** (under an empty chat, or typed in your words) is answered at once from the page's scope, with no model and no cost, and it works offline.
- **The packs of the page.** Where the page has its own pack of tools, a change is always a **proposal** you review (a table of the files, **Apply**, **Discard**, **Undo**), never a silent write. The packs cover the team (the Director, the Brainstormer, the ghostwriters, the Provocateurs, the Guardians, the readers, the evaluation style, the researchers, the auditors and the **squads**, the groups of members a design run or the autopilot uses), the canon entries, the chapter's data, the Synopsis and the Bible, annotations, research files and the book's settings; the Studio, the autopilot, Settings and the costs are read, explained or run through a card that asks first.
- **Brainstorm.** On the Planning pages (Synopsis, Bible, Studio, Network, Memory) the Copilot is **Copilot · Brainstorm**: the same assistant with the Brainstormer's profile, for the big design of the book. A switch in its header, **Brainstorm | Copilot**, chooses between the two, and your choice is remembered for each book. **Brainstormer** is the name of the team member and of its profile; **Brainstorm** is the mode (see the guide *The Synopsis*).

## Changing the simulated readers

On **Simulated readers**, ask in your words, in English or in Italian: «create only historical readers of different kinds and turn off all the default ones», «make the critical reader harsher», «turn on the mystery reader». The Copilot proposes one batch: readers created (several at once, written by one call of the model, each a different kind of reader), edited, turned on or off, and removed. **Built-in readers are never deleted**: removing one turns it off. Before anything is written you see a table of every reader with what it is now, what it will be and what changes, the changes first. **Apply** writes the whole batch in one change of the book (on a book on GitHub it is published at once when GitHub can be reached, as every change the Copilot applies; otherwise it is saved on this device, and the next sync publishes it); **Discard** drops it; once applied, **Undo** puts back what was there. The page shows the new readers as soon as the batch is applied. **Change This Page** in **Settings → Tools for Copilot** turns the batch on or off.

## Changing the other pages

The other pages work the same way: one proposal, a table of everything with its resulting state, **Apply**, **Discard** and **Undo**, and the page shows the change as soon as it is applied (a profile you are editing is not replaced: the page tells you it changed).

- **Ghostwriters**: ghostwriters created, edited (tone, voice, point of view, tense, rhythm, dialogue, vocabulary, style, influences, strengths, what to avoid, temperature, style instructions) and removed. The book's default ghostwriter, and the last one, are never removed.
- **Director**: its fields, each shown before and after (autonomy, strictness, approval score, review rounds, priorities, taste, red lines, the weight of each reader, the vision). A director the book has not saved yet starts from the default one.
- **Evaluation style**: criteria added, reworded and removed, and the method and severity.
- **Provocateurs** and **Guardians**: voices of the family created, edited, turned on or off and removed. A built-in voice is turned off, never deleted.
- **A character, a location, a faction or an item**: the facts of its kind and its description, field by field. The Copilot never sees nor writes what points to a secret or your private notes (`secret_refs`, `private_notes`, `reveal_in`, `known_from`), never renames the entry, and the secrets and the timeline are not part of it.

On the autopilot's **Configuration** the Copilot sees the settings and the brief of the Synopsis and tells you what to change in which tab: the configuration is saved there, through the autopilot. On **Assets** it sees which images are made and which are missing, and the filter you chose; an image is made with the action of its card, which shows the prompt and asks before spending.

## Design, Scripting and Writing

The Copilot works in the three environments with the same services as their pages (see the guide *The three environments*), with fifteen tools of its own, under **Design, Scripting and Writing** in **Settings → Tools for Copilot**. Ask in your words, in English or in Italian: «where do chapters 3 to 5 stand in Scripting?», «consolidate the design of chapters 3, 8 and 11», «generate the Scripts of chapter 4», «merge the proposal with the current text, keeping the ending».

Four tools only read, and answer in the chat: **State of the units** (the state of the chapters in an environment, what changed or may be stale, the proposals waiting, the instructions that apply), **Compare versions** (a proposal beside the current version, scene by scene), **Query the narrative network** (as a reader at the last written chapter knows it: no secret before its reveal) and **Query the editorial memory**.

The other eleven change the book or call the AI, and each of them first shows a card, **A change the Copilot proposes**: what will be done, unit by unit, the **Persistent instructions that apply**, what to know **Before you confirm** (a lock that a new instruction contradicts, the consolidated Scripts a proposal would replace, the AI calls it will make), and a button to confirm, or **Cancel**. They are **Consolidate units**, **Reopen units**, **Persistent instructions** (add, edit, disable or enable one), **Keep or use a proposal**, **Start a scoped editorial run**, **Generate a Script proposal**, **Prose from a draft or a Script**, **Merge with a prompt**, **Regenerate with a prompt**, **Ask the readers about a version** and **Let the Director choose**. When you confirm, the checks of the page run again on the book as it is then, and the same service as the page does the work: a proposal is always a proposal (nothing is written over your text), a locked decision and a frozen chapter are never overridden, and a book that changed meanwhile is answered with nothing written. A tool turned off in the settings does nothing and says so.

## The Copilot in the menu of a selection

Select a passage in an editor and open its menu (right click, or the round button on a touch screen): the **Copilot** group has **Ask the Copilot about this**, **Explain this**, **Edit with a prompt…**, **Regenerate with a prompt…** and **Merge with a prompt…**. Each one opens the Copilot with the passage and the beginning of the request already in its box: you finish it and send it, and nothing is sent before you do. What the Copilot then proposes is a proposal beside the text, as from its tools.

## The team and the Researchers

**Ask the Provocateurs** and **Ask the Guardians** ask the editorial team about the chapter or the scene you are on («what do the Provocateurs think of this chapter?», «what must stay of this scene?»), and open the table of their ideas (see the guide *Provocateurs and Guardians*). A research you ask the Copilot for («research the harbours of Genoa in 1350») can name one of your researchers («… with the researcher Historian») and a mode: «without the web» for an AI-only research, «only in the book» for the book's own sources (see the guide *Researchers and Deep Research*).

