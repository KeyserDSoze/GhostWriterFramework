# Narrarium Framework

Narrarium Framework is a local-first writing stack built around three pieces:

- a strict but extensible repository convention: a repository is a *project* (`project.md`) that holds one book or several, and a saga, each book in `books/book_001/`, …
- a local MCP server that teaches OpenCode or Claude how to create, search, validate, and enrich that repository
- an Astro-based reader that turns the repository into a browsable site and EPUB pipeline

## Packages

- `packages/core`: schemas, templates, repo scaffolding, search, validation, and EPUB export helpers
- `packages/sdk-typescript`: dedicated TypeScript SDK package for remote GitHub and Azure DevOps book access
- `packages/mcp-server`: local stdio MCP server for OpenCode, Claude Desktop, and compatible clients
- `packages/create-narrarium-book`: starter CLI to scaffold a new book repository from the terminal
- `packages/astro-reader`: Astro reader with spoiler-safe public mode, full canon opt-in, EPUB export, and doctor tooling
- `packages/engine`: shared autopilot, director, simulated readers, and personal-server sync, used identically by the web app and the personal server
- `packages/server`: personal server started with `npx narrarium-server`, which runs the autopilot and the director with the browser closed and syncs with the web app

## Local MCP workflow

The intended workflow is local-first:

1. OpenCode runs with the local Narrarium MCP server enabled.
2. You ask for book tasks in natural language.
3. OpenCode calls Narrarium MCP tools to scaffold the repository, create entities, create chapters, search canon, validate metadata, and optionally fetch Wikipedia research.
4. The same repository can then be rendered as a website or exported to EPUB.

This keeps the actual writing artifacts in your filesystem instead of hiding them inside a hosted app.

## Quick start from npm

If you just want to use Narrarium, start from the published packages:

The reader toolchain requires Node.js 22.12 or newer.

```bash
npx create-narrarium-book my-book --title "My Book" --language en
cd my-book
npm run dev
npm run doctor
```

This scaffolds a project (`project.md`, the first book in `books/book_001/`, the tooling once at the root), creates `reader/` by default, installs the reader dependencies, prepares OpenCode config, and gives you a live reading site plus EPUB export while you write.
The generated root scripts include `npm run dev`, `npm run build`, `npm run export:epub`, and `npm run doctor`; `npm run sync:script-ledger` and `npm run export:manuscript` act on the first book (`-- books/book_002`, `-- --book book_002` choose another).

If you want sample content from the start:

```bash
npx create-narrarium-book my-book --title "My Book" --language en --sample
```

If you want a book repo without the reader scaffold:

```bash
npx create-narrarium-book my-book --title "My Book" --language en --no-reader
```

The starter also has an interactive mode:

```bash
npx create-narrarium-book
```

To refresh the managed Narrarium scaffolding inside an existing repo:

```bash
npx create-narrarium-book --upgrade .
```

The upgrade also migrates legacy story prose links like `[Mariamne](../../characters/mariamne-ii/)` into plain-text canon mentions so the reader can link visible names itself.

Add `--with-reader` if you also want to refresh the generated reader scaffold and root convenience files.

## Run the MCP server from npm

```bash
npx narrarium-mcp-server
```

If the package is already installed in the project or globally, the binary is:

```bash
narrarium-mcp
```

## Scaffold a standalone reader from npm

Create a standalone Astro reader app inside or beside a book repo (`--book-root` is the book folder, relative to the reader: `../books/book_001` in a project):

```bash
npx narrarium-astro-reader reader --book-root ../books/book_001 --package-name my-book-reader
cd reader
npm install
npm run dev
```

The reader includes dedicated indexes for chapters, characters, locations, factions, items, secrets, and timeline events. `npm run dev` watches the linked book repo, refreshes the EPUB, and triggers a full browser reload when canon changes.

By default the generated reader runs in a spoiler-safe public mode:

- secret pages stay out of the public atlas and nav
- direct canon pages fall back to teaser or locked views when `known_from` or `reveal_in` say the lore is not safe yet
- search, popups, and canon backlinks respect the same thresholds
- chapter and scene prose should keep canon names as plain text; the reader upgrades visible mentions into spoiler-safe popups and links automatically, including legacy internal canon links during runtime

For author-only or spoiler-friendly deployments, set one of these before building or running the reader:

```bash
NARRARIUM_READER_CANON_MODE=full
# or
NARRARIUM_READER_ALLOW_FULL_CANON=true
```

If you want EPUBCheck validation during export or build, also set one of these:

```bash
EPUBCHECK_CMD=epubcheck
# or
EPUBCHECK_JAR=/absolute/path/to/epubcheck.jar
```

