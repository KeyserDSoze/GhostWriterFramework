/**
 * Which top-level names belong to a book (they live under `books/book_NNN/`) and which belong to the project (they stay at the repository root).
 * One table; `scripts/check-layout-paths.mjs` reads it to find literal book paths written against the repository root.
 *
 * The book-level list is the book's (and the saga's: a saga folder has the same folders, plus `saga.md`). Sources: `core/src/constants.ts`
 * (`BOOK_DIRECTORIES`), `engine/src/book/paths.ts`, `docs/repository-spec.md`.
 */
export const BOOK_LEVEL_FILES: readonly string[] = Object.freeze([
  "book.md",
  "saga.md",
  "context.md",
  "ideas.md",
  "notes.md",
  "promoted.md",
  "plot.md",
  "story-design.md",
  "director.md",
  "brainstormer.md",
  "evaluation-guidelines.md",
  // The manuscript export is the book's: it reads its settings from, and writes `build/` into, the book folder.
  "manuscript.yaml",
  "manuscript.yml",
]);

export const BOOK_LEVEL_FOLDERS: readonly string[] = Object.freeze([
  "guidelines",
  "ghostwriters",
  "characters",
  "items",
  "locations",
  "factions",
  "timelines",
  "secrets",
  "chapters",
  "scripts",
  "audit",
  "drafts",
  "conversations",
  "resumes",
  "state",
  "evaluations",
  "operations",
  "research",
  "annotations",
  "outline",
  "bible",
  "provocateurs",
  "guardians",
  "researchers",
  "wildcards",
  "auditors",
  "autopilot",
  "editorial",
  "memory",
  "history",
  "assets",
  "personas",
  "deepresearches",
  "directors",
  "brainstormers",
  "evaluation-styles",
  "notes",
  "build",
]);

/** Every top-level name that moves with the book (files and folders). */
export const BOOK_LEVEL_ENTRIES: ReadonlySet<string> = new Set([...BOOK_LEVEL_FILES, ...BOOK_LEVEL_FOLDERS]);

/** Every top-level name that stays at the project root: the manifest, the README, the repository's tooling and the reader. `scripts/` holds the tooling (not Markdown) at the root and the books' Scripting in each book. */
export const PROJECT_LEVEL_ENTRIES: ReadonlySet<string> = new Set([
  "project.md",
  "README.md",
  ".github",
  ".opencode",
  ".claude",
  ".vscode",
  "reader",
  "package.json",
  "package-lock.json",
  "opencode.jsonc",
  ".gitignore",
  ".gitattributes",
]);
