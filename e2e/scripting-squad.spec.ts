import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, type SeedBook, type StubProvider } from "./helpers/autopilot";

// Spec §11 scenario 7: the Scripting page. «Write the Scripts with the squad» is the primary action of a chapter and the quick Ghostwriter alone sits beside it; the squad round starts in two clicks (the
// squad is chosen, the round explained, Start), runs as the autopilot's pilot, and leaves Scripts with a readers' badge; the quick path leaves a proposal with no vote and says so.

test.use({ serviceWorkers: "block" });
test.setTimeout(300_000);

const BOOK = { id: "book-scripting-squad", repo: "e2e-local-scripting-squad", name: "The Glass Harbor" };
const ROOT = `/app/books/${BOOK.id}`;
const SHOTS = process.env.E2E_SHOTS_DIR ?? "";

async function scriptingBook(): Promise<SeedBook> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore({
    ...seedBookFiles({ chapters: 0, title: BOOK.name }),
    "outline/chapters/001.md": engine.serializeOutlineChapter({ number: 1, title: "Arrival", body: "Mira reaches the harbour and finds the moorings empty.", origin: "author", frontmatter: { design: { scene_plan: [{ title: "The quay", goal: "Mira finds the moorings empty." }, { title: "The lantern", goal: "She sees a light." }] } } }),
  });
  const outline = await engine.parseOutline(await store.readMany([...store.files.keys()].filter((path: string) => path.startsWith("outline/"))));
  await engine.consolidateUnits(store, { level: "design", units: engine.designUnits(outline), now: new Date("2026-12-02T10:00:00.000Z") });
  return { ...BOOK, files: store.toObject() };
}

let ai: StubProvider;
test.beforeAll(async () => { ai = await startProvider(); });
test.afterAll(async () => { await ai.close(); });

const shot = async (page: Page, name: string) => { if (!SHOTS) return; mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

test("the Scripting page: the squad round in two clicks leaves Scripts with a readers' badge; the quick path has no vote", async ({ page }) => {
  const book = await scriptingBook();
  await seed(page, settingsOf(ai.url, [book]), [book]);
  await page.addInitScript(() => { localStorage.setItem("narrarium-onboarding-completed", "1"); });
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  await page.setViewportSize({ width: 1280, height: 900 });

  await page.goto(`app/books/${BOOK.id}/scripting/1`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { level: 1, name: "Chapter 1 — Arrival" })).toBeVisible({ timeout: 30_000 });
  const actions = page.getByRole("toolbar", { name: "Actions of the chapter's Scripts" });
  const buttons = actions.getByRole("button");
  await expect(buttons.first()).toHaveText("Write the Scripts with the editorial squad");
  await expect(actions.getByRole("button", { name: "Quick: Ghostwriter alone", exact: true })).toBeVisible();
  await expect(page.locator("[data-scripting-quick-note]")).toHaveText("No discussion, no readers: a proposal to compare.");
  await shot(page, "wp6-scripting-toolbar");

  // Click 1: the squad round opens already showing the default squad and the round in words.
  await buttons.first().click();
  const dialog = page.getByRole("dialog", { name: "Write the Scripts with the editorial squad" });
  await expect(dialog.getByLabel("Editorial squad", { exact: true })).toHaveValue("builtin-scripting-complete", { timeout: 30_000 });
  await expect(dialog.locator("[data-round-explainer='scripting-create']")).toBeVisible({ timeout: 30_000 });
  await dialog.getByLabel("Editorial squad", { exact: true }).selectOption("builtin-scripting-light");
  await expect(dialog.locator("[data-round-explainer='scripting-create']")).toContainText("Light");
  await shot(page, "wp6-squad-round-dialog");

  // Click 2: Start. The pilot carries the round out; the chapter leaves Scripts with a vote.
  await dialog.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.locator("[data-scripting-squad-started]")).toContainText("Started", { timeout: 60_000 });
  await expect.poll(async () => (await filesUnder(page, BOOK.repo, "scripts/")).length, { timeout: 240_000, intervals: [1000] }).toBeGreaterThan(0);
  await page.reload({ waitUntil: "domcontentloaded" });
  const badge = page.locator("[data-script-score='vote']").first();
  await expect(badge).toBeVisible({ timeout: 60_000 });
  await expect(badge).toContainText("Readers");
  await shot(page, "wp6-scripting-squad-badge");

  // The quick path: a proposal of the Ghostwriter alone, with no vote, said in words.
  await actions.getByRole("button", { name: "Quick: Ghostwriter alone", exact: true }).click();
  const quick = page.getByRole("dialog", { name: "Generate scene scripts" });
  await quick.getByRole("radio", { name: /^Every scene/ }).check();
  await quick.getByRole("button", { name: "Generate", exact: true }).click();
  const proposal = page.locator("[data-script-proposal]").first();
  await expect(proposal.locator("[data-script-score='none']").first()).toContainText("No vote", { timeout: 120_000 });
  await shot(page, "wp6-scripting-quick-novote");
});

test("the Scripting hub offers the squad for every chapter first, and the mobile launcher fits a phone", async ({ page }) => {
  const book = await scriptingBook();
  await seed(page, settingsOf(ai.url, [book]), [book]);
  await page.addInitScript(() => { localStorage.setItem("narrarium-onboarding-completed", "1"); });
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`app/books/${BOOK.id}/scripting`, { waitUntil: "domcontentloaded" });
  const squad = page.getByRole("button", { name: "Write the Scripts of every chapter with the editorial squad" });
  await expect(squad).toBeVisible({ timeout: 30_000 });
  expect((await squad.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await squad.click();
  const dialog = page.getByRole("dialog", { name: "Write the Scripts with the editorial squad" });
  await expect(dialog.getByRole("button", { name: "Start", exact: true })).toBeVisible({ timeout: 30_000 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  expect(overflow).toBe(false);
  await shot(page, "wp6-squad-round-dialog-mobile");
});
