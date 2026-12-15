import { expect, test, type Page } from "@playwright/test";

// A saga in a project: a volume is taken out and put back from the saga's page, on a device with no account and GitHub out of reach. Taking it out is one commit that
// writes saga.md and the book's own book.md, and keeps the book's folder and every file in it; putting it back (the book is a book of the same project) makes it the last
// volume again. The library keeps ONE project card with its books all along.

test.use({ serviceWorkers: "block" });
test.setTimeout(180_000);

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

const volumes = (page: Page) => page.getByRole("list", { name: "Volumes in reading order" }).getByRole("listitem");

test("a volume leaves a saga of a project and comes back: its folder is kept, saga.md and book.md agree, the library shows one project", async ({ page }) => {
  const github: string[] = [];
  page.on("request", (request) => { if (/^https:\/\/(?:api\.)?github\.com\//.test(request.url())) github.push(request.url()); });
  await page.route(/^https:\/\/(?:api\.)?github\.com\//, (route) => route.abort("internetdisconnected"));
  await page.addInitScript(() => localStorage.setItem("narrarium-onboarding-completed", "1"));

  await page.goto("app/books/add?kind=saga");
  await page.getByLabel("Saga title").fill("The Story of Names");
  await page.getByRole("button", { name: "Create saga" }).click();
  await page.waitForURL(/\/app\/books\/[^/]+\/saga$/);
  for (const [index, title] of ["Alessandro", "Marta"].entries()) {
    await page.getByLabel("Title of the new book").fill(title);
    await page.getByRole("button", { name: "Create the book" }).click();
    await expect(page.getByTestId("saga-status")).toContainText(`«${title}» is created in the project and added to the saga as its last volume.`, { timeout: 30_000 });
    await expect(volumes(page)).toHaveCount(index + 1);
  }
  const before = await repositoryFiles(page);
  const sagaBefore = before.find((file) => file.path === "sagas/saga_001/saga.md")!.text;
  expect(sagaBefore).toContain("title: Marta");
  expect(before.find((file) => file.path === "books/book_002/book.md")!.text).toMatch(/^saga: saga:sg-/m);

  // Marta leaves the saga: one confirmation, the volume goes, the book stays where it is.
  await page.getByRole("button", { name: "Remove «Marta» from the saga" }).click();
  const dialog = page.getByRole("dialog", { name: "Remove «Marta» from the saga?" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Remove from the saga" }).click();
  await expect(page.getByTestId("saga-status")).toContainText("«Marta» is no longer in the saga. Its repository and its files are unchanged.", { timeout: 30_000 });
  await expect(volumes(page)).toHaveCount(1);
  await expect(volumes(page).first()).toContainText("Alessandro");

  const removed = await repositoryFiles(page);
  const paths = removed.map((file) => file.path);
  expect(paths).toEqual(expect.arrayContaining(["books/book_001/book.md", "books/book_002/book.md", "sagas/saga_001/saga.md", "project.md"]));
  expect(removed.find((file) => file.path === "books/book_002/book.md")!.text).not.toMatch(/^saga:/m);
  expect(removed.find((file) => file.path === "books/book_001/book.md")!.text).toMatch(/^saga: saga:sg-/m);
  // Marta's folder is untouched but for the line that named the saga; nothing went to the root.
  expect(paths.some((path) => path.startsWith("chapters/") || path === "book.md" || path === "saga.md")).toBe(false);
  expect(removed.find((file) => file.path === "project.md")!.text).toContain("folder: book_002");

  // The library: still one project card, with both books.
  await page.goto("app/books");
  await expect(page.getByRole("link", { name: "Open the project «The Story of Names»" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("list", { name: "Books of «The Story of Names»" }).getByRole("link")).toHaveText(["Alessandro", "Marta"]);

  // Marta comes back as the last volume, from the saga's page.
  await page.getByRole("list", { name: "Sagas of «The Story of Names»" }).getByRole("link").first().click();
  await page.waitForURL(/\/saga$/, { timeout: 30_000 });
  await page.getByRole("combobox", { name: "Book of this project" }).click();
  await page.getByRole("option", { name: /Marta/ }).click();
  await page.getByRole("button", { name: "Add to the saga" }).click();
  await expect(page.getByTestId("saga-status")).toContainText("«Marta» is now volume 2 of the saga.", { timeout: 30_000 });
  await expect(volumes(page)).toHaveCount(2);
  const back = await repositoryFiles(page);
  expect(back.find((file) => file.path === "books/book_002/book.md")!.text).toMatch(/^saga: saga:sg-/m);
  expect(back.find((file) => file.path === "sagas/saga_001/saga.md")!.text).toContain("title: Marta");
  expect(github).toEqual([]);
});
