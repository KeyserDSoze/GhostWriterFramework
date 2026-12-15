# create-narrarium-book

Starter CLI for scaffolding and upgrading Narrarium book repositories.

Requires Node.js 22.12 or newer for the bundled Astro reader toolchain.

## Install

```bash
npm install -g create-narrarium-book
```

## Use

```bash
create-narrarium-book my-book --title "My Book" --language en
```

You can also use the published package directly with `npx`:

```bash
npx create-narrarium-book my-book --title "My Book" --language en
```

By default the starter:

- scaffolds a reader app in `reader/`
- installs the reader dependencies automatically
- writes root convenience scripts for `npm run dev`, `npm run build`, `npm run export:epub`, and `npm run doctor`
- prepares OpenCode config, portable conversation exports, `/resume-book`, and GitHub Pages wiring

The generated reader starts in spoiler-safe public mode by default. For an author-only or spoiler-friendly atlas, set `NARRARIUM_READER_CANON_MODE=full` in the reader environment before `dev` or `build`.

If you already know the GitHub Pages custom domain, pass `--pages-domain your-domain.com` to preconfigure the generated reader and Pages workflow.

## A project

Every new repository is a **project** (`project.md`, schema 2); there is no other layout to choose:

```bash
npx create-narrarium-book my-project --title "My Book" --language en
```

The repository gets `project.md` (the manifest), `README.md`, the first book in `books/book_001/`, the tooling once at the root (`.github/`, `.opencode/`, `.claude/`, `.vscode/`, `scripts/`, `opencode.jsonc`) and the reader in `reader/`, which reads `../books/book_001` (`NARRARIUM_BOOK_ROOT` in `reader/.env`, in `book-config` and in the Pages workflow). `npm run sync:script-ledger` and `npm run export:manuscript` work on the first book (`npm run sync:script-ledger -- books/book_002` and `npm run export:manuscript -- --book book_002` choose another); the manuscript config and its `build/` output are the book's (`books/book_001/manuscript.yaml`); `--upgrade` detects a project by its `project.md` and upgrades the tooling at the root and each book in its folder; it keeps the reader on the book it shows (any book of the project) and never moves or rewrites book content other than the legacy prose links below.

## Upgrade an existing book repo

Refresh the managed Narrarium scaffolding in an existing repo:

```bash
npx create-narrarium-book --upgrade .
```

If the repo has a generated reader and you also want to refresh it:

```bash
npx create-narrarium-book --upgrade . --with-reader
```

The upgrade command creates missing folders, refreshes managed OpenCode and skill files, updates root convenience scripts, and migrates legacy story prose links like `[Mariamne](../../characters/mariamne-ii/)` into plain-text canon mentions so the reader can resolve visible names automatically.

Upgrade also creates `ghostwriters/default.md` in each book and selects it when the current selection is missing or invalid. It never imports old writing-style content into the profile or overwrites an existing profile; it does remove the old style files (`writing-style.md`, `guidelines/style.md` and the like), which ghostwriter profiles replaced, and says so in its report.

## What it creates

In the book folder (`books/book_001/`):

- canonical book folders such as `characters/`, `locations/`, `factions/`, `chapters/`, `drafts/`, and `secrets/`
- `context.md`, `ideas.md`, `story-design.md`, `notes.md`, `promoted.md`, `plot.md`, `ghostwriters/default.md`, `conversations/`, `resumes/`, `evaluations/`, and `research/wikipedia/`
- `book.md` selects the default ghostwriter; chapter, paragraph, draft, or script frontmatter can select another profile
- optional sample content

At the project root:

- `project.md` and `README.md`
- `opencode.jsonc` plus bundled Narrarium skills for OpenCode and Claude, including `instructions` that point to `.github/copilot-instructions.md` so the same book-writing rules are reused by both tools
- the agent guides (`.github/copilot-instructions.md`, the skills, `/resume-book`), which say that the paths they name are inside a book folder and that the MCP tools take `bookFolder`
- in each book folder, `conversations/README.md` plus automatic OpenCode exports (the plugin writes them into the book's `conversations/`; `NARRARIUM_BOOK` picks the book when the project has several), `RESUME.md`, `CONTINUATION.md`, and a `/resume-book` command for restarting from repo state globally or from a target chapter/paragraph
- standalone Astro reader scaffold with spoiler-safe public mode, live reload while writing, EPUB export, doctor checks, and GitHub Pages workflow
- root-level convenience scripts that proxy to the generated reader app

## Useful flags

```bash
create-narrarium-book my-book --title "My Book" --language en --sample
create-narrarium-book my-book --title "My Book" --language en --with-reader
create-narrarium-book my-book --title "My Book" --language en --no-reader
create-narrarium-book my-book --title "My Book" --language en --no-install
create-narrarium-book my-book --title "My Book" --language en --pages-domain mybook.com
create-narrarium-book my-book --title "My Book" --language en --with-reader --reader-dir reader
create-narrarium-book --upgrade .
create-narrarium-book --upgrade . --with-reader
```

Run without arguments for the interactive prompt flow.
