# The three environments: Design, Scripting and Writing

A book is worked in three environments, each with its own pages, its own states and its own approved result. **Design** plans the book (the description and the Synopsis, chapter by chapter); **Scripting** directs each scene (its Script: events, actions, dialogues as intentions); **Writing** is the prose (your working draft, the consolidated text and the proposals that wait for you). The ordinary flow is Synopsis → Script → draft → consolidated text, but you can start anywhere and skip a step: write the prose by hand, start from a draft you already have, or have the Ghostwriter write from a Script. Nothing needs the autopilot, nor the AI when you work alone; the review of the whole book and the **Audit** work across all three.

## Where they are

The menu of a book has a group for each environment: **Design** (**Synopsis**, **Bible**, **Studio**, **Narrative network**), **Scripting** (**Scripts by chapter**) and **Writing** (**Manuscript**). The **Memory** group is beside them: the **Book memory** and the **Decision register** (see the guide *The book memory*). The page of the Scripting and the one of the Writing list every chapter of the book, the entries of the Synopsis and the chapters already written alike, with its state in the three environments and the way into its Scripts or its prose, its entry of the Synopsis and its persistent instructions. Every page of a chapter belongs to the Writing.

At the top of every page of an environment the switcher (**Design**, **Scripting**, **Writing**) takes you to the same chapter in another environment: from the Scripts of chapter 3 to its prose, from its prose to its entry of the Synopsis. On a phone it is three equal buttons as wide as the screen.

## The state of a unit

A unit is what an environment approves: in Design the description of the book and each entry of the Synopsis, in Scripting the Scripts of a chapter and of each scene, in Writing the prose of a chapter and of each scene. Each one says where it stands, in words: **To design**, **In design**, **In review**, **Awaiting decision**, **Consolidated** or **Reopened** (in Scripting *To script* and *In scripting*, in Writing *To write* and *In writing*). Beside the state a unit can say **Changed since it was consolidated**, **Possibly stale: what it was made from changed**, **Its design is reopened** or **A proposal waits**.

You approve a unit to consolidate it, and **Consolidated** is the state it is in then. Consolidating is not freezing and not locking: it says which version is the approved one. Approving an entry of the Synopsis approves neither its Scripts nor its prose, and reopening a Script deletes no prose. The two approvals have their own words: an entry of the Synopsis (in Design) is approved with **Approve the Synopsis entry**, the Scripts of a chapter (in Scripting) with **Approve the chapter's Scripts**.

## Approve and reopen

- **In the Synopsis**: the card **Approve the Synopsis entries** says what approving means, how many entries are consolidated, which ones are ready and what holds the others (a draft of the Synopsis waiting for your choice in the Studio, unsaved changes, an empty entry); **Approve the N ready entries** lists them and approves them once you confirm. Every card has **Approve** (or **Approve again**, for an entry reopened or changed since) and **Reopen**; a card that cannot be approved yet says why beside it. To choose by hand, tick the boxes of several entries, or **Select the entries shown**, then **Approve the selected entries** or **Reopen the selected entries**: each batch is confirmed first. **State** filters the cards (**Every entry**, **To approve**, the states above). After a batch the page lists what happened to each entry.
- **In Scripting**: the hub says how many chapters have their Synopsis entry consolidated and, while some have not, shows the same card, with the way to the entries to approve in the Synopsis; **Generate scene scripts for every consolidated chapter** works once at least one is. On the page of a chapter, **Approve the Synopsis entry** approves its entry in Design; **Approve the chapter's Scripts**, **Approve the chapter's Scripts again** and **Reopen the chapter's Scripts**, and **Approve its Script** or **Reopen its Script** on each scene, are the Scripting's own.
- **In Writing**, on the page of a chapter: **Consolidate**, **Consolidate again** and **Reopen**, for the chapter and for each scene.

**What happens.** The current version becomes the approved one, and it is kept as its baseline: the records are in `editorial/consolidation/<level>.yml` (only what is consolidated or reopened is written there; the other states are worked out from the book), the baselines beside them. A consolidated entry of the Synopsis is read only until you reopen it. **Reopen** keeps the last consolidated version as the baseline and marks what depends on it as possibly stale. When every entry of the Synopsis that the autopilot's plan follows is consolidated as it is, the autopilot takes it as your review of the Synopsis.

