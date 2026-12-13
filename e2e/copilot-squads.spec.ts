import { expect, test, type Page } from "@playwright/test";
import { engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, type SeedBook, type StubProvider } from "./helpers/autopilot";

// The Copilot on the Squads page, on a book kept on this device with GitHub out of reach: the author asks in words, reviews the squad rows, applies, and the page shows the
// result — a squad created, duplicated, edited, made the default and deleted; a built-in squad is refused; a squad file changed elsewhere meanwhile is a conflict, not an overwrite.
// The model calls tools: its turn is the forced function `copilot_turn`.

test.use({ serviceWorkers: "block" });
test.setTimeout(240_000);

const BOOK = { id: "book-squads-copilot", repo: "e2e-local-squads-copilot", name: "The Glass Harbor" };

async function book(): Promise<SeedBook> {
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0, title: BOOK.name }));
  return { ...BOOK, files: store.toObject() };
}

let next: { reply: string; calls: Array<{ tool: string; args: unknown }> } = { reply: "", calls: [] };
let ai: StubProvider;
test.beforeAll(async () => { ai = await startProvider({ answers: { copilot_turn: () => next } }); });
test.afterAll(async () => { await ai.close(); });

function watchGitHub(page: Page): string[] {
  const requests: string[] = [];
  page.on("request", (request) => { if (/^https:\/\/(?:api\.)?github\.com\//.test(request.url())) requests.push(`${request.method()} ${request.url()}`); });
  void page.route(/^https:\/\/(?:api\.)?github\.com\//, (route) => route.abort("internetdisconnected"));
  return requests;
}

async function start(page: Page): Promise<void> {
  const seeded = await book();
  await seed(page, settingsOf(ai.url, [seeded]), [seeded]);
  await page.addInitScript(() => { localStorage.setItem("narrarium-onboarding-completed", "1"); });
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  await page.goto(`app/books/${BOOK.id}/team/squads`, { waitUntil: "domcontentloaded" });
  await expect(page.locator("[data-squad-item]").first()).toBeVisible({ timeout: 30_000 });
}

async function closeCopilot(page: Page): Promise<void> {
  const panel = page.locator('[data-assistant-mode="copilot"]');
  await expect(async () => {
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
}

/** Opens the Copilot, asks for something, and returns the review of the squads. */
async function ask(page: Page, prompt: string, reply: typeof next) {
  next = reply;
  const panel = page.locator('[data-assistant-mode="copilot"]');
  if (!(await panel.isVisible())) await page.getByRole("button", { name: "Copilot", exact: true }).click();
  await expect(panel).toBeVisible();
  const before = await panel.locator('[data-page-review="squads"]').count();
  await panel.locator("textarea").fill(prompt);
  await panel.getByRole("button", { name: "Send" }).click();
  const review = panel.locator('[data-page-review="squads"]').nth(before);
  await expect(review).toBeVisible({ timeout: 30_000 });
  return review;
}

const squadFiles = async (page: Page) => (await filesUnder(page, BOOK.repo, "editorial/squads/")).filter((file) => !file.path.endsWith("_defaults.yml"));

test("on the Squads page the Copilot creates, duplicates, edits, makes default and deletes squads; a built-in one is refused", async ({ page }) => {
  const github = watchGitHub(page);
  await start(page);

  // Create: a scripting squad with three readers; nothing is written before Apply.
  let review = await ask(page, "Create a squad for scripting called Quick scripts with three readers and two rounds", { reply: "Here it is.", calls: [{ tool: "propose_squad_changes", args: { create: [{ name: "Quick scripts", family: "scripting", set: { create: { readers: { mode: "auto", count: 3 }, round: { count: 2 } } } }] } }] });
  await expect(review.locator('tr[data-change="created"]')).toContainText("Quick scripts");
  expect(await squadFiles(page), "nothing is written yet").toEqual([]);
  await review.getByRole("button", { name: "Apply" }).click();
  await expect(review.getByRole("status")).toContainText("Applied", { timeout: 20_000 });
  const created = await squadFiles(page);
  expect(created).toHaveLength(1);
  expect(created[0].text).toContain("name: Quick scripts");
  expect(created[0].text).toMatch(/family: scripting/);

  // Duplicate a built-in one, and refuse to change another built-in one.
  review = await ask(page, "Duplicate the Light writing squad as My light", { reply: "Done.", calls: [{ tool: "propose_squad_changes", args: { duplicate: [{ squad: "builtin-writing-light", name: "My light" }] } }] });
  await review.getByRole("button", { name: "Apply" }).click();
  await expect(review.getByRole("status")).toContainText("Applied", { timeout: 20_000 });
  expect((await squadFiles(page)).map((file) => file.text).join("\n")).toContain("name: My light");

  // Edit, make default, delete: one squad of the author's own.
  review = await ask(page, "Rename My light to Light v2 and make it the default for writing", { reply: "Done.", calls: [{ tool: "propose_squad_changes", args: { update: [{ squad: "My light", set: { name: "Light v2" } }], setDefault: [{ family: "writing", squad: "My light" }] } }] });
  await expect(review.locator('tr[data-change="edited"]')).toHaveCount(2);
  await review.getByRole("button", { name: "Apply" }).click();
  await expect(review.getByRole("status")).toContainText("Applied", { timeout: 20_000 });
  const defaults = (await filesUnder(page, BOOK.repo, "editorial/squads/")).find((file) => file.path.endsWith("_defaults.yml"));
  expect(defaults?.text).toMatch(/writing: sq-[0-9a-f]{8}/);
  await closeCopilot(page);
  // Three families each show their default; the renamed squad is the writing one.
  await expect(page.getByRole("button", { name: "Light v2 Default" }).locator("[data-squad-default-badge]")).toContainText(/Default/, { timeout: 20_000 });

  review = await ask(page, "Delete the squad Light v2 and the built-in Complete writing squad", { reply: "Done.", calls: [{ tool: "propose_squad_changes", args: { remove: ["Light v2", "builtin-writing-complete"] } }] });
  await expect(review.locator('tr[data-change="removed"]')).toContainText("Light v2");
  await review.getByRole("button", { name: "Apply" }).click();
  await expect(review.getByRole("status")).toContainText("Applied", { timeout: 20_000 });
  expect((await squadFiles(page)).map((file) => file.text).join("\n")).not.toContain("Light v2");
  const afterDefaults = (await filesUnder(page, BOOK.repo, "editorial/squads/")).find((file) => file.path.endsWith("_defaults.yml"));
  expect(afterDefaults?.text ?? "").toContain("builtin-writing-complete");

  expect(github, "no request went to GitHub").toEqual([]);
});

test("a squad file changed elsewhere after the proposal is a conflict the author decides, not an overwrite", async ({ page }) => {
  await start(page);
  const review = await ask(page, "Make the Light writing squad the default for writing", { reply: "Done.", calls: [{ tool: "propose_squad_changes", args: { setDefault: [{ family: "writing", squad: "builtin-writing-light" }] } }] });
  await expect(review.locator('tr[data-change="edited"]')).toContainText("Light");
  // The defaults are changed on the page meanwhile.
  await closeCopilot(page);
  await page.locator('[data-squad-item="builtin-writing-minimal"]').click();
  await page.getByRole("button", { name: /Use as the default for Writing/ }).click();
  await expect(page.locator('[data-squad-item="builtin-writing-minimal"] [data-squad-default-badge]')).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Copilot", exact: true }).click();
  const panel = page.locator('[data-assistant-mode="copilot"]');
  await panel.locator('[data-page-review="squads"]').getByRole("button", { name: "Apply" }).click();
  await expect(panel.locator("[data-apply-conflict]")).toBeVisible({ timeout: 20_000 });
  const defaults = (await filesUnder(page, BOOK.repo, "editorial/squads/")).find((file) => file.path.endsWith("_defaults.yml"));
  expect(defaults?.text).toContain("builtin-writing-minimal");
});
