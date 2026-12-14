# Repository structure: one shape for a book, a saga and more (design spec)

Status: **design approved by the author; §I (WP1 as built) is the frozen contract**. It is the contract the implementers code against; where a decision is the author's, it is in [§H](#h-open-questions-for-the-author) with a recommendation.

Verified against: site 0.178.1, engine/server 0.2.3, `main` at `0b38c6fe`. Every claim cites the file and lines it was read from. «Counts» are `grep` counts of literal paths and call sites: they size the work, they are not a proof that nothing else assumes the root.

---

## 0. What the author asked, and the short answer

He created a saga with the Copilot («La storia dei nomi») and the Copilot could not create the first book in it. He asks (1) one repository for a whole saga with the books inside; (2) the **same folder shape for a single book and for a saga**, with the book always one level down (`book_001`) and a file that says how many books there are; (3) a migration of his old repositories; (4) a name for what is above the saga.

**Recommendation (details below):**

- A repository is a **project**. It has a manifest `project.md` at the root and one folder per book, `books/book_001/…`, with all of today's per-book content inside. A single book is a project with one book. A saga is a folder `sagas/saga_001/` (its manifest `saga.md` and the shared canon) in the same project. Levels: **Project ⊃ Saga ⊃ Book**. «Universe» is not built: it is a project that holds several sagas; its shared canon has a reserved place (`canon/`) and nothing else.
- Everything above the engine's `BookStore` stays unchanged, because a book is addressed through a **rooted store** (`rootedStore(store, "books/book_001")`): the engine, the autopilot, the editorial files, the memory, the squads and the checkpoints see the same relative paths they see today. The real work is where the **site and the server address a repository by `(owner, repo, path)`** instead of through the store (§C).
- Creating a volume becomes **a file change in the repository you already have** (a folder and two manifest lines), the same reviewed apply flow the Copilot already uses; no new GitHub repository, no three-place membership write (§E).
- Existing repositories are migrated by an explicit, idempotent, history-preserving **layout migration** (one tree rewrite through the Git Data API, no blob re-uploaded, a backup tag first, a checker that compares the snapshot before and after) that the author runs per repository from a confirm card, after a dry-run (§D).
- It is a **large** change (XL: ~5–7 weeks sequential, ~3 weeks with parallel work packages, §F). The cheaper options do not give him what he asked for (§G). It is delivered in stages in which the site reads both layouts and no stage writes the new layout into an old repository until he presses **Migrate** on that repository.

---

## 1. How it works today (verified)

### 1.1 A book repository

The repository root **is** the book. `docs/repository-spec.md:5-174` lists the tree: `book.md`, `context.md`, `plot.md`, `chapters/`, `characters/`…`timelines/`, `scripts/`, `drafts/`, `audit/`, `state/`, `resumes/`, `evaluations/`, `outline/`, `bible/`, `autopilot/`, `editorial/`, `memory/`, `history/`, `assets/`, the profile folders (`provocateurs/`, `guardians/`, `researchers/`, `auditors/`, `ghostwriters/`, `personas/`), `annotations/`, `conversations/`, plus the tooling that sits at the same level: `.github/`, `.opencode/`, `.claude/`, `.vscode/`, `reader/` (76 files), `package.json`, `opencode.jsonc`, `manuscript.yaml`, and tooling in `scripts/` (`build_manuscript.py`, `run-manuscript.mjs`, `sync-script-ledger.mjs`, `requirements-manuscript.txt`).

- The snapshot the site ships of what a new book contains is `src/narrarium-site/src/narrarium/bookTemplate.generated.json`: **135 files**, of which 76 under `reader/`, 40 under `.opencode/.claude`, the rest the per-book scaffold.
- The same name `scripts/` is used for two things: the Scripting folder (`scripts/<chapter>/*.md`, `CONTENT_GLOB` has `scripts/**/*.md`, `packages/core/src/constants.ts:151`) and the tooling (`scripts/*.py|mjs|txt` of the template). The migration must split it (§D.2).
- There is **no layout or schema marker** in a book repository: `book.md` has no `schema_version` (grep of `packages/core/src/schemas.ts`, `packages/engine/src`: only `saga.md` (`engine/src/saga/manifest.ts:7,106,294`) and the ChangeSets have one). The layout is implied by `book.md` being at the root.

### 1.2 A saga

