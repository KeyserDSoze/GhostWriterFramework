import { addBookToProject, newProjectManifest, serializeProjectManifest } from "../project/manifest.js";

/**
 * Shared trees of the layout tests: the content of a book (or saga) folder as a flat tree; `projectTreeOf` lays it into a project. Text files by path, plus the binary files a tree has (path → size),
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

/** What a new book has: the book content at the root of the tree, the tooling (`.github`, `reader/`, `scripts/*.py`), a binary cover. */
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

/** The tree of a project that holds `book` in `books/book_001/`: its `project.md`, the book's `book.md` with a uid, the repository tooling at the root, the rest in the folder. */
export function projectTreeOf(fixture: LayoutFixture = templateTree(), options: { bookUid?: string; projectUid?: string; folder?: string; now?: Date } = {}): LayoutFixture {
  const folder = options.folder ?? "book_001";
  const bookUid = options.bookUid ?? FIXTURE_BOOK_UID;
  const root = `books/${folder}`;
  const TOOLING = /^(?:README\.md|\.gitignore|\.gitattributes|package(?:-lock)?\.json|opencode\.jsonc|\.github\/|\.opencode\/|\.claude\/|\.vscode\/|reader\/|scripts\/[^/]+\.(?!md$)[^/]+$)/;
  const files: Record<string, string> = {};
  for (const [path, content] of Object.entries(fixture.files)) {
    if (TOOLING.test(path)) files[path] = content;
    else if (path === "book.md") files[`${root}/${path}`] = /^uid:/m.test(content) ? content : content.replace(/^---\n/, `---\nuid: ${bookUid}\n`);
    else files[`${root}/${path}`] = content;
  }
  const title = /^title:\s*(.+)$/m.exec(fixture.files["book.md"] ?? "")?.[1]?.trim() ?? "Book";
  const manifest = newProjectManifest({ title, language: "it", uid: options.projectUid ?? "pj-000000000001" });
  const added = addBookToProject(manifest, { title, uid: bookUid }, options.now ?? FIXTURE_NOW);
  files["project.md"] = serializeProjectManifest(added.manifest);
  const binaries = Object.fromEntries(Object.entries(fixture.binaries ?? {}).map(([path, size]) => [`${root}/${path}`, size]));
  return { name: `${fixture.name}-project`, files, binaries };
}
