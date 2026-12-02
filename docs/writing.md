# Writing: drafts, consolidated text and proposals

How a chapter's prose goes from the author's working draft to the consolidated text, through proposals the author chooses.

The Writing is the third environment of a book (see [Environments](environments.md)). Its code is the engine's `writing/` (units, the Ghostwriter's requests, the promotion, the derived data, the migration) and `editorial/versions/prose.ts` (the proposals); the web app, the Copilot, the editorial runs, the autopilot and the personal server's MCP call the same functions.

## Three versions of a scene

| Version | Where | Who writes it |
|---|---|---|
| **Working draft** | `drafts/<chapter>/chapter.md`, `drafts/<chapter>/<NNN-slug>.md` | The author alone. No agent writes it unless she uses a proposal made for it. |
| **Consolidated text** (the current one) | `chapters/<chapter>/chapter.md`, `chapters/<chapter>/<NNN-slug>.md` | Whatever the author used: her own edit, or a proposal. |
| **Proposals** (the proposed consolidated text) | `editorial/candidates/prose/<id>/` | The Ghostwriter, an editorial run, a merge, a rewrite from readers' feedback, the autopilot. Never in `drafts/` and never over the chapter (D11). |

A proposal is a folder: `candidate.md` (the manifest: the chapter, the order of its scenes, where it comes from, its target, its sources with their hashes, its status and the choices made on it), one `<NNN-slug>.md` per scene with its prose and the hash of the file it was made on (`base_hash`), and `chapter.md` when it proposes the chapter's own text.

- **Origins** (`PROSE_CANDIDATE_ORIGINS`): `autopilot`, `editorial`, `brainstorming`, `director`, `author`, `merge`, `ghostwriter`, `feedback`.
- **Statuses** (`PROSE_CANDIDATE_STATUSES`): `generating`, `failed`, `proposed`, `kept_current`, `applied`, `partially_applied`, `discarded`, `superseded`.
- **Targets**: `final` (the consolidated text, the default) or `draft` (the working draft: «Generate a draft from the Script»).

## In the app

- **Manuscript** (`/app/books/:bookId/writing`) lists every chapter with what it has: scenes, consolidated text, drafts, Scripts, proposals waiting, frozen. A chapter only planned in the Synopsis says so; a chapter written only as drafts is listed too.
- **The page of a chapter** (`/app/books/:bookId/writing/<chapter>`) shows each scene with its three versions side by side (**Working draft**, **Consolidated text**, **Proposals**), whether its Script is consolidated, and the actions of the scene and of the chapter: **Generate the consolidated from the draft**, **Generate a draft from the Script**, **Generate the consolidated from the Script**, **Compare and choose**, **Consolidate**, **Consolidate again**, **Reopen**, and the author's persistent instructions.

## Asking the Ghostwriter

A request to the Ghostwriter runs without the autopilot and without a loop: one round, no Director, no reader (`requestGhostwriterProposal`). It writes the scenes of a chapter **one at a time**, each in its own call through the router's `ghostwriter` task, and commits each reply as it arrives (the proposal grows scene by scene while `generating`): a stop keeps what was paid for, and the request goes on from the next scene.

| Source | Action | What it makes |
|---|---|---|
| The working draft (`draft`) | **Generate the consolidated from the draft** (also **Generate the consolidated text of every drafted scene**) | A proposal of the consolidated text. |
| The Script (`script`) | **Generate a draft from the Script** | A proposal for the working draft. |
| The Script (`script`) | **Generate the consolidated from the Script** | A proposal of the consolidated text. |
| The current text (`final`) | with a prompt, through the Copilot (**Prose from a draft or a Script**) or MCP (`writing_request`) | A proposal of the consolidated text, rewritten as the prompt asks. |

- **What it reads**: the draft, the approved Script when there is one, the plan of the chapter in the Synopsis, its profile, the book's Constitution, decisions and secrets, and the author's instructions. The Script is read only through the Scripting's safe brief (`writingScriptSource`), never as its raw file: a secret the scene may not know stays a constraint (see [Script format](script-dsl.md#secrets-in-a-script)). A book without Scripts works from its drafts.
- **Which Ghostwriter** (`resolveGhostwriter`, `GHOSTWRITER_LEVELS`), one order everywhere: the author's pick for the request, then the scene, the scene's draft, the chapter, the chapter's draft, the entry of the Synopsis, the book, the default profile, the book's first profile. A name that is not a profile is skipped and said (**Not used: «…»**).
- **The prompt** (**Your request (optional)**) is the author's for this request only: it is kept in the proposal's provenance, never as an instruction.

## Choosing