## Develop this monorepo

These commands are for working on the Narrarium framework repository itself:

```bash
npm install
npm run build
```

Run the automated test suite with:

```bash
npm run test
```

For a publish-ready workspace check:

```bash
npm run release:check
```

Build the GitHub Pages documentation site locally with:

```bash
npm run docs:build
```

The production Narrarium site lives in `src/narrarium-site` and is now a Vite/React static app. It includes the public landing page, docs, MCP reference, legal pages, and the authenticated `/app` workspace. The docs are generated from repository Markdown at build time by `src/narrarium-site/scripts/generate-docs.mjs`.

To deploy it on GitHub Pages:

- enable **Settings -> Pages -> Source: GitHub Actions** in the repository
- keep `src/narrarium-site/public/CNAME` set to the custom domain, currently `narrarium.net`
- the Google and Microsoft public OAuth client IDs are built into the app; no GitHub Actions secret is required for them
- optionally override those IDs at build time with `VITE_GOOGLE_CLIENT_ID` or `VITE_MICROSOFT_CLIENT_ID` if you create a different OAuth app registration
- configure the Google OAuth app with `https://narrarium.net` as an authorized JavaScript origin
- configure the Entra ID app registration with `https://narrarium.net/` as a SPA redirect URI
- keep `SITE_BASE=/` in `.github/workflows/book-management-system.yml` for the custom domain deployment

The workflow `Deploy Narrarium Site` builds `src/narrarium-site/dist` and uploads it with the official GitHub Pages artifact action.

