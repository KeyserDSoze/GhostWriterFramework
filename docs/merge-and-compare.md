# Merge and compare

How two versions of a part of the book are compared, judged, made again or merged with a prompt, in every environment.

One protocol serves the four levels of versions (`VERSION_LEVELS`): **Design** (an entry of the Synopsis, the description of the book), **Scripting** (a chapter's Scripts), **Writing** (a chapter's prose) and **Brainstorming** (the alternatives of a Brainstorming run). The code is the engine's `editorial/versions/` (`merge.ts`, `version-regenerate.ts`, `version-readers.ts`, `version-operations.ts`, `version-brainstorm.ts`); the web app, the Copilot and the personal server's MCP call it.

## The choices

Wherever a proposal waits beside the current version (a draft of the Synopsis, a proposal of Scripts or of prose), the same bar of choices offers:

| Action | What it does | AI |
|---|---|---|
| **Keep current** | The current version stays; the proposal is marked kept and stays readable. | none |
| **Use the proposal** | The proposal becomes the current version, with the checks of its level (a frozen chapter, a lock, a version that changed since it was made). | none |
| **Let the Director choose** | The Director compares the two blind and chooses, with the reason; its choice is recorded even when the author does not apply it (`recordDirectorVersionChoice`). | one call |
| **Ask the readers** | The simulated readers judge the two versions (see below). Nothing of the book changes. | a call per reader |
| **Regenerate with a prompt** | The proposal is made again from the current version, as the author asks. | the level's maker |
| **Merge with a prompt** | A third version, C, from A and B (see below). | Director, Ghostwriter, optionally the Brainstormer |

## Merge with a prompt

The author gives two versions, **A** (the current one or a proposal) and **B** (a proposal), and says what to keep of each (**I say what to keep of A and of B**, at most 4,000 characters) or **Let the system choose creatively**. Then (`VERSION_MERGE_STATUSES`: `instructing → contributing → materializing → validating`):

1. **The Director instructs**, with a real call: its instructions, what it keeps of A and of B, the constraints it saw. It can never unlock a lock of the author: a request that would is answered `needs_author`, and nothing is written.
2. **The Brainstormer** adds a few ideas, in Design and Brainstorming, when asked (**Ask the Brainstormer for ideas too**).
3. **The Ghostwriter writes C** as its level needs it: a structured entry of the Synopsis, a valid Script, or prose scene by scene.
4. **Deterministic checks** of the locks and of the format, which no reply can overrule.
5. **The Director validates** the C that was actually written. An invalid C gets **one** repair inside the operation (`VERSION_MERGE_REPAIRS`); a C still invalid is kept as `incomplete` with its problems (**Not validated: use it only if you agree**).

C is a **new proposal** of its level, with `origin: merge` and its provenance in `version_op`: its parents and their fingerprints, the prompt, the Director's instructions and validation (**Where this version comes from**). A and B are not touched. C is never applied unless the author delegated it (`apply: "delegate"`) and it is valid, fresh and unlocked.

The statuses at the end: `completed`, `incomplete`, `needs_author`, `failed` or `stale`.

## Regenerate with a prompt