**Compare and choose** opens the proposal beside the current text, scene by scene:

- **Use the proposal for the whole chapter** or **Use the proposal for this scene only**; a proposal for the working draft: **Use the proposal as working draft**, which replaces a draft the author has only with **Replace my draft (the current one is kept in the history)**.
- **Keep the current text** or discard: only the manifest changes; no AI, and the proposal stays.
- **Let the Director choose**, **Ask the readers**, **Regenerate with a prompt** and **Merge with a prompt**: see [Merge and compare](merge-and-compare.md).

**Using a proposal** (`promoteWritingProposal`) is **one commit**, a chapter used whole or not at all:

- each consolidated file keeps **all its frontmatter** (its uid, its summary, the author's own keys, as written) and takes the proposal's prose (and the summary it proposes, when it proposes one);
- the previous text is archived in `history/prose/<chapter>/<slot>/<when>.md` (a working draft replaced: `history/drafts/<chapter>/<slot>/<when>.md`);
- a scene or a `chapter.md` the book does not have yet is created with its stable uid: a chapter written only as drafts gets its first consolidated text;
- `plot.md` is rebuilt from the adopted text, `state/status.md` is marked out of date, and what needs an AI to refresh is listed in `editorial/maintenance.yml`;
- the change is recorded as a ChangeSet, listed and undoable (see [Editorial memory](editorial-memory.md#changesets)).

It is refused, with nothing written, when the proposal is not found or already used, when it changed since it was seen (`expectedHash`), when a file changed since the proposal was made on it (`stale`, until the author compared it again: **I compared it again with the current text**), for a frozen chapter (unless the author approves), a locked decision, a conflict, or a working draft that would be replaced without her word (`draft_exists`).

## What a promotion leaves to refresh

**To refresh after the proposals you used** lists what still describes the text before it changed: the summaries of the scenes the proposals did not bring, the resumes of the chapters and of the book, `plot.md` (`WRITING_MAINTENANCE_KINDS`: `summary`, `chapter-resume`, `total-resume`, `story-state`, `plot`). **Refresh now** makes one AI call for each summary, through the router's simple-tasks model, from the **consolidated** text only (never from a proposal), and rebuilds the rest from them; each reply is committed as it arrives. The story state is rebuilt with `sync_story_state` (the MCP tool or the CLI). `editorial/maintenance.yml` is never written over when it cannot be read.

## Consolidation in Writing

Every chapter and scene is a unit of the Writing (see [Environments](environments.md#units-and-their-states)). Its fingerprint is its consolidated **text** (a refreshed summary is not a change); its upstream units are the entry of its chapter in Design (for a chapter) and its Script in Scripting (for a scene). Consolidating writes only the Writing's ledger and baselines, never a chapter, a draft, a Script or a freeze.

## Moving old proposals out of the drafts

Earlier versions of Narrarium put their prose proposals **into** the working drafts (`drafts/<chapter>/`, files with `candidate:`), archiving the author's draft of each slot. When a chapter still has some, the comparison says so (**Proposals made by an older version of Narrarium are in your working drafts. Move them out: …**) and **Move the proposals out of the drafts** moves them, in one commit (`migrateProseCandidates`):

- each proposal goes to its own folder in `editorial/candidates/prose/<id>/`, with its run, round, origin, bases and the author's earlier choice;
- each slot goes back to the author: the draft the proposal displaced is restored from its archive; a slot that held only the proposal's text (or the previous final, untouched since, which is in `history/prose`) is emptied; a slot the author edited after the swap stays as it is;
- nothing is deleted that is not written elsewhere in the same commit, a file whose frontmatter cannot be read is left alone, and a second run changes nothing.

See [Migrations](migrations.md).

## MCP

On the personal server: `writing_units` (the chapters and scenes of the Writing, with their drafts, consolidated texts, Scripts, proposals, consolidation and refreshes left), `writing_proposal` (one proposal beside the current text, with its `hash`), `writing_request` (`source: draft | script | final`, `target: draft` for a draft from the Script), `writing_choose` (`keep_current`, `discard` or `use`, with `expectedHash`, `reviewed`, `frozen`, `replaceDraft`) and `writing_refresh`.

## FAQ

**Does generating the consolidated text change my draft?** No. The draft is the author's; the result is a proposal, and even a proposal made for the draft replaces it only when she says so.

**I edited the chapter after the proposal was made. Can I still use it?** Only after comparing it again: the proposal knows the hash of every file it was made on, and a file that changed makes it `stale`.

**Why are the summaries out of date after I used a proposal?** The proposal brought the prose, not always the summaries: **Refresh now** remakes them from the consolidated text.
