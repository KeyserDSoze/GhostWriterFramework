import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, type StubProvider } from "./helpers/autopilot";
import { describedBook, watchGitHub } from "./helpers/design";

// The Brainstormer of a book in a real browser, on a book kept on this device with GitHub out of reach and a stub provider: its page is in the Profiles of the book, like the
// director's, and its sheet (a name, how bold it is, what it refuses) is saved in the book as brainstormer.md. Nothing goes to GitHub.

test.use({ serviceWorkers: "block" });
test.setTimeout(180_000);

const BOOK = { id: "book-brainstormer", repo: "e2e-local-brainstormer", name: "The Glass Harbor" };
const IDEA = "A harbor town built on glass hides a lie that the tide will tell: a glassmaker's daughter must expose it before the sea wall gives way.";
const SHOTS = process.env.STUDIO_SHOTS_DIR;

type Sheet = { width: number; height: number; scheme: "light" | "dark" };
const SHEETS: Sheet[] = [
  { width: 390, height: 844, scheme: "light" },
  { width: 390, height: 844, scheme: "dark" },
  { width: 1280, height: 800, scheme: "light" },
  { width: 1280, height: 800, scheme: "dark" },
];

/**
 * Captures of what the author sees, on a phone and on a desktop, in the light and in the dark, when `STUDIO_SHOTS_DIR` names a folder (nothing is written otherwise). The page scrolls in a
 * container of its own, so a target taller than the window is shown from its top, a window at a time (at most five).
 */
async function shoot(page: Page, name: string, target?: Locator): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const original = page.viewportSize() ?? { width: 1280, height: 800 };
  for (const sheet of SHEETS) {
    await page.setViewportSize({ width: sheet.width, height: sheet.height });
    await page.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), sheet.scheme === "dark");
    await page.waitForTimeout(400);
    const base = join(SHOTS, `${name}-${sheet.width}x${sheet.height}-${sheet.scheme}`);
    if (!target) {
      await page.screenshot({ path: `${base}.png` });
      continue;
    }
    await target.evaluate((element) => element.scrollIntoView({ block: "start" }));
    const height = await target.evaluate((element) => element.getBoundingClientRect().height);
    const step = sheet.height - 140;
    const shots = Math.min(5, Math.max(1, Math.ceil(height / step)));
    for (let shot = 1; shot <= shots; shot += 1) {
      await page.waitForTimeout(150);
      await page.screenshot({ path: shots === 1 ? `${base}.png` : `${base}-${shot}.png` });
      await target.evaluate((element, by) => {
        let node: HTMLElement | null = element.parentElement;
        while (node && !(node.scrollHeight > node.clientHeight && /(auto|scroll)/.test(getComputedStyle(node).overflowY))) node = node.parentElement;
        node?.scrollBy(0, by);
      }, step);
    }
  }
  await page.setViewportSize(original);
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
}

let ai: StubProvider;

test.beforeAll(async () => { ai = await startProvider({}); });
test.afterAll(async () => { await ai.close(); });

test("the Brainstormer has a page like the director's: its sheet is saved in the book as brainstormer.md", async ({ page }) => {
  const github = watchGitHub(page);
  const book = await describedBook(BOOK, IDEA);
  await seed(page, settingsOf(ai.url, [book]), [book]);
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);

  // The Brainstormer is a member of the Team: the Team row of the menu of the book leads to its page, which leads to the member's own page.
  await page.goto(`app/books/${BOOK.id}`, { waitUntil: "domcontentloaded" });
  const team = page.getByRole("navigation", { name: BOOK.name }).getByRole("link", { name: "Team", exact: true });
  await expect(team).toBeVisible({ timeout: 30_000 });
  await team.click();
  await expect(page).toHaveURL(new RegExp(`/app/books/${BOOK.id}/team$`));
  const entry = page.locator("[data-team-member]").filter({ hasText: "Brainstormer" });
  await expect(entry.first()).toBeVisible({ timeout: 30_000 });
  await entry.first().click();
  await expect(page).toHaveURL(new RegExp(`/app/books/${BOOK.id}/brainstormer$`));
  await expect(page.getByRole("heading", { level: 1, name: "The Brainstormer" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("This book has no Brainstormer of its own yet")).toBeVisible();
  await shoot(page, "brainstormer", page.locator("main"));

  // The sheet: a name, how bold it is, what it refuses. Saving writes the file in the book.
  await page.getByLabel("Name", { exact: true }).fill("Nora Vance");
  await page.getByLabel("Boldness", { exact: true }).fill("9");
  await expect(page.getByRole("slider", { name: "Boldness" })).toHaveAttribute("aria-valuetext", "9 out of 10, proposes the version nobody would write");
  await page.getByLabel("Clichés and devices it refuses").fill("The butler did it\nA dream ending");
  await page.getByRole("button", { name: "Save the Brainstormer" }).click();
  await expect(page.getByRole("status").filter({ hasText: "The Brainstormer is saved" }).first()).toBeVisible({ timeout: 20_000 });
  const [file] = await filesUnder(page, BOOK.repo, "brainstormer.md");
  expect(file.text).toMatch(/^---\n[\s\S]*name: Nora Vance[\s\S]*boldness: 9[\s\S]*- The butler did it\n {2}- A dream ending[\s\S]*---/);
  expect(github, "no request went to GitHub").toEqual([]);
});
