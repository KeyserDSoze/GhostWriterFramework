import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { engineModule, openApp, seed, settingsOf, startProvider, waitForAiSettings, type SeedBook, type StubProvider } from "./helpers/autopilot";
import { watchGitHub } from "./helpers/design";
import { boxOf, expectNoOverlap, expectOnScreen, type Box } from "./helpers/layout";

// #136: the top bar of a phone in portrait shows the essentials only (the menu, the title, the one status indicator, «More» and the account); the costs, the branch, the repository and the
// panels are one tap away in a sheet, and a tap in it opens the detail. Wider than a phone, the bar keeps everything where it was. Every control is reachable with the keyboard and named.

test.use({ serviceWorkers: "block", hasTouch: true, isMobile: true });
test.setTimeout(180_000);

const BOOK = { id: "book-header", repo: "e2e-header", name: "Glass Harbor" };
const GITHUB = { owner: "KeyserDSoze", repo: "GlassHarbor", branch: "feature/the-long-tide", token: "e2e-github-token" };
const SHOTS = process.env.MOBILE_SHOTS_DIR;
const SCREENS = [{ width: 390, height: 844 }, { width: 360, height: 740 }] as const;

async function githubBook(): Promise<SeedBook> {
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0, title: BOOK.name }));
  return { ...BOOK, files: store.toObject(), github: GITHUB };
}

let ai: StubProvider;
test.beforeAll(async () => { ai = await startProvider({}); });
test.afterAll(async () => { await ai.close(); });

async function shoot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const original = page.viewportSize()!;
  for (const scheme of ["light", "dark"] as const) {
    await page.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), scheme === "dark");
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(SHOTS, `${name}-${original.width}x${original.height}-${scheme}.png`) });
  }
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
}

/** The app on a book kept on GitHub, with GitHub out of reach, and money spent today: what the top bar of the owner's phone shows. */
async function open(page: Page, path = `app/books/${BOOK.id}`): Promise<void> {
  watchGitHub(page);
  const book = await githubBook();
  await seed(page, settingsOf(ai.url, [book]), [book]);
  await page.addInitScript(() => { window.__NARRARIUM_ENABLE_E2E_BRIDGE__ = true; localStorage.setItem("narrarium-onboarding-completed", "1"); });
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  await page.goto(path, { waitUntil: "domcontentloaded" });
  await expect(page.locator("header")).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => window.__narrariumE2e!.recordSpend(22.42));
  await expect(page.locator("[data-costs-indicator]").or(page.getByRole("button", { name: /^More:/ }))).toBeVisible({ timeout: 30_000 });
}

/** The controls the top bar holds, in the order of the screen: buttons, links and menus, whatever they are named. */
const barControls = (page: Page) => page.locator("header button:visible, header a:visible");

