import { expect, test, type Page } from "@playwright/test";
import { engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, type SeedBook, type StubProvider } from "./helpers/autopilot";
import { entryRow, openEntry, stateChip } from "./helpers/synopsis";

// The Synopsis as a list: the page opens on an overview and compact rows, one chapter opens into its editor at a time, a closed row draws no editor, the one state and the one
// action of a row, the filters of the overview, the search that goes to a chapter by its number, add and delete — on a desktop and on a phone. No AI call is made.

test.use({ serviceWorkers: "block" });
test.setTimeout(180_000);

const BOOK = { id: "book-synopsis-rows", repo: "e2e-local-synopsis-rows", name: "The Glass Harbor" };
const TITLES = ["The Wall at Dusk", "A Ledger Kept Shut", "The Letter Without a Stamp", "Furnace of the Unpaid", "The Cellar", "Salt in the Lungs", "The Old Drains", "Rain Upward", "The Lighthouse", "A Map in Blue Glass", "The Council", "The Tide"];

async function book(): Promise<SeedBook> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0, title: BOOK.name }));
  await engine.writeOutlineBrief(store, { idea: "A harbor of glass hides a lie that the tide will tell.", genre: "mystery", audience: "adults", wordsPerScene: 300 });
  await store.commit(TITLES.map((title, index) => ({
    path: engine.outlineChapterPath(index + 1),
    content: engine.serializeOutlineChapter({ number: index + 1, title, body: `${title}: Mira follows the lie of the sea wall, step ${index + 1}. `.repeat(6), origin: "author", frontmatter: { uid: `ch-rows${String(index + 1).padStart(7, "0")}` } }),
    expectedHash: null,
  })), "The Synopsis");
  return { ...BOOK, files: store.toObject() };
}

async function entryFile(page: Page, number: number): Promise<string> {
  const files = await filesUnder(page, BOOK.repo, "outline/chapters/");
  return files.find((file) => file.path.endsWith(`/${String(number).padStart(3, "0")}.md`))?.text ?? "";
}

let ai: StubProvider;
test.beforeAll(async () => { ai = await startProvider(); });
test.afterAll(async () => { await ai.close(); });

const SCREENS = [
  { name: "desktop", viewport: { width: 1280, height: 900 }, touch: false },
  { name: "phone", viewport: { width: 390, height: 844 }, touch: true },
] as const;

