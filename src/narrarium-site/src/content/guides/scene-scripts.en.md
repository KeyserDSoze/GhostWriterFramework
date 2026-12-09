# Scripting: the Scripts of the scenes

A Script is the direction of a scene, not its prose: the events in order, the actions and the reactions, the dialogues as intentions (with their tone and subtext, and the exact words only where you fix them), the point of view, the place and the time, what is learned and what is kept quiet, the clues and the callbacks, what the scene must, must not and may do, and the state at its start and at its end. The Ghostwriter writes the prose from it. Every Script is a file of the book, `scripts/<chapter>/<scene>.md`, in the Script format Narrarium has always used (it reads the Scripts of every earlier version as they are); Scripting is optional: a book without Scripts is written as before.

## The Scripting pages

**Scripting** lists every chapter, written or only planned in the Synopsis, with its state in the three environments. Open a chapter to see, on one page, everything about its Scripts:

- **The Synopsis entry** of the chapter (**Show the entry**, **Open in Design**), and whether it is consolidated in Design: Scripts made from an entry that is not consolidated may have to follow its changes. While it is not, **Approve the Synopsis entry** approves it right there (in Design: it becomes the base of the chapter's Scripts and prose), unless a draft of the entry waits for your choice in the Studio;
- every scene, in order and well apart, with its Script (**Show the Script**, or **Show every Script** for all of them), its state, its problems, and what became of its prose (**No prose yet**, **Prose written**, **Its prose may no longer follow this Script**);
- the **Proposals** of its Scripts and the **Evaluations** of the readers and of the Director.

A chapter only planned in the Synopsis works the same way: its Scripts are written in its folder before its prose exists. **Open the prose (Writing)** goes to the same chapter in Writing.

## Edit a Script

**Edit here** opens the editor under the scene (or, under **More**, **Open in the scene's page**, for a written scene). You do not need to know the syntax: in **Blocks** every block is a card (a scene, an event, a dialogue, a secret, the obligations, a state…) with its fields, and **Add block** or **Add inside** adds one; **Text** shows the same document as text, for whoever prefers to write it (its syntax is in the reference document *The Script format*). The two views are the same document: switching never loses anything, and a block or an attribute the editor does not know is kept as it is.

- The menu of a block (its **⋯** button, a right click, Shift+F10 or the context-menu key) has its moves (up, down, into or out of the block above), **Duplicate**, **Delete**, **Add after it** and **Lock (the author's: agents keep it as it is)**. On a block, Alt+↑/↓ moves it, Alt+→/← moves it into or out of the block above, Ctrl+D duplicates it and Delete deletes it.
- **Problems of the script** lists the problems by line, and each one takes you there; **Undo** and **Redo** go back and forth, a block edit at a time.
- A note and a comment of the author are never sent to the Ghostwriter, and a writer's truth never goes on the page.
- **Save the Script** saves it together with the script ledger (`state/script-ledger.md`), in one commit. A Script that would have problems it did not have before is not saved, and a file whose frontmatter cannot be read is kept exactly as it is. When the structure of a Script is not clear its blocks cannot be changed one by one: **Edit as text**.

The AI actions of a block are in its menu: **Regenerate this block with a prompt** (the new block is shown before it replaces anything, **Use it** or **Discard**, and it can be undone), **Explain this block**, **Ask the Director about this block** and **Ask the readers about this block**. A locked block is kept as it is by every agent. In the scene's page, **Generate with AI** rebuilds a Script from the scene's draft or text.

## Generate scene scripts

On the page of a chapter the main action is **Write the Scripts with the editorial squad**: the editorial squad you choose (the default one is already chosen, and the round is told in words) discusses, writes, votes and decides, and the Scripts arrive with the readers' vote («Readers 8.7 · 3 votes · Director 8.5») on the chapter and on each proposal. **Ask the readers** gives a vote to Scripts that have none. Beside it, **Quick: Ghostwriter alone** (no vote) asks the Ghostwriter alone (no autopilot, no reader, no Director) to write the Scripts from the Synopsis entry, the canon, the narrative network, your persistent instructions and the rules of the secrets. Choose **Which scenes** (**The scenes without a Script**, every scene, or only one) and, if you like, **What you ask (optional)**, then **Generate**. A scene has its own **Write its Script** and **Regenerate with a prompt**. On the Scripting page, **Generate scene scripts for every consolidated chapter** makes one proposal for each chapter whose Synopsis entry is consolidated, for its scenes without a Script, and says what happened to each chapter.

What comes back is a proposal: no Script is overwritten and no prose is written. When the Synopsis entry is not consolidated, the dialog says so before you start.

## Proposals: compare and choose

A proposal of Scripts (from the Ghostwriter, a Scripting run, a merge, the Copilot…) lives apart from the Scripts, in `editorial/candidates/script/<id>/`. **Proposals** lists them with where each stands: **Waiting for your choice**, **The Scripts changed since: compare again**, **Used**, **Current kept**, **Discarded**, **Being written** or **Failed**. **Compare** shows the proposal beside the current Scripts (one above the other on a phone): every scene paired with its own, by the scene's stable id, the blocks marked as the same, changed, moved, added or removed, the scenes it adds and a different order of the scenes. A scene the proposal does not have keeps its Script.

The bar of the comparison has **Keep current**, **Use the proposal**, **Let the Director choose**, **Ask the readers**, **Regenerate with a prompt** and **Merge with a prompt** (see the guide *Compare and merge with a prompt*). Using a proposal changes the Scripts and the script ledger in one commit and archives the previous Scripts in `history/scripts/`; the blocks you locked are never lost. A consolidated Script is replaced only after you confirm (**Use it**), and its baseline stays. Using Scripts never writes prose: the prose that followed them is marked as possibly stale.

## Readers and Director

**Ask the readers** and **Ask the Director**, in **More** of the chapter or of a scene, judge the Scripts as they are and change nothing: the answers arrive under **Evaluations**. The simulated readers are told what a Script is and judge it as the direction of a scene, never on the polish of prose it does not have, on nine criteria: **Events**, **Staging**, **Coherence**, **Rhythm**, **Clarity**, **Tension**, **Dialogue as intention**, **Credibility** and **Emotional progression**. A reader never meets a secret the text may not reveal yet.

## Scripting runs

**Start a Scripting run** (in **More** of the chapter; or, in the Studio, **New editorial run** with **Script of a scene** or **Scripts of a chapter**) has the room work on the Scripts in rounds: the Brainstormer proposes how to develop the scenes, each Provocateur proposes its alternatives, the Guardians defend what works and answer them, the Ghostwriter writes a Script that can be read and checked, the readers judge it with the rubric above, the auditors check it (its syntax and references, continuity, secrets, obligations, setups and payoffs), and the Director decides and says what the next round must do. **How** chooses whether it creates, completes only what is missing, reviews, refines, rewrites or only evaluates; the rounds can be up to a number or exactly that number, with a final decision in the last one. The result is a proposal under **Proposals**, and the list of the runs leads to it with **Compare in Scripting**.

## Approve, reopen, and go on to the prose

**Approve the chapter's Scripts** (or **Approve its Script** on a scene) consolidates the current Scripts: they are the approved ones; **Reopen the chapter's Scripts** (or **Reopen its Script** on a scene) keeps them as the baseline and leaves the drafts and the prose as they are (see the guide *The three environments*). When the Synopsis entry changes after the Scripts were made or consolidated, the page says they may be stale: nothing is rewritten by itself.

From the Scripts the Writing goes on: **Generate a draft from the Script** and **Generate the consolidated from the Script** (see the guide *Writing: drafts, consolidated text and proposals*). The Ghostwriter receives a safe brief of the Script: the direction of the scene and only what the scene may know. A secret the reader may not know yet reaches it as a constraint (what the page may show, the clues to plant, the words never to write), never as its truth; the notes and the comments of the author are never sent. A Script counts as approved only when it is consolidated as it is.

## Scripts written outside the app

The app and the personal server keep the script ledger up to date with every Script they write. When you change the files of `scripts/` outside them (by hand, or with another tool), run `sync_script_ledger` (or `npm run sync:script-ledger -- <book>`) and read the errors and warnings it reports.

## When something goes wrong

- *The script was not saved: it has problems it did not have before*: open **Problems of the script**, correct the lines it names, and save again.
- *The Scripts changed after this proposal was made: compare it again before using it*: the Scripts it would replace were edited meanwhile; compare it again, or regenerate it.
- *No proposal was made* or *Nothing to generate*: the dialog says why (no model for the Ghostwriter's route, nothing to write, every scene already has a Script).
- The readers or the Director never change a Script: what they say is under **Evaluations**.