`docs/sagas.md:3-18`, `src/narrarium-site/src/saga/sagaModel.ts:27-45`: a saga is **its own repository**: `README.md`, `book.md` with `kind: saga`, `saga.md` (the manifest: `type: saga`, `uid: sg-…`, `schema_version: 1`, `books: [{ ref: book:bk-…, reading_order, publication_order, chronology, status, role }]`, `removed: […]`), `bible/decisions.md`, and the shared canon in the usual folders. **Each volume is a separate repository**, named only by `book:<uid>` (the uid sits in the volume's `book.md`) and resolved through the account's library (`docs/sagas.md:165-170`).

- Membership lives in **three** places written by **three** operations: the saga's `saga.md`, the volume's `book.md` (`saga: saga:<uid>`) and the library cache `BookEntry.sagaId` (`src/narrarium-site/src/saga/sagaActions.ts:41-50,192-263`). They cannot be written at once; an operation that stops half-way is `half-done` and the saga page offers **Repair** (`sagaMembershipProblems`, `engine/src/saga/book-link.ts:178`).
- Inheritance is resolved over the files of two repositories by `resolveSagaScope` (`engine/src/saga/scope.ts:399`), fed by `loadSagaScopeFiles(store)` (`:451-456`), which reads `saga.md`/`book.md`/`bible/decisions.md` and the canon folders of **a store**. References are uid-based (`saga:<uid>/character:<slug>`, `extends:`): they do not depend on where a file lives. This is the reason the saga logic survives a layout change almost untouched.
- A book can join a saga only «on a device where its working copy is» (`docs/sagas.md:169`): `ports.openStore(entry)` returns `null` otherwise (`sagaPorts.ts:116-119`, `sagaActions.ts:200-201`).

### 1.3 How a volume is created, and why the Copilot cannot do it

The only way to create a volume is the page `/app/books/add?saga=<id>`, **inside a React component**: `pages/AddBookPage.tsx:122-198` (`handleCreateNewBook`): for a local book `createLocalOnlyBookRepository` (`:149`), for GitHub the whole decision/preflight/creation flow (`createCompleteBookRepository`, `:167`, with token choice, repository-name decision, start-size picker, failure and retry UI), then `useSagaJoin().join` (`components/saga/SagaJoin.tsx:26-60`) which brings the working copy to the device and runs `addExistingBookToSaga` (3 writes). There is **no action module that creates a book** (it is a 328-line page handler), and **no Copilot tool** for it. On top of that the saga pack **tells the model it cannot**:

- `assistant/pages/saga.ts:37-38` (header: «What it cannot do, and says so: create a book (a volume is a book with a repository of its own…)»);
- `assistant/pages/saga.ts:41-46` (`PROMPT`, the sentence at `:44`: «A volume is a book with its own repository: you cannot create one… tell the author to use «Create a new book in this saga»…»);
- `assistant/pages/sagaConfirm.ts:44-45`: after creating the saga the card text sends him to the form («create its first volume from its page»).
- `read_sagas` ends with a navigate action to `/app/books/add?saga=…` (`saga.ts:105`) instead of an action.

That is the whole cause: not a bug, a deliberate limit that follows from «a volume = a repository + a library entry + a membership across three places». In the new layout none of those three things exists: a volume is a folder and two manifest lines in the repository the Copilot already works in.

---

## 2. The root assumption: where the code assumes «repository root = book root»

### 2.1 Counts (literal path strings of the per-book layout, tests excluded where noted)

| Area | Files with literals / lines | Non-test `store.read/readMany/commit/list(` calls | Files using path constants (`BOOK_FILE`, `*_FILE`, `*_DIRECTORY`) |
|---|---|---|---|
| `packages/core/src` | 11 / 138 | 0 (filesystem: 185 `rootPath` parameters in `repo.ts`) | 3 |
| `packages/engine/src` | 110 / 355 | **355** | 107 |
| `packages/server/src` | 16 / 41 | 53 | 22 |
| `packages/mcp-server/src` | 0 / 0 | 0 (260 `rootPath` mentions, 80 tools in `index.ts`) | 0 |
| `packages/astro-reader` | 35 / 103 | 0 | 2 |
| `packages/create-narrarium-book` | 1 / 1 | 0 | 0 |
| `src/narrarium-site/src` | 120 / 295 | 95 | 86 |
| `e2e` (79 specs) | 51 files / 344 | 0 | – |

Tests: site 164, engine 235, server 115, core 15 test files; 79 e2e specs. Their fixtures seed books at the root (`e2e/helpers/autopilot.ts:291 seed(…, books: SeedBook[])`, `e2e/helpers/repository-copy.ts:123`).

### 2.2 The central abstractions that already exist (the good news)

1. **`BookStore`** (`packages/engine/src/book/store.ts:35-48`): `list()`, `read(path)`, optional `readMany`, `commit(changes, message)` with `expectedHash` compare-and-swap. «The only way the engine touches a book» (comment, `:30-34`). Implementations: the browser's IndexedDB `createBrowserBookStore(book, branch)` (`site/src/autopilot/browserStore.ts:27-74`), the server's `FileBookStore(root)` (`server/src/fs-store.ts:80`, one directory per book, `books.ts:291-301`), and decorators/overlays that already prove the pattern: `BatchedBookStore` (`engine/src/editorial/versions/batched-book-store.ts:13`), the sandbox `promote.ts:124`, `script/editorial.ts:281`, `server/research.ts:245,488`. **A prefix decorator is the same kind of object.** Every one of the 355 engine call sites is path-relative to the store.
2. **Uid-based references**: `book:<uid>`, `saga:<uid>`, `saga:<uid>/kind:slug` (`engine/src/refs/refs.ts:155-195`, `UID_PREFIXES`: `bk`, `sg`, …). Nothing in canon names a file location.
3. **The reader is already parametrised**: `NARRARIUM_BOOK_ROOT` (`astro-reader` reads `defaultBookRoot`; `create-narrarium-book` writes `reader/.env`, `reader/scripts/book-config.mjs`; `site/src/readerUpdate/folderPlan.ts:12-20` lists the four author-owned reader files).
4. **Core tools take a `rootPath`** per call (`core/src/repo.ts`, 185 mentions; `mcp-server` 80 tools): passing the **book folder** as `rootPath` works unchanged. Only repository-level things (`.github`, `.opencode`, `reader/`, the manifest) are outside it.
5. **The sync engine is path-agnostic** (`engine/src/sync/files.ts` plans over manifests of `path → hash`): a rooted store is transparent to it.

### 2.3 Where there is **no** abstraction (the bad news: this is the real cost)

The site does **not** reach a book through `BookStore` only. Its repository layer is addressed by `(token, owner, repo, branch, path)`:

- `github/githubClient.ts` (2152 lines): `loadFileContent` (52 non-test callers), `readFileWithSha` (65), `updateFile` (17), `createFile` (13), `deleteFile` (8), `mutateTextFilesAtomically` (6) all resolve `localRepoId(owner, repo, branch)` (`:149-155`) then `getLocalFile(id, path)` (`:608-616`, `:743-760`). The book identity there is the **repository**, never the book.
- `githubClient.loadBookStructure` (`:321-596`) parses `allPaths` with root-anchored regexes (`/^chapters\/[^/]+\/chapter\.md$/`, `book.md`, canon prefixes); `renameParagraphWithCompanions` (`:1017-1267`), `reorderParagraphsInChapter` (`:1268-1551`) and `reorderChaptersInBook` (`:1552-1775`) hard-code about 25 root-relative prefixes (`chapters/`, `assets/chapters/`, `audit/chapters/`, `resumes/chapters/`, `evaluations/readers/…`, `operations/rewrite-from-reader-feedback/…`). Another 33 `startsWith("chapters/"|…)` sites live elsewhere in the site.
- The local working copy is keyed by `(owner, repo, branch)` and `LocalRepositoryMeta.bookId` (`repository/localRepository.ts:88-128`), checked in `browserStore.ts:15-19` (`meta.bookId !== book.id` ⇒ `LocalWorkingCopyMissingError`) and `sagaPorts.ts:57`. 739 uses of `.owner` in 178 files, 454 of `book.repo`, 38 `getLocalRepository(` callers, 387 `.bookId` hits (most unrelated).
- Nine site files read the working copy directly (`getLocalFile`/`listLocalFiles`): `readerUpdate/inspect.ts`, `autopilot/browserStore.ts`, `narrarium/scriptLedger.ts`, `frozen/chapterFolder.ts`, `e2eBridge.ts`, `assistant/applyDelivery.ts`, `github/githubClient.ts`, `repository/safeRepositoryMutation.ts`, `repository/localRepository.ts`.
- **A push needs the remote head to be the one the working copy was last at** (`repository/repositoryService.ts:1224-1227`: `remoteHeadSha !== expectedRemoteHeadSha ⇒ RemoteHeadMismatchError`; the tree is built on `base_tree` of that head, `:1280`). Consequence: **one working copy per repository, never one sparse working copy per book** — two books of one repository pushing from two views would invalidate each other on every push. (This rejects the otherwise attractive «clone only `books/book_001` into its own IndexedDB repository and re-prefix at push».)
- The personal server has one directory and one git repository **per book id** and passes only store-relative paths to git (`server/books.ts:299-301`: `afterWrite: git.commit(paths, message)`; `:274,787` assume `.git` at `store.root`).
- `BookEntry` (`site/src/types/settings.ts:438-505`) is the library entry **and** the repository address (`owner`, `repo`, token fields, `activeBranch`, `storageMode`, `localRepositoryId`). Routes are `/app/books/:bookId/…` (`router.tsx:74-77` and ~90 more). `bookId` is a UUID of the entry, not of the repository.

Net assessment: the **engine, the autopilot, the editorial layer and the server's MCP** are cheap (decorate one interface). The **site's repository layer and its ~190 `(owner, repo, path)` call sites** and the **server's git layer** are the expensive part. Do not underestimate it.

---

## 3. Existing data and migration machinery

- `docs/migrations.md:5`: decision D10 — **explicit, idempotent, one commit, refuses a file it cannot read whole, reports item by item**; «nothing is removed without its text written elsewhere in the same commit»; an old format never converts in silence. Precedents of plan-then-apply moves: `legacyDraftMoves` (`engine/src/book/legacy-drafts.ts`), `migrateLegacyThreadsFile`, `planTeamMigration`, `migrateProseCandidates`, and the site's «**Move them**» card on the Chapters tab. The layout migration is the same species, at repository scale.
- The version gates that exist: `MIN_SERVER_VERSION = "0.2.0"` (`engine/src/server/protocol.ts:26`) and `serverUpdateRequired` (the site tells the author once and refuses to start runs on an older server); `ServerInfo.features` flags (`protocol.ts:325`, `SERVER_FEATURE_GITHUB`). There is **no app-version floor** in the account settings: grep for `minAppVersion|requiredAppVersion` finds nothing.
- Other repository-level machinery: `migrateLegacyLocalRepository` (`repositoryService.ts:647`), `reusableLocalBlobs` (`:367`, reuses local blobs by sha), `verifyAndRepairLocalRepository`, `forceRecloneLocalWorkingCopy` (`:1705`), `removeLocalWorkingCopy` with a mandatory `backupReceiptId` (`:1601`), recovery snapshots (`repository/recoveryRun.ts`), `createPullRequest` (`githubClient.ts:2056`) for protected branches, `reader/` update plan (`readerUpdate/folderPlan.ts`).
- **Drive/OneDrive do not store books.** They are account-data replicas and export destinations (`docs/guide-4-github-drive.en.md:19-49`, `account/sync/driveBackend.ts`, `drive/migration.ts` migrates settings/costs/clipboard/chats). `BookStorageMode = "local-only" | "github"` (`types/settings.ts:312`). So «Drive stored books» is **not a case**; the cases are: GitHub books, local-only books (IndexedDB), the personal server's checkout of either, and the account settings entries (`settings.books`) that are replicated to Drive/OneDrive/`narrarium.settings`.

---

## A. The unified layout

### A.1 Decisions

| Question | Decision | Why |
|---|---|---|
| Name of the repository-level unit | **Project** (`project.md`, `type: project`) | «project» is already how the code talks (`SagaProject`, «a project stored like a book», `sagaActions.ts:110`, `sagaPorts.ts:11`); **Library** is taken (the account's list `settings.books` is «the library»); «workspace» means a working copy. |
| Manifest file | **`project.md`**, Markdown + YAML frontmatter, body = free description | Same family and format as `book.md`, `saga.md`, `plot.md`; read softly by the same helpers (`parseMarkdown`, `renderMarkdown`); GitHub renders it; the author can read it («how many books there are»). Not `narrarium.md` (brand, not a thing) nor `library.yml` (a different format than every manifest we have). |
| Layout marker | `schema_version: 2` in `project.md`. A repository **without** `project.md` is **schema 1** (book or saga at the root). | One integer, no second flag. Detection is `detectLayout(paths)` (§A.4). |
| Book folder | `books/book_001/`, `books/book_002/`… | The author's wording; stable and never renamed (title lives in the manifest, order in the saga's `reading_order`, so reordering or renaming never moves a file — the same rule as chapters, «avoid renumbering or renaming … unless asked», `AGENTS.md`). `books/` keeps the root free for `sagas/`, `reader/`, `.github/`. Allocation: `max(existing folder numbers in manifest ∪ directory names ∪ removed) + 1`, zero-padded to 3 (4 beyond 999), **never reused**. |
| Saga folder | `sagas/saga_001/` | Same rule. |
| Saga shared canon | **inside the saga folder**, same shape as today's saga repository: `sagas/saga_001/saga.md`, `book.md` (`kind: saga`), `bible/`, `characters/`, `locations/`, `factions/`, `items/`, `secrets/`, `timelines/events/`, `researchers/` | A saga folder is byte-for-byte what a saga repository is today: `loadSagaScopeFiles` and `resolveSagaScope` work unchanged over a rooted view (§C). The saga folder keeps its `book.md` so every page that reads «a project's title and language» (`sagaModel.ts:23-26`) keeps working. |
| Membership truth | `saga.md` `books[]` (orders, status, role, chronology) **and** the book's `book.md` `saga:` back-link, both written **in one commit**. `project.md` lists every book/saga as an **index only** (uid, folder, title cache) | Keeps the whole engine saga module (`manifest.ts`, `book-link.ts`, `scope.ts`, `access.ts`, `promises.ts`, `context.ts`) as it is; `half-done` becomes impossible inside one repository. The title in `project.md` is a cache refreshed by every write; `book.md` is the truth; the checker reports a mismatch. `BookEntry.sagaId` becomes derived, not stored. |
| Repository-level (stays at the root) | `project.md`, `README.md`, `.github/`, `.opencode/`, `.claude/`, `.vscode/`, `reader/`, `package.json`, `package-lock.json`, `opencode.jsonc`, `manuscript.yaml`, `.gitignore`, `.gitattributes`, tooling in `scripts/` (anything under `scripts/` that is not Markdown), and **anything the migration does not recognise** (reported, never moved) | These are tools for the whole repository; `.github/workflows` **must** be at the root for GitHub Actions. |
| Per book (moves under the book folder) | everything else known: the root files `book.md context.md ideas.md notes.md promoted.md plot.md story-design.md director.md brainstormer.md evaluation-guidelines.md`; the folders `guidelines ghostwriters characters items locations factions timelines secrets chapters scripts(*.md) audit drafts conversations resumes state evaluations operations research annotations outline bible provocateurs guardians researchers wildcards auditors autopilot editorial memory history assets personas deepresearches directors brainstormers evaluation-styles notes` | Source: `core/src/constants.ts` (`BOOK_DIRECTORIES`, `CONTENT_GLOB`), `engine/src/book/paths.ts`, `docs/repository-spec.md`. The authoritative list lives **once** in `engine/src/layout/classify.ts` (`BOOK_LEVEL_ENTRIES`), exported. |
| Profiles above the book (ghostwriters, director, guidelines at saga/project level) | **Not now.** They stay per book. The saga folder may already hold `researchers/` (it does today). | §B: leave room, build nothing. |

### A.2 Layouts (the contract)

A single book, a saga with two volumes, and two sagas plus a standalone book have **the same shape**:

```text
project.md                      the manifest (how many books, where)
README.md
.github/  .opencode/  .claude/  .vscode/        repository tooling
reader/                         the reader (its .env points to a book folder)
package.json  opencode.jsonc  manuscript.yaml
scripts/build_manuscript.py …   tooling only (non-.md)
books/
  book_001/                     book.md, chapters/, characters/, …, autopilot/, editorial/, memory/, outline/, …
  book_002/
sagas/
  saga_001/                     saga.md, book.md (kind: saga), bible/, characters/, locations/, …  (shared canon)
canon/                          RESERVED (project-level shared canon, «universe»): not created, not read, today
```

A single book is `project.md` (one `books` entry, no `sagas`) + `books/book_001/`.

### A.3 `project.md`

```yaml
---
type: project
id: project:pj-4k2m9q7x1a0b
uid: pj-4k2m9q7x1a0b
schema_version: 2
title: La storia dei nomi
language: it
books:
  - { uid: bk-1a2b3c4d5e6f, folder: book_001, title: Alessandro, added_at: 2026-12-14T10:00:00.000Z }
  - { uid: bk-7g8h9i0j1k2l, folder: book_002, title: Marta, added_at: 2026-12-20T10:00:00.000Z }
sagas:
  - { uid: sg-4k2m9q7x1a0b, folder: saga_001, title: La storia dei nomi, added_at: 2026-12-14T10:00:00.000Z }
removed:                       # folders are never reused and never deleted by the app
  - { kind: book, uid: bk-…, folder: book_003, title: …, removed_at: …, reason: … }
imported:                      # provenance of a book brought in from another repository (§D.6)
  - { uid: bk-…, from: owner/repo, sha: 3f2a…, at: …, how: snapshot }
---

Free description of the project (what the author wants to remember; not read by the engine).
```

Engine module `packages/engine/src/project/` (new, additive, soft-read like `saga/manifest.ts`: unknown keys kept and written back, an unreadable file is reported in English and never rewritten, ≤ 200 books, ≤ 100 sagas, ≤ 500 removed):

```ts
export const PROJECT_FILE = "project.md";
export const PROJECT_SCHEMA_VERSION = 2;
export interface ProjectItem { uid: string; folder: string; title: string; added_at?: string }
export interface ProjectManifest {
  id: `project:${string}`; uid: string; schemaVersion: 2; title: string; language: string;
  books: ProjectItem[]; sagas: ProjectItem[]; removed: ProjectRemoved[]; imported: ProjectImport[]; description: string;
}
export function newProjectManifest(input: { title: string; language: string; description?: string }): ProjectManifest;
export function readProjectManifest(raw: string | null): { manifest: ProjectManifest | null; problems: string[] };
export function serializeProjectManifest(m: ProjectManifest): string;
export function addBookToProject(m: ProjectManifest, input: { title: string; uid?: string }, now: Date): { manifest: ProjectManifest; item: ProjectItem; problems: string[] };
export function addSagaToProject(m: ProjectManifest, input: { title: string; uid?: string }, now: Date): { manifest: ProjectManifest; item: ProjectItem; problems: string[] };
export function removeFromProject(m: ProjectManifest, uid: string, now: Date, reason?: string): ProjectManifestResult;
export function allocateFolder(m: ProjectManifest, kind: "book" | "saga", existingDirectories: readonly string[]): string;
export function projectProblems(m: ProjectManifest, tree: ReadonlySet<string>, titles: ReadonlyMap<string, string>): ProjectProblem[]; // folder missing, uid mismatch, title cache stale, saga lists a book the project does not
```

`UID_PREFIXES` gains `project: "pj"` and `UID_PATTERN` the `pj` alternative (`engine/src/refs/refs.ts:155-176`). A book's uid lives in its `book.md` (already the rule for sagas, `book-link.ts`); the migration gives every migrated book a uid (§D.3, commit 2).

### A.4 Layout detection and the root of an entity

```ts
export type RepositoryLayout =
  | { schema: 1; kind: "book" | "saga" | "empty" | "unknown" }           // no project.md; book.md at the root says which
  | { schema: 2; manifest: ProjectManifest; problems: string[] };       // project.md present
export function detectLayout(read: (path: string) => string | null, paths: ReadonlySet<string>): RepositoryLayout;

/** Where an entity lives, as a prefix of the repository; "" for a schema-1 book or saga. */
export interface EntityRoot { kind: "book" | "saga"; uid?: string; root: string }   // "books/book_001" | "sagas/saga_001" | ""
export function entityRoots(layout: RepositoryLayout): EntityRoot[];                  // schema 1 → [{ kind, root: "" }]
```

**A schema-1 repository is the degenerate project: one entity, root `""`.** This is what makes staging safe and cheap (§F): the same code path serves both layouts, and nothing ever has to «convert in silence».

### A.5 How a book refers to saga canon (unchanged)

`extends: saga:<uid>/<kind>:<slug>`, `exception_of`, `overrides`, `duplicate_entity`, spoilers by reading order, `sagaContextBlock`: **all as in `docs/sagas.md:83-137`**. The only change is the plumbing: `resolveSagaScope` is fed by `loadSagaScopeFiles(rootedStore(store, saga.root))` and `loadSagaScopeFiles(rootedStore(store, book.root))` of the **same** `BookStore`. `provenance` (`saga:<uid>` / `book:<uid>` + path) is unchanged. A saga volume that lives in **another repository** (the old model) remains resolvable (the library maps `book:<uid>` to any repository); see §D.6 and §G.

---

## B. Levels above the book

### B.1 Vocabulary and hierarchy

| Level | On disk | What it owns | Built now? |
|---|---|---|---|
| **Book** | `books/book_NNN/` | the manuscript, its canon, its Synopsis, its editorial/autopilot/memory state, its profiles | yes (exists) |
| **Saga** (series) | `sagas/saga_NNN/` | `saga.md` (volumes, three orders, status, role), shared canon, decisions, Constitution (`bible/vision.md`), saga researchers | yes (exists, moves into the project) |
| **Project** | the repository root | `project.md` (index), tooling, `reader/`, the CI workflows, README; (future) `canon/` = canon shared by several sagas, i.e. a «universe» | the manifest and the book/saga folders now; **`canon/` reserved only** |
| Library | the account's `settings.books` | the list of entries across repositories | exists (it is **not** a level of a repository) |

**«Beyond the saga, what is there?»** The author's word for it is *universe*: several sagas in one fictional world sharing characters and places. We do **not** add it as a fourth level. It is a **project that holds several sagas**, and its shared canon is a third *scope root* with the same shape as a saga folder (`canon/`: `characters/`, `locations/`, `bible/`…). Reasons: (1) no YAGNI level to maintain in the UI, routes, scopes and docs; (2) `resolveSagaScope` today resolves two scopes (saga, book); generalising to an ordered chain `[project, saga, book]` is a contained engine change that can be made when a real second-saga case appears; (3) the on-disk reservation costs nothing and prevents a collision. Rule now: `canon/` at a project root is **reserved**; the layout checker lists it as «reserved, not read» if present.

### B.2 Routing, ids and the Copilot scopes

- **Ids.** `BookEntry.id` (the library entry, a UUID) **stays the address of a book or a saga in every route**: `/app/books/:bookId/…` and `/app/books/:sagaEntryId/saga` do not change (`router.tsx:74-77`). Deep links, history, the personal server's `bookId` (`StoredBook.bookId`) and the autopilot's `bookId` keep working. A new book in a project gets its own entry (own id), exactly like a book today.
- **One working copy per repository.** Several entries (books and sagas of one project) share one working copy. The key is `BookEntry.projectId` (new, optional): the `id` of the entry that **owns** the working copy; **absent ⇒ equal to `id`**. So every existing entry is already correct and `meta.bookId` keeps meaning «the owning entry id» (`browserStore.ts:15`, `sagaPorts.ts:57` compare with `book.projectId ?? book.id`).
- `BookEntry` gains `root?: string` (default `""`: schema 1) and `bookUid?: string` (the uid in `book.md`; used to **re-resolve `root` from `project.md`** on a device where the entry is stale: the manifest is the truth, the entry's `root` a cache, exactly like `sagaId` today). `kind` stays `"book" | "saga"`.
- **The library** («My Books») groups entries that share `projectId` under one project card **only when the project has more than one book or a saga**; a single-book project is shown as the book, as today («when I speak only of the book»). **The library is a cache of the manifest**: `reconcileLibrary(projectManifest, entries)` lists books/sagas the manifest has and the library does not («2 books in this project are not in your library — Add them»), so a manifest write and a settings write that do not both land never lose a book.
- **Routes to add** (stage 2, not before): `/app/projects/:projectId` — the project page (books, sagas, «Create a book here», «Create a saga here»); `projectId` is the owning entry id. Nothing else is renamed.
- **Copilot scopes** (`assistant/scopes/defs/app.ts:7-31`, `overview.ts:23-34`; route kinds `books`, `add-book`, `app`, `book-saga`): add the route kind `project`; add a scope `project` (read/explain/propose); the scope `saga` and the scopes `books`/`add-book` get the new tools of §E. `app-home` keeps its meaning (`app`).

### B.3 What to build now, and what to leave room for

Now: Project (manifest), Saga inside it, Book inside it, the rooted store, library grouping, project page, migration, Copilot tools. Room only: `canon/`, a `scope chain` in the engine, per-saga/per-project ghostwriter/director/guideline inheritance, a multi-book reader (one site with a shelf). Do **not** build: universes, nested sagas, cross-project references, books in two sagas.

---

## C. Engine/core/site abstraction

### C.1 The mechanism: a root resolved once

```ts
// packages/engine/src/layout/rooted-store.ts
/** The same store seen from a folder: paths are relative to `root` ("" = identity). */
export function rootedStore(store: BookStore, root: string): BookStore;
```

Semantics (conformance suite in `engine/src/testing/`, run against the memory store, the `FileBookStore` and the browser store):

- `list()` returns only entries under `root + "/"` (non-text and `.git` as the inner store does), with the prefix stripped; `read(p)`, `readMany(ps)`, `commit(changes)` map `p → root/p`; the returned `BookFileContent.path`, `BookFileEntry.path` are relative; `expectedHash` is passed through; a path that is not a safe relative path (`isSafeBookPath`, `../`, absolute, `.git`) is refused **before** mapping, so a rooted store cannot reach a sibling folder or the project-level files; `commit` stays atomic across files because it is **one** inner commit; `readMany` is exposed iff the inner has it; a `root` that is not `""` or a safe relative path throws at construction.
- `root = ""` returns the store itself (zero overhead; schema 1).
- **Project-level reads and cross-entity writes use the unrooted store** (`ProjectStore` = `BookStore` at root `""`, a type alias for readability): reading `project.md`, listing the folders, and **one commit that touches several roots** (a new book + `project.md` + `saga.md` of its saga): `projectCommit(store, changes: Array<{ root: string; change: BookFileChange }>, message)` just prefixes and calls `store.commit` once.
- Not rooted: `loadSagaScopeFiles` is called twice (saga root, book root); `sagaContextProvider` takes both.

What this buys: **no change** to the 355 engine call sites, to `loadBookSnapshot`, `AutopilotSession`, the editorial runs/candidates/consolidation, `editorial/squads/*.yml`, `autopilot/checkpoints/`, `state/script-ledger.md`, `memory/book.md`, `outline/`, the resumes/plot refresh, the `sync/files.ts` planner, `book_memory`, frozen chapters, the director and the readers. They receive a rooted `BookStore` and everything they already do is relative.

Duplicated constants: `core/src/constants.ts` and `engine/src/book/paths.ts` each define `BOOK_FILE`, `OUTLINE_*`, etc. The rooted approach touches neither; do **not** «clean them up» in this work.

### C.2 What the rooted store does **not** fix, area by area

| # | Area | What is still wrong and what to do | Size | Risk |
|---|---|---|---|---|
| 1 | **Engine `layout/` + `project/`** (new) | `PROJECT_FILE`, manifest (A.3), `detectLayout`, `entityRoots`, `rootedStore`, `projectCommit`, classification (`BOOK_LEVEL_ENTRIES`, `PROJECT_LEVEL_ENTRIES`, the `scripts/` split), `planLayoutMigration`, `verifyLayoutMigration` (§D), `UID_PREFIXES.project`. Additive; **engine 0.2.4** (not 0.3.0: a 0.3.0 breaks the server's `^0.2.0` range and would force a server release). | M | low (additive) |
| 2 | **Site data layer** (`github/githubClient.ts`, `repository/*`, `autopilot/browserStore.ts`, `types/settings.ts`, `store/booksStore.ts`) | Introduce `BookLocator = { owner, repo, root }` (`BookEntry` satisfies it structurally). New facade `readBookFile(locator, branch, path)`, `writeBookFiles(locator, …)`, `bookTree(locator, …)` that map to the repo-relative functions; the positional functions are renamed `…InRepo` and take a **branded `RepoPath`**; `tsc` then lists every one of the ~190 call sites that passed a book-relative literal, and a codemod wraps them (`inBook(book, "chapters/…")`). `loadBookStructure` and the local structure builder take the locator: filter `allPaths` by `root/` and strip. `reorderChaptersInBook`/`renameParagraphWithCompanions` get the prefix once at their entry (their ~25 inner prefixes stay book-relative, mapped at the commit boundary). `createBrowserBookStore(book, branch)` returns `rootedStore(repoStore, book.root ?? "")`. `LocalRepositoryMeta.bookId` compared with `book.projectId ?? book.id`. A bulk `rekeyLocalFiles(repoId, mapping)` (one IndexedDB transaction, preserving `baseSha`/status) for the local-only migration and the post-migration fast path. Push/pull/sync/conflict code is **not** changed (it is repository-wide and path-agnostic). | **L** (the largest item) | **high**: 120 files, hot paths; the compiler-driven brand is the mitigation |
| 3 | **Site: direct IndexedDB readers** | The 9 files of §2.3: `applyDelivery.ts` (the Copilot's proposals are book-relative: map at apply), `scriptLedger.ts`, `frozen/chapterFolder.ts`, `safeRepositoryMutation.ts`, `e2eBridge.ts` take the locator; `readerUpdate/inspect.ts` stays repo-level (`reader/`). | included in 2 | med |
| 4 | **Site: library, routes, add-book** | `projectActions.ts` (new, outside any component): `createProject`, `addBookToProject`, `addSagaToProject`, `reconcileLibrary` (§E); `AddBookPage` becomes a thin form over them; project card/grouping; `/app/projects/:id`. | M | med |
| 5 | **Site: saga model** | `openSagaProject`/`sagaView` resolve the saga entry's store by `root` (same working copy as its volumes: the «working copy not on this device» limit disappears inside a project); `addExistingBookToSaga`/`removeVolumeFromSaga` get a **same-repository** variant that is **one `store.commit`** (saga.md + book.md + project.md) instead of three writes; `BookEntry.sagaId` derived; the cross-repository code path is kept **as is** until §D.6 is done. | M | med |
| 6 | **Server** | `data.bookDirectory(bookId)` becomes a project checkout directory shared by every book of a project (`BookRegistry` keyed by `projectId`); `FileBookStore(checkout + "/" + root)` per book runtime; `GitRepository` gets a `pathPrefix` so `afterWrite(paths)` commits `root/path` (`books.ts:299-301`); **one git mutex per checkout** (several books commit/pull into one working tree); `existsSync(store.root/.git)` (`books.ts:274,787`) → checkout root; `MIN_SERVER_VERSION` / a new `SERVER_FEATURE_LAYOUT_2` (`engine/server/protocol.ts:26,325`); publish **server 0.3.0** by tag. | **L** | **high** (concurrent git in one tree) |
| 7 | **MCP (legacy filesystem server)** | add `bookFolder` to the `rootPath` tools through **one** registration wrapper (`withBook(rootPath, bookFolder?)` resolving `project.md`), not 80 hand edits; `init_book` → `init_project`. | M | low |
| 8 | **Core** | `initializeBookRepo(rootPath)` writes the book scaffold **and** the repository tooling (`.github`, `.opencode`, `.claude`, `.vscode`: `repo.ts:12336-12359`) into one `rootPath`: split into `initializeProjectRepo(root, …)` (tooling + `project.md` + reader) and `initializeBookFolder(root, …)` (book scaffold); `resolveBookRoot(repoRoot, { book?: uid|folder })`; `validateBook/doctorBook` unchanged (they take the book folder). **core** bump; the reader pins it, so regenerate the template snapshot (`AGENTS.md`: `npm run template:generate -w narrarium-site`). | M | med |
| 9 | **Scaffolder** `create-narrarium-book` | `--layout 2` default for new books; `--upgrade` rewrites reader config (`NARRARIUM_BOOK_ROOT`, workflow paths) for a project (`index.ts:492-600`). | S–M | low |
| 10 | **Reader** `astro-reader` | already `NARRARIUM_BOOK_ROOT`; default for a project is `../books/book_001` (the reader sits in `reader/`, one level below the repository root); workflow `working-directory`/paths; no multi-book shelf now. `readerUpdate/folderPlan.ts` (author-owned files `.env`, `book-config.*`, `deploy-pages.yml`) gets a «layout 2» patch. | M | med |
| 11 | **Tooling in the template** | `scripts/run-manuscript.mjs`, `build_manuscript.py`, `sync-script-ledger.mjs`, `.opencode/commands/resume-book.md`, `conversations/config.json`: accept `--book`/read `project.md`. | S | low |
| 12 | **e2e and fixtures** | `seed(...)` (`e2e/helpers/autopilot.ts:291`) gets a `layout: 1 | 2` option; the suites that touch repository paths run in both (a matrix on the ~15 specs that read/write files; not all 79). Engine conformance tests run through a `layoutMatrix` helper in `engine/src/testing/`. | M | med |
| 13 | **Docs** | `docs/repository-spec.md`, `docs/sagas.md`, `docs/migrations.md`, guides (EN/IT), `README`, `example-book` (convert to layout 2), `AGENTS.md` rules (paths in prose), `docs/book-memory-spec.md` paths. | S–M | low |

---

## D. Migration of existing repositories (required, safe, explicit)

### D.1 Principles

1. **Explicit** (D10): nothing migrates because a file was opened. The author presses **Migrate** per repository, after a **dry-run** report.
2. **One ref move, history kept**: the migration is a pure *rename* of trees and blobs (blob and subtree shas are reused, nothing re-uploaded), so Git sees 100 % renames: `git log --follow`, GitHub's «History» of a file with rename following, and blame follow. (Plain `git log -- <new path>` stops at the move, as for any rename: said honestly in the report.)
3. **Idempotent**: on a schema-2 repository the plan is empty; a second run writes nothing.
4. **Reversible**: a backup tag **before**, the move is two commits on top of the old head, so rollback is `updateRef` to the tag (§D.5).
5. **Verified**: before and after, the book's snapshot must be equal modulo paths and the one `uid` line (§D.4).
6. **Never lose a byte**: unknown files stay where they are and are listed.

### D.2 The plan (pure, in the engine, used by every host)

```ts
// packages/engine/src/layout/migrate.ts
export interface LayoutPlan {
  schema: 1; target: 2;
  entity: { kind: "book" | "saga"; folder: "book_001" | "saga_001" };
  /** Top-level entries of the root tree and where they go. */
  moves: Array<{ from: string; to: string; type: "blob" | "tree" }>;
  /** Mixed folder: only `scripts/` today. Per-file decision inside the folder. */
  splits: Array<{ folder: string; toBook: string[]; stay: string[] }>;
  /** Kept at the root as they are (repository-level). */
  stay: string[];
  /** Unknown to the layout: kept at the root, listed, never moved. */
  unknown: string[];
  /** Files edited (not just moved): project.md (new), book.md (uid), reader config. */
  writes: Array<{ path: string; reason: string }>;
  warnings: LayoutWarning[];   // collisions, a book.md that cannot be read whole, a reader whose config is edited, truncated trees, protected branch…
  refusals: LayoutRefusal[];   // a plan that must not run: unreadable book.md, `project.md` already exists, a path under `books/` or `sagas/` already used, case-insensitive collision
}
export function planLayoutMigration(input: { paths: readonly string[]; read(path: string): string | null; now: Date; newUid(kind: "book" | "saga" | "project"): string }): LayoutPlan;
```

Classification rule (`classify.ts`, one table): **a top-level entry is moved iff its name is in `BOOK_LEVEL_ENTRIES`** (A.1); in `PROJECT_LEVEL_ENTRIES` it stays; the folder `scripts/` is split by file (`*.md` or any subfolder ⇒ book; a non-Markdown file directly in `scripts/` ⇒ stays); every other name is `unknown`. For a repository whose `book.md` says `kind: saga` the entity is `sagas/saga_001` and the book-level list is the saga's (it is the same list: a saga repository has the same folders). The dry-run report prints the plan as a table (what moves, what stays, what is unknown, what is edited, what blocks) and the counts (files, bytes, top-level entries, branches).

### D.3 The execution on GitHub (Git Data API; one atomic ref update)

Executor `executeLayoutMigrationOnGitHub(octokit, { owner, repo, branch, plan, confirm })`:

1. **Preconditions** (any failure ⇒ nothing written, reason shown): the branch head equals the head the dry-run saw; the working copy of **this device** is clean and fully pushed (`listDirtyLocalFiles`, `listUnpushedLocalCommits`); no autopilot/editorial run is active for the book (`autopilot/state.json`, `editorial/runs/*/run.json`; for `autopilotHost: "server"` the server is asked to `pause("now")` and must report `features ⊇ layout-2` — §D.7); the tree is not truncated; the branch is not protected (else step 4b).
2. **Backup**: `git.createRef('refs/tags/narrarium/pre-layout-2-<UTC>')` at the head (a light tag the author can see on GitHub, and a branch `narrarium/pre-layout-2` as the same sha for discoverability).
3. **Trees without moving a blob**: let `T` be the root tree (non-recursive `getTree`). For each moved top-level entry keep its `(mode, type, sha)`; for each split folder read its tree and build two. Then
   - `B = createTree({ tree: [moved entries…] })` (no `base_tree`; entries are existing shas);
   - `BOOKS = createTree({ tree: [{ path: "book_001", mode: "040000", type: "tree", sha: B }] })`;
   - `ROOT = createTree({ tree: [stay entries (same shas)…, { path: "books", mode: "040000", type: "tree", sha: BOOKS }, { path: "project.md", mode: "100644", type: "blob", sha: createBlob(project.md) }] })` — **no `base_tree`**, so every moved entry is removed by omission. Payload size = number of top-level entries (≈ 40), independent of the 37 chapters or the number of files.
4. **Commit 1 «Narrarium: move the book into books/book_001 (layout 2)»**, parent = head, tree = `ROOT`: a pure move + the new `project.md`.
   **Commit 2 «Narrarium: give the book its identity and the reader its root»**: tree = `ROOT` with `books/book_001/book.md` re-written by `linkBookToSaga/unlinkBookFromSaga` (adds `uid: bk-…`, keeps every other byte, comments and body — the trick `sagaActions.ts:221-232` already uses) and the reader's four author-owned files patched (`reader/.env`, `reader/scripts/book-config.mjs`, `reader/src/lib/book-config.ts`, `.github/workflows/deploy-reader-pages.yml` / `reader/.github/workflows/deploy-pages.yml`: `NARRARIUM_BOOK_ROOT=../books/book_001`) — only when present. Two commits so that commit 1 is a **100 % rename** and a reviewer can see exactly that.
   **4b. Protected branch or PR-only**: push the commits to `narrarium/layout-2` and open a pull request (`createPullRequest`, `githubClient.ts:2056`); the migration is then done when it is merged.
5. **`updateRef` fast-forward only** (`force: false`) to commit 2. If the head moved meanwhile it fails: nothing changed except an unreferenced commit; the dry-run is redone.
6. **Other branches** (the personal dev branch `emailToBranchName`, working branches): the report lists every branch with commits not in the migrated branch (`compareBranches`, `githubClient.ts:1896`). The default is: **migrate the default branch only and refuse to leave an active branch of this device behind**: the author chooses per branch «migrate it too» (same executor on that branch; every branch maps independently and merges between migrated branches follow the renames) or «I will discard it». A branch not migrated keeps working as schema 1 and is shown as such.
7. **After**: the site re-reads `project.md`, runs the checker (D.4) on the **new** head against the **backup** tag head, and shows the verification result; the entry is updated (D.6). The result is a card with «What changed», the backup tag name, and the rollback instruction.

### D.4 The checker (the proof that nothing was lost)

```ts
export interface LayoutVerification { ok: boolean; problems: string[]; moved: number; edited: string[]; unknown: string[]; digestBefore: string; digestAfter: string }
export async function verifyLayoutMigration(input: { before: BookStore; after: BookStore /* unrooted */; plan: LayoutPlan }): Promise<LayoutVerification>;
```

- Every path of `before` is accounted for exactly once: moved to `<root>/<path>` with the **same content hash**, or listed in `stay`/`unknown` at the same path with the same hash, or listed in `edited` (≤ `project.md`, `book.md`, the four reader files). No path in `after` is unexplained. Binary assets: compared by blob sha in the tree (no download).
- `loadBookSnapshot(before)` and `loadBookSnapshot(rootedStore(after, root))` are **deep-equal** after normalising `book.uid` (a SHA-256 `snapshotDigest` over the canonical JSON of both: chapters, paragraphs, canon, decisions, outline, plan, autopilot state). The checker runs in the site (a Settings card shows «Verified: 1,842 files moved, 6 edited, 2 left in place») and as `scripts/verify-layout.mjs <owner/repo> <before-ref> <after-ref>` for the lead.

### D.5 Rollback

`updateRef(branch, sha = backup tag, force: true)` — **only** with an explicit confirmation naming the commits that would be dropped; `rollbackLayoutMigration` refuses when the branch has commits after the migration unless the author chooses «Rollback and keep my newer work as a branch» (creates `narrarium/after-layout-2` at the current head first). The entry is set back to `root: ""`. After a rollback the local working copy is recloned by the existing safe path (`forceRecloneLocalWorkingCopy`, `removeLocalWorkingCopy` with its backup receipt). A repository the checker rejects is **not** left half-migrated: if the verification fails the site offers the rollback first.

### D.6 The app side: working copies, settings, other devices, server

- **This device's working copy**: after step 5 the local rows are at the old paths while the remote has the new ones. The pull machinery treats it as a remote change, but a generic pull of «every path deleted and re-added» is wasteful and conflicts on any edit. Spec: `pullAfterLayoutMigration` — if the remote tree equals `f(local tree)` for the plan (same blob shas under the new paths), **re-key the rows** with `rekeyLocalFiles(repoId, mapping)` and set `remoteHeadSha` (one transaction, no download, `baseSha` preserved); otherwise fall back to a normal pull/reclone (`reusableLocalBlobs` avoids re-downloading blobs, `repositoryService.ts:367`).
- **Local-only books** (IndexedDB, no remote): the same `LayoutPlan` over the local file list; the executor is `rekeyLocalFiles` + a local commit «Move into books/book_001», preceded by a **backup receipt** (the existing `backupReceiptId` machinery, `removeLocalWorkingCopy`, and a downloadable zip of the book); the checker runs over the two stores.
- **Settings** (`settings.books`, replicated to Drive/OneDrive/`narrarium.settings`): the migrated entry gets `root: "books/book_001"`, `bookUid`, and keeps its `id` (so every route, the server's `bookId`, chats and costs stay valid). Any device that still has `root: ""` for an entry whose repository now has `project.md` **self-heals**: on open it reads `project.md`, finds the book by `bookUid` (or, when the entry has none, the only book of the project) and updates `root`. This is why the **site must read both layouts before anything is migrated** (§F stage 1). Settings written by a stage-1 app are readable by older apps (unknown fields are kept), but an **older app opening a migrated repository sees no `book.md` at the root and shows «not a Narrarium book»; it must never initialise one**: the add-book «connect existing» path already tests for `book.md` (`github/repositoryPickerModel.ts`, `connect-book`); stage 1 adds the explicit refusal «this repository uses layout 2; update the app».
- **Other devices with unpushed work** on the old layout: the precondition is only checkable on this device. The card therefore asks the author to confirm «every other device is synced and has this app version» (listing the devices from the account's device list), and the pull path refuses to apply a layout-2 head over local edits at old paths (it routes them to the existing recovery flow: `recoveryRun.ts`).
- **Personal server**: a server below the feature (`SERVER_FEATURE_LAYOUT_2`, server ≥ 0.3.0) must not receive a migrated book: the **Migrate card is disabled for a book with `autopilotHost: "server"`** until the server is updated (message: «Update your personal server first», using the existing `serverUpdateRequired` UX); the server must also refuse to open a checkout whose head has `project.md` when it does not know the layout. After migration the server re-clones/pulls the book (its checkout has no local-only work by construction: it publishes after every step by default, `books.ts` `DEFAULT_PUBLISH`); in-flight runs are paused first (the executor calls `pause("now")` and waits for `idle`).
- **Drive / OneDrive**: nothing to migrate (they hold settings and exports, not books). Exports and DOCX/EPUB are generated from the structure, not from paths.

### D.7 Where it runs

| Where | What |
|---|---|
| **Engine** (`narrarium-engine`) | `planLayoutMigration`, `verifyLayoutMigration`, `rootedStore`, the manifest — the single source of truth; no I/O. |
| **Site** | the **Migrate** card (book settings «Repository layout», and the Books page for a repository), the GitHub executor, the local-only executor, the verification card, rollback; i18n EN+IT; a11y (`role="status"`, no colour-only states, keyboard). |
| **Lead's script** | `scripts/migrate-layout.mjs --repo owner/name [--dry-run] [--branch b]` (Octokit with a token, the same engine plan and the same executor) and `scripts/verify-layout.mjs`; for the author's repositories the lead drives it from here. `scripts/` is a **full-lane** path (`AGENTS.md`). |
| **Server CLI** | `narrarium-server migrate-layout <checkout>` for a checkout on the server host (rewrites the working tree with `git mv` and commits); optional, stage 4. |

A `narrarium migrate-layout` binary in `packages/core` is **not** recommended: core has no CLI (`bin` only in `astro-reader`, `create-narrarium-book`, `mcp-server`, `server`) and the plan lives in the engine.

### D.8 The author's repositories: the procedure (he and the lead, from here)

1. **Inventory** (read-only): he tells which repositories (GitHub through the site's account/token, local-only books on which device). For each: `owner/repo`, default branch, branches, number of files, size, whether it is a saga, whether a server runs it, the last commit, open runs.
2. **Dry-run on all of them** (`--dry-run`): a report per repository; resolve `unknown` files and warnings with him. Nothing is written.
3. **Make sure each repository is quiet**: autopilot paused, working copies pushed, other devices synced and updated.
4. **Migrate the smallest/least precious first** (a test or short book): backup tag, execute, verify, open in the app, run a real operation (edit a paragraph, run a short editorial pass), check the reader build. Decide go/no-go.
5. **Migrate the 37-chapter book next**, alone, in a quiet moment: same steps; he keeps the old backup tag for at least a week.
6. **The rest**, one at a time, never two in parallel.
7. **Rollback** at any point: §D.5; the backup tags stay until he deletes them.
8. After all are migrated: stage 5 cleanup (remove the «Migrate» card's default prominence; the schema-1 reader stays as a read path).

### D.9 The saga migration is a different operation (decision)

Existing sagas are **one repository per saga plus one per volume**. Two separate things:

- **A saga repository → saga folder** is just the per-entity layout migration above (`entity.kind = "saga"`, folder `saga_001`): same executor, same checker. His «La storia dei nomi» is most likely a saga with **no volumes yet** (he could not create one; the feature is recent), so this is the whole migration for it.
- **Volume repositories → into the saga's project** is an **import**, not a migration: `importBookIntoProject({ from: owner/repo@sha, into: project, as: folder })`: it copies the source tree under `books/book_00N/` (blobs copied across repositories with `getBlob`/`createBlob`, a **snapshot, no history**), adds the manifest entries and the saga link in one commit, records `imported: { from, sha, at }` in `project.md`, and **never touches or deletes the source repository** (the author archives it when he wants). Git history of the volume stays in its old repository. Recommended over a `git subtree`-style history import because (1) the GitHub API cannot create a commit whose parent lives in another repository (objects do not cross repositories outside a fork network), so history import needs a local `git` clone+merge with `--allow-unrelated-histories`, which the site cannot do; (2) the author is the only tester and his priority is «no loss», which a snapshot plus the untouched source guarantees; (3) if he later wants the history merged, the lead can do it once, by hand, with git on this machine, for the few repositories that matter (a documented optional recipe, outside the product).
- **«Linked repositories» stay supported in the engine/site** (the current cross-repository path: uid refs, `addExistingBookToSaga`) **as long as one such saga exists**; they are removed in the cleanup stage once none is left. The author said no legacy; the cost of leaving the code is zero until then, and removing it earlier risks making a real saga unreadable.

### D.10 `schema_version`, and how old apps refuse

- New repositories are written as schema 2 only (stage 2 onward). A repository migrated by the tool is schema 2. A repository the author does not migrate stays schema 1 **and fully works** (root `""`).
- A **reader of project.md at a higher `schema_version` than it knows** refuses to write (D10 «a file of a later schema is never rewritten») and says so.
- Old apps: see D.6 (explicit refusal, no initialisation); the personal server: `MIN_SERVER_VERSION` is raised only when the site starts to **write** schema 2 (stage 2), as the existing UX (`serverUpdateRequired`) handles; `SERVER_FEATURE_LAYOUT_2` gates the Migrate card.

---

## E. The Copilot and saga creation

### E.1 How the layout fixes the complaint

Creating a volume is no longer «create a repository, bring a working copy, join in three places». It is **a plain file change in the project the Copilot already works in**:

```
+ books/book_002/book.md            (title, language, uid: bk-…, saga: saga:sg-…, canon: draft, ghostwriter)
+ books/book_002/…                  (the scaffold of a book: buildInitialBookFiles, plus the preset outline files when a size was picked)
~ project.md                        books: + { uid, folder, title }
~ sagas/saga_001/saga.md            books: + { ref: book:bk-…, reading_order: n, status: planned }
```

One commit, one reviewed batch (`AssistantFileUpdate[]` with `previousContent`, conflict handling and the revision flow of `assistant/pages/proposal.ts`/`applyDelivery.ts`), applied to the working copy that is **already on the device** (the project's), published by the normal sync. Nothing is created on GitHub, no token choice, no `half-done`.

The creation logic leaves the React page. **New module `site/src/project/projectActions.ts`** (pure, UI-free, shared by the page, the Copilot and tests; the engine owns the rules, the site the storage — the existing split):

```ts
createProject(ports, { title, language, description?, saga?: { title }, books?: Array<{ title; startPreset? }>, storage: "local-only" }): Promise<{ project: ProjectEntry; entries: BookEntry[]; created: string[] }>
planBookInProject(project, { title, saga?: sagaUid | null, startPreset?, language? }): { changes: BookFileChange[]; entry: BookEntryDraft; problems: string[] }   // pure
addBookToProject(ports, project, input): Promise<ProjectOutcome>           // = commit(planBookInProject) + library entry
planSagaInProject(project, { title, description? }): { changes: BookFileChange[]; … }
reconcileLibrary(manifest, entries): { missing: ProjectItem[]; orphans: BookEntry[] }
```

`AddBookPage.handleCreateNewBook` (`:122-198`) calls `createProject` for the local case; the GitHub case first creates the repository (`createCompleteBookRepository`, unchanged) **with the project scaffold** (the template snapshot, schema 2) instead of the book scaffold. «Create a new book in this saga» (`newBookInSagaHref`) becomes an inline action on the saga page and on the project page (`addBookToProject`, no navigation to the add-book form).

### E.2 New Copilot tools and scopes

| Tool | Scope(s) | Kind | What it does |
|---|---|---|---|
| `read_project` | `project`, `saga`, `books`, `book` overview | read | The project: its books and sagas with folders, uids, statuses, and where each is on this device. Replaces `read_sagas`' volume listing (kept as an alias). |
| `propose_create_book` | `project`, `saga`, `books` | propose (reviewed batch) | One book (title, language, saga or standalone, working premise, audience, size) as the file change of §E.1. On `books`/`add-book` (no project open) it proposes a **new project** with that book. |
| `propose_create_saga` | `books`, `add-book`, `project` | propose (card, at no cost) | **Extended**: in a project ⇒ the saga folder + manifest entries as a reviewed batch; on the library ⇒ **one new project** with the saga **and optionally its planned first volume(s)** in the same card (the author's session: «saga about names, first book Alessandro»): `createProject({ saga, books })`. |
| `propose_add_volume` | `saga` | propose | Move an **existing standalone book of the same project** into the saga (saga.md + book.md back-link + project.md, one commit); for a book in another repository: «import» (§D.9) as a card. |
| `propose_saga_changes` | `saga` | propose | unchanged (`assistant/pages/saga.ts`). |

- A proposal that touches **project-level or cross-entity files** carries `scope: "project"` on the batch: its `AssistantFileUpdate.path` values are **repository** paths and the review table shows them as such («books/book_002/book.md», «project.md»); a book-page proposal keeps book-relative paths, prefixed at apply by the entry's `root` (`applyDelivery.ts`). The two cannot be mixed in one batch.
- The saga pack's `PROMPT` and header are **rewritten** (`assistant/pages/saga.ts:37-46`): remove «you cannot create one», describe the project, tell the model to call `propose_create_book`/`propose_create_saga` with the plan; keep «deep research per volume is the next step and costs, never run it unasked». `sagaConfirm.ts:44-45` texts change from «create its first volume from its page» to «The saga and its first volume «Alessandro» are created in the project «La storia dei nomi»…».
- **Scopes** (`assistant/scopes/defs/app.ts`, `overview.ts`): add the route kind `project` and the scope `project`; wire `propose_create_book` into `saga`, `project`, `books`, `add-book`. Texts `copilotScopes.app.{en,it}.ts`, `saga` i18n (`@/i18n/saga`, `sagaMessages.ts`), the how-to guides (`assistant/howTo`) and the voice texts (`docs-internal/voice-review.md`) in EN **and** IT. Sample (EN/IT):
  - card: «Create the project «The Story of Names» with a saga and its first book «Alessandro» (readers 8–13). Nothing costs credits.» / «Creo il progetto «La storia dei nomi» con una saga e il suo primo libro «Alessandro» (lettori 8–13). Non usa crediti.»
  - saga page: «Add «Marta» as the second volume? I will create the folder, its description and the line in the saga, in one change you can review.» / «Aggiungo «Marta» come secondo volume? Creo la cartella, la scheda e la riga nella saga, in un solo cambiamento da rivedere.»
- The tools stay behind the existing switch («Change This Page», `PAGE_TOOL`) and the reviewed flow; no tool creates a GitHub repository (that remains the add-book page's `Create on GitHub`).

---

## F. Work breakdown

Rules for every package (repo rules): **no local full test runs** (GitHub verifies; `tsc --noEmit` of the touched package is allowed), never weaken or delete a test, EN+IT for every user-visible text, accessibility (roles, live regions, keyboard, no colour-only state), canon discipline, the release lanes (`AGENTS.md`): every site change bumps the version with a bilingual patch note; `packages/**`, `scripts/**`, `.github/**` are **full-lane**; engine/core/server are published packages (version + tag; server only by the `narrarium-server-v<version>` tag); the template snapshot is regenerated when core/reader/scaffolder change; push to `main` small and often, fix forward.

| WP | Title | Owns (non-overlapping) | Depends | Size / Risk | Releasable | Acceptance |
|---|---|---|---|---|---|---|
| **1** | **Contract + engine layout module** | `packages/engine/src/project/**`, `src/layout/**` (manifest, `detectLayout`, `entityRoots`, `rootedStore`, `projectCommit`, classification, `planLayoutMigration`, `verifyLayoutMigration`), `refs.ts` (`pj` uid), `engine/src/index.ts` exports, `engine/src/testing/layoutMatrix.ts`; this spec | – | M / low | engine **0.2.4** (additive; the spec first said 0.3.0, see §I) | `rootedStore` conformance suite green on memory, file and browser-like stores (list/read/readMany/commit/CAS/escape refused/atomic multi-file); planner golden tests on the template tree, a saga tree, a tree with unknown files, `scripts/` split, a case-collision, an unreadable `book.md`; idempotence (plan of a migrated tree is empty); verifier detects a dropped file, a changed byte, a moved-but-different blob |
| **2** | **Test matrix** | `e2e/helpers/**` (`seed(… layout)`), `engine/src/testing/**` shared fixtures, `scripts/check-layout-paths.mjs` (a repo check: no new literal `"chapters/…"` outside the layout module's allow-list) | 1 | M / low | with 1 | the ~15 path-touching e2e specs run for layout 1 and 2; the new check is wired in `checks.yml` |
| **3** | **Site data layer** (the big one) | `site/src/github/**`, `src/repository/**`, `src/autopilot/browserStore.ts`, `src/types/settings.ts` (`root`, `projectId`, `bookUid`), `src/store/booksStore.ts`, `src/narrarium/scriptLedger.ts`, `src/frozen/**`, `src/assistant/applyDelivery.ts`, and the **codemod of every `(owner, repo, path)` call site** across the site (the only WP allowed to touch them) | 1 | **L / high** | site minor: **reads both layouts**, writes nothing new | `tsc` passes with the branded `RepoPath`; a schema-1 book behaves byte-identically (all existing tests unchanged and green); a hand-built schema-2 fixture opens, edits, reorders chapters, pushes and pulls; `loadBookStructure` over `root`; no test weakened |
| **4** | **Server** (built, see §J) | `packages/server/src/**` (project checkout, `pathPrefix` git view, per-checkout mutex, layout verification), `engine/src/server/protocol.ts` (`SERVER_FEATURE_LAYOUT_2`, `serverSupportsLayout2`, `projectId`/`root`/`bookUid` on `RegisterBookRequest` and `ServerBookSummary`; `MIN_SERVER_VERSION` untouched) | 1 | L / high | server **0.3.0** by tag; `MIN_SERVER_VERSION` bumped only in WP6's release | two books of one project run, commit and publish concurrently without losing a commit; schema-1 books unchanged; an unknown future schema refused |
| **5** | **Core, MCP, scaffolder, reader, template** | `packages/core/**`, `packages/mcp-server/**`, `packages/create-narrarium-book/**`, `packages/astro-reader/**`, `site/src/narrarium/bookTemplate.generated.json`, `site/src/readerUpdate/**` | 1 | M / med | core/reader/scaffolder bumps + snapshot regenerated | `create-narrarium-book --layout 2` writes a project, **layout 1 stays the default** until the lead switches it (one line: `args.layout ?? 1`); a project's reader builds from `../books/book_001`; MCP tools work with `bookFolder`; `validateBook`/`doctorBook` unchanged on a book folder. **As built (WP5):** core `src/project.ts` repeats the minimum of the engine's manifest (the engine depends on core, so core cannot import it); `initializeBookRepo` gains `scope: "book"` + `uid`; `initializeProjectTooling` writes the tooling once at the root; the Pages workflow gains `bookRoot`; `run-manuscript.mjs` of a project takes `--book`; the template snapshot is unchanged (layout 1 output identical); `readerUpdate/**` not touched |
| **6** | **Project actions, library, routes, add-book** | `site/src/project/**` (new), `pages/AddBookPage.tsx`, the Books/library page and `components/library/**`, `router.tsx` (`/app/projects/:id`), `components/project/**`, i18n | 3 | M / med | site minor: **new books and sagas are created as schema-2 projects** | `createProject`/`addBookToProject` unit-tested without a component; the library groups a multi-book project and hides a single-book one; `reconcileLibrary` heals a missing entry; e2e: create a project with a saga and two books offline |
| **7** | **Saga inside the project** | `site/src/saga/**`, `components/saga/**`, `pages/SagaPage.tsx`, `engine/src/saga/**` (a same-repository membership function that returns one change set) | 3, 6 | M / med | with 6 | volume add/remove/reorder = one commit; `sagaMembershipProblems` empty by construction in a project; `resolveSagaScope` over two rooted views reproduces today's provenance, conflicts and spoiler rules; the cross-repository path still green |
| **8** | **Copilot** | `site/src/assistant/**` (packs, `pages/saga.ts`, `sagaConfirm.ts`, scopes, `howTo`), `i18n/locales/copilotScopes.*`, e2e copilot specs | 6, 7 | M / med | site minor: **the author's complaint is fixed here** | EN and IT: «create the saga and the first book» creates one project with both; on a saga page «add a second volume» proposes the reviewed batch and applies it; refused when `PAGE_TOOL` is off; texts in both languages |
| **9** | **Migration tool + card + verification** | `site/src/layoutMigration/**`, `components/layout/**`, i18n, `scripts/migrate-layout.mjs`, `scripts/verify-layout.mjs`, `packages/server` CLI `migrate-layout` (optional) | 1, 3, (4 for the server gate) | L / **high** | site minor: card with **dry-run only** first, then **Migrate** enabled in a second release | against a recorded GitHub mock (e2e `gitmock`) and a real scratch repository: plan = golden; executor produces two commits, a backup tag, a fast-forward; verifier ok; idempotent re-run; head-moved abort; protected-branch PR path; rollback restores the exact sha; local-only executor re-keys and verifies; this device's working copy re-keys without download |
| **10** | **Docs** | `docs/**`, `example-book/**`, `README.md`, `AGENTS.md` | continuous | S–M / low | with each release | `repository-spec.md`, `sagas.md`, `migrations.md` (a row «Repository layout»), guides EN/IT, the Copilot/voice guides |
| **11** | **Migrate the author's repositories** (operational, no code) | – | 9 verified on a scratch repository | S / **the one that matters** | – | §D.8 done for each repository, each with a verification card, each with a backup tag |
| **12** | **Cleanup** (after 11) | removes the cross-repository saga path if no linked saga is left; `BookEntry.sagaId` field; the «Migrate» card prominence | 11 | S / low | – | no linked saga in the author's library; tests for the removed path removed **only with it** |

Order: **1 → (2, 3, 4, 5 in parallel) → 6 → 7 → 8**; **9** starts when 3 is merged (its executor needs the locator and the local re-key) and is released **after** 8 (so the first thing the author sees is the Copilot working, not a migration); **10** alongside; **11** only after 9 passes on a scratch repository.

### F.1 Stages that can be released without ever breaking his live books

| Stage | Content | What the live books see |
|---|---|---|
| **S0** | WP1 (+2): engine 0.2.4, nothing else imports it | nothing |
| **S1** | WP3 (+4 server): the site and the server **read** schema 2 (`root`, `projectId`); every existing entry has `root: ""` | nothing changes; the rooted store is the identity |
| **S2** | WP5, WP6, WP7: **new** books/sagas are schema-2 projects; `MIN_SERVER_VERSION` bumped | old repositories untouched; the saga page and the library work in both models |
| **S3** | WP8: the Copilot creates projects, sagas and volumes | **the author's complaint #1 is solved** |
| **S4** | WP9 dry-run only, then Migrate enabled | per repository, explicit, verified, reversible |
| **S5** | WP11 (his repositories), WP12 | – |

**The site never runs on a layout it cannot read**: S1 ships before any repository can have schema 2, and a repository with `project.md` and an app that lacks S1 is refused, not repaired (D.6). Between S2 and S4 the author has both kinds of repository, and every operation (open, edit, sync, autopilot, editorial, reader, export) works on both through `root`.

### F.2 Honest size

~190 site call sites + ~25 prefix tables in `githubClient.ts` + the server's git/working-tree layer + a migration tool with a checker + a Copilot rewrite + tests in two layouts, in a codebase where a site change needs a version bump and bilingual notes and the full checks run on GitHub only. **Order of magnitude: 5–7 person-weeks sequential, ~3 calendar weeks with four parallel agents**; the highest risk is WP3 (breadth) and WP4 (concurrent git), then WP9 (data safety). The migration itself is cheap to run and the single most dangerous step is human: migrating a precious repository before the verifier has passed on a scratch one.

---

## G. Alternatives and recommendation

| | **A. Recommended: unified project layout, sagas inside, staged** | **B. Middle: `books/book_001/` in every repo, sagas still linked repos** | **C. Cheap: keep one repo per book; saga = linked repos + a callable `createVolume` action** |
|---|---|---|---|
| Effort | XL (5–7 person-weeks) | **L–XL (~80 % of A)**: the data-layer, server, migration and tests are the same work; only §E's saga merge is saved | **S–M (2–4 person-days)**: extract creation from `AddBookPage.tsx:122-198` into an action; a Copilot tool; rewrite the saga prompt |
| Risk | high but staged and reversible (WP3/4/9) | high (same layout risk) for little new capability | low |
| Complaint 1 (the Copilot cannot create the volume) | **fixed, cleanly**: a file change in one repository | **not fixed**: a volume still needs a repository | **fixed for local-only volumes**; a GitHub volume still needs the repository-name/token decision UI, so the Copilot can only hand over a prefilled form; half-done states remain |
| Complaint 2 (one repository for a saga; same shape for book and saga) | **fixed** | half: same shape, still many repositories | **not fixed** |
| Existing data | one migration per repository (tool, checker, rollback) | the same migration | none |
| What the author gets beyond the two complaints | one working copy per saga, no «volume not on this device», atomic membership, one reader/CI/README per project, room for universes | uniform paths only | nothing new |
| Debt | schema 1 stays readable by design; the linked-saga path removed in WP12 | two models forever | the three-place membership and the page-bound creation stay |

**Recommendation: A**, staged as in §F.1. **B is dominated** (it pays most of A's cost and delivers the least). **C is a legitimate 3-day patch** if he wants the Copilot able to create a *local* volume this week; it is not a step toward A except for the extraction of the creation action, which WP6 needs anyway — so if he wants an immediate improvement, do **only that extraction + the Copilot tool** first (it will be reused: `createProject` generalises it), without any layout change.

### G.1 Risks (and the answer to each)

| Risk | Mitigation |
|---|---|
| A missed call site writes at the repository root of a schema-2 project | the branded `RepoPath` (compile error), `scripts/check-layout-paths.mjs`, the layout matrix in e2e, the checker flags `unknown` files at a project root |
| Concurrent pushes from two books of one repository | one working copy per repository (§2.3); the server's per-checkout mutex (WP4) |
| Old app/PWA/server pushes old-layout files into a migrated repository | stage-1 refusal, `MIN_SERVER_VERSION`, the migration card asks for confirmation of every device; the verifier on the next pull reports foreign root files |
| Migration loses a file or alters a byte | planner is a pure move of existing shas; checker proves path bijection and equal hashes; snapshot digest; backup tag; rollback |
| Rename detection thresholds on GitHub UI | blobs are byte-identical (similarity 100 %); documented in the report; `git log --follow` works |
| Branches left behind | listed per branch; the author migrates or discards explicitly |
| The 37-chapter book is the first thing migrated | no: scratch repository first, then a small book, then the 37-chapter one (§D.8) |
| `scripts/` mixed folder | per-file split in the plan, tested |
| Reader/Pages workflows break | commit 2 patches the four author-owned reader files, only when present; the dry-run says which; the reader is built in the app's checks (`readerUpdate/inspect.ts`) before and after |
| Sagas with volumes in other repositories | import (snapshot), source untouched; linked mode kept until none remains |

---

## H. Open questions for the author

1. **Folder names.** `books/book_001/` as you said, with the title in `project.md` — or `books/001-alessandro/` (readable in GitHub, like chapters)? *Recommendation: `book_001`* (never renamed, no confusion with chapter numbers); the manifest and the app always show the title.
2. **The top-level name.** Repository = **Project** (`project.md`, «Progetto»), shown in the app only when it holds more than one book or a saga; «universe» is not built (a project that holds several sagas, with a reserved `canon/` for what they share). Is «Project» the right word for you, or would you prefer another («Library», «World»)? *Recommendation: Project.*
3. **Your existing sagas.** Which sagas do you have, and do any of them have volumes in separate repositories? *Recommendation:* convert the saga repository in place (it is the same migration as a book); import volume repositories as a **snapshot** (their history stays in the old repository, which we never touch), not with a history merge — unless you tell me a specific book's Git history matters, in which case the lead does that one by hand with git.
4. **History.** Is «history kept through renames (follow-able per file, one backup tag, two commits)» enough, or do you want the move done so that `git log -- books/book_001/chapters/…` also shows the old commits? (The second needs a rewrite of the repository's history and changes every commit hash; I recommend **against** it.) *Recommendation: renames, no history rewrite.*
5. **Order and pace.** *Recommendation:* new books and sagas become projects first, and the Copilot can create volumes (stages S2–S3), **before** any of your repositories is touched; then migrate one scratch repository, then a short book, then the 37-chapter book, one at a time, each with a verification card. Which repositories are the scratch and the short one, and are there devices with unsynced work or a personal server running any of them?
6. **What lives at saga level.** Today the saga folder holds canon, decisions, Constitution and researchers; ghostwriters, the director and guidelines stay per book. Do you want a saga-wide ghostwriter/director/guideline (inherited by every volume) in this work or later? *Recommendation: later* (the layout leaves the room; the scope chain `[project, saga, book]` is a separate engine change).

---

## I. WP1 as built — CONTRACT FROZEN by WP1

Engine 0.2.4. Code: `packages/engine/src/project/manifest.ts`, `src/layout/{rooted-store,classify,detect,migrate,verify}.ts`, `src/testing/{layoutMatrix,rootedStoreConformance}.ts`; all exported from `narrarium-engine` (the testing files from `narrarium-engine/testing`). Where the code differs from the sketches of §A.3, §A.4, §C.1, §D.2 and §D.4, **the code is the contract**:

- **Version**: 0.2.4, not 0.3.0 (additive; 0.3.0 would leave the server's `^0.2.0` range).
- **Manifest**: dates are camelCase (`addedAt`, `removedAt`) like `saga/manifest.ts`; `ProjectRemoved` is `{ kind, uid, folder, title, removedAt, reason? }`; `ProjectManifest` has `extra?` (unknown keys kept) and `schemaVersion: number`. `readProjectManifest` returns `manifest: null` whenever anything would be lost on rewrite (including a newer schema); `serializeProjectManifest` throws `ProjectManifestError` on any problem. `addBookToProject`/`addSagaToProject` take `{ title, uid?, existingDirectories? }` and return `item: null` + `problems` when refused. `projectProblems` returns `{ code, message, uid?, folder? }[]` with an optional fourth argument `sagaBooks`.
- **Layout**: `detectLayout(read, paths)` is pure; `detectStoreLayout(store)` is the async form. `RepositoryLayout` has a third case `{ schema: "unsupported", reason: "unreadable" | "newer_schema", problems }` (a `project.md` that cannot be used is never treated as schema 1). `entityRoots` lists sagas first, then books; `EntityRoot` also carries `folder` and `title`.
- **rootedStore**: `normalizeRoot`, `joinRoot`, `stripRoot`, `RootedStorePathError` (code `path_escape`), `ProjectStore`; a conflict raised through a view names the *relative* path; `projectCommit(store, [{ root, change }], message)` refuses two changes on one path and does not commit an empty list.
- **Classification**: `saga.md` is a book-level (entity) file; the table is `BOOK_LEVEL_FILES`/`BOOK_LEVEL_FOLDERS` (+ `BOOK_LEVEL_ENTRIES`), `PROJECT_LEVEL_ENTRIES`, `classifyPath`.
- **Planner** (`planLayoutMigration(input)`; input `{ paths, sizes?, read, now, newUid, options? }`, `layoutPlanInputFromStore` builds it from a store): the plan has `status: "migrate" | "up_to_date" | "refused"`, `entity {kind, folder, root, uid, title}`, `moves`, `splits`, `stay`, `unknown`, `writes` (each with its whole new `content`, `kind: create | edit`, `commit: move | identity`), `commits` (`move`, then `identity` only when it has writes), `warnings`/`refusals` as `{ code, message, path? }` with stable codes, `counts`. A refused plan has no moves, splits, writes or commits. A schema-2 tree is `up_to_date` and empty (idempotence). `layoutTargetOf(plan, path)` and `applyLayoutPlanToFiles(files, plan)` give the tree after the plan. Size policy: warning `large_file` from 25 MiB, refusal `file_too_large` over 100 MiB. LFS in `.gitattributes` is a refusal (`lfs_tracked`); a plain `.gitattributes` a warning. Reader roots are patched only when they hold the default value (`..` / `.`); any other value is a `reader_config_unrecognised` warning.
- **Verifier**: `verifyLayoutMigration({ before, after, plan })` (stores, both unrooted; binaries must be listed by the host with a blob hash) returns `{ ok, problems: {code,message,path?}[], moved, edited, stayed, unknown, digestBefore, digestAfter }`; it also compares `loadBookSnapshot` of the book before with the entity after (modulo `files`, `outline` and `book.uid`).
- **Not in WP1** (later packages): a resume of a half-done migration (commit 1 landed, commit 2 not), `importBookIntoProject`, the executors, `reconcileLibrary`.

## J. WP4 (server) as built

Code: `packages/server/src/{books,git,github-conflicts,fs-store,config,server}.ts`, test `packages/server/test/project-layout.test.mjs`, README «Projects (layout 2)». Differences from §C.2 row 6 and §F:

- **Registry.** Still keyed by the book id (the route contract). `StoredBook` gains `projectId?` (the id of the book that owns the working copy; default the book's own), `root?` and `bookUid?`, written only for a schema-2 book (the entry of a schema-1 book is byte-identical). `PUT /api/v1/books/:id` takes `projectId`, `root`, `bookUid` (additive fields of `RegisterBookRequest`, echoed in `ServerBookSummary`); the book is resolved from `project.md` by `bookUid`, else `root`, else the only book. Two books never share a place (`root_in_use`).
- **Checkout.** One `ProjectCheckout` per `projectId` (`books/<projectId>/repo`, the directory of the owner: no new data layout): working copy, `GitRepository` and one `KeyedMutex`, members = the books working in it. The checkout is dropped with its last book; removing another book keeps it (`DataDirectory.removeBook({ projectId, keepCheckout })`).
- **Store.** Deviation: the book's store is **a `FileBookStore` opened at the book's folder of the checkout** (shared mutex via the new `FileBookStoreOptions.mutex`), not `rootedStore(checkoutStore, root)`. It is the same view (everything the engine sees is relative, nothing outside the root is reachable) and keeps the symlink and real-path checks of the file store anchored at the book's folder; the unrooted project is read directly (`project.md`, through the engine's `detectLayout` and `entityRoots`). `rootedStore`/`projectCommit` are not needed by the server because it never writes across roots.
- **Git.** `GitRepository.view(prefix, token)` shares the directory and the known `HEAD`; `commit` prefixes the paths and limits the commit to the prefix, `dirtyPaths()` and `bookRevision()` (tree of the folder) are per root; `GitRunner` carries `pathPrefix` and `roots` and `github-conflicts.ts` recognises the autopilot's own files under every root (`autopilotFilesOf`, `autopilotSides`). Deviation: the conflict list and resolution are of the **repository** (repository paths), not scoped to a book: a merge cannot be scoped.
- **Mutex.** Commits, pulls, pushes, resolutions and the replacement of the checkout take the checkout's one turn; registrations and removals of books of one project take a per-project lock. Verified by a concurrency test (16 commits of two books, syncs and four pushes of the author at once; two autopilots at once) that fails without the shared mutex.
- **Layout guard.** `422 layout_unsupported` (newer/unreadable `project.md`), `404 book_not_in_project`, `409 project_required` (root asked of a schema-1 repository), `400 book_root_required`, `400 invalid_root`, `409 root_in_use`, `409 project_storage_mismatch`, `409 project_shared`, `409 project_change`. A hosted book whose repository changes (pull, sync, start-up) gets `layoutError` (`layout_changed`, `layout_unsupported`, `book_not_in_project`): shown in `error`, commits and runs refused; re-registering with `root`/`bookUid` puts it where the project keeps it (this is the server half of §D.6).
- **Flag.** `SERVER_FEATURE_LAYOUT_2 = "layout-2"` in `ServerInfo.features` always (not tied to git); `serverSupportsLayout2(info)`. The existing assertion on `features` in `github-conflicts.test.mjs` was extended with `"layout-2"`.
- **Not covered.** The server writes nothing outside a book's root (no `project.md` write, no cross-root commit route), a local-only book cannot have a root, `migrate-layout` on the server (§D.7, optional) is not built, the per-book (rather than per-repository) conflict view, one repository on two storages/branches in one checkout, and WP9's «pause the run, then re-register» sequence is only supported by the registration, not driven.

## Appendix 1: files read for this spec

`AGENTS.md`; `docs/{repository-spec,sagas,migrations,environments,guide-4-github-drive.en}.md`; `packages/engine/src/{book/store.ts,book/paths.ts,book/snapshot.ts,saga/*,refs/refs.ts,sync/files.ts,server/protocol.ts}`; `packages/core/src/{constants.ts,repo.ts (rootPath, scaffold)}`; `packages/server/src/{books.ts,fs-store.ts}`; `packages/astro-reader`, `packages/create-narrarium-book`, `packages/mcp-server` (rootPath surface); site `saga/*`, `components/saga/*`, `pages/{SagaPage,AddBookPage}.tsx`, `assistant/pages/{saga,sagaConfirm}.ts`, `assistant/scopes/defs/{app,overview}.ts`, `assistant/store.ts` (`AssistantFileUpdate`), `autopilot/browserStore.ts`, `github/githubClient.ts`, `repository/{localRepository,repositoryService}.ts`, `types/settings.ts`, `router.tsx`, `readerUpdate/folderPlan.ts`, `narrarium/{bookTemplate.generated.json,bookScaffold.ts}`, `drive/migration.ts`.

## Appendix 2: the one-screen summary of the contract

```
repository = project:   project.md (schema_version: 2) · README · .github · reader/ · tooling
                        books/book_NNN/   ← today's whole repository, unchanged inside
                        sagas/saga_NNN/   ← today's saga repository, unchanged inside
                        canon/            ← reserved
BookStore  →  rootedStore(store, entity.root)   (identity for schema 1)
BookEntry  +  root, projectId (default = id), bookUid        (library = cache of project.md)
create volume  =  one commit: books/book_NNN/** + project.md + saga.md (+ library entry)
migration      =  plan (engine, pure) → backup tag → 2 commits by tree reuse → ff updateRef → verify → re-key local copy
```

## K. WP6 + WP7 (project actions, library, routes, saga in the project) as built — end state, no legacy creation

Decision of the author (supersedes §D/§F where they differ): nothing is released, so there is **no migration feature in the product**; the app creates only schema-2 projects; the saga and the project are containers. The cross-repository saga (a saga repository plus volume repositories linked by uid) has no creation or linking any more.

- **Creation.** «New book» = a new project with one book (`planNewProject`: `project.md`, `README.md`, `books/book_001/…`, the tooling once at the root). «New saga» = a project with a saga (`sagas/saga_001/…`) and no book (no tooling: the first book added brings it). The scaffolder default is layout 2 and `--layout` is refused (core 0.1.64, create-narrarium-book 0.1.64, narrarium-astro-reader 0.1.63, mcp 0.1.61). The template snapshot is the project scaffold: `project.md`, `README.md` and `books/book_001/book.md` are not in it (they carry a uid and a date; the site writes them). **`manuscript.yaml` and `build/` are the book's** (`books/book_001/manuscript.yaml`): `initializeProjectTooling` never creates a root one, a book folder gets its own, and the project runner passes `--config books/<folder>/manuscript.yaml`.
- **Site modules** (`src/narrarium-site/src/project/`, UI-free, shared with the Copilot): `projectFiles` (tooling, README, a book's files), `projectModel` (pure planners: `planNewProject`, `planBookInProject`, `planSagaInProject`, `planPaths`), `projectActions` (`createProject`, `addBookToProject`, `addSagaToProject`, `openProject`, `healLibrary`, `entriesForPlan`), `projectLibrary` (`reconcileLibrary`), `projectCatalog` (`libraryItems`, `libraryProjects`, `entriesOfProject`, `sameProject`, hrefs), `projectPorts` (`ProjectPorts`, `browserProjectPorts`), `projectConnect` (connect a repository that is a project). `BookEntry` gains `projectTitle` (cache of `project.md`).
- **One commit.** Every write is one `projectCommit` over the roots (`project.md`, the book's folder, the saga's folder), expecting the hashes it read. The engine adds `saga/project-membership.ts` (`projectAddVolume`, `projectRemoveVolume`, `projectReorderVolumes`, `readProjectSagaState`, `resolveProjectSagaScope`): `sagaMembershipProblems` is empty by construction in a project, and the scope over two rooted views is `resolveSagaScope`'s.
- **Library and routes.** A project with several books or a saga is one card (`ProjectShelf`, lazy); a single-book project shows as the book. `/app/projects/:projectId` (the id of the entry that owns the working copy) lists its sagas and books and adds a book or a saga; it heals the library from `project.md` (a renamed folder is corrected, what is missing is listed and added on request). `/app/books/add?project=<id>[&saga=<entry id>]` adds a book to a project, `?kind=saga[&project=<id>]` a saga. Connecting an existing repository reads `project.md` and adds every book and saga.
- **Remains schema 1** (for the cleanup package): `createLocalOnlyBookRepository`, `removeVolumeFromLinkedSaga` and the legacy `SagaShelf`/`loadSagaView` reading of volumes by uid across repositories, `readOtherSagas`, the legacy branch of `addExistingBookToSaga`'s refusal (`other-repository`), `inspectRepository`'s `book.md` check, `sagaRepositoryFiles`, `BookEntry.sagaId` as a stored cache. Removed: `SagaJoin`, `bringWorkingCopy`, the cross-repository add of a volume.