**What is never done.** Consolidating and reopening never touch the text, a locked decision, a frozen chapter, a Script or a draft. A unit that is empty, cannot be read, or changed since you read it is left as it is, and the page says why («left as it is: it changed since you read it (reload the Synopsis)»). When the records of an environment cannot be read they are never written over: the page says to correct `editorial/consolidation/<level>.yml` first.

## Persistent instructions

A persistent instruction is what every agent and tool must keep doing on a unit, every time, until you change it: «Mira never raises her voice in this chapter». The panels **Persistent instructions** are on the Synopsis (**Persistent instructions for the whole book**, and under every entry), on each chapter of the pages of Scripting and Writing, on the page of a chapter in each environment, and on the pages of a chapter and of a scene, beside their editors.

**Add an instruction**, write it, choose where it **Applies to** (the whole book, the whole Synopsis, this chapter in every environment, the Script of this chapter, this scene, the working draft, the consolidated prose) and **Save the instruction**. **Edit** keeps the previous version in its history; **Disable** and **Enable** turn it off and on without deleting it. They are saved in `editorial/instructions.md`.

Who reads them: the autopilot, every agent of an editorial run, the Ghostwriter, the Brainstormer, the Director's choices, the assistant of the Synopsis, the AI actions of the editors and the Copilot (whose proposals list the instructions that apply). They rank below the Constitution and the locked decisions: when an instruction contradicts a lock, the panel shows the conflict before saving, and **Save it anyway (the lock still wins)** keeps it with the lock winning. A one-off request (a prompt, the objective of a run) never becomes an instruction by itself.

## Regenerate an entry with a prompt

In the menu of the AI actions of a card of the Synopsis, **Regenerate with a prompt…** (and **Regenerate the idea with a prompt…**, beside the idea of the book) asks the Brainstormer, once, for a new version of that entry: write what should change and choose **Generate the proposal**. The result is a proposal beside the active entry, which you compare in the Studio (**Compare it in the Studio**) and use or not: no autopilot starts and nothing changes until you choose. Tick **Also keep this as an instruction for this chapter** (or **Also keep this as an instruction for the whole Synopsis**) to keep the prompt as an instruction too; otherwise it holds only for this proposal. The proposal of a consolidated entry can be adopted only after you reopen it.

## The autopilot on chosen units

The autopilot can work on some chapters only, in some environments only, and leave every other chapter exactly as it is. Open **Configuration** → **Chosen units** (**Work on chosen units**), or select chapters in the Synopsis and choose **Autopilot on the selection**, which opens it with those chapters and Design already chosen.

- **Phases**: Design, Scripting and Writing, or **Whole cycle**. Each phase is planned when the one before it is over, from the consolidation of every unit.
- **Chapters**, and in Design **The description of the book (Design)**.
- **Your prompt (optional)**: the objective of every run of the selection, never a persistent instruction.
- **Who works** (the whole editorial team, or a lean room), **Readers who judge (the quality target)**, **Rounds** (up to or exactly), the quality target (the readers' score, from 1 to 10), **Calls per run (budget)** and **The last round ends with the Director's final decision**; **Differently for a phase** gives a phase its own rounds and target.
- **Final decision**: yours (the proposals wait for you, and you consolidate) or the Director's (it applies what is valid and consolidates it).
- **When the design of a chapter is not consolidated**: wait (the default: its Scripts and its prose are not worked on), work in a sandbox on the proposals that wait (stale if you reject them), or work on the active version anyway. A proposal that waits for your choice is never taken as approved canon.
- **Also work on consolidated units (what is made for them stays a proposal)**: without it, a consolidated unit is skipped.

**Prepare the plan** shows what each chapter will get and why one is held (consolidated, frozen, a proposal already waiting for you, a design not consolidated…), with the runs and the calls it will make. When something would be applied without your choice, a box asks you to confirm it. **Start the autopilot (N runs)** starts it; follow it on **Live** and in the Studio.

## When something goes wrong

- *The book changed while the plan was being prepared*: choose **Prepare it again**.
- *Nothing to do with these choices: every unit is held*: the plan says why for each one; change the choices or consolidate what the others wait for.
- *The consolidation records … cannot be read* or *The instructions cannot be read*: correct the file named in the message; nothing is written over it until then.
- A personal server that is too old starts nothing for the book: update it (see *Personal server* in the guide *Autopilot, director and personal server*).
