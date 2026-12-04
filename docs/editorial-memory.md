# Editorial Memory, Versions and ChangeSets

> In the app this memory is the **Decision register** (**Memory** group of the book menu). It keeps who proposed what and what was decided of it. The state of the *facts* of the book is a different thing, the **Book memory**: see [Book memory](book-memory-spec.md).

What the agents of a book propose and decide is remembered. What they make never replaces the active text by itself. What is applied is applied whole, with the means to undo it. This note describes the three parts that make this hold:

- the **memory** of the room;
- the **versions** that wait for a choice;
- the **ChangeSets** that apply a choice.

It also describes the **sandbox**, where alternatives of the book are explored.

They live once in [`narrarium-engine`](../packages/engine/README.md): `src/editorial/memory/`, `src/editorial/versions/`, `src/editorial/changes/` and `src/editorial/sandbox/`.

## The memory of the room (`bible/ideas.yml`)

`bible/ideas.yml` began as the journal of the room of the wildcards, now the Provocateurs and the Guardians (see [The editorial team](team.md)). It is now the memory of every agent of the book. It records:

- the ideas and findings of the Brainstormer, the Provocateurs, the Guardians, the readers, the auditors, the Director, the Ghostwriter, the researcher and the author;
- who gave each one, when, in which run and round;
- what was decided of it, and why.

The agents are told this memory before they propose again: a rejected idea does not come back unless someone reopens it.

