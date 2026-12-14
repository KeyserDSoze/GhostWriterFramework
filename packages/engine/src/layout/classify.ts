/**
 * Which top-level entries of a schema-1 repository belong to the book (and move under `books/book_001/`) and which belong to the repository (and stay).
 * One table, used by the planner and by every host. A name in neither list is `unknown`: it stays where it is and is reported, never moved.
 *
 * The book-level list is the book's (and the saga's: a saga repository has the same folders, plus `saga.md`). Sources: `core/src/constants.ts`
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
  // The manuscript export is the book's: `scripts/build_manuscript.py` reads its settings from, and writes `build/` into, the book root.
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

/**
 * Every top-level name that stays at the root: the manifest, the README, the repository's tooling and the reader. `scripts/` is not here: it is split by file
 * (`classifyPath`).
 */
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

/** The folder that holds both the book's Scripting (`scripts/<chapter>/*.md`) and the tooling (`scripts/build_manuscript.py`). */
export const SPLIT_FOLDER = "scripts";

export type PathLevel = "book" | "project" | "unknown";

export interface PathClass {
  level: PathLevel;
  /** The top-level name of the path. */
  entry: string;
}

/** Where one file of a schema-1 repository goes: `scripts/` by file (Markdown or in a subfolder: the book; a tool directly in it: the repository), the rest by top-level name. */
export function classifyPath(path: string): PathClass {
  const segments = path.split("/");
  const entry = segments[0];
  const file = segments.length === 1;
  if (entry === SPLIT_FOLDER && !file) return { level: segments.length === 2 && !/\.md$/i.test(segments[1]) ? "project" : "book", entry };
  if (file ? BOOK_LEVEL_FILES.includes(entry) : BOOK_LEVEL_FOLDERS.includes(entry)) return { level: "book", entry };
  if (PROJECT_LEVEL_ENTRIES.has(entry)) return { level: "project", entry };
  return { level: "unknown", entry };
}