for (const screen of SCREENS) {
  test.describe(screen.name, () => {
    test.use({ viewport: screen.viewport, ...(screen.touch ? { hasTouch: true, isMobile: true } : {}) });

    test(`${screen.name}: overview and rows, one chapter open at a time, edit, save, approve, filter, jump, add and delete — no AI call`, async ({ page }) => {
      const seeded = await book();
      const { openAi } = await seed(page, settingsOf(ai.url, [seeded]), [seeded]);
      await openApp(page);
      await page.goto("app/books", { waitUntil: "domcontentloaded" });
      await waitForAiSettings(page, ai.url);
      await page.goto(`app/books/${BOOK.id}/planning`, { waitUntil: "domcontentloaded" });

      // The overview first, then the rows: no editor is drawn for a closed row.
      const overview = page.locator("[data-outline-overview]");
      await expect(overview.getByRole("heading", { name: "12 chapters" })).toBeVisible({ timeout: 30_000 });
      await expect(overview.locator("[data-outline-approved]")).toHaveText("0 of 12 approved");
      await expect(overview.locator("[data-outline-next='approve']")).toContainText("12 chapters are ready to approve.");
      await expect(page.locator("[data-outline-entry]")).toHaveCount(12);
      await expect(page.locator("[data-outline-field]")).toHaveCount(0);
      await expect(entryRow(page, 1).locator("[data-outline-excerpt]")).toContainText("Mira follows the lie");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "nothing scrolls sideways").toBe(true);

      // One chapter at a time, with aria-expanded and aria-controls.
      const toggle = (number: number) => entryRow(page, number).locator("[data-outline-toggle]");
      await toggle(3).click();
      await expect(toggle(3)).toHaveAttribute("aria-expanded", "true");
      await expect(page.locator(`[id="${await toggle(3).getAttribute("aria-controls")}"]`)).toBeVisible();
      await toggle(5).click();
      await expect(toggle(3)).toHaveAttribute("aria-expanded", "false");
      await expect(page.locator("[data-outline-open]")).toHaveCount(1);

      // Edit a chapter: its row says it is unsaved even once closed, and its own Save keeps it.
      const five = await openEntry(page, 5);
      await five.getByLabel("Hypothetical title of chapter 5", { exact: true }).fill("The Cellar Door");
      await expect(stateChip(page, 5, "unsaved")).toBeVisible();
      await five.getByRole("button", { name: "Close", exact: true }).click();
      await expect(toggle(5)).toBeFocused();
      await expect(stateChip(page, 5, "unsaved")).toBeVisible();
      await expect(overview.locator("[data-outline-next='unsaved']")).toContainText("1 chapter has unsaved changes");
      await entryRow(page, 5).getByRole("button", { name: "Save chapter 5", exact: true }).click();
      await expect(stateChip(page, 5, "notApproved")).toBeVisible({ timeout: 30_000 });
      expect(await entryFile(page, 5)).toContain("The Cellar Door");

      // Approve from the row, and the overview counts it; reopen from the same place.
      await entryRow(page, 1).getByRole("button", { name: "Approve the Synopsis entry of chapter 1", exact: true }).click();
      await expect(stateChip(page, 1, "approved")).toBeVisible({ timeout: 30_000 });
      await expect(overview.locator("[data-outline-approved]")).toHaveText("1 of 12 approved");
      await expect(entryRow(page, 1).getByRole("button", { name: "Reopen the Synopsis entry of chapter 1", exact: true })).toBeFocused();

      // A state of the overview filters the list; a number and Enter go to that chapter and open it.
      await overview.locator("[data-outline-facet='consolidated']").click();
      await expect(page.locator("[data-outline-entry]")).toHaveCount(1);
      await overview.locator("[data-outline-facet='all']").click();
      await expect(page.locator("[data-outline-entry]")).toHaveCount(12);
      const search = page.getByLabel("Filter chapters…");
      await search.fill("lighthouse");
      await expect(page.locator("[data-outline-entry]")).toHaveCount(1);
      await search.fill("11");
      await search.press("Enter");
      await expect(entryRow(page, 11).getByLabel("Hypothetical title of chapter 11", { exact: true })).toBeFocused();
      await expect(page.locator("[data-outline-entry]")).toHaveCount(12);

      // The selection has a bar only while something is selected.
      await expect(page.getByRole("group", { name: "Selected entries" })).toHaveCount(0);
      await page.getByRole("checkbox", { name: "Select chapter 2", exact: true }).check();
      await expect(page.getByRole("group", { name: "Selected entries" })).toBeVisible();
      await page.getByRole("button", { name: "Clear the selection" }).click();
      await expect(page.getByRole("group", { name: "Selected entries" })).toHaveCount(0);

      // Add a chapter at the end: it opens in its editor; delete another from its menu, then undo.
      await page.getByRole("button", { name: "Add a chapter at the end", exact: true }).click();
      await expect(entryRow(page, 13).getByLabel("Hypothetical title of chapter 13", { exact: true })).toBeFocused({ timeout: 30_000 });
      await entryRow(page, 13).getByRole("button", { name: "More for chapter 13", exact: true }).click();
      await page.getByRole("menuitem", { name: "Delete from the Synopsis…", exact: true }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: /Delete/ }).last().click();
      await expect(page.locator("[data-outline-entry]")).toHaveCount(12, { timeout: 30_000 });
      await page.getByRole("button", { name: "Undo", exact: true }).click();
      await expect(page.locator("[data-outline-entry]")).toHaveCount(13, { timeout: 30_000 });

      if (screen.touch) {
        // Under a finger: the title of a row and its action are at least 44 px tall.
        for (const locator of [toggle(2), entryRow(page, 2).getByRole("button", { name: "Approve the Synopsis entry of chapter 2", exact: true }), entryRow(page, 2).getByRole("button", { name: "More for chapter 2", exact: true })]) {
          const box = await locator.boundingBox();
          expect(box && box.height >= 43.5, `${await locator.getAttribute("aria-label") ?? "the title"} is 44 px tall`).toBe(true);
        }
      }
      expect(ai.asked, "no AI call").toEqual([]);
      expect(openAi).toEqual([]);
    });
  });
}