for (const screen of SCREENS) {
  test.describe(`${screen.width}x${screen.height} portrait`, () => {
    test.use({ viewport: screen });

    test("the bar holds the essentials: the menu, the book's title, one status indicator, More and the account", async ({ page }) => {
      await open(page);
      await expect(page.locator("[data-topbar-title]")).toHaveText(BOOK.name);
      const title = page.locator("[data-topbar-title]");
      expect(await title.evaluate((element) => element.scrollWidth <= element.clientWidth + 1), "the title is not cut when there is room").toBe(true);
      const controls = await barControls(page).all();
      const names: string[] = [];
      const boxes: Array<[string, Box]> = [];
      for (const control of controls) {
        const name = ((await control.getAttribute("aria-label")) ?? (await control.innerText())).trim();
        names.push(name);
        boxes.push([name, await boxOf(control)]);
      }
      expect(controls.length, `the bar has at most five controls (saw: ${names.join(" | ")})`).toBeLessThanOrEqual(5);
      expect(names.some((name) => /^More:/.test(name)), "and one of them is More").toBe(true);
      for (const hidden of ["data-costs-indicator", "data-testid=branch-button", "data-testid=repository-pill"]) {
        expect(await page.locator(`header [${hidden.includes("=") ? hidden.replace("=", '="') + '"' : hidden}]`).count(), `${hidden} is in the sheet, not in the bar`).toBe(0);
      }
      expectOnScreen(page, boxes);
      expectNoOverlap(boxes);
      for (const [name, box] of boxes) expect(Math.min(box.width, box.height), `${name} is a target a finger can hit`).toBeGreaterThanOrEqual(32);
      await shoot(page, "header");
    });

    test("More opens the rest, and a tap in it opens the detail: the costs, the branch, the repository, the panels", async ({ page }) => {
      await open(page);
      const more = page.getByRole("button", { name: /^More:/ });
      await more.click();
      const sheet = page.getByRole("dialog", { name: "More" });
      await expect(sheet).toBeVisible();
      await expect(sheet.locator("[data-more-section]")).toHaveCount(4, { timeout: 15_000 });
      await shoot(page, "header-more");
      expect(await sheet.locator("[data-more-section]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-more-section")))).toEqual(["costs", "branch", "repository", "panels"]);
      await expect(sheet.locator("[data-costs-indicator]")).toContainText("22");
      const size = page.viewportSize()!;
      const sheetBox = await boxOf(sheet);
      expectOnScreen(page, [["the sheet", sheetBox]]);
      expect(sheetBox.bottom, "the sheet rests on the bottom of the screen").toBeGreaterThanOrEqual(size.height - 1);
      const overflow = await sheet.evaluate((element) => [...element.querySelectorAll("*")].filter((node) => node.getBoundingClientRect().right > element.getBoundingClientRect().right + 1).length);
      expect(overflow, "nothing leaves the sheet on the right").toBe(0);
      const rows: Array<[string, Box]> = [];
      for (const control of await sheet.locator("button:visible, a:visible").all()) {
        const box = await boxOf(control);
        const name = ((await control.getAttribute("aria-label")) ?? (await control.innerText())).trim();
        rows.push([name, box]);
        expect(box.height, `${name} is a target a finger can hit`).toBeGreaterThanOrEqual(32);
      }
      expectNoOverlap(rows);
      // The branch is its name, in words, and opens the switcher.
      await expect(sheet.getByTestId("branch-button")).toContainText(GITHUB.branch);
      await sheet.getByTestId("branch-button").click();
      await expect(sheet).toBeHidden();
      await expect(page.getByRole("dialog").first()).toBeVisible();
      await page.keyboard.press("Escape");
      // The panels: the dossier is one tap away, and the floating buttons can be hidden from here.
      await more.click();
      await sheet.getByRole("button", { name: "Hide floating buttons" }).click();
      await expect(page.locator("[data-tools-toggle]")).toHaveCount(0);
      await sheet.getByRole("button", { name: "Show floating buttons" }).click();
      await expect(page.locator("[data-tools-toggle]")).toHaveCount(1);
      await sheet.getByRole("button", { name: "Dossier" }).click();
      await expect(sheet).toBeHidden();
      await expect(page.getByRole("dialog").filter({ has: page.getByPlaceholder(/Search characters/i) })).toBeVisible();
    });

    test("with the keyboard: More takes the focus into the sheet, Escape closes it and gives the focus back", async ({ page }) => {
      await open(page);
      const more = page.getByRole("button", { name: /^More:/ });
      await more.focus();
      await page.keyboard.press("Enter");
      const sheet = page.getByRole("dialog", { name: "More" });
      await expect(sheet).toBeVisible();
      expect(await sheet.evaluate((element) => element.contains(document.activeElement)), "the focus is in the sheet").toBe(true);
      await page.keyboard.press("Escape");
      await expect(sheet).toBeHidden();
      await expect(more).toBeFocused();
    });
  });
}

test.describe("wider than a phone the bar keeps everything where it was", () => {
  for (const viewport of [{ width: 844, height: 390 }, { width: 768, height: 1024 }, { width: 1280, height: 800 }]) {
    test(`${viewport.width}x${viewport.height}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await open(page);
      await expect(page.locator("header [data-costs-indicator]")).toBeVisible();
      await expect(page.locator("header").getByTestId("branch-button")).toBeVisible();
      await expect(page.locator("header").getByRole("button", { name: /^More:/ })).toHaveCount(0);
      await expect(page.locator("header").getByRole("button", { name: "Dossier" })).toBeVisible();
    });
  }
});
