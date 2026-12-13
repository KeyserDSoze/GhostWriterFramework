import { expect, test, type Page } from "@playwright/test";
import { engineModule, openApp, seed, settingsOf, startProvider, waitForAiSettings, type SeedBook, type StubProvider } from "./helpers/autopilot";

// The Copilot knows the page it is on: asked «what can I do with you?» on the Squads, Director and Planning pages it answers from the page's scope, without a
// single call to the model, and the ⓘ of its header lists the same capabilities, offers examples that fill the composer, and closes with Escape before the panel.

test.use({ serviceWorkers: "block" });

const BOOK = { id: "book-scope", repo: "e2e-local-scope", name: "The Glass Harbor" };
const PAGES = [
  { path: "team/squads", scope: "squads", title: "Squads" },
  { path: "director", scope: "director", title: "Director" },
  { path: "planning", scope: "planning-synopsis", title: "Synopsis" },
] as const;

async function book(): Promise<SeedBook> {
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0, title: BOOK.name }));
  return { ...BOOK, files: store.toObject() };
}

let ai: StubProvider;
test.beforeAll(async () => { ai = await startProvider({}); });
test.afterAll(async () => { await ai.close(); });

async function open(page: Page, path: string): Promise<void> {
  const seeded = await book();
  await seed(page, settingsOf(ai.url, [seeded]), [seeded]);
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  await page.goto(`app/books/${BOOK.id}/${path}`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /^Copilot/ }).first().click();
  await expect(page.locator("[data-assistant-mode]")).toBeVisible();
}

for (const { path, scope, title } of PAGES) {
  test(`asked what it can do on ${title}, the Copilot answers from the page's scope with no call to the model`, async ({ page }) => {
    await open(page, path);
    const panel = page.locator("[data-assistant-mode]");
    // In Brainstorm (the Planning pages) the empty chat has Brainstorm's own starting points.
    await expect(panel.locator(`[data-copilot-scope="${scope}"]`).or(panel.locator(`[data-scope-empty="${scope}"]`)).or(panel.locator("[data-brainstorm-starters]")).first()).toBeVisible();
    const before = ai.requests;
    await panel.locator("textarea").fill("What can I do with you?");
    await panel.getByRole("button", { name: "Send" }).click();
    const log = panel.getByRole("log");
    await expect(log).toContainText("what I can do on this page");
    await expect(log).toContainText(/Reads|Proposes|Runs|Opens|Explains/);
    expect(ai.requests, "no call to the model").toBe(before);
  });
}

test("the ⓘ of the header lists what the Copilot can do on the page, an example fills the composer without sending, and Escape closes it before the panel", async ({ page }) => {
  await open(page, "team/squads");
  const panel = page.locator("[data-assistant-mode]");
  const info = panel.getByRole("button", { name: /^What the Copilot can do on / });
  await expect(info).toHaveAttribute("aria-expanded", "false");
  const box = await info.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(32);
  await info.click();
  await expect(info).toHaveAttribute("aria-expanded", "true");
  const popover = page.locator("[data-scope-info-panel]");
  await expect(popover).toBeVisible();
  expect(await popover.locator("[data-capability]").count()).toBeGreaterThan(0);
  const before = ai.requests;
  const example = popover.locator("[data-scope-try]").first();
  if (await example.count()) {
    const text = (await example.innerText()).replace(/^«|»$/g, "");
    await example.click();
    await expect(panel.locator("textarea")).toHaveValue(text);
    await info.click();
  }
  await page.keyboard.press("Escape");
  await expect(popover).toBeHidden();
  await expect(info).toBeFocused();
  await expect(panel).toBeVisible();
  expect(ai.requests, "nothing was sent").toBe(before);
});

test("on every Planning view the Copilot is «Copilot · Brainstorm», with no second pill; the toggle gives the plain Copilot and back, and leaving Planning returns to «Copilot»", async ({ page }) => {
  await open(page, "planning");
  await page.keyboard.press("Escape");
  for (const view of ["planning", "planning/bible", "planning/studio", "planning/network", "planning/memory"]) {
    await page.goto(`app/books/${BOOK.id}/${view}`, { waitUntil: "domcontentloaded" });
    const pill = page.locator("[data-assistant-launch]");
    await expect(pill, view).toHaveText("Copilot · Brainstorm");
    await expect(page.getByRole("button", { name: /^Brainstorming$/ }), "no second pill").toHaveCount(0);
    await expect(page.locator("[data-brainstorm-open], [data-brainstorm-launcher]")).toHaveCount(0);
  }
  await page.locator("[data-assistant-launch]").click();
  const panel = page.locator("[data-assistant-mode]");
  await expect(panel).toHaveAttribute("data-assistant-mode", "brainstorming");
  const toggle = panel.getByRole("radiogroup", { name: "Mode of the Copilot" });
  await expect(toggle.getByRole("radio", { name: "Brainstorm" })).toBeChecked();
  const box = await toggle.getByRole("radio", { name: "Copilot", exact: true }).boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(32);
  await toggle.getByRole("radio", { name: "Copilot", exact: true }).click();
  await expect(panel).toHaveAttribute("data-assistant-mode", "copilot");
  await expect(toggle.getByRole("radio", { name: "Copilot", exact: true })).toBeChecked();
  await toggle.getByRole("radio", { name: "Brainstorm" }).click();
  await expect(panel).toHaveAttribute("data-assistant-mode", "brainstorming");
  await page.keyboard.press("Escape");
  await page.goto(`app/books/${BOOK.id}/team/squads`, { waitUntil: "domcontentloaded" });
  await expect(page.locator("[data-assistant-launch]")).toHaveText("Copilot");
  await page.locator("[data-assistant-launch]").click();
  await expect(page.locator("[data-assistant-mode]")).toHaveAttribute("data-assistant-mode", "copilot");
  await expect(page.locator("[data-mode-toggle]")).toHaveCount(0);
});
