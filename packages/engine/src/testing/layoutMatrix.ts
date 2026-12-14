import type { LayoutPlanInput } from "../layout/migrate.js";

/**
 * Shared trees of the layout tests (schema 1: the repository root is the book or the saga). Text files by path, plus the binary files a tree has (path → size),
 * which a planner sees in a git tree and a `BookStore` does not list.
 */
export interface LayoutFixture {
  name: string;
  files: Record<string, string>;
  binaries?: Record<string, number>;
}

export const FIXTURE_BOOK_UID = "bk-1a2b3c4d5e6f";
export const FIXTURE_SAGA_UID = "sg-4k2m9q7x1a0b";
export const FIXTURE_NOW = new Date("2026-12-14T10:00:00.000Z");

const BOOK_MD = `---\ntitle: Alessandro\nlanguage: it\n# the author's own comment\nauthor: Someone\nghostwriter: classic\n---\n\nThe story of a boy and his names.\n`;
const CHAPTER_MD = `---\ntitle: The first name\nuid: ch-aaaaaaaaaaaa\n---\n\nA chapter.\n`;

function bookScaffold(): Record<string, string> {
  return {
    "book.md": BOOK_MD,
    "context.md": "Context.\n",
    "plot.md": "# Plot\n",
    "chapters/001-first/chapter.md": CHAPTER_MD,
    "chapters/001-first/001-opening.md": "---\ntitle: Opening\n---\n\nHe woke.\n",
    "characters/alessandro.md": "---\nname: Alessandro\n---\n\nThe boy.\n",
    "outline/book.md": "Outline.\n",
    "outline/chapters/001.md": "---\ntitle: The first name\n---\n",
    "autopilot/state.json": "{}\n",
    "editorial/squads/main.yml": "name: main\n",
    "memory/book.md": "# Memory\n",
    "scripts/001-first/001-opening.md": "Script of the opening.\n",
  };
}

/** What a new book repository has: the book at the root, the tooling (`.github`, `reader/`, `scripts/*.py`), a binary cover. */
export function templateTree(): LayoutFixture {
  return {
    name: "template",
    files: {
      ...bookScaffold(),
      "README.md": "# Alessandro\n",
      ".gitignore": "node_modules\n",
      "package.json": '{ "name": "alessandro" }\n',
      "manuscript.yaml": "title: Alessandro\n",
      "opencode.jsonc": "{}\n",
      ".opencode/commands/resume-book.md": "Resume.\n",
      ".claude/agents/web-search.md": "Search.\n",
      ".vscode/settings.json": "{}\n",
      "scripts/build_manuscript.py": "print('x')\n",
      "scripts/run-manuscript.mjs": "console.log('x');\n",
      "scripts/requirements-manuscript.txt": "x\n",
      "reader/package.json": '{ "name": "reader" }\n',
      "reader/.env": "NARRARIUM_BOOK_ROOT=..\n# NARRARIUM_READER_CANON_MODE=full\n",
      "reader/scripts/book-config.mjs": 'export const defaultBookRoot = "..";\n',
      "reader/src/lib/book-config.ts": 'export const defaultBookRoot = "..";\n',
      "reader/.github/workflows/deploy-pages.yml": "name: nested\n",
      ".github/workflows/deploy-reader-pages.yml": "jobs:\n  build:\n    steps:\n      - name: Build reader site\n        env:\n          NARRARIUM_BOOK_ROOT: .\n          SITE_BASE: /x/\n        run: npm run build\n",
    },
    binaries: { "assets/book/cover.png": 120_000, "assets/characters/alessandro.png": 80_000, "build/manuscript.docx": 60_000 },
  };
}

/** A saga repository: `book.md` with `kind: saga`, `saga.md`, the shared canon. */
export function sagaTree(): LayoutFixture {
  return {
    name: "saga",
    files: {
      "book.md": "---\ntitle: La storia dei nomi\nlanguage: it\nkind: saga\n---\n\nA saga.\n",
      "saga.md": `---\ntype: saga\nid: saga:${FIXTURE_SAGA_UID}\nuid: ${FIXTURE_SAGA_UID}\nschema_version: 1\ntitle: La storia dei nomi\nlanguage: it\nbooks: []\n---\n\nThe saga.\n`,
      "README.md": "# La storia dei nomi\n",
      "bible/decisions.md": "# Decisions\n",
      "characters/marta.md": "---\nname: Marta\n---\n",
      "researchers/historian.md": "---\nname: Historian\n---\n",
      ".github/workflows/ci.yml": "name: ci\n",
    },
  };
}

/** A book with files the layout does not know (`LICENSE`, `notes-private/`, `canon/`) and an author's `.gitattributes`. */
export function unknownFilesTree(): LayoutFixture {
  return {
    name: "unknown-files",
    files: {
      ...bookScaffold(),
      "README.md": "# x\n",
      "LICENSE": "MIT\n",
      "notes-private/todo.txt": "secret todo\n",
      "canon/world.md": "A world.\n",
      ".gitattributes": "* text=auto\n",
    },
    binaries: { "misc/photo.jpg": 2_000_000 },
  };
}

/** Two spellings that collide on a case-insensitive file system, and a `Project.md` that would collide with the manifest. */
export function caseCollisionTree(): LayoutFixture {
  return {
    name: "case-collision",
    files: {
      ...bookScaffold(),
      "characters/Alice.md": "---\nname: Alice\n---\n",
      "characters/alice.md": "---\nname: alice\n---\n",
      "Project.md": "Notes about the project.\n",
    },
  };
}

/** A `book.md` whose YAML cannot be read. */
export function unreadableBookMdTree(): LayoutFixture {
  return {
    name: "unreadable-book-md",
    files: { ...bookScaffold(), "book.md": "---\ntitle: [unclosed\nlanguage: it\n---\n\nBody.\n" },
  };
}

/** A book that already has a uid and is tracked with Git LFS. */
export function lfsTree(): LayoutFixture {
  return {
    name: "lfs",
    files: { ...bookScaffold(), "book.md": `---\ntitle: Alessandro\nuid: ${FIXTURE_BOOK_UID}\n---\n`, ".gitattributes": "assets/** filter=lfs diff=lfs merge=lfs -text\n" },
  };
}

/** Every fixture of the matrix. */
export function layoutMatrix(): LayoutFixture[] {
  return [templateTree(), sagaTree(), unknownFilesTree(), caseCollisionTree(), unreadableBookMdTree(), lfsTree()];
}

/** A deterministic uid source for goldens: `bk-` / `sg-` / `pj-` and twelve characters, in the order asked. */
export function fixedUids(): LayoutPlanInput["newUid"] {
  const next = { book: 0, saga: 0, project: 0 };
  return (kind) => {
    next[kind] += 1;
    const prefix = { book: "bk", saga: "sg", project: "pj" }[kind];
    return `${prefix}-${String(next[kind]).padStart(12, "0")}`;
  };
}

/** The planner's input for a fixture: all its paths (binaries included), the sizes of the binaries, a fixed clock and uids. */
export function layoutPlanInputOf(fixture: LayoutFixture, overrides: Partial<LayoutPlanInput> = {}): LayoutPlanInput {
  const sizes = new Map<string, number>(Object.entries(fixture.binaries ?? {}));
  for (const [path, content] of Object.entries(fixture.files)) sizes.set(path, new TextEncoder().encode(content).length);
  return {
    paths: [...Object.keys(fixture.files), ...Object.keys(fixture.binaries ?? {})],
    sizes,
    read: (path) => fixture.files[path] ?? null,
    now: FIXTURE_NOW,
    newUid: fixedUids(),
    ...overrides,
  };
}
