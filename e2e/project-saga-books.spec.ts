import { expect, test, type Page } from "@playwright/test";

// WP6 (new books and sagas are projects): on a device with no account and GitHub out of reach, a saga is created from the library, two books are added to it
// from its page, and the library lists the whole as ONE project card. Everything is the working copy in IndexedDB: one repository holding project.md, the
// saga's folder and a folder for each book, written one commit at a time.

test.use({ serviceWorkers: "block" });
test.setTimeout(180_000);

/** Every file of the (only) working copy, without the deleted ones. */
const repositoryFiles = (page: Page) => page.evaluate(() => new Promise<Array<{ path: string; text: string }>>((resolveFiles) => {
  const open = indexedDB.open("narrarium-local-repositories");
  open.onsuccess = () => {
    const db = open.result;
    const all = db.transaction("files", "readonly").objectStore("files").getAll();
    all.onsuccess = () => {
      db.close();
      resolveFiles((all.result as Array<{ path: string; text: string; status?: string }>).filter((entry) => entry.status !== "deleted").map((entry) => ({ path: entry.path, text: entry.text })));
    };
  };
}));

test("a saga with two books is one project: its folder, one folder for each book, and one card in the library", async ({ page }) => {
  await page.route(/^https:\/\/(?:api\.)?github\.com\//, (route) => route.abort("internetdisconnected"));
  await page.addInitScript(() => localStorage.setItem("narrarium-onboarding-completed", "1"));

  // New saga: a project that holds a saga and no book.
  await page.goto("app/books/add?kind=saga");
  await page.getByLabel("Saga title").fill("The Story of Names");
  await page.getByRole("button", { name: "Create saga" }).click();
  await page.waitForURL(/\/app\/books\/[^/]+\/saga$/);
  await expect(page.getByRole("heading", { level: 1, name: "The Story of Names" })).toBeVisible({ timeout: 30_000 });
  const created = (await repositoryFiles(page)).map((file) => file.path);
  expect(created).toEqual(expect.arrayContaining(["project.md", "README.md", "sagas/saga_001/saga.md", "sagas/saga_001/book.md"]));
  expect(created.some((path) => path.startsWith("books/") || path === "book.md" || path === "saga.md")).toBe(false);

  // Two books, created from the saga's page: each in its own folder, in the saga, one commit each.
  for (const [index, title] of ["Alessandro", "Marta"].entries()) {
    await page.getByLabel("Title of the new book").fill(title);
    await page.getByRole("button", { name: "Create the book" }).click();
    await expect(page.getByTestId("saga-status")).toContainText(`«${title}» is created in the project and added to the saga as its last volume.`, { timeout: 30_000 });
    await expect(page.getByRole("list", { name: "Volumes in reading order" }).getByRole("listitem")).toHaveCount(index + 1);
  }
  const files = await repositoryFiles(page);
  const paths = files.map((file) => file.path);
  for (const path of ["books/book_001/book.md", "books/book_002/book.md", "reader/package.json", ".github/workflows/deploy-reader-pages.yml", "books/book_001/manuscript.yaml"]) expect(paths, path).toContain(path);
  expect(paths.some((path) => path.startsWith("chapters/") || path === "book.md" || path === "manuscript.yaml")).toBe(false);
  const manifest = files.find((file) => file.path === "project.md")!.text;
  expect(manifest).toMatch(/schema_version: 2/);
  expect(manifest).toContain("folder: book_002");
  const saga = files.find((file) => file.path === "sagas/saga_001/saga.md")!.text;
  expect(saga).toContain("title: Alessandro");
  expect(saga).toContain("title: Marta");
  expect(files.find((file) => file.path === "books/book_002/book.md")!.text).toMatch(/^saga: saga:sg-/m);

  // The library: one card for the project, with its saga and its books.
  await page.goto("app/books");
  const card = page.getByRole("link", { name: "Open the project «The Story of Names»" });
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("list", { name: "Books of «The Story of Names»" }).getByRole("link")).toHaveText(["Alessandro", "Marta"]);
  await expect(page.getByRole("list", { name: "Sagas of «The Story of Names»" }).getByRole("link")).toHaveCount(1);
  await card.click();
  await expect(page.getByRole("heading", { level: 1, name: "The Story of Names" })).toBeVisible();
  // The project page lists the book with its folder (the menu of the app has a link to it too).
  await expect(page.getByRole("link", { name: "Alessandro" }).filter({ hasText: "book_001" })).toBeVisible();
});
