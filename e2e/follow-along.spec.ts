import { expect, test, type Page } from "@playwright/test";
import { bookFiles, openApp, seed, settingsOf, startAutopilot, startProvider, waitForAiSettings, waitForAutopilot, type SeedBook, type StubProvider } from "./helpers/autopilot";

// «Follow» and «Follow along»: from the live panel the author goes to the page the autopilot works on, and a mode keeps the page there while the run moves from one chapter
// to the next, without ever moving it under the author's hands and with one tap to stop. The run is the real autopilot of this browser, with a stub AI that takes its time.
// Every check reads a mark left on the document (a reload loses it): following is a move inside the app, never a reload.

test.use({ serviceWorkers: "block" });
test.describe.configure({ mode: "serial" });
test.setTimeout(240_000);

const GLASS = { id: "book-glass", repo: "e2e-local-glass", name: "The Glass Harbor" };

let ai: StubProvider;

test.beforeAll(async () => { ai = await startProvider({ delayMs: 1000, chapters: 2, scenes: 2 }); });
test.afterAll(async () => { await ai.close(); });

const launcher = (page: Page) => page.getByRole("button", { name: /^Show what the autopilot is doing/ });
const strip = (page: Page) => page.getByRole("region", { name: "Follow along" });
const panel = (page: Page) => page.getByRole("region", { name: "Autopilot live" }).or(page.getByRole("dialog", { name: "Autopilot live" }));
const path = (page: Page) => new URL(page.url()).pathname;

/** A run of «The Glass Harbor» in this browser, with a mark on the document that only a reload takes away; the page is the library, reached from inside the app. */
async function runningBook(page: Page): Promise<void> {
  const books: SeedBook[] = [{ ...GLASS, files: await bookFiles("A harbor town built on glass hides a lie that the tide will tell.", 2) }];
  await seed(page, settingsOf(ai.url, books), books);
  // A document navigation would ask to leave a page whose autopilot runs: a dialog the specs would have to answer.
  page.on("dialog", (dialog) => { void dialog.dismiss(); });
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  await startAutopilot(page, GLASS.id, { waitForPlanning: true });
  await waitForAutopilot(page, GLASS.repo, ["running"]);
  await page.evaluate(() => { (window as unknown as { __documentMark: string }).__documentMark = "the same document"; });
  await goTo(page, "/app/books");
  await expect(page).toHaveURL(/\/app\/books$/);
}

/** A move inside the app, as the router makes one (a phone has its menu behind a button, a spec needs no menu). */
const goTo = (page: Page, where: string) => page.evaluate((to) => { window.history.pushState({}, "", to); window.dispatchEvent(new PopStateEvent("popstate")); }, where);

const sameDocument = async (page: Page, where: string) => expect(await page.evaluate(() => (window as unknown as { __documentMark?: string }).__documentMark ?? null), `${where}: the same document`).toBe("the same document");

async function openPanel(page: Page): Promise<void> {
  // On a phone the floating buttons are one button (the tools) until it is opened, and the launcher of the panel is one of them.
  const tools = page.locator("[data-tools-toggle]");
  await expect.poll(async () => (await launcher(page).isVisible()) || (await tools.isVisible())).toBe(true);
  if (!(await launcher(page).isVisible())) await tools.click();
  if ((await launcher(page).getAttribute("aria-expanded")) !== "true") await launcher(page).click();
  await expect(panel(page)).toBeVisible();
}

test("«Follow» opens the page of the step; «Follow along» keeps the page where the run works, from the Synopsis to each chapter, and one tap stops it", async ({ page }) => {
  await runningBook(page);
  await openPanel(page);

  // «Follow»: the page of the step that runs now, inside the app.
  const follow = panel(page).getByRole("link", { name: /^Follow: / }).first();
  await expect(follow).toBeVisible();
  await follow.click();
  await expect(page).toHaveURL(/\/app\/books\/book-glass\/(planning|chapters\/001-[^/]+)/);
  await sameDocument(page, "Follow");

  // «Follow along»: the strip stands at the top of the page, and the page goes to the chapters as the run writes them.
  await panel(page).getByRole("button", { name: "Follow along" }).click();
  await expect(strip(page)).toBeVisible();
  await expect(strip(page)).toContainText("Following the autopilot:");
  await expect.poll(() => path(page), { timeout: 120_000, message: "the page goes to the first chapter" }).toMatch(/\/chapters\/001-[^/]+(\/paragraphs\/\d{3})?$/);
  await expect.poll(() => path(page), { timeout: 120_000, message: "and to the second" }).toMatch(/\/chapters\/002-[^/]+(\/paragraphs\/\d{3})?$/);
  await sameDocument(page, "Follow along");
  await expect(strip(page)).toHaveAttribute("data-follow-along", "on");

  // One tap, and the page stays where it is while the run goes on.
  await strip(page).getByRole("button", { name: "Stop following" }).click();
  await expect(strip(page)).toHaveAttribute("data-follow-along", "stopped");
  await expect(strip(page)).toContainText("Stopped following the autopilot.");
  const stayed = path(page);
  const before = ai.requests;
  await expect.poll(() => ai.requests, { timeout: 30_000, message: "the run goes on" }).toBeGreaterThan(before + 2);
  expect(path(page), "the page does not move once it stopped").toBe(stayed);
  await strip(page).getByRole("button", { name: "Close" }).click();
  await expect(strip(page)).toHaveCount(0);
  await expect(panel(page).getByRole("button", { name: "Follow along" })).toHaveAttribute("aria-pressed", "false");
});