Every run of that workflow first chooses a **release lane** (the rules, and when each lane is allowed, are in [AGENTS.md](AGENTS.md#release-lanes)):

- **full** (the default): the site is published after the full checks (dependency policy, the packages, the site's unit and component tests in shards with one coverage gate, the E2E suite in shards, the GitHub Pages basename routing), the same `checks.yml` that `CI` runs for pull requests and for the pushes the deploy does not check;
- **quick**: a `Fast-Track: <reason>` trailer in the head commit message of a small site fix publishes after the typecheck, the related tests, the production build with its bundle budgets and a smoke subset of the E2E suite (`npm run check:quick` runs the same locally); the full checks run in the same run. The trailer is refused, and the push takes the full lane, for the engine, the server, the packages, workflows and scripts, authentication or security code and dependencies;
- **express** (manual, no tests): for texts, docs and patch notes, and for a rollback to a commit of `main`:

```bash
gh workflow run book-management-system.yml --ref main -f fast_track=true
gh workflow run book-management-system.yml --ref main -f fast_track=true -f ref=<commit of main>   # rollback
```

Bump the site version when readers must get the change: a browser that already has a version keeps its cached files, and the run says so when the version is the one already live. The build also writes `404.html` from `index.html`, so React Router paths such as `/docs/...` and `/app/books` survive direct refreshes on GitHub Pages.

Repo-only helper commands:

```bash
npm run create:book -- my-book --title "My Book" --language en --sample
npm run dev:mcp
npm run reader:init -- reader --book-root .. --package-name my-book-reader
npm run sync:script-ledger -- /path/to/book
```

`sync:script-ledger` deterministically regenerates `state/script-ledger.md` from `scripts/**/*.md`; omit the path to use the current working directory.

If you want the public HTTP version locally, for Vercel-style setup and research flows:

```bash
npm run dev:http -w narrarium-mcp-server
```

This serves:

- `http://localhost:3000/mcp`
- `http://localhost:3000/health`

## OpenCode config

An example project config lives in `opencode.jsonc` and points OpenCode to the local MCP server build output.
It also tunes the default `build` and `plan` agents for book work with higher reasoning effort, detailed summaries, and more verbose responses while keeping temperature moderate for canon consistency.
Generated projects also point `instructions` to `.github/copilot-instructions.md`, so OpenCode and Copilot share the same repository-specific writing workflow.
Every generated book also includes `context.md` for stable historical, geographic, social, and world-context notes that should stay visible while writing chapters and scenes.
Every generated book also includes `ideas.md`, `story-design.md`, `notes.md`, and `promoted.md` so unstable ideas, reviewed notes, structural design, and promoted archive items stay separate. Chapter-local variants live under `drafts/<chapter>/` and are created when draft work starts.
Every generated book selects `ghostwriters/default.md` from `book.md`. A ghostwriter profile is the single prose contract, including its frontmatter writing and punctuation fields plus its markdown body; chapters, paragraphs, drafts, and scripts can select another profile with `ghostwriter` frontmatter.
The Astro reader now exposes an author-facing `Workshop` area in full canon mode so you can inspect drafts, ideas, notes, story design, and promoted items alongside the published canon pages.
Every book folder also includes `conversations/` as a portable place to keep exported writing chats.
The generated `.opencode/plugins/conversation-export.js` plugin updates `conversations/RESUME.md`, `conversations/CONTINUATION.md`, and per-session exports automatically when OpenCode sessions go idle.
The generated `/resume-book` command and MCP tool `resume_book_context` help you restart from repo state on a fresh machine or session, including `context.md`, `plot.md`, `resumes/`, and `state/` snapshots when present. `/resume-book` also supports scoped targets such as a chapter or paragraph, for example `/resume-book chapter:002-ledger-suspicion 002-tense-exchange`.
For dialogue-heavy revision, the MCP layer also supports `review_dialogue_action_beats` for beat-by-beat proposals and `apply_dialogue_action_beats` for applying only the confirmed beat selections to a final paragraph.

## Agent rules

Project-level OpenCode and agent rules live in `AGENTS.md`.

## Main MCP tools

These are the main building blocks exposed by the local MCP server:

- `init_project`: scaffold a project (`project.md`, the tooling, the first book in `books/book_001`) in a target folder; `add_project_book` adds a book; `list_project_books` lists them. Every tool that takes a `rootPath` also takes `bookFolder` for a project
- `init_book_repo`: scaffold one book of the older layout 1 (refused inside a project)
- `setup_framework`: return the exact `npx` commands to bootstrap a new Narrarium project
- `repository_spec`: return the repo model and canon rules
- `character_wizard`: return the checklist of fields needed for a full character
- `create_character`: create a rich character file with voice, role, backstory, and function in book
- `location_wizard`, `faction_wizard`, `item_wizard`, `secret_wizard`: return the checklist for each canon type
- `timeline_event_wizard`, `chapter_wizard`, `paragraph_wizard`: return the checklist for those creation flows
- `chapter_writing_context`, `paragraph_writing_context`, `resume_book_context`: assemble the context to resume or write book prose safely
- `create_location`, `create_faction`, `create_item`, `create_secret`, `create_timeline_event`: create rich canonical files for those types
- `start_wizard`, `wizard_answer`, `wizard_status`, `wizard_finalize`, `wizard_cancel`: run a true multi-step guided creation session
- `create_entity`: create faster stubs for other canon files
- `update_chapter`, `update_paragraph`: update existing chapter and scene files without structural migration
- `update_entity`: patch frontmatter and body on existing canon files
- `create_asset_prompt`, `register_asset`, `generate_asset_image`: manage canonical art prompts and image files
- `rename_entity`, `rename_chapter`, `rename_paragraph`: rename canon safely and move matching asset folders too
- `search_book`: search the repository before inventing canon
- `query_canon`: answer natural-language canon questions using state, resumes, chapters, and fallback search, including locations, knowledge, inventory, relationships, conditions, open loops, secret holders, first appearances, and chapter-range evolution queries
- `revise_paragraph`: propose a targeted editorial pass for a final scene without writing files, and suggest `state_changes` review when continuity-sensitive beats are involved
- `revise_chapter`: propose a chapter-level editorial pass with diagnosis and scene-by-scene suggestions, again without writing files automatically
- `list_related_canon`: find files that reference an id or concept
- `sync_resume`: refresh chapter or total summaries from current files
- `sync_all_resumes`: refresh all chapter resumes plus the total summary in one pass
- `evaluate_chapter`: refresh a full chapter evaluation using all paragraph text, objective scores, editorial reading against the selected ghostwriter profiles, canon coherence checks, a weighted verdict, a dedicated explanation of why that verdict landed there, and revision next steps
- `evaluate_paragraph`: refresh one paragraph evaluation while still reading the whole chapter as context, with objective score, editorial score, canon coherence, a weighted verdict, and a dedicated explanation of why that verdict landed there
- `evaluate_book`: refresh the full-book evaluation and optionally all chapter and paragraph evaluations with objective scores, editorial checks, canon coherence checks, a weighted verdict, and a dedicated explanation of why that verdict landed there
- `wikipedia_search` and `wikipedia_page`: research factual or historical material
- `export_epub`: turn the repository into an EPUB

Final chapter and paragraph mutations through the MCP layer auto-refresh `plot.md`, the per-chapter resumes, and `resumes/total.md`. Structured story state stays manual on purpose: rewrites mark `state/status.md` as dirty, then you decide when to run `sync_story_state`. Evaluations stay manual so critique remains explicit.

For factual or historical work, Narrarium now checks existing `research/wikipedia/` snapshots first and reuses them before fetching Wikipedia again when it can. If you need a refresh, use `forceWikipediaRefresh` or limit reuse with `maxWikipediaSnapshotAgeDays`.

## Story state workflow

Narrarium now separates two continuity layers:

- `resumes/` stays human-readable and narrative-first
- `state/` stores structured continuity snapshots for agents, checks, and continuity review

The intended workflow is:

1. Write or revise chapter and paragraph prose.
2. Let Narrarium auto-refresh `plot.md` and the resume files.
3. Record chapter-specific structured deltas in `resumes/chapters/<slug>.md` under `state_changes` frontmatter.
4. Run `sync_story_state` manually when you want refreshed continuity snapshots.

That produces:

- `state/status.md`: whether story state is stale, when it was last mutated, and which files changed
- `state/current.md`: the latest consolidated continuity snapshot
- `state/chapters/*.md`: per-chapter structured snapshots after applying each chapter delta in order

Recommended `state_changes` keys in chapter resumes:

- `locations`
- `knowledge_gain` and `knowledge_loss`
- `inventory_add` and `inventory_remove`
- `relationship_updates`
- `conditions`
- `wounds`
- `open_loops_add` and `open_loops_resolved`

`doctorBook()` and `npm run doctor` now warn if `state/` is missing or stale, and writing-context tools read `state/current.md` plus `state/status.md` when available.

For continuity questions and range-based canon queries, see `docs/query-canon.md`.

For proposal-only editorial revision passes on final scene files, see `docs/revise-paragraph.md`.

For chapter-level proposal-only editorial passes, see `docs/revise-chapter.md`.

For explicit per-chapter style overrides with book-level fallback, see `docs/style-profiles.md`.

## Practical image examples

With the local MCP server and `OPENAI_API_KEY` configured, a typical image workflow looks like this.

| Use case | Subject | Asset path | Typical tool flow |
| --- | --- | --- | --- |
| Book cover | `book` | `assets/book/cover.*` | `register_asset` or `generate_asset_image` |
| Character portrait | `character:lyra-vale` | `assets/characters/lyra-vale/primary.*` | `create_asset_prompt` -> `generate_asset_image` |
| Chapter art | `chapter:001-the-arrival` | `assets/chapters/001-the-arrival/primary.*` | `create_asset_prompt` -> `generate_asset_image` |
| Scene art | `paragraph:001-the-arrival:001-at-the-gate` | `assets/chapters/001-the-arrival/paragraphs/001-at-the-gate/primary.*` | `generate_asset_image` directly or after `create_asset_prompt` |

Create a reusable character portrait prompt:

```json
{
  "tool": "create_asset_prompt",
  "arguments": {
    "rootPath": "C:/books/my-book",
    "subject": "character:lyra-vale",
    "body": "# Intent\n\nPrimary portrait for Lyra.\n\n# Prompt\n\nPortrait of Lyra Vale, guarded expression, harbor fog, muted cinematic palette, portrait composition, 2:3 ratio.\n\n# Notes\n\nKeep facial features consistent across future chapter and scene art.",
    "orientation": "portrait",
    "aspectRatio": "2:3"
  }
}
```

Generate the actual image into `assets/characters/lyra-vale/primary.png`:

```json
{
  "tool": "generate_asset_image",
  "arguments": {
    "rootPath": "C:/books/my-book",
    "subject": "character:lyra-vale",
    "provider": "openai",
    "model": "gpt-image-1"
  }
}
```

Generate a scene image directly for a paragraph:

```json
{
  "tool": "generate_asset_image",
  "arguments": {
    "rootPath": "C:/books/my-book",
    "subject": "paragraph:001-the-arrival:001-at-the-gate",
    "prompt": "Lyra arriving at Gray Harbor's gate in cold fog, suspicious guards, cinematic portrait framing, book-cover quality illustration, 2:3 ratio.",
    "provider": "openai",
    "model": "gpt-image-1"
  }
}
```

Import an image you created elsewhere into the canonical assets tree:

```json
{
  "tool": "register_asset",
  "arguments": {
    "rootPath": "C:/books/my-book",
    "subject": "book",
    "assetKind": "cover",
    "sourceFilePath": "C:/renders/my-book-cover.png",
    "body": "# Intent\n\nMain book cover.\n\n# Prompt\n\nFinal cover prompt used for the external render."
  }
}
```

Generate chapter art into `assets/chapters/001-the-arrival/primary.png`:

```json
{
  "tool": "generate_asset_image",
  "arguments": {
    "rootPath": "C:/books/my-book",
    "subject": "chapter:001-the-arrival",
    "prompt": "Lyra approaching Gray Harbor through cold fog, chapter-opening illustration, portrait orientation, dramatic negative space, consistent with the book's visual language.",
    "provider": "openai",
    "model": "gpt-image-1"
  }
}
```

The recommended place for reusable style rules and prompt templates is `guidelines/images.md`.

When you store asset metadata, prefer adding `alt_text` and `caption` in the asset markdown frontmatter so the web reader and EPUB can render accessible descriptions and captions consistently.

The Astro reader now auto-renders these canonical assets when present for:

- `book` cover on the home page
- entity detail pages such as characters, locations, factions, items, secrets, and timeline events
- chapter pages and paragraph or scene sections

In public reader mode, those canon surfaces still respect `known_from` and `reveal_in` before exposing full details.

If you later rename canon with `rename_entity`, `rename_chapter`, or `rename_paragraph`, Narrarium also moves the matching asset folders.

## Repository spec

The current repository convention (projects, books, sagas) is documented in `docs/repository-spec.md`.

## Autopilot and director

The web app and the personal server share one autopilot (`narrarium-engine`): concept, chapter plan, scenes, blind simulated readers, specialists and a **director** that decides as the author's stand-in. The director can also be asked at any time what it thinks of the book, a chapter, or a scene. See `docs/autopilot-spec.md`, `packages/engine/README.md`, and `packages/server/README.md`.

```bash
npx narrarium-server
```

The server keeps its API and its admin panel on `127.0.0.1` (ports 24242 and 24243). Narrarium pairs with it from **Settings → Personal server** with a code approved in the admin panel, checks its signed identity at every connection, and can update it to the latest verified npm release. For remote access the admin panel manages a dedicated Cloudflare connector; autostart is available on Linux (systemd) and macOS (launchd).

## Publishing

The final public package set is:

- `narrarium`
- `narrarium-sdk`
- `narrarium-mcp-server`
- `create-narrarium-book`
- `narrarium-astro-reader`
- `narrarium-engine`
- `narrarium-server`

The public package line started at `0.1.0`; current workspace versions may be newer.

Publishing notes and release order live in `docs/publishing.md`.

## GitHub Actions

Two workflows are included:

- `.github/workflows/ci.yml`: runs build, validation, and tests on pushes and pull requests
- `.github/workflows/publish-npm.yml`: auto-publishes bumped package versions on `main`, with manual dispatch and GitHub Release as fallbacks
- `.github/workflows/server.yml` and `.github/workflows/publish-server-npm.yml`: personal server tests on Linux, Windows and macOS, and its tag-triggered npm release
- `.github/workflows/deploy-vercel-mcp.yml`: deploys the public HTTP MCP endpoint to Vercel
- `.github/workflows/deploy-docs-pages.yml`: builds and publishes the documentation site to GitHub Pages

Current production domains:

- docs site: `https://narrarium.net`
- public MCP endpoint: `https://narrarium.space/mcp`
- public MCP health: `https://narrarium.space/health`

npm publishing uses npm Trusted Publishing (OIDC from GitHub Actions, no stored npm token, provenance on every version):

1. Publish the first version of a new package once by hand; npm can register a trusted publisher only on an existing package
2. On npmjs.com register `publish-npm.yml` (environment `production`) as the package's trusted publisher; `narrarium-server` uses `publish-server-npm.yml` (environment `npm-publish`) and `narrarium-server-v<version>` tags
3. Bump the package versions and merge that change to `main`

On `main`, the publish workflow compares local package versions against npm and only publishes versions that are not already online. Packages not on npm yet are skipped with a warning.
When it finds unpublished versions, it runs `npm run release:check` first, then publishes in dependency order. Details live in `docs/publishing.md`.

For the Vercel deploy workflow, add this repository secret:

- `VERCEL_TOKEN`

The workflow is already pinned to:

- `VERCEL_ORG_ID=team_Jut3umUxSp1D1Z1sqmv4iUjc`
- `VERCEL_PROJECT_ID=prj_b9bxn0P4ilMmG40DiZoZ057qA1Zj`

For local or CI image generation with `generate_asset_image`, also set:

- `OPENAI_API_KEY`

## Vercel MCP

This repository now includes a Vercel-ready public MCP endpoint:

- `api/mcp.ts`
- `api/health.ts`
- `vercel.json`

After deploying the repo to Vercel, the public endpoints are:

- `/mcp`
- `/health`

Important: the Vercel deployment is intended for setup guidance, repository spec guidance, and Wikipedia research. Actual local filesystem writing still belongs to the local stdio MCP server.
