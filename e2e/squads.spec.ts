import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { engineModule, openApp, seed, settingsOf, startProvider, waitForAiSettings, type SeedBook, type StubProvider } from "./helpers/autopilot";

// The Team and its squads, as an author meets them: the Team group of the menu (its Squads and nine members as rows), the Team page with the six stage cards and who is active on the book, and the
// Squads page where a second squad for a family is made, saved in the book and set as the default. On a computer and on a phone.

test.use({ serviceWorkers: "block" });
test.setTimeout(240_000);

const BOOK = { id: "book-squads", repo: "e2e-local-squads", name: "The Glass Harbor" };
const ROOT = `/app/books/${BOOK.id}`;
const SHOTS = process.env.E2E_SHOTS_DIR ?? "";

async function book(): Promise<SeedBook> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0, title: BOOK.name }));
  await engine.writeOutlineBrief(store, { idea: "A harbor town built on glass hides a lie that the tide will tell.", genre: "mystery", audience: "adults", wordsPerScene: 300 });
  const files: Array<{ path: string; content: string; expectedHash: null }> = [];
  for (let number = 1; number <= 3; number += 1) files.push({ path: engine.outlineChapterPath(number), content: engine.serializeOutlineChapter({ number, title: `The Tide ${number}`, body: `Mira follows the lie of the sea wall, step ${number}.`, origin: "author" }), expectedHash: null });
  await store.commit(files, "The book");
  return { ...BOOK, files: store.toObject() };
}

let ai: StubProvider;
test.beforeAll(async () => { ai = await startProvider(); });
test.afterAll(async () => { await ai.close(); });

async function start(page: Page): Promise<void> {
  const seeded = await book();
  await seed(page, settingsOf(ai.url, [seeded]), [seeded]);
  await page.addInitScript(() => { localStorage.setItem("narrarium-onboarding-completed", "1"); });
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
}