test("«Follow along» does not move a page that has changes that were not saved: it says so, and goes when the author chooses; and it stops when the author goes elsewhere", async ({ page }) => {
  await runningBook(page);

  // The author is writing in a page of the book: the director's persona has changes that were not saved.
  await goTo(page, "/app/books/book-glass/director");
  const persona = page.locator("#director-persona");
  await expect(persona).toBeVisible();
  await persona.fill("A director who never moves the page under my hands.");

  await openPanel(page);
  await panel(page).getByRole("button", { name: "Follow along" }).click();
  await expect(strip(page)).toContainText("You have unsaved changes here, so the page stays.");
  const go = strip(page).getByRole("button", { name: /^Go to / });
  await expect(go).toBeVisible();

  // The run goes on, and the page stays, with what the author wrote.
  const before = ai.requests;
  await expect.poll(() => ai.requests, { timeout: 30_000 }).toBeGreaterThan(before + 3);
  expect(path(page)).toBe("/app/books/book-glass/director");
  await expect(persona).toHaveValue("A director who never moves the page under my hands.");

  // The author goes: the app asks before it loses the changes, as it always does; the author keeps them.
  const asked: string[] = [];
  page.removeAllListeners("dialog");
  page.on("dialog", (dialog) => { asked.push(dialog.type()); void dialog.dismiss(); });
  await go.click();
  await expect.poll(() => asked.length).toBeGreaterThan(0);
  expect(path(page)).toBe("/app/books/book-glass/director");
  await expect(persona).toHaveValue("A director who never moves the page under my hands.");
  await expect(strip(page)).toHaveAttribute("data-follow-along", "on");

  // Now the author goes elsewhere themselves: it stops following, and says so.
  page.removeAllListeners("dialog");
  page.on("dialog", (dialog) => { void dialog.accept(); });
  await page.getByRole("link", { name: "All books" }).first().click();
  await expect(page).toHaveURL(/\/app\/books$/);
  await expect(strip(page)).toHaveAttribute("data-follow-along", "moved-away");
  await expect(strip(page)).toContainText("You went to another page: stopped following the autopilot.");
  const stayed = path(page);
  const requests = ai.requests;
  await expect.poll(() => ai.requests, { timeout: 30_000 }).toBeGreaterThan(requests + 2);
  expect(path(page), "it does not pull the author back").toBe(stayed);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the panel is a sheet that closes when «Follow» leads out of it, and the strip and its stop are in reach of a finger", async ({ page }) => {
    await runningBook(page);
    await openPanel(page);
    const sheet = page.getByRole("dialog", { name: "Autopilot live" });
    await expect(sheet).toBeVisible();

    // «Follow along» from the sheet: the strip is behind it until the sheet is closed, and the page does not move under it.
    await sheet.getByRole("button", { name: "Follow along" }).click();
    await sheet.getByRole("link", { name: /^Follow: / }).first().click();
    await expect(sheet).toHaveCount(0);
    await expect(page).toHaveURL(/\/app\/books\/book-glass\/(planning|chapters\/001-[^/]+)/);
    await sameDocument(page, "Follow on a phone");

    await expect(strip(page)).toBeVisible();
    const stop = strip(page).getByRole("button", { name: "Stop following" });
    const box = await stop.boundingBox();
    expect(box?.height ?? 0, "a target a finger can hit").toBeGreaterThanOrEqual(44);
    const stripBox = await strip(page).boundingBox();
    expect((stripBox?.x ?? -1) + (stripBox?.width ?? 0), "the strip fits the screen").toBeLessThanOrEqual(390);
    const scrolls = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
    expect(scrolls, "the page does not scroll sideways").toBe(true);

    await stop.click();
    await expect(strip(page)).toHaveAttribute("data-follow-along", "stopped");
  });
});
