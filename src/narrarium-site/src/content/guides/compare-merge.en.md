# Compare and merge with a prompt

The same comparison serves every level of the book: a draft of the Synopsis in the Studio (**Drafts of the Synopsis**), a proposal of the Scripts in Scripting (**Compare**), a proposal of the prose in Writing (**Compare and choose**), and the alternatives of a Brainstorming run (**Compare the alternatives**). On a wide screen the current version is on the left and the proposal on the right, chapter by chapter or scene by scene; on a phone the current one is above and the proposal below, with every button in reach. Each proposal says where it comes from, the prompt it was made with, where it stands and what changed.

## The action bar

Under every comparison the same bar has six choices. Their words follow the level: in the Synopsis **Keep current** and **Use draft**, in the prose **Keep the current text** and **Use the proposal for the whole chapter**, in a Brainstorming run **Set B aside** and **Adopt B**.

- **Keep current**: nothing changes and no AI is called; the proposal stays, marked as kept, and can still be used.
- **Use the proposal**: the proposal replaces the current version, which is archived and can be restored. No AI is called; a proposal made on a version that changed since, one that goes against a locked decision, and a frozen chapter are refused with the reason.
- **Let the Director choose**: one real call. The Director reads the two versions without knowing which one is in the book, with the context and the rubric of the level, and chooses with its reasons; its choice is recorded, and it is applied only when you say so, or by itself only where you delegated it.
- **Ask the readers**: each simulated reader judges the two versions on its own, blind (neither which one is the book's nor who wrote either), with the criteria of the level; nothing changes. **What the readers said** gives each criterion, who preferred which, and the **Best valid version**: a version that breaks a lock of yours is never the best, whatever its scores.
- **Regenerate with a prompt**: write **What should change**, then **Regenerate**. A new proposal is made from the same base; the previous one is kept, marked as replaced, and the prompt stays with the new one.
- **Merge with a prompt**: see below.

The bar is one stop of the Tab key: the arrows, Home and End move between its buttons. On a phone its buttons are one under the other, as wide as the screen.

## Merge with a prompt

**Merge with a prompt** opens its form: **A, merged with this proposal (B)** chooses A (the current version, or another proposal of the same chapter or scene), **How to merge** is **I say what to keep of A and of B** (then write **What to keep of A and of B**: «keep the night of B and the missing boats of A») or **Let the system choose creatively** (with **A wish (optional)**), and in Design and Brainstorming **Ask the Brainstormer for ideas too**. **Merge** starts it.

What happens: the Director compares A and B, reads your prompt and writes its instructions; the Brainstormer adds its ideas when you asked for them; the Ghostwriter writes a third version, C (an entry of the Synopsis, a valid Script, or prose scene by scene); checks that no reply can overrule look at your locked decisions, the phrases to avoid and, for a Script, its syntax; then the Director checks the C that was really written, with one repair at most. C is a new proposal beside A and B, which do not change: compare it, use it, keep the current version, or merge again.

**Where this version comes from**, on C, says what it was merged from, your prompt, the Director's instructions (what to keep of A, of B, the constraints) and its check: **Validated by the Director**, or **Not validated: use it only if you agree**, and then using it asks **Use it anyway**. The Director never unlocks what you locked: a merge that would go against a lock stops before anything is written, and the choice is yours. If A, B or the current version changed while C was being written, C is kept but must be compared again before it is used. The merges, the regenerations and the readers' comparisons are recorded in `editorial/merges/`, `editorial/regenerations/` and `editorial/comparisons/`.

## Continue what stopped

A merge, a regeneration or a reading of the readers can stop half-way: a closed tab, a pause, a failure of the AI. **Stopped half-way** lists them where they belong, with the prompt and the replies already saved; **Continue** goes on from the next step, and what was saved (the Director's instructions, a scene, a reader's judgement) is never asked again. One saved moments ago that did not fail may still be running in another tab: **Continue** is offered a minute and a half after its last save. One whose versions changed since is not continued on the new ones: it is kept, and marked as made on versions that changed.

## The alternatives of a Brainstorming run

In the Studio, open the **Details** of a Brainstorming run: **Compare the alternatives** puts two of its versions side by side (**Version A** and **Version B**: the versions of its rounds, the proposal of the run, and what you merged or regenerated from them), with their summary and their proposals. The bar has **Set B aside**, **Adopt B**, **Let the Director choose** (the Director reads your Constitution, your locked decisions and your instructions; **Adopt the Director's choice** applies its choice), **Ask the readers**, **Regenerate with a prompt** and **Merge with a prompt**.

Adopting an alternative makes its proposals accepted ideas of the book's memory (`bible/ideas.yml`), in one entry that names the run: nothing of the Synopsis or of the prose changes, and adopting it again changes nothing. Only a proposal made here can be set aside; a version of the run stays in the run.

## What is never done without you

Nothing is applied by itself: a proposal waits for your choice, unless you let the Director decide in advance (in an editorial run, or in **Chosen units**), and then only a valid, complete version that is not stale and respects your locks. A locked decision, a frozen chapter and your working draft are never overridden. **Keep current** never calls the AI behind your back.

## When something goes wrong

- *A, B or the current version changed while C was written*: compare C again before using it, or merge again.
- *The Director did not merge, the choice is yours*: the reasons say what stood in the way (often a lock); choose yourself, or change the prompt.
- *The readers could not judge*: each reader's line says why; what the others said is kept.
- The Director, the readers, a regeneration and a merge spend AI calls: they follow the routes of **AI Router** (the Director's, the readers', the Brainstormer's, the Ghostwriter's and **Merge of two versions**) and are recorded in the costs.
