import { addBookToProject, newProjectManifest, serializeProjectManifest } from "narrarium-engine";

// A GitHub repository is a project: the book lives in `books/book_001`. These helpers lay a book's files out that way for the tests that stand a bare repository in for GitHub.

export const BOOK_ROOT = "books/book_001";

/** `project.md` of a project that holds one book. */
export function projectFileText(title = "Remote") {
  return serializeProjectManifest(addBookToProject(newProjectManifest({ title, language: "en", uid: "pj-000000000001" }), { title, uid: "bk-000000000001" }, new Date("2026-12-14T10:00:00.000Z")).manifest);
}

/** The path of a file of the book in the repository. */
export const inBook = (file) => (file === "project.md" || file.startsWith(`${BOOK_ROOT}/`) ? file : `${BOOK_ROOT}/${file}`);

/** The files of a book as the files of a project's repository: its own under `books/book_001`, and `project.md`. */
export function inProject(files, title) {
  return { "project.md": projectFileText(title), ...Object.fromEntries(Object.entries(files).map(([file, content]) => [inBook(file), content])) };
}
