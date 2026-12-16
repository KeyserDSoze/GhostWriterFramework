import { expect, test, type Page } from "@playwright/test";
import { openApp, seed, settingsOf } from "./helpers/autopilot";
import { ACCOUNT_IDENTITY, BOOK_ID, mockNetwork, seed as seedCopy } from "./helpers/repository-copy";

// The author's migrated books (a repository that became a project): the library entry that was written before the migration has no `root`, and a working copy
// made before it may still hold the old layout. Two flows of real use, with no path asserted without the book's folder:
//  - a library entry without `root` over a working copy that is a project: the book opens, and the entry learns its folder from project.md;
//  - a working copy of the old layout, GitHub's repository now a project, the entry without `root`: «Force re-clone from GitHub» replaces the copy with the project
//    (it used to fail with a generic message and leave the paragraphs empty).

test.use({ serviceWorkers: "block" });
test.setTimeout(150_000);

const ROOT = "books/book_001";
const GATE = "001-the-gate";
const OLD = "The tide was at her heels when Mira reached the gate.";

const BOOK = { id: "book-migrated", repo: "e2e-local-migrated", name: "The Glass Harbor" };
const files: Record<string, string> = {
  "book.md": `---\ntype: book\nid: book:glass-harbor\ntitle: ${BOOK.name}\nlanguage: en\n---\n\nA migrated book.\n`,
  [`chapters/${GATE}/chapter.md`]: `---\ntype: chapter\nid: chapter:${GATE}\nnumber: 1\ntitle: The Gate\n---\n\nThe gate.\n`,
  [`chapters/${GATE}/001-arrival.md`]: `---\ntype: paragraph\nid: paragraph:${GATE}:001-arrival\nchapter: chapter:${GATE}\nnumber: 1\ntitle: Arrival\n---\n\n${OLD}\n`,
};

/** The files of every working copy of this browser as the repository holds them, without the deleted ones. */
const repositoryPaths = (page: Page) => page.evaluate(() => new Promise<string[]>((resolveFiles) => {
  const open = indexedDB.open("narrarium-local-repositories");
  open.onsuccess = () => {
    const db = open.result;
    const all = db.transaction("files", "readonly").objectStore("files").getAll();
    all.onsuccess = () => {
      db.close();
      resolveFiles((all.result as Array<{ path: string; status?: string }>).filter((entry) => entry.status !== "deleted").map((entry) => entry.path));
    };
  };
}));

/** What the library entries of the settings hold now, as the app has them in memory. */
const entriesOnDevice = async (page: Page) => {
  await page.waitForFunction(() => Boolean(window.__narrariumE2e));
  return page.evaluate(() => (window.__narrariumE2e?.libraryEntries() ?? []).map((entry) => ({ id: entry.id, root: entry.root, bookUid: entry.bookUid })));
};

test("a book of a project whose library entry has no root opens, and the entry learns its folder from project.md", async ({ page }) => {
  await page.addInitScript(() => { window.__NARRARIUM_ENABLE_E2E_BRIDGE__ = true; });
  await page.route(/^https:\/\/(?:api\.)?github\.com\//, (route) => route.abort("internetdisconnected"));
  const book = { ...BOOK, files };
  const settings = settingsOf("http://127.0.0.1:9/none", [book]);
  await seed(page, settings, [book], { entryWithoutRoot: true });
  await openApp(page);

  // The entry has no folder (the seed wrote it so); the working copy is a project.
  await page.goto(`app/books/${BOOK.id}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByText("The Gate").first()).toBeVisible({ timeout: 30_000 });
  await page.goto(`app/books/${BOOK.id}/chapters/${GATE}/paragraphs/001`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Edit paragraph" }).click({ timeout: 30_000 });
  await expect(page.getByRole("textbox", { name: "Start writing…" })).toHaveValue(`${OLD}\n`);

  // The entry now carries the folder project.md gave it, and what the author edits lands under it.
  await expect.poll(async () => (await entriesOnDevice(page)).find((entry) => entry.id === BOOK.id)?.root, { timeout: 30_000 }).toBe(ROOT);
  await page.getByRole("textbox", { name: "Start writing…" }).fill(`${OLD} The lamp was lit.`);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  const paths = await repositoryPaths(page);
  expect(paths).toContain(`${ROOT}/chapters/${GATE}/001-arrival.md`);
  expect(paths.some((path) => path.startsWith("chapters/") || path === "book.md")).toBe(false);
});

test("a working copy of the old layout is replaced by the project GitHub has now: «Force re-clone» works for an entry without root", async ({ page }) => {
  await page.addInitScript(() => { window.__NARRARIUM_ENABLE_E2E_BRIDGE__ = true; });
  const repo = { owner: "KeyserDSoze", repo: "Jesus", branch: "test2" };
  // GitHub's repository is a project now (the author migrated it); this device still has the copy it made before, and its entry never learned a folder.
  await mockNetwork(page, { ...repo, conflicts: true });
  await seedCopy(page, { repositoryId: `${ACCOUNT_IDENTITY}::keyserdsoze/jesus#test2`, ...repo, conflicts: true, staleCopyOfTheOldLayout: true, book: { id: BOOK_ID, owner: repo.owner, repo: repo.repo, name: "Jesus", tokenIndex: null, activeBranch: repo.branch, addedAt: "2024-01-01T00:00:00.000Z" } });
  await page.goto(`app/books/${BOOK_ID}/chapters/001-the-arrival/paragraphs/001`);
  // The copy is the old layout (the book at the root): it is refused, not opened, and the notice offers the repository status, where the copy is replaced.
  await expect(page.getByText("This repository is not a Narrarium project")).toBeVisible({ timeout: 30_000 });
  expect((await repositoryPaths(page)).filter((path) => path.startsWith("chapters/") || path === "book.md").length).toBeGreaterThan(0);

  await page.getByRole("button", { name: "Repository Status" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Repository status" })).toBeVisible();
  await dialog.getByRole("textbox", { name: "Type the FORCE RECLONE phrase shown above" }).fill("FORCE RECLONE KeyserDSoze/Jesus#test2");
  await dialog.getByRole("button", { name: "Force re-clone from GitHub" }).click();
  await expect(page.getByText("Local working copy recloned.").first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/Could not|failed/i)).toHaveCount(0);

  // The copy is the project now: the book under its folder, nothing of it at the root, and the entry knows the folder.
  const paths = await repositoryPaths(page);
  expect(paths).toContain("project.md");
  expect(paths).toContain(`${ROOT}/chapters/001-the-arrival/001-opening.md`);
  expect(paths.some((path) => path.startsWith("chapters/") || path === "book.md")).toBe(false);
  await dialog.getByRole("button", { name: "Close", exact: true }).first().click().catch(() => undefined);

  // And the paragraphs are there: the book opens from the new copy.
  await page.goto(`app/books/${BOOK_ID}/chapters/001-the-arrival/paragraphs/001`);
  await expect(page.getByRole("button", { name: "Edit paragraph" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("The gate stood open beneath a sky the color of old steel.")).toBeVisible();
  await expect.poll(async () => (await entriesOnDevice(page)).find((entry) => entry.id === BOOK_ID)?.root, { timeout: 30_000 }).toBe(ROOT);
});