The proposal is made again from the same base, the version the book has now, as the author asks (at most 4,000 characters): the Brainstormer for Design and Brainstorming, the Ghostwriter (scene by scene) for the Scripts and the prose. No loop and no Director. The new proposal says its prompt and its parent; the previous one is kept, marked `superseded` (**marked as replaced**). In Design, regenerating one entry of the Synopsis is described in [Environments](environments.md#regenerating-one-entry-with-a-prompt).

## Ask the readers

Each simulated reader judges the two versions **on its own** (a call each, never one call that plays them all) and **blind**: the two are «Version 1» and «Version 2», in an order a seed decides for each reader, with nothing that says which is the book's, who or what wrote either, or how it was made. Three readers by default, twelve at most (`VERSION_READERS_DEFAULT`, `VERSION_READERS_MAX`).

They score the criteria of the level, each with a reason:

| Level | Criteria |
|---|---|
| Design | `interest`, `stakes`, `coherence`, `clarity`, `originality`, `emotion` |
| Scripting | the nine of the Script (`SCRIPT_READING_CRITERIA`): `events`, `staging`, `coherence`, `rhythm`, `clarity`, `tension`, `dialogue_intent`, `credibility`, `emotional_progression` — the direction of a scene, never the polish of prose it does not have |
| Writing | `engagement`, `clarity`, `voice`, `rhythm`, `dialogue`, `emotion` |
| Brainstorming | `interest`, `fit`, `novelty`, `potential` |

A version that breaks a lock of the author is never the best valid one, whatever its scores. The page shows who preferred what, the best valid version and each reader's opinion.

## The files

Every reply is committed as it arrives, so an operation stopped by a failure, a pause or a closed tab goes on from its next step:

| Path | What |
|---|---|
| `editorial/merges/<merge-…>.json` | A merge: its inputs and their fingerprints, the Director's instructions, the ideas, C, the validation, the repair. |
| `editorial/regenerations/<regen-…>.json` | A regeneration. |
| `editorial/comparisons/<cmp-…>.json` | The readers' judgements of two versions (or the Director's choice). |
| `editorial/candidates/synopsis/`, `editorial/candidates/script/<id>/`, `editorial/candidates/prose/<id>/`, `editorial/candidates/brainstorm/` | The proposals the operations make, as every proposal of their level. |

**Stale.** An operation whose inputs changed meanwhile (A, B, the active text, the Director's or the Ghostwriter's profile, the instructions of the unit) keeps what it made, marked `stale`: it is used only after the author compared it again (**Changed since it was made: … Compare it again before using it.**).

## Continue

**Stopped half-way** lists the merges, regenerations and readings that did not end, with what each saved. **Continue** goes on from the next step: what an operation saved (the Director's instructions, a scene, a reader's judgement) is never asked again. An operation saved less than 90 seconds ago that did not fail may still be running in another tab, on another device or on the personal server: **Continue** is offered only after a minute and a half (`VERSION_OPERATION_IDLE_MS`); a failed one at once. One whose versions changed since is not continued on the new ones: it is kept, marked stale.

## Brainstorming alternatives

In the Studio, the details of a Brainstorming run have **Compare the alternatives**: choose **Version A** and **Version B** among the run's versions (by round, and its proposal) and the proposals made from them, then compare them, ask the readers or the Director, make one again or merge them with a prompt. The Director's choice of Brainstorming reads the Constitution, the locks and the instructions.

- **Adopt B** adds B's proposals to the book's editorial memory (`bible/ideas.yml`) as ideas accepted by the author, in one entry that names the run and the alternative: never a change of the Synopsis or of the prose, which a Brainstorming run never writes. Adopting it again changes nothing.
- **Set B aside** marks a proposal made by a merge or a regeneration as set aside: it stays readable, comparable and adoptable. A version of the run itself stays in the run.

## Through the Copilot and MCP

The Copilot's **Merge with a prompt**, **Regenerate with a prompt**, **Ask the readers about a version**, **Let the Director choose** and **Keep or use a proposal** propose the operation on a card, and run it only once the author confirms. On the personal server: `version_operations` (the operations, those that stopped first, or one in full), `version_merge`, `version_regenerate`, `version_ask_readers`, `version_continue` and `version_brainstorm_choose`; the choice of each level is `synopsis_choose`, `scripting_choose` or `writing_choose`.

## FAQ

**Does a merge change A or B?** No. C is a new proposal beside them.

**The Director refused to merge. Why?** What was asked would break a lock of the author (a locked decision, a locked block of a Script, a protected passage): the operation answers `needs_author` with the reasons. Unlock it yourself, or ask for another merge.

**Can I use a C the Director did not validate?** Yes, after a confirmation (**Use it anyway**): it is the author's choice.

**Why is there no Continue on an operation that stopped?** It was saved less than a minute and a half ago and may still be running elsewhere: **Continue** is offered after that, or at once when it failed.
