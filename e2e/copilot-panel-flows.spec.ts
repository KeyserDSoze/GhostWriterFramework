import { expect, test, type Page } from "@playwright/test";
import { engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, type SeedBook, type StubProvider } from "./helpers/autopilot";

// A request that crosses pages, from the Export page (which is not the Director's): a model that calls tools finds the tools of the Director page with `tools_of` (two
// rounds) and then proposes the change, which the author reviews before anything is written; the same request with the page named has the tools of that page in the first
// prompt, so it proposes in one round and never asks `tools_of`. Both are the forced function `copilot_turn` against the stub provider; nothing is applied here.

test.use({ serviceWorkers: "block" });

const BOOK = { id: "book-flows", repo: "e2e-local-flows", name: "The Glass Harbor" };

async function book(): Promise<SeedBook> {
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0, title: BOOK.name }));
  return { ...BOOK, files: store.toObject() };
}

type Turn = () => unknown;
let ai: StubProvider;
let turns: Turn[] = [];
/** The system prompt and the last user message of each round of the turn, as the model got them. */
let rounds: Array<{ system: string; user: string }> = [];
test.beforeAll(async () => {
  ai = await startProvider({ answers: { copilot_turn: (user, system) => { rounds.push({ system, user }); return (turns.shift() ?? (() => ({ reply: "Done." })))(); } } });
});
test.afterAll(async () => { await ai.close(); });

async function openPanel(page: Page, path: string) {
  await page.goto(`app/books/${BOOK.id}/${path}`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Copilot", exact: true }).click();
  const panel = page.locator('[data-assistant-mode="copilot"]');
  await expect(panel).toBeVisible({ timeout: 30_000 });
  return panel;
}

async function ask(panel: ReturnType<Page["locator"]>, text: string) {
  await panel.locator("textarea").fill(text);
  await panel.getByRole("button", { name: "Send" }).click();
}

const turnRequests = () => ai.asked.filter((name) => name === "copilot_turn").length;

async function ready(page: Page) {
  const seeded = await book();
  await seed(page, settingsOf(ai.url, [seeded]), [seeded]);
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
}

test("a request that does not name the page: the model asks tools_of, finds the Director's tools, and proposes in the second round", async ({ page }) => {
  await ready(page);
  rounds = [];
  const before = turnRequests();
  turns = [
    () => ({ reply: "Let me see what exists.", calls: [{ tool: "tools_of", args: { page: "director" } }] }),
    () => ({ reply: "A stricter director.", calls: [{ tool: "propose_director_changes", args: { set: { strictness: 9 } } }] }),
  ];
  const panel = await openPanel(page, "export");
  await ask(panel, "make the one who approves everything stricter");

  const review = panel.locator('[data-page-review="director"]');
  await expect(review).toBeVisible({ timeout: 30_000 });
  await expect(review.locator('tr[data-change="edited"]')).toBeVisible();
  expect(turnRequests() - before, "two rounds: tools_of, then the proposal").toBe(2);
  expect(rounds[0].system).toContain("- tools_of ");
  expect(rounds[0].system, "the first prompt does not describe the Director's tools").not.toContain("propose_director_changes");
  expect(rounds[1].user).toContain("propose_director_changes");
  expect((await filesUnder(page, BOOK.repo, "director.md")).filter((file) => file.path === "director.md"), "nothing is written before Apply").toEqual([]);
  await expect(panel.getByRole("log").getByRole("paragraph").filter({ hasText: "A stricter director." })).toBeVisible();
});

test("the same request with the page named: the Director's tools are in the first prompt, so one round proposes and tools_of is never asked", async ({ page }) => {
  await ready(page);
  rounds = [];
  const before = turnRequests();
  turns = [() => ({ reply: "A stricter director.", calls: [{ tool: "propose_director_changes", args: { set: { strictness: 9 } } }] })];
  const panel = await openPanel(page, "export");
  await ask(panel, "make the director stricter");

  const review = panel.locator('[data-page-review="director"]');
  await expect(review).toBeVisible({ timeout: 30_000 });
  await expect(review.locator('tr[data-change="edited"]')).toBeVisible();
  expect(turnRequests() - before, "one round").toBe(1);
  expect(rounds[0].system, "the pack the request names is in the first prompt").toContain("propose_director_changes");
  expect((await filesUnder(page, BOOK.repo, "director.md")).filter((file) => file.path === "director.md")).toEqual([]);
});
