# Book Memory

The book memory is a living, compact, machine-maintained state of the **facts** of a book: who the characters are now, which threads are open, what is established, the timeline, the style rules, the locked decisions. It lives once in [`narrarium-engine`](../packages/engine/README.md) (`src/book-memory/`); the web app and the personal server only give it a store and an AI port.

It is **not**:

- the **description of the book** (`outline/book.md`, the author's): the memory is seeded from it and may only *propose* a better one, as a draft of the Synopsis with target `book`, through the same candidate mechanism as every other draft (`writeSynopsisCandidate`); it never writes it;
- the **decision register** (`bible/ideas.yml` and `editorial/memory/archive.yml`, see [Editorial memory](editorial-memory.md)): the register keeps who proposed what and what was decided of it. The memory keeps what is true now. It references the Bible decisions by id and never copies ideas from the register.

The app calls the register the *Decision register* and the memory the *Book memory*; the two pages are in the **Memory** group of the book menu, and each links to the other.

## Files

| File | What it holds |
|---|---|
| `memory/book.md` | The memory: frontmatter (the entries, the sources hashes, the limits, what it is behind) and, as the body, the same memory written for a reader (regenerated at every write, never read). |
| `memory/book-log.yml` | The update log: one entry per update (event, mode, ids added/modified/removed, refused changes, cost, currency, model, the draft of the description it proposed) and the **cost totals per month**, which outlive the entries the log forgets (300 at most). |

A file whose frontmatter or YAML cannot be read is never written over.

## Sections and entries

Seven sections, each with a fixed budget in characters (compact / extended): `premise`, `characters` (as they are now), `threads` (open threads and promises), `facts`, `timeline`, `style`, `decisions`. The compact size is about 2 000 tokens.

An entry has an id (`m-001`, never reused), its text (at most 420 characters), a `tier` (`compact` or `extended`), **sources** (`chapter:3`, `scene:3.2`, `decision:d-004`, `secret:slug`, `book`, `vision`, `author`; an entry without a source is refused), the chapter from which it holds (`from`), the chapter from which it no longer holds (`until`), the versions it replaced (`earlier`), and `pinned`, `excluded`, `by` (`ai` or `author`).

- **Pinned**, **excluded** and **the author's** entries are never touched by an update (the author's change wins). Pinned and the author's survive a rebuild. An excluded text is never added again.
- The `decisions` section is the engine's: one entry per locked decision of `bible/decisions.md`, by id, refreshed without a model.

## Inputs

Only: the chapter summaries (`resumes/chapters/*.md`, kept by the resume machinery: `sync_resume`, the refresh of the Writing maintenance), the description, the locked decisions, the Constitution (`bible/vision.md`), the index of the canon and the secrets. Never the raw text of a chapter. Every source has a hash; the hashes the memory was last made from (`sources`) and the ones read now say exactly what is stale (`memoryStaleness`).

## Updates

`updateBookMemory(ports, event)` after: a chapter approved (`chapter-approved`), summaries refreshed (`summary-refreshed`), a draft of the Synopsis used, a decision locked, the design changed, an editorial run ended. It is **always on** (no switch) and **never blocks** writing or a run: it returns a status (`updated`, `current`, `blocked`, `failed`, `unreadable`) and records what happened in the log.

1. Nothing stale: no call.
2. Only the decisions or the secrets changed: the memory is brought up to date **without a model**.
3. A summary, the description or the Constitution changed: one call (capability `simple-tasks`, label `memory:update`) with the changed summaries and the memory, answered with a **patch** (`add`, `modify`, `remove`). The patch is applied by fixed rules (`applyMemoryPatch`); what the author pinned, wrote or excluded is refused and counted. The model may add `description_proposal`: the engine writes it as a candidate of the Synopsis (`target: { kind: "book" }`, status `proposed`), once.
4. The memory, the log and the candidate are **one commit** (`Book memory: <event> (+a ~m -r, <cost>)`), applied to the files as they are when it is committed (an edit of the author during the call is not lost).

Summaries that do not fit in one update stay stale and are read by the next. The only whole rewrite is **Rebuild from scratch** (`rebuildBookMemory`, after `estimateBookMemoryRebuild`).

Hosts turn it on with `bookMemory: true` (the autopilot session, `refreshWritingMaintenance`); the web app also calls it, a few seconds after the event, for a decision locked, a draft of the Synopsis used and the description or the Constitution changed.

## Limits

`limits` in `memory/book.md`: `monthly` and `per_update`, in money, in `currency` (the currency of the settings); empty is no limit.

- The monthly total is read from the log (`spend`, by month and currency). When the update would pass it, or its **estimate** (the host's `ports.estimate`) passes the limit of one update, nothing is asked of the model: the memory records `behind: { events, since, reason }` and a `skipped` entry in the log.
- It resumes with the next event of a new month, when the limit is raised (`setBookMemoryLimits` catches up at once), or with **Update now** (`catch-up`). One update reads everything that is stale: it never replays events.
- Without an estimate, an update that costs more than the limit of one is applied (it is already paid) and marked `overCap`.
- A rebuild is an explicit command with a cost estimate: the limits do not stop it, and its cost counts in the month.
- The call also goes through the shared AI client, so it is in the costs of the account like any other call.

## Views and secrets

`bookMemoryBlock(store, { view, size, language })` is the block for a prompt (empty when the book has no memory):

- `view: "author"`: what is true now, for agents with the author's access (the Director, the Brainstormer, the auditors that see secrets);
- `view: { threshold: chapter }`: what a reader may know at the end of that chapter, for the Provocateurs, the Guardians without secrets and the simulated readers.

The `threshold` view never leaks:

- an entry shows only from the chapter it holds from (`from`), and the version that was current at that chapter (`earlier`);
- an entry that depends on a secret carries `secret: { id, from }` (`from: null`: no chapter reveals it, only the author may know it). It is hidden before `from`. The marks come from the model **and** from the engine, which marks every entry that names a secret by its id, its title or the words of its truth, and re-reads the thresholds of the secret files at every update and at every call of `bookMemoryBlock`;
- the sources that are later chapters or that name a secret not yet known are dropped.

The sizes: `compact` takes the compact-tier entries and the pinned ones within each section's compact budget; `extended` takes all of them within the extended budget.

## Tools

The personal server's MCP has `book_memory` (read): without arguments the author's view, with `chapter` the view at that chapter, `size` `compact` or `extended`.
