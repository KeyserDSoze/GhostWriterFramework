import { expect, test, type Page } from "@playwright/test";
import { openApp, seed, settingsOf } from "./helpers/autopilot";

// WP3 (the site reads a project): a book that lives in a folder of a repository (`project.md`, the book in `books/book_001/`, schema 2) is opened, edited and
// reordered exactly as a book at the root of its repository is, and what it writes lands under its folder: never a `chapters/` at the root of the project.
// The book is kept on this device with GitHub out of reach, so everything is the working copy in IndexedDB; the seeding helper lays the book out as a project.

test.use({ serviceWorkers: "block" });
test.setTimeout(120_000);

const BOOK = { id: "book-project-gate", repo: "e2e-local-project-gate", name: "The Glass Harbor" };
const ROOT = "books/book_001";
const GATE = "001-the-gate";
const TIDE = "002-the-tide";
const OLD = "The tide was at her heels when Mira reached the gate.";
const NEW = "The tide was at her heels when Mira reached the gate, and the lamp above it was lit.";

const files: Record<string, string> = {
  "book.md": `---\ntype: book\nid: book:glass-harbor\ntitle: ${BOOK.name}\nlanguage: en\n---\n\nA book in a project.\n`,
  [`chapters/${GATE}/chapter.md`]: `---\ntype: chapter\nid: chapter:${GATE}\nnumber: 1\ntitle: The Gate\n---\n\nThe gate.\n`,
  [`chapters/${GATE}/001-arrival.md`]: `---\ntype: paragraph\nid: paragraph:${GATE}:001-arrival\nchapter: chapter:${GATE}\nnumber: 1\ntitle: Arrival\n---\n\n${OLD}\n`,
  [`chapters/${TIDE}/chapter.md`]: `---\ntype: chapter\nid: chapter:${TIDE}\nnumber: 2\ntitle: The Tide\n---\n\nThe tide.\n`,
  [`chapters/${TIDE}/001-turn.md`]: `---\ntype: paragraph\nid: paragraph:${TIDE}:001-turn\nchapter: chapter:${TIDE}\nnumber: 1\ntitle: Turn\n---\n\nThe tide turned.\n`,
};

/** Every file of the book's working copy as the repository holds it (with the folder of the project), without the deleted ones. */
const repositoryFiles = (page: Page) => page.evaluate((repo) => new Promise<Array<{ path: string; text: string }>>((resolveFiles) => {
  const open = indexedDB.open("narrarium-local-repositories");
  open.onsuccess = () => {
    const db = open.result;
    const all = db.transaction("files", "readonly").objectStore("files").getAll();
    all.onsuccess = () => {
      db.close();
      resolveFiles((all.result as Array<{ repoId: string; path: string; text: string; status?: string }>)
        .filter((entry) => (entry.repoId.endsWith(`::local:${repo}`) || entry.repoId.endsWith(`::${repo}`)) && entry.status !== "deleted")
        .map((entry) => ({ path: entry.path, text: entry.text })));
    };
  };
}), BOOK.repo);

test("a book in a project: its chapters open, a paragraph is edited and the chapters are reordered, all under the book's folder", async ({ page }) => {
  await page.route(/^https:\/\/(?:api\.)?github\.com\//, (route) => route.abort("internetdisconnected"));
  const book = { ...BOOK, files };
  await seed(page, settingsOf("http://127.0.0.1:9/none", [book]), [book], { layout: 2 });
  await openApp(page);

  // The repository is a project: project.md at the root, the book in its folder, nothing of the book at the root.
  await page.goto(`app/books/${BOOK.id}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByText("The Gate").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("The Tide").first()).toBeVisible();
  const opened = (await repositoryFiles(page)).map((file) => file.path);
  expect(opened).toContain("project.md");
  expect(opened).toContain(`${ROOT}/chapters/${GATE}/chapter.md`);
  expect(opened.some((path) => path.startsWith("chapters/") || path === "book.md")).toBe(false);

  // Edit a paragraph: the file changes in the book's folder.
  await page.goto(`app/books/${BOOK.id}/chapters/${GATE}/paragraphs/001`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Edit paragraph" }).click({ timeout: 30_000 });
  const editor = page.getByRole("textbox", { name: "Start writing…" });
  await expect(editor).toHaveValue(`${OLD}\n`);
  await editor.fill(NEW);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  const edited = await repositoryFiles(page);
  expect(edited.find((file) => file.path === `${ROOT}/chapters/${GATE}/001-arrival.md`)?.text).toContain(NEW);
  expect(edited.some((path) => path.path.startsWith("chapters/"))).toBe(false);

  // Reorder the chapters: the folders and their companions are renamed inside the book.
  await page.goto(`app/books/${BOOK.id}`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Move The Tide up" }).click({ timeout: 30_000 });
  await page.getByRole("button", { name: "Apply order" }).click();
  await expect(page.getByText("Chapters reordered").first()).toBeVisible({ timeout: 30_000 });
  const reordered = (await repositoryFiles(page)).map((file) => file.path);
  expect(reordered).toContain(`${ROOT}/chapters/001-the-tide/chapter.md`);
  expect(reordered).toContain(`${ROOT}/chapters/002-the-gate/001-arrival.md`);
  expect(reordered).not.toContain(`${ROOT}/chapters/${GATE}/chapter.md`);
  expect(reordered).toContain("project.md");
  expect(reordered.some((path) => path.startsWith("chapters/") || path === "book.md")).toBe(false);
  await expect(page.getByText("The Tide").first()).toBeVisible();
});
