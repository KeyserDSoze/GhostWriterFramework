import { expect, test, type Page } from "@playwright/test";

// WP6: «Add a book» to a project that exists. A book made in the app is the first book of a new project (the library shows it as the book); a second book is
// added to that project from the same page, as one commit in the working copy that is already on the device, and from then on the library shows ONE project.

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

test("a book is added to the project of another: no new repository, the library groups them, a single-book project shows as the book", async ({ page }) => {
  const github: string[] = [];
  page.on("request", (request) => { if (/^https:\/\/(?:api\.)?github\.com\//.test(request.url())) github.push(request.url()); });
  await page.route(/^https:\/\/(?:api\.)?github\.com\//, (route) => route.abort("internetdisconnected"));
  await page.addInitScript(() => localStorage.setItem("narrarium-onboarding-completed", "1"));

  // The first book: a new project of one book.
  await page.goto("app/books/add");
  await page.getByPlaceholder("The Clockmaker's Daughter").fill("Alessandro");
  await page.getByRole("button", { name: "Create local book" }).click();
  await page.waitForURL((url) => /\/app\/books\/[^/]+$/.test(url.pathname) && !url.pathname.endsWith("/add"));
  const first = await repositoryFiles(page);
  expect(first.map((file) => file.path)).toEqual(expect.arrayContaining(["project.md", "books/book_001/book.md", "reader/package.json"]));
  expect(first.some((file) => file.path === "book.md" || file.path.startsWith("chapters/"))).toBe(false);

  // The library shows the project of one book as the book: no project level.
  await page.goto("app/books");
  await expect(page.getByRole("link", { name: /Alessandro/ }).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("link", { name: "Open the project «Alessandro»" })).toHaveCount(0);

  // The second book goes into the project of the first.
  await page.goto("app/books/add");
  await page.getByRole("radio", { name: "In a project you already have" }).check();
  await page.getByPlaceholder("The Clockmaker's Daughter").fill("Marta");
  await page.getByRole("button", { name: "Add the book to the project" }).click();
  await expect(page.getByText("«Marta» is added to the project «Alessandro».")).toBeVisible({ timeout: 30_000 });
  const second = await repositoryFiles(page);
  const paths = second.map((file) => file.path);
  expect(paths).toEqual(expect.arrayContaining(["books/book_001/book.md", "books/book_002/book.md", "project.md"]));
  expect(second.find((file) => file.path === "project.md")!.text).toContain("folder: book_002");
  // One repository: the files of the first book are exactly as they were.
  for (const file of first.filter((entry) => entry.path.startsWith("books/book_001/"))) expect(second.find((entry) => entry.path === file.path)?.text, file.path).toBe(file.text);

  // Now the library lists ONE project with two books.
  await page.goto("app/books");
  await expect(page.getByRole("link", { name: "Open the project «Alessandro»" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("list", { name: "Books of «Alessandro»" }).getByRole("link")).toHaveText(["Alessandro", "Marta"]);
  expect(github).toEqual([]);
});
