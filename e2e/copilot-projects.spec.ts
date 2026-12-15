import { expect, test, type Page } from "@playwright/test";
import { openApp, seed, settingsOf, startProvider, waitForAiSettings, type StubProvider } from "./helpers/autopilot";

// The Copilot manages projects and sagas with the same functions the pages run, on a device with no account and GitHub out of reach: «a saga with its first volume» is ONE card
// that creates the project, the saga and the book; on the saga's page «add a second volume» is a card that adds the book in one change; taking a volume out keeps its folder.
// Every change is a card the author confirms: nothing is written before. The model calls tools: its turn is the forced function `copilot_turn`.

test.use({ serviceWorkers: "block" });
test.setTimeout(240_000);

let next: { reply: string; calls: Array<{ tool: string; args: unknown }> } = { reply: "", calls: [] };
let ai: StubProvider;
test.beforeAll(async () => { ai = await startProvider({ answers: { copilot_turn: () => next } }); });
test.afterAll(async () => { await ai.close(); });

const repositoryFiles = (page: Page) => page.evaluate(() => new Promise<Array<{ path: string; text: string }>>((resolveFiles) => {
  const open = indexedDB.open("narrarium-local-repositories");
  open.onsuccess = () => {
    const db = open.result;
    const all = db.transaction("files", "readonly").objectStore("files").getAll();
    all.onsuccess = () => {
      db.close();
      resolveFiles((all.result as Array<{ path: string; text: string; status?: string }>).filter((entry) => entry.status !== "deleted").map((entry) => ({ path: entry.path, text: entry.text })));
    };
  };
}));

async function closeCopilot(page: Page): Promise<void> {
  const panel = page.locator('[data-assistant-mode="copilot"]');
  await expect(async () => {
    if (await panel.isVisible()) await panel.locator("textarea").click({ timeout: 2_000 });
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
}

/** Opens the Copilot (once), asks for something, and returns the card that comes back (the nth of the chat). */
async function ask(page: Page, prompt: string, reply: typeof next, cardIndex: number) {
  next = reply;
  const panel = page.locator('[data-assistant-mode="copilot"]');
  if (!(await panel.isVisible())) await page.getByRole("button", { name: "Copilot", exact: true }).click();
  await expect(panel).toBeVisible();
  await panel.locator("textarea").fill(prompt);
  await panel.getByRole("button", { name: "Send" }).click();
  const card = panel.locator("[data-project-action]").nth(cardIndex);
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card).toHaveAttribute("data-saga-action", "pending");
  return { card, panel };
}

test("the Copilot creates a saga with its first volume in ONE card, then adds a volume and takes it out, offline", async ({ page }) => {
  const github: string[] = [];
  page.on("request", (request) => { if (/^https:\/\/(?:api\.)?github\.com\//.test(request.url())) github.push(request.url()); });
  await page.route(/^https:\/\/(?:api\.)?github\.com\//, (route) => route.abort("internetdisconnected"));
  await seed(page, settingsOf(ai.url, []), []);
  await page.addInitScript(() => { localStorage.setItem("narrarium-onboarding-completed", "1"); });
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);

  // One request, ONE card: the project, the saga and the first book together.
  let { card, panel } = await ask(page, "Create a saga The Story of Names with the first volume Alessandro", { reply: "Here is the plan: a saga with its first volume.", calls: [{ tool: "propose_create_saga", args: { title: "The Story of Names", language: "en", books: ["Alessandro"] } }] }, 0);
  await expect(panel.locator("[data-project-action]")).toHaveCount(1);
  await expect(panel.locator("strong", { hasText: "Create the project «The Story of Names» with a saga and its first book" })).toBeVisible();
  expect(await repositoryFiles(page), "nothing is written before the confirm").toEqual([]);
  for (const name of ["Create the project", "Cancel"]) expect((await card.getByRole("button", { name }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await card.getByRole("button", { name: "Create the project" }).click();
  await expect(card).toHaveAttribute("data-saga-action", "done", { timeout: 60_000 });
  const created = await repositoryFiles(page);
  expect(created.map((file) => file.path)).toEqual(expect.arrayContaining(["project.md", "sagas/saga_001/saga.md", "books/book_001/book.md"]));
  expect(created.find((file) => file.path === "sagas/saga_001/saga.md")!.text).toContain("title: Alessandro");
  expect(created.find((file) => file.path === "books/book_001/book.md")!.text).toMatch(/^language: en$/m);
  expect(created.find((file) => file.path === "books/book_001/book.md")!.text).toMatch(/^saga: saga:sg-/m);

  // Where the card leads: the saga, with its volume.
  await card.getByRole("button", { name: "Open the saga" }).click();
  await page.waitForURL(/\/app\/books\/[^/]+\/saga$/, { timeout: 30_000 });
  await closeCopilot(page);
  const volumes = page.getByRole("list", { name: "Volumes in reading order" }).getByRole("listitem");
  await expect(volumes).toHaveCount(1, { timeout: 30_000 });
  await expect(volumes.first()).toContainText("Alessandro");

  // On the saga's page: a second volume, one card, one change, in the project's language.
  ({ card, panel } = await ask(page, "Add a second volume called Marta", { reply: "I add it.", calls: [{ tool: "propose_add_book", args: { title: "Marta" } }] }, 1));
  await expect(panel.locator("li", { hasText: "Folder: books/book_002" })).toBeVisible();
  await expect(panel.locator("li", { hasText: "Language: en (the project's)" })).toBeVisible();
  expect((await repositoryFiles(page)).some((file) => file.path === "books/book_002/book.md"), "nothing is written before the confirm").toBe(false);
  await card.getByRole("button", { name: "Add the book" }).click();
  await expect(card).toHaveAttribute("data-saga-action", "done", { timeout: 60_000 });
  await closeCopilot(page);
  await expect(volumes).toHaveCount(2, { timeout: 30_000 });
  await expect(volumes.nth(1)).toContainText("Marta");
  const added = await repositoryFiles(page);
  expect(added.find((file) => file.path === "books/book_002/book.md")!.text).toMatch(/^language: en$/m);
  expect(added.find((file) => file.path === "project.md")!.text).toContain("folder: book_002");
  expect(added.find((file) => file.path === "sagas/saga_001/saga.md")!.text).toContain("title: Marta");

  // Taking Marta out: the card, then the book and every file stay.
  ({ card, panel } = await ask(page, "Take the volume Marta out of this saga", { reply: "I take it out.", calls: [{ tool: "propose_remove_volume", args: { volume: "Marta" } }] }, 2));
  await expect(panel.locator("li", { hasText: "The book and every file of it stay" })).toBeVisible();
  await card.getByRole("button", { name: "Take it out of the saga" }).click();
  await expect(card).toHaveAttribute("data-saga-action", "done", { timeout: 60_000 });
  const removed = await repositoryFiles(page);
  const sagaText = removed.find((file) => file.path === "sagas/saga_001/saga.md")!.text;
  expect(sagaText.slice(0, sagaText.indexOf("removed:"))).not.toContain("title: Marta");
  expect(sagaText.slice(sagaText.indexOf("removed:"))).toContain("Marta");
  expect(removed.find((file) => file.path === "books/book_002/book.md")!.text).not.toMatch(/^saga:/m);
  expect(removed.find((file) => file.path === "project.md")!.text).toContain("folder: book_002");
  expect(removed.some((file) => file.path === "book.md" || file.path.startsWith("chapters/"))).toBe(false);
  expect(github, "no request went to GitHub").toEqual([]);
});