An editorial run writes one consultation per round, with the key `<runId>:r<round>` and the source `editorial` (see [Editorial engine](editorial-engine.md#end-of-a-run)).

### What an idea records

The memory lives in keys of each idea that the journal's reader keeps and writes back as they are.

| Key | What it holds |
|---|---|
| `role` | The agent that gave the idea (`brainstormer`, `provocateur`, `guardian`, `reader`, `auditor`, `director`, `ghostwriter`, `author`, `researcher`; the old `sentinel` and `weaver` are read as `guardian` and never written). When it is absent, the idea is a voice's consulted outside a run, its family in `persona.group`. |
| `status` | `proposed`, `in_review`, `accepted`, `adapted`, `rejected`, `refine`, `deferred`, `superseded`, `implemented`, `verified`, `needs_human` |
| `history` | Every change of status as `{ at, from, to, by, reason }`, never rewritten. At most 200 entries. |
| `fingerprint` | The normalized title and text. |
| `cluster` | `cl-…`: similar ideas (Jaccard similarity of at least 0.5). Similar ideas are grouped, never merged. |
| `target_refs` | What the idea is about. |
| `authors` | Every agent that gave the same idea. |
| `reopened` | Each reopening, with its reason. |
| `implemented_by`, `verified_by` | What put the idea in the book (a ChangeSet, or a version of a run) and who verified it. |
| `archived_at` | When the archive took its decision. It is valid until the idea changes again. |

How the statuses work:

- Accepted is not implemented, and implemented is not verified.
- When `status` is absent it comes from the decision: adopted → accepted, adapted → adapted, rejected → rejected, none → proposed.
- When the status is a decision (accepted, adapted or rejected), `decision` is written too, with its verdict (`adopted`, `adapted`, `rejected`), so the room of the Provocateurs and the Guardians sees it.

### Changing the memory

The functions of `memory/contributions.ts` are pure: they return the new text for the caller to commit.

- **Record** the ideas a contribution gave. This is append-only, like the room's consultations.
- **Change the status** of an idea, with its history.
- **Reopen** a decided idea, with a reason.
- **Compact** the journal into the archive, so that no decision is ever pruned away.
- **Forget**, which only the author does.

The journal keeps the consultations of the last 365 days, at most 300 entries, and at most 40 ideas per entry. Pruning (`pruneIdeasJournal`) always keeps a consultation past retention while one of its ideas holds a decision (or a reopening) that the archive has not taken yet (`archived_at`): pruning never loses a decision.

### The archive (`editorial/memory/archive.yml`)

The archive (`version: 1`) keeps the decisions that the journal would lose when it prunes its old consultations.

- **Compaction** (`compactIdeasMemory`) moves every decided idea of a consultation past retention into the archive. Each becomes a compact record:
  - its id, fingerprint and title, and a short summary;
  - its status and reason, who decided and when;
  - what it was about, and the role or the voice that gave it.
  The idea is marked `archived_at` in the journal, and only then may the consultation leave the journal.
- **Append-only and mergeable.** Two copies become one by putting their records together. A record is never rewritten: an idea decided again after it was archived is archived again, and the latest record is its state.
- **Forgetting.** Only the author deletes, with `forgetIdeas`. A tombstone (`forgotten`) keeps an older copy merged later from bringing the record back.
- **Read tolerantly.** A record that cannot be read is kept as it is, written back, and reported. A file that cannot be read is never written over nor merged.

The sync merges `bible/ideas.yml` and `editorial/memory/archive.yml` without a conflict.

### What the agents are told

`memoryRecords` gives one view of the ideas of the journal, the records of the archive and the decisions of the Bible.

`memoryForTarget` ranks what matters for the work at hand:

- the same target first, then the same chapter, then the whole book;
- an accepted idea not yet in the text, a rejection with its reason, and a locked decision come before the rest.

It returns 30 records by default and at most 200. `memoryBlock` turns them into a compact prompt block of at most 4,000 characters: the state of each record and its rationale, never the whole history.

The **Editorial memory** view (Design → **Editorial memory**) shows the records of the journal and of the archive:

- the ideas and findings of every agent, with who gave them, when, and in which run and round (**Open the run**, **Open chapter N**);
- their status in words (accepted is not implemented, implemented is not verified), the decisions and their reasons, and the history of each;
- similar ideas grouped (**Show the ideas similar to «…»**);
- filters (search, journal or archive, status, ideas or findings, what it is about, agent, profile, editorial run, round) and pages.

What the author does with a record depends on its status:

- an undecided idea can be accepted, adapted (with the version that is kept), rejected or deferred, each with its reason;
- an accepted or adapted idea can be **Mark implemented**, naming the ChangeSet or the run's version that put it in the book; an implemented one can be **Mark verified**;
- a decided idea, and every archived record, can be reopened with a reason and optional new evidence;
- **Make it a run objective** opens the launcher of an editorial run with it;
- **Forget** deletes it for ever after a confirmation (only a tombstone stays); several records can be forgotten, or exported as Markdown, at once.

**What the agents are told** previews the block the agents read about what the filter «About» selects. **The archive of the decisions** says how many decided ideas wait for the archive and moves them there in one commit (**Archive them**). A journal or an archive that cannot be read is shown as an error, and nothing is written to it.

On the personal server, MCP clients read the memory with `read_memory`, ranked for what they work on. With `propose_idea` they record an idea as a proposal: it is never accepted by being recorded, and an idea already rejected is refused without new evidence.

## Versions

A version an agent makes never overwrites the active one. It waits as a **draft** next to it, made on the active file it names. When the active file changes, the draft is **stale** and is never applied.

### Drafts of the Synopsis (`editorial/candidates/synopsis/<id>.md`)

A draft of an entry of the Synopsis, of the description of the book, or of a new entry is a file of its own outside `outline/`, so that no reader of the Synopsis takes it for an entry.

- **Frontmatter:** `type: synopsis-candidate` with:
  - `target`: an entry, the book, or a new entry;
  - `op`: `update`, `create`, `delete` or `move` (`to` for a move);
  - `run` and `round`;
  - `origin`: `autopilot`, `editorial`, `brainstorming`, `director`, `author`, `merge` or `previous` (the version a use replaced, see below);
  - `title`, `ghostwriter`, `design`, `note`, `decisions`;
  - `base_hash` and `base_digest`: the active file the draft was made on;
  - `status`, `choice` and `history`.
- **Body:** what happens in the chapter.
- **Statuses:** `proposed`, `kept_current`, `adopted`, `discarded`, `superseded`, `stale`, `applied`.
- **Choices:**
  - `keep_current` keeps the entry. Only the draft changes: the proposal stays, and it can still be used.
  - `use_draft` writes the entry from the draft, keeping every key of the active entry. The Synopsis and the Bible are first kept as a version to restore in `history/design/`.
  - What `use_draft` replaces is kept as a draft of its own, in the same commit (`useDraftChanges`, the one place every host goes through): `origin: previous`, an `update` of the same target with the whole entry as it was (title, text, ghostwriter, the full design; an entry that had no design is kept with an empty one), made on the file the use wrote, so it is not out of date and can be used at once (using it swaps back, and the draft that was in use becomes the new previous version). Nothing is kept when nothing is replaced (a new entry, a deletion, a move, a draft that says what the entry says), nor when the same version already waits (`options.candidates`). It is not a proposal: it is left out of the counts of the drafts to choose and of the Director's «Resolve the proposals» (unless named), and the planner of the environment does not hold a chapter for it. A ChangeSet never lists it (candidates are not items); undoing the use puts the entry back and the previous version goes out of date, still readable.
  - `director` lets the Director choose.
  - `merge` saves the author's own version, made from the two, as a new draft.
  - `restore` brings back an earlier version.
- A `delete` needs the author's approval. A `move` is the author's alone.

### Proposals of the prose (`editorial/candidates/prose/<id>/`)

A version of a chapter's prose is a **proposal** in a folder of its own (D11), never in the author's working drafts and never over the chapter: `candidate.md` (the manifest: the chapter, the order of its scenes, where it comes from, its target, its sources with their hashes, its status and the choices made on it), one `<NNN-slug>.md` per scene with the hash of the file it was made on (`base_hash`), and `chapter.md` when it proposes the chapter's own text. See [Writing](writing.md).

- **Promotion** (`promoteProseCandidate`, `promoteWritingProposal`) is one set of changes for one commit:
  - every final keeps all its frontmatter and takes the proposal's prose;
  - its previous text is archived in `history/prose/<chapter>/<slot>/<when>.md`;
  - a scene or a `chapter.md` the chapter did not have is created; the working draft is never touched (a proposal made for the draft replaces it only with the author's word, archiving it in `history/drafts/<chapter>/<slot>/<when>.md`).
- A final whose hash is not `base_hash` changed since the proposal was made, and refuses the promotion until the author compared it again.
- Using some scenes only says that the chapter must be checked again as a whole (`partially_applied`).
- Frozen chapters and locked decisions are checked through a ChangeSet (`changeSetItemsFromChanges`, `validateChangeSet`).
- A proposal that depends on a Synopsis draft not adopted yet is not used while that choice waits (see [Hypotheses](editorial-engine.md#hypotheses-drafts-of-the-synopsis-not-adopted-yet)).
- Proposals an older version wrote into `drafts/` are moved out on request (see [Migrations](migrations.md)).

### The Director's blind choice

«Let the Director choose» (`versions/director-choice.ts`) is the AI part of a choice between the active version and a draft:

- The Director reads the two versions, the book's Constitution, the constraints, the criteria and what the readers said. All of these are given to it as data, never as instructions: only the request is the author's. The quotes it gives back are the book's text again.
- The choice is blind: the two versions get neutral labels, A and B, in an order the seed decides. Nothing says which is which or how either was made, and `pairing` reads the reply back.
- The reply is `A`, `B` or `needs_author`, with the rationale, the strengths, weaknesses and risks of each, the quoted evidence, and `decision_applicable`, which is false when the chosen draft needs work before it can be used or breaks a constraint.
- A reply that names a third text, or cannot be read, is rejected and nothing is promoted.
- A draft the Director prefers but says needs work (`decision_applicable: false`) is never applied: not by the end of a run, and not by **Apply the Director's choice** in the comparison, which says so and leaves the choice to the author.

Under the policy `delegate`, the end of a run asks for this choice by itself, and the call counts in the run's usage with its cost (see [Editorial engine](editorial-engine.md#end-of-a-run)).

### Choosing in the app

- **Drafts of the Synopsis**, in the Studio.
  - The summary «Drafts waiting for your choice» counts them, and lists the chapters with a prose draft.
  - The drafts can be filtered: All, To choose, Adopted, Kept, Out of date.
  - Each draft shows the active version and the draft side by side, with these actions:
    - **Keep current**;
    - **Use draft**;
    - **Let the Director choose**, then **Apply the Director's choice**;
    - **Edit / combine**, which saves a new draft;
    - **Show differences**, **History** and **Compare again** (for a draft that is out of date).
  - Several drafts can be chosen at once.
  - A draft that a locked decision covers cannot be used, and a deletion or a move needs its own confirmation.
- **A proposal of the prose**, on the chapter's page and in Writing. «Proposals for this chapter wait for your choice» compares the chapter with the proposal scene by scene, with these actions:
  - **Keep the current text**;
  - **Use the proposal for the whole chapter**: one change, with the previous texts archived;
  - **Use the proposal for this scene only**;
  - **Regenerate with a prompt**, **Let the Director choose**, **Ask the readers**, **Merge with a prompt** (see [Merge and compare](merge-and-compare.md)).
  A frozen chapter or a changed final refuses the choice (**I compared it again with the current text** lifts the second). A proposal whose run assumed Synopsis drafts not adopted yet waits for them (**Choose the drafts of the Synopsis first**); one whose assumed draft was not adopted is out of date (**Make it again**).
- Every draft used from the comparison, by the author or through the Director's choice, is recorded as an applied ChangeSet in the same commit (see [ChangeSets](#changesets)).

## ChangeSets

A **ChangeSet** is what an editorial run, the author or the Director within its mandate proposes to change in the book, as one unit that is validated, approved and applied whole.

- **The file:** `editorial/changes/<id>.json`. Its id is `cs-…`.
- **Items:** each item names a file (`repo`, `path`), the hash of the content it was made on (`before_hash`; `null` means the file must not exist), and the content it writes (`after`; `null` deletes the file). Nothing is ever applied over a file that changed since.
- **Statuses:** `proposed`, `validated`, `approved`, `applying`, `applied`, `partially_applied`, `failed`, `undone`, `superseded`.
- **Approvals:** `apply`, `delete`, `frozen`, and `locked-never`, which records that the author was told a lock holds.

`validateChangeSet` checks a ChangeSet before it is applied, deterministically, with no model:

- `stale`: an item no longer finds the content it was made on;
- `unsafe_path` and `reserved_path`: a path is not a safe path of the book, or belongs to the machinery;
- `locked_decision`: a locked decision is contradicted. No approval overrides it; only the author unlocks, in the Bible;
- `frozen_chapter` and `frozen_record`: the text of a frozen chapter is touched without the author's `frozen` approval;
- `delete_unapproved`: an entry of the Synopsis or a written chapter or scene is deleted without the author's `delete` approval;
- `repo_unauthorized` and `out_of_scope`: an item of another repository has no authorization or no place in the scope;
- `partially_applied`: a ChangeSet applied in part blocks every other promotion.

**Applying** (`applyChangeSet`) is one commit:

- every item expects the content it was made on;
- the commit includes the archive of what it replaces, `history/changesets/<id>.json` (each path with its content before, the hash before and the hash after);
- the commit includes the ChangeSet's record.

When anything changed in between, or the commit fails, nothing is written.

**Undoing** (`undoChangeSet`) restores what the archive kept, in one commit, only while every file is still what the ChangeSet wrote. A file changed after it is a conflict, and then nothing is written: a restore is never destructive.

### Across repositories

A ChangeSet across the books of a saga and the saga itself (`applyMultiRepoChangeSet`) never claims a commit across repositories:

1. Every repository is checked first: its items, their hashes, its locks and freezes, and the authorization to change it. Any failure applies nothing anywhere.
2. The repositories are then applied one at a time, each in one commit with its archive.
3. The state of every step is kept in a journal, `editorial/changes/<id>.journal.json`, after every step.

A failure in the middle leaves the ChangeSet `partially_applied`, with the exact state of every repository, and blocks every other promotion of it. It is then either:

- resumed (`resumeMultiRepo`): idempotent, and a repository already applied is skipped;
- compensated (`compensateMultiRepo`): what was applied is undone where nothing changed since, and the rest is reported.

### Who uses them today

- The end of an editorial run that applies its result (`delegate`, `replace`) records it as an applied ChangeSet in the same commit (`recordAppliedChangeSet`): the record, with the run as its source and the drafts it used (`draft_refs`), and the archive of what it replaced. It is applied by `director` under a delegation, by `author` under `replace`.
- A draft used from the comparison, of the Synopsis or of the prose, by the author or through the Director's choice, is recorded the same way, with the drafts it used (`draft_refs`).
- The promotion of a sandbox applies a ChangeSet (`applyChangeSet`).
- Only the book's active files are items of a recorded ChangeSet; the engine's own files (`editorial/`, `history/`, `drafts/`, `autopilot/`) are written with it but are not items, so undoing never touches them.
- The Studio lists the ChangeSets in **ChangeSets applied to the book**: title, reason, status, where it comes from (the run and round, or the version), who applied it and when, and its files. **Undo** (confirmed with **Undo it**) restores the archive in one commit, only while nothing a ChangeSet wrote has changed since; the panel checks it first and lists the files that changed. A ChangeSet that also changed other books of the saga is listed but not undone from a book's Studio.

## The sandbox (`editorial/sandboxes/`)

A **sandbox** is an alternative of the book explored without touching the active book: a tragic ending, another chapter, another structure. It is an overlay inside the book's own repository, so it syncs local-first like every file, and it needs no knowledge of Git.

| Path | What it is |
|---|---|
| `editorial/sandboxes/<id>/sandbox.json` | The manifest. |
| `editorial/sandboxes/<id>/files/<path>` | The overlay: the sandbox's own version of each file it wrote. |

The manifest holds:

- `id`: `sb-` and 6 to 32 lowercase letters or digits;
- `schemaVersion: 1`, `title` and `description`;
- `scope`: `{ refs, label }`, references of the book and how a person names it;
- `status`: `active`, `archived`, `promoted` or `discarded`;
- `createdAt` and `createdBy`: `author`, `autopilot` or `mcp`;
- `parent`: the sandbox it was copied from;
- `base`: where each file it holds forked, as the hash the active file had when the sandbox first wrote it (`null` when the file did not exist);
- `deleted`: the files it deletes;
- `history`: what was done with it: created, duplicated, run, promoted, rebased, archived, restored, discarded, imported-ideas.

The manifest is read strictly: a manifest with any problem is refused by every act but the cleanup, and it is never taken for an empty sandbox.

- **Working in it.** `sandboxBookStore` is a `BookStore` like any other, so every engine feature works inside it unchanged: editorial runs with their drafts, their own memory, their own network.
  - `read` gives the sandbox's version of a file when it has one, nothing when it deletes the file, and the book's file otherwise.
  - `list` is the book with the overlay over it, never anything under `editorial/sandboxes/`: no sandbox sees another.
  - A sandbox set aside (archived, promoted, discarded) is read and never written.
- **The life of a sandbox.** `createSandbox`, `duplicateSandbox` (same overlay and fork points, its own history), `listSandboxes`, `archiveSandbox`, `restoreSandbox` and `discardSandbox` each make one commit. A discarded alternative keeps its files until `cleanupSandbox` deletes the whole folder, which needs `confirm: true` and also removes a sandbox whose manifest cannot be read.
- **Comparing.** `sandboxDiff` lists, in a stable order, the files the sandbox holds differently from the book now. For each it gives:
  - `added`, `changed` or `deleted`;
  - where it forked;
  - `conflict` when the book's file changed since;
  - whether it may be promoted.
  `sandboxUsage` sums what the sandbox's own runs cost: an unknown figure stays unknown, and two currencies are never summed.
- **Promoting.** `promoteSandboxFiles` puts only the files the author chooses into the book, through a ChangeSet validated like any other, in one commit with the archive of what it replaces.
  - A choice is promoted whole or not at all.
  - These files are never promoted: the sandbox's own work and machinery (`editorial/**`, `autopilot/**`), its memory (`bible/ideas.yml`, `editorial/memory/**`), its archive of versions (`history/**`), a file with no difference, and a file in conflict.
  - **Rebase** (`rebaseSandboxFile`): the author confirms that the sandbox's version of a file stands over the book's file as it is now. No merge is invented.
- **Ideas.** `importSandboxIdeas` copies chosen ideas of the sandbox's memory into the book's memory, one by one, as proposals with their provenance (`imported_from: sandbox:<id>`). The sandbox's decisions stay the sandbox's.

The app never searches a sandbox's files as the book's text.

In the app the sandboxes are the **Alternatives** of the Studio:

- **The list.** Each alternative shows its status, what it is about, when it was made (and from which alternative), how many of the book's files it changes, how many of them the book changed meanwhile, and its editorial runs. It can be filtered by status.
- **Managing it.** **New alternative** asks a title and, optionally, what it explores, what it is about and a chapter. **Open**, **Duplicate**, **Archive**, **Restore** and **Discard** act on it. **Delete for good** removes it with all its files, after the author types its title. An alternative whose manifest cannot be read can only be deleted.
- **Inside an alternative.**
  - **What it changes in the book** lists its files side by side with the book's (**Show the differences**), and lists apart its own work, which never goes into the book.
  - **Edit in the alternative** opens a file of the alternative in an editor (**Save in the alternative**); the book's file does not change.
  - **Ask the Director** compares the book's version of a file with the alternative's, blind, in one call. Nothing is applied: the author decides.
  - A file the book changed after the alternative took it is a conflict: **Keep the alternative's version over the book's current one** rebases it.
  - **Promote the chosen files**, then **Put them into the book**, promotes them in one change, with the book's versions archived. A promotion refused because it deletes files or changes a frozen chapter can be approved and promoted again. **Close the alternative with this promotion** sets it aside as promoted.
  - **Start an editorial run in this alternative** runs a run that writes only into the alternative, driven in the page; **Stop** cancels it. Deep Research is not used inside an alternative, because its reports would go into the book.
  - **Compare with another alternative** puts the files either of them changes side by side, with **Ask the Director** for each file.
  - **Ideas of this alternative** (**Show the ideas**) lists the ideas its runs proposed; **Import the N chosen ideas** copies them into the book's memory as proposals.

## What the reader never shows

The public reader shows the final text and the canon only, and the export only the final text. Neither ever shows:

- the drafts (`drafts/`);
- the editorial runs and the Synopsis drafts (`editorial/runs/`, `editorial/candidates/`);
- the sandboxes (`editorial/sandboxes/`);
- the memory (`bible/ideas.yml`, `editorial/memory/`);
- the Constitution (`bible/vision.md`);
- the auditors (`auditors/`).

The one exception is the reader's Workshop page, built only in full canon mode for the author, which shows the drafts of the chapters. See [Repository spec](repository-spec.md#what-the-reader-and-the-export-never-include).