async function visit(page: Page, path: string): Promise<void> {
  await page.goto(path.replace(/^\//, ""), { waitUntil: "domcontentloaded" });
  await expect(page.locator("main h1").first()).toBeVisible({ timeout: 30_000 });
}

const menu = (page: Page) => page.getByRole("navigation", { name: BOOK.name });
const shot = async (page: Page, name: string) => { if (!SHOTS) return; mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

test.describe("on a computer", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("the Team group of the menu reaches the Squads and every member, each with a trail back to the Team", async ({ page }) => {
    await start(page);
    await visit(page, `${ROOT}/planning`);
    const toggle = menu(page).getByRole("button", { name: /Team/ });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    const rows = await menu(page).locator(`[id="${await toggle.getAttribute("aria-controls")}"] a`).evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""));
    expect(rows).toHaveLength(10);
    expect(rows[0]).toBe(`${ROOT}/team/squads`);
    for (const href of rows) {
      await page.goto(href.replace(/^\//, ""), { waitUntil: "domcontentloaded" });
      await expect(page.locator("main h1").first(), href).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole("heading", { level: 1, name: "Page not found" }), href).toHaveCount(0);
      await expect(page.getByRole("navigation", { name: "Where you are" }).getByRole("link", { name: "Team" }), href).toBeVisible();
      await expect(menu(page).locator("[aria-current='page']"), href).toHaveAttribute("href", href);
      await expect(menu(page).getByRole("button", { name: /Team/ }), href).toHaveAttribute("aria-expanded", "true");
    }
  });

  test("the Team page shows the six stage cards with the default editorial squads and who is active on the book", async ({ page }) => {
    await start(page);
    await visit(page, `${ROOT}/team`);
    await expect(page.locator("[data-stage-card]")).toHaveCount(6, { timeout: 30_000 });
    for (const stage of ["design-create", "design-validate", "scripting-create", "scripting-validate", "writing-create", "writing-validate"]) await expect(page.locator(`[data-stage-card='${stage}'] [data-round-squad]`)).toHaveText("Complete");
    await expect(page.locator("[data-team-active]")).toHaveCount(9);
    await expect(page.locator("[data-team-active='provocateurs']")).toContainText("default editorial squads");
    await shot(page, "wp4-team-hub");
  });

  test("a second writing squad is made, saved in the book, and set as the default; the Team page and a reload say so", async ({ page }) => {
    await start(page);
    await visit(page, `${ROOT}/team/squads`);
    await expect(page.locator("[data-squad-item]").first()).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("[data-squad-family]")).toHaveCount(3);
    await shot(page, "wp4-squads-builtin");
    await page.locator("[data-squad-item='builtin-writing-minimal']").click();
    await page.getByRole("button", { name: "Duplicate" }).click();
    const name = page.getByLabel("Name", { exact: true });
    await expect(name).toHaveValue("Minimal (copy)");
    await name.fill("Writing — easy");
    await page.getByRole("button", { name: "Save the editorial squad" }).click();
    await expect(page.locator("[data-squad-family='writing'] [data-squad-item^='sq-']")).toHaveText(/Writing — easy/);
    // Zero readers and zero auditors: the round says it in words.
    await expect(page.locator("[data-round-explainer]")).toContainText("Ghostwriter");
    await page.getByRole("button", { name: "Use as the default for Writing" }).click();
    await expect(page.locator("[data-squad-family='writing'] [data-squad-item^='sq-'] [data-squad-default-badge]")).toBeVisible();
    await shot(page, "wp4-squads-editor");
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator("[data-squad-family='writing'] [data-squad-item^='sq-'] [data-squad-default-badge]")).toBeVisible({ timeout: 30_000 });
    await visit(page, `${ROOT}/team`);
    await expect(page.locator("[data-stage-card='writing-create'] [data-round-squad]")).toHaveText("Writing — easy", { timeout: 30_000 });
    await expect(page.locator("[data-stage-card='writing-validate'] [data-round-squad]")).toHaveText("Writing — easy");
    await expect(page.locator("[data-stage-card='design-create'] [data-round-squad]")).toHaveText("Complete");
  });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the Squads page is one column with the lineup folded into accordions, the round in a bar, and nothing wider than the screen", async ({ page }) => {
    await start(page);
    await visit(page, `${ROOT}/team/squads`);
    await expect(page.locator("[data-squad-item]").first()).toBeVisible({ timeout: 30_000 });
    await page.locator("[data-squad-item='builtin-scripting-complete']").click();
    await expect(page.locator("[data-squad-editor]")).toBeVisible();
    const lineup = page.locator("[data-squad-lineup='create']");
    await expect(lineup.getByRole("button", { name: /Who takes part/ })).toHaveAttribute("aria-expanded", "true");
    await expect(lineup.getByRole("button", { name: /^Rounds/ })).toHaveAttribute("aria-expanded", "false");
    await lineup.getByRole("button", { name: /^Rounds/ }).click();
    await expect(lineup.getByLabel("Rounds", { exact: true })).toBeVisible();
    const bar = page.getByRole("button", { name: "How the round will run" });
    await expect(bar).toHaveAttribute("aria-expanded", "false");
    await bar.click();
    await expect(page.locator("[data-round-explainer]")).toBeVisible();
    const wider = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(wider, "no horizontal scroll").toBeLessThanOrEqual(1);
    const small = await page.locator("main").getByRole("button").evaluateAll((buttons) => buttons.filter((button) => { const box = button.getBoundingClientRect(); return box.height > 0 && box.height < 43.5; }).map((button) => button.textContent?.trim().slice(0, 30)));
    expect(small, "buttons shorter than 44 px").toEqual([]);
    await shot(page, "wp4-squads-mobile");
  });

  test("the Team page keeps its cards in one column and the drawer opens the Team group with 44 px rows", async ({ page }) => {
    await start(page);
    await visit(page, `${ROOT}/team`);
    await expect(page.locator("[data-stage-card]")).toHaveCount(6, { timeout: 30_000 });
    const wider = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(wider, "no horizontal scroll").toBeLessThanOrEqual(1);
    await shot(page, "wp4-team-hub-mobile");
    await page.getByRole("button", { name: "Open navigation menu" }).click();
    const drawer = page.getByRole("dialog", { name: "Navigation menu" });
    await expect(drawer.getByRole("link", { name: "Editorial squads", exact: true })).toBeVisible();
    const rows = await drawer.getByRole("link").evaluateAll((links) => links.filter((link) => link.getBoundingClientRect().height > 0).map((link) => Math.round(link.getBoundingClientRect().height)));
    expect(Math.min(...rows), "every row of the menu is at least 44 px tall").toBeGreaterThanOrEqual(44);
    const chevron = drawer.getByRole("button", { name: /Hide the pages of Team/ });
    const box = await chevron.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  });
});
