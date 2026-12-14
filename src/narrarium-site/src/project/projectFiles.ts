import { buildInitialBookFiles, type InitialBookInput } from "@/narrarium/bookScaffold";
import { TEMPLATE_BOOK_ROOT, isSiteOwnedPath, templateFiles, type BookTemplate } from "@/narrarium/bookTemplate";

/**
 * The files of a project (schema 2), composed from what the site carries: the template of the scaffolder (the tooling of the whole repository, once, at the
 * root; and the book the scaffolder wrote, which only fills a path the site's own scaffold of a book does not have) and the site's scaffold of a book. Pure:
 * nothing is read or written here; the planners (`@/project/projectModel`) decide where the files go.
 */

export interface ProjectFileSpec {
  path: string;
  content: string;
}

/** Files at the root of the repository that are not the project's own: the reader, the workflow, the instructions of the writing agents, the scripts. */
export function projectToolingFiles(template: BookTemplate, title: string): ProjectFileSpec[] {
  return templateFiles(template, title).filter((file) => !file.path.startsWith("books/") && file.path !== "README.md" && file.path !== "project.md");
}

/** `README.md` of a project: what is where. The site writes it (the title is the author's), once. */
export function projectReadme(title: string, folders: readonly string[]): string {
  const books = folders.length
    ? folders.map((folder) => `- \`books/${folder}/\` is a book: \`book.md\`, \`chapters/\`, the canon folders, the Synopsis, the editorial and autopilot state.`)
    : ["- `books/` will hold the books of this project, one folder each (`book_001`, `book_002`…)."];
  return [
    `# ${title.trim() || "Untitled project"}`,
    "",
    "A Narrarium project.",
    "",
    "- `project.md` lists the books of this repository (and its sagas).",
    ...books,
    "- `sagas/` holds a saga: its `saga.md` and the canon its books share.",
    "- `reader/` is the reader site; its `.env` points `NARRARIUM_BOOK_ROOT` at the book.",
    "- `.github/`, `.opencode/`, `.claude/`, `.vscode/`, and `scripts/` are the tooling of the whole repository; `manuscript.yaml` and `build/` are each book's, in its folder.",
    "",
  ].join("\n");
}

export interface BookFolderInput extends InitialBookInput {
  /** Extra files of the book (the outline of the size it starts from), written over anything else at the same path. */
  files?: ReadonlyArray<ProjectFileSpec>;
}

/**
 * The files of one book, relative to its folder: the site's scaffold (`buildInitialBookFiles`, without the repository's `README.md`), with the files the
 * template's own book has laid over them, except the ones the site owns (when a template is given: what the scaffolder writes wins, as it always did), plus the outline of the chosen size. Sorted by path.
 */
export function bookFolderFiles(template: BookTemplate | null, input: BookFolderInput): ProjectFileSpec[] {
  const files = new Map<string, string>();
  for (const file of buildInitialBookFiles(input)) if (file.path !== "README.md") files.set(file.path, file.content);
  if (template) {
    const prefix = `${TEMPLATE_BOOK_ROOT}/`;
    for (const file of templateFiles(template, input.title)) {
      const relative = file.path.slice(prefix.length);
      if (file.path.startsWith(prefix) && !isSiteOwnedPath(relative)) files.set(relative, file.content);
    }
  }
  for (const file of input.files ?? []) files.set(file.path, file.content);
  return [...files].sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)).map(([path, content]) => ({ path, content }));
}

/** The paths of the project's tooling that the repository does not have yet: a project with no book has none, and the first book brings it. */
export function toolingMissingFrom(template: BookTemplate, title: string, existingPaths: Iterable<string>): ProjectFileSpec[] {
  const present = new Set(existingPaths);
  return projectToolingFiles(template, title).filter((file) => !present.has(file.path));
}
