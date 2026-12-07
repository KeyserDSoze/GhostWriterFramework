import { expect, test, type Page } from "@playwright/test";
import { engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, type SeedBook, type StubProvider } from "./helpers/autopilot";
import { openEntry } from "./helpers/synopsis";

// B02 (mandate 2 §5): the author writes the whole Synopsis by hand — the idea of the book, every chapter, its title and what happens in it — moves a
// chapter and inserts one, on a book kept on this device with GitHub out of reach: every action is a local commit made by the engine (each new entry
// with its stable uid), and no AI is ever called.

test.use({ serviceWorkers: "block" });
test.setTimeout(120_000);

const BOOK = { id: "book-synopsis-by-hand", repo: "e2e-local-synopsis-by-hand", name: "The Glass Harbor" };

async function book(): Promise<SeedBook> {
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  return { ...BOOK, files: new MemoryBookStore(seedBookFiles({ chapters: 0, title: BOOK.name })).toObject() };
}

function watchGitHub(page: Page): string[] {
  const requests: string[] = [];
  page.on("request", (request) => { if (/^https:\/\/(?:api\.)?github\.com\//.test(request.url())) requests.push(`${request.method()} ${request.url()}`); });
  void page.route(/^https:\/\/(?:api\.)?github\.com\//, (route) => route.abort("internetdisconnected"));
  return requests;
}

/** The entries of the Synopsis as the files on the device say them: number, title, body, uid. */
async function entries(page: Page): Promise<Array<{ number: number; title: string; body: string; uid: string }>> {
  const engine = await engineModule("index.js");
  const files = (await filesUnder(page, BOOK.repo, "outline/chapters/")).map((file) => ({ path: file.path, content: file.text, hash: file.path }));
  const outline = await engine.parseOutline(files);
  return outline.chapters.map((entry: { number: number; title: string; body: string; frontmatter: Record<string, unknown> }) => ({ number: entry.number, title: entry.title, body: entry.body, uid: String(entry.frontmatter.uid ?? "") }));
}

async function write(page: Page, number: number, title: string, body: string) {
  const entry = await openEntry(page, number);
  await entry.getByLabel(`Hypothetical title of chapter ${number}`, { exact: true }).fill(title);
  await entry.getByLabel(`What happens in chapter ${number}`, { exact: true }).fill(body);
  await entry.getByRole("button", { name: `Save chapter ${number}`, exact: true }).click();
  await expect(page.getByText(`Chapter ${number} saved.`).first()).toBeVisible({ timeout: 30_000 });
}

let ai: StubProvider;
test.beforeAll(async () => { ai = await startProvider(); });
test.afterAll(async () => { await ai.close(); });

test("B02: the whole Synopsis written by hand — chapters added, written, moved and inserted — with no AI call", async ({ page }) => {
  const github = watchGitHub(page);
  const seeded = await book();
  const { openAi } = await seed(page, settingsOf(ai.url, [seeded]), [seeded]);
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  await page.goto(`app/books/${BOOK.id}/planning`, { waitUntil: "domcontentloaded" });

  // The first chapter of an empty Synopsis, then two more at the end; each written and saved.
  await page.getByRole("button", { name: "Add the first chapter", exact: true }).click({ timeout: 30_000 });
  await expect(page.locator("[data-outline-entry='1']")).toBeVisible({ timeout: 30_000 });
  await write(page, 1, "The Gate", "Mira comes home and finds the gate shut.");
  for (const number of [2, 3]) {
    await page.getByRole("button", { name: "Add a chapter at the end", exact: true }).click();
    await expect(page.locator(`[data-outline-entry='${number}']`)).toBeVisible({ timeout: 30_000 });
  }
  await write(page, 2, "The Storm", "The storm breaks the sea wall.");
  await write(page, 3, "The Light", "The lighthouse goes dark.");
  const written = await entries(page);
  expect(written.map((entry) => [entry.number, entry.title, entry.body])).toEqual([[1, "The Gate", "Mira comes home and finds the gate shut."], [2, "The Storm", "The storm breaks the sea wall."], [3, "The Light", "The lighthouse goes dark."]]);
  expect(written.every((entry) => /^ch-[0-9a-z]{12}$/.test(entry.uid)), "every entry has its stable uid").toBe(true);
  expect(new Set(written.map((entry) => entry.uid)).size).toBe(3);

  // A chapter moved up, then one inserted before the first: the entries follow with their uids.
  const storm = written[1].uid;
  // The moves and the inserts are in «More» of each entry: the row of an entry keeps to what is used most.
  await page.locator("[data-outline-entry='2']").getByRole("button", { name: "More for chapter 2", exact: true }).click();
  await page.getByRole("menuitem", { name: "Move up", exact: true }).click();
  await expect(page.getByText("Chapter 2 is now chapter 1.").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("[data-outline-entry='1']").getByRole("button", { name: "More for chapter 1", exact: true }), "the focus follows the entry it moved").toBeFocused();
  await page.locator("[data-outline-entry='1']").getByRole("button", { name: "More for chapter 1", exact: true }).click();
  await page.getByRole("menuitem", { name: "Insert a chapter before", exact: true }).click();
  await expect(page.getByText(/Chapter 1 inserted/).first()).toBeVisible({ timeout: 30_000 });
  await write(page, 1, "The Prologue", "The harbour before Mira.");
  const after = await entries(page);
  expect(after.map((entry) => [entry.number, entry.title])).toEqual([[1, "The Prologue"], [2, "The Storm"], [3, "The Gate"], [4, "The Light"]]);
  expect(after[1].uid, "the moved entry keeps its uid").toBe(storm);

  expect(ai.asked, "no AI call").toEqual([]);
  expect(github, "no request went to GitHub").toEqual([]);
  expect(openAi).toEqual([]);
});
