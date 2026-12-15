# Migrations

What Narrarium converts in a book written by an earlier version, when, and how to ask for it.

Decision D10 of `plans/consolidation.md`: an old format is converted by an **explicit** migration, never in silence while a file is read. Each migration is **idempotent** (a second run changes nothing), writes **one commit** (nothing is removed without its text written elsewhere in the same commit), refuses a file it cannot read whole (nothing is written), and reports what it did, item by item. Until a book is migrated, what still reads the old format says so; what no longer reads it says that too, with the way to convert.

| What | Old | New | How to ask | Engine |
|---|---|---|---|---|
| The threads of the network | `bible/threads.md` with one `setup` and one `payoff` per thread | the multi-point format | **Convert to the multi-point format**; MCP `edit_network` with `migrate: true` | `migrateLegacyThreadsFile` |
| The drafts in the chapters' folders | `chapters/<chapter>/drafts/<name>.md`, `chapters/<chapter>/draft.md` | `drafts/<chapter>/…` | **Move them** (or **Move it**) on the book's **Chapters** tab | `legacyDraftMoves` |
| Prose proposals in the working drafts | files of `drafts/<chapter>/` with `candidate:` | `editorial/candidates/prose/<id>/` | **Move the proposals out of the drafts** | `migrateProseCandidates` |
| The voices of «Fuori dal coro» | `wildcards/<slug>.md`, the account's `settings.wildcards` | `provocateurs/`, `guardians/`, `settings.team` | **Move them** on the Provocateurs and Guardians pages; MCP `migrate_team` | `planTeamMigration`, `migrateTeamProfiles` |
| Editorial runs | `run.json` of `schemaVersion: 1` | schema 2 | nothing: read and migrated when a run is read | `migrateEditorialRunV1` |
| The repository layout | `book.md` at the root of the repository (layout 1) | a project: `project.md`, the book in `books/book_001/` (layout 2) | nothing in the product: layout 1 is still read; nothing creates it any more | `detectLayout`, `rootedStore` |
| The personal server | a server below 0.2.0 | 0.2.0 or later | update it (Settings › Personal server › Version and updates) | `MIN_SERVER_VERSION`, `serverUpdateRequired` |

## The threads: v1 to the multi-point format

Narrarium no longer reads the old format of `bible/threads.md`: none of its threads is shown or used until the file is converted, and the Network, the threads of the Bible and the chapter panel say so (**The threads are in the old format**). **Convert to the multi-point format** shows what will happen (how many threads and points) and converts only once the author confirms (**Convert**):

- each thread keeps its id, its title and every key; a `paid` thread becomes `resolved`;
- its setup and its payoff become points, with ids that are the same on every host and every conversion (`p-t001setup`, `p-t001setup2`, `p-t001payoff`), approved, on the chapter they named (by the chapter's stable id when it has one), the note as what the point asks the prose to do;
- a point of a thread that was paid is only `to_verify`: no evidence exists, and none is made;
- a setup or a payoff that names no chapter, or the setup of a thread that already has points, is kept as it is and said;
- the keys of the file and its notes stay; a file already in the multi-point format comes back as it is.

A file that cannot be read whole is refused, with the reasons (**The file cannot be converted as it is (nothing was written)**). See [Narrative network](narrative-network.md).

## The drafts in the chapters' folders

An older layout kept drafts inside the folders of the chapters. Drafts live only in `drafts/<chapter>/` (`chapter.md` and `<NNN-slug>.md`): the old places are read by nothing. The book's **Chapters** tab says how many there are (**Drafts in an old folder**) and where each goes, and **Move them** writes each draft at its place and removes the old file in one commit. A draft keeps its name (the chapter's own draft becomes `chapter.md`); a name already taken goes beside it with `-from-chapter-folder` (then `-2`…): nothing is written over.

## Prose proposals out of the working drafts

Earlier versions put the prose an editorial run proposed **into** the working drafts. **Move the proposals out of the drafts** moves each one to its own folder and gives every slot back to the author. See [Writing](writing.md#moving-old-proposals-out-of-the-drafts).

## The voices of the team

The old container «Fuori dal coro» (`wildcards/`) is split into the Provocateurs and the Guardians. **Move them** (or `migrate_team`, with `dryRun` to see the plan) moves a book's files, maps each id (`wildcard:poet` → `provocateur:poet`) and keeps the old one as `legacy_id`; the account's voices move to `settings.team`, the old entries kept as tombstones; the routes, model tags and Copilot switches of the old task and tool are copied to both families. See [The editorial team](team.md#moving-the-old-voices).

## Editorial runs of schema 1

A `run.json` of schema 1 is read as schema 2: its Sentinels are Guardians, the Plot Weaver is the Guardian `weaver`, and its step keys are rewritten. A request that still says `participants.sentinels` or `participants.weaver` is read the same way and records it in `deprecations`. A file of a later schema is never rewritten.

## The repository layout

Every new repository is a project (`project.md`, the books in `books/book_001/`, …; see [Repository Spec](repository-spec.md#layout-2-projects)). A repository written before that, with `book.md` at the root (layout 1), is still read by the app, the server, the MCP tools and the scaffolder, and works as it did: it is not converted when it is opened and the product has no button for it. A repository is converted once, outside the product, by a tool that moves the book into `books/book_001/` as a pure rename, writes `project.md` and keeps a backup tag; do not move the folders by hand, because the uids and the manifest have to agree. `create-narrarium-book --upgrade` keeps the layout it finds (a project is upgraded at the root and in each book folder; a layout 1 repository as before) and never moves book content.

## The personal server

Each release of Narrarium needs a personal server of at least one version (`MIN_SERVER_VERSION`, 0.2.0 now). A server below it, or one that does not say its version, is told so once, in one notice (**Your personal server is … Narrarium needs 0.1.49 or later — update it**), and until it is updated nothing starts on it, moves to it or is handed over to it; the browser can still run every book, and a run already on the server can still be paused. The server is not asked feature by feature what it can do. See the [server README](../packages/server/README.md#updates).

## What is read as it is

- Research reports of schema 1 are read as they are; new ones are written with `schema: 2` (see [Researchers](researchers.md#the-archive)).
- Books written before stable uids (D16) keep working: a unit without a uid is named by its number or its place, and a new chapter or scene gets its uid at creation.

## FAQ

**Will Narrarium change my files when I open an old book?** No. Every conversion waits for the author to ask for it, says first what it will do, and writes one commit.

**Can I run a migration twice?** Yes: the second run finds nothing to do and writes nothing.

**Do I have to move my old book into `books/book_001/`?** No. A layout 1 repository keeps working. New repositories are projects.

**I use an MCP client. How do I migrate?** `edit_network` with `migrate: true` for the threads and `migrate_team` for the voices. The drafts and the proposals in the drafts are moved from the web app.
