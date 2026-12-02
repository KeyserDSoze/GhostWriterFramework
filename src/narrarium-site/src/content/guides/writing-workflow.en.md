# Writing: drafts, consolidated text and proposals

The prose of a scene lives as three different things, side by side, and none of them replaces another by itself:

- **Working draft**: your notes, your raw material, your first draft, in `drafts/<chapter>/`. It stays as you write it: no proposal moves it or writes over it.
- **Consolidated text**: the prose the book has now, the scenes of `chapters/`. It is what the reader, the exports and the next chapters read.
- **Proposals**: new versions waiting for your choice, kept apart in `editorial/candidates/prose/<id>/`: from the Ghostwriter, an editorial run, the autopilot, a merge, or a rewrite from the readers' feedback.

The usual way goes from the Synopsis to the Script, from the Script to a draft and from the draft to the consolidated text, but you can write everything by hand, start from a draft you already have, or go from a Script straight to the consolidated text. Nothing here needs the autopilot.

## The Writing pages

**Writing** → **Manuscript** lists every chapter: the written ones, those that exist only as drafts or Scripts, and those only planned in the Synopsis. Each one says how many scenes it has, how many with consolidated text, with a draft and with a Script, how many proposals wait, its state in the Writing and the refreshes left to do; **Work on it** opens it, **Synopsis** and **Scripting** open the same chapter in the other environments.

The page of a chapter shows every scene with its three versions: **Working draft**, **Consolidated text** and **Proposals**, side by side on a wide screen and one under the other on a phone. **Edit the draft**, **Open the scene** and **Compare and choose** are on each scene, with whether its Script is consolidated (**Script consolidated**) or only a suggestion (**Script not consolidated yet**). Every page of a chapter, its editors included, belongs to the Writing.

## Ask the Ghostwriter

On the page of a chapter, for the whole chapter or for one scene:

- **Generate the consolidated from the draft**: the Ghostwriter turns your working draft into finished prose, scene by scene.
- **Generate a draft from the Script**: a first draft written from the Script of the scene.
- **Generate the consolidated from the Script**: the prose written straight from the Script.

The dialog says the scenes it will write and which **Ghostwriter** writes them, as set for that text: the one you pick, else the one set on the scene, on the scene's draft, on the chapter, on the chapter's draft, in its entry of the Synopsis, the book's, the default profile, the book's first profile. **Your request (optional)** is what it should keep, change or try. The Ghostwriter reads your draft, the approved Script when there is one, the plan of the chapter in the Synopsis, its profile, the Constitution, the decisions and the secrets of the book, and your persistent instructions. **Generate the proposal** makes one call for each scene and saves each scene as it arrives: **Stop** ends it, and what was written is kept, to continue later with **Continue writing it**.

The result is always a proposal: neither your draft nor the chapter changes. The Ghostwriter reads a Script only through its safe brief (see the guide *Scripting: the Scripts of the scenes*), and a Script counts as approved only when it is consolidated as it is.

## Compare and choose

The proposals of a chapter wait on its page in Writing (**The proposals of the chapter**), on the page of the chapter (**Proposals for this chapter wait for your choice**) and on the page of a scene. Each one says who made it, with which Ghostwriter and from what, and compares, scene by scene, the current text, the proposal and, for a proposal of the draft, your working draft. Its bar has:

- **Keep the current text**: nothing changes, and the proposal stays, to be chosen later;
- **Use the proposal for the whole chapter** (**Use the proposal as working draft**, for a proposal of the draft), and on each scene **Use the proposal for this scene only** (or **Use as working draft of this scene**);
- **Let the Director choose**, **Ask the readers**, **Regenerate with a prompt** and **Merge with a prompt** (see the guide *Compare and merge with a prompt*);
- **Show differences**, and **Continue writing it** for a proposal that stopped before the end.

**What happens when you use one.** After you confirm, it is one change of the book: the scenes take the proposal's text (keeping their frontmatter), a scene the chapter does not have yet is created, the previous texts are archived in `history/prose/`, `plot.md` is rebuilt from the text you adopted, and the story state is marked to rebuild. The change is listed among the **ChangeSets applied to the book**, in the Studio, where you can undo it. Your working draft does not change: a proposal of the draft replaces your draft only when you choose **Replace my draft (the current one is kept in the history)**, after the page told you that your draft would be replaced.

## What stops a proposal

- The current text changed after the proposal was made: compare it again (**I compared it again with the current text**), or ask for a new one.
- The chapter is frozen: it changes only after you unfreeze it.
- It was written from drafts of the Synopsis you have not chosen yet: **Choose the drafts of the Synopsis first**; one written from a draft you did not adopt no longer fits the plan: **Make it again**.
- It stopped before every scene was written: **Continue writing it**.
- It says what the chapter says: there is nothing to choose.

## Refresh what a change left

After you use a proposal, **To refresh after the proposals you used** lists what still describes the text as it was: the summaries of the scenes, the resume of the chapter and of the whole book, the story state and `plot.md`. **Refresh now** rebuilds them from the consolidated text (one AI call for each summary; the rest is rebuilt from the summaries), and **Stop** keeps what was done. The story state is rebuilt by `sync_story_state` (the MCP tool or the command line). The list is kept in `editorial/maintenance.yml`, so it survives a reload or another device.

## Consolidate the prose

**Consolidate** (or **Consolidate again**) on the page of a chapter, or on a scene, makes the current text the approved one; **Reopen** keeps it as the baseline. Neither touches a word of the text (see the guide *The three environments*).

## The readers' feedback

**Generate Draft from Feedback**, on the reader evaluations of a chapter or a scene, writes a proposal beside the current text, which you compare and use here like the others: neither your drafts nor the chapter change until you use it.

## Books written with an older version

- Proposals that an older version of Narrarium wrote into your working drafts: a notice says so, and **Move the proposals out of the drafts** moves them among the proposals, puts your drafts back as you wrote them, and leaves a draft you edited since as it is.
- Drafts kept inside the chapter folders: see *Companion files* in the guide *Books, chapters and paragraphs*.

## Ghostwriters

The selected ghostwriter is the whole contract of the prose: its profile sets the voice, the writing style, the punctuation, the tone, the rhythm, the dialogue and the vocabulary. A book has a default profile, and a chapter, a scene or an entry of the Synopsis can choose another.

## Selection tools

In the editors, select some text and use the menu of the selection (right click, or the round button on a touch screen) to improve it, summarize it or find synonyms; an AI proposal shows its difference and asks before it replaces anything. The **Copilot** group of the same menu asks the Copilot about the passage, or to edit, regenerate or merge with a prompt (see the guide *Copilot, Fantasmino and tools*).
