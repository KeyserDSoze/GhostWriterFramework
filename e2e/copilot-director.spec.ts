import { expect, test, type Page } from "@playwright/test";
import { engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, type SeedBook, type StubProvider } from "./helpers/autopilot";

// The Copilot on the Director page and on the Team page, on a book kept on this device: a new director profile is proposed, reviewed and applied (book.md is
// untouched until the author chooses it), choosing it is a reviewed edit of book.md, deleting it is a reviewed removal; on the Team page the Copilot only reads.

test.use({ serviceWorkers: "block" });

const BOOK = { id: "book-director", repo: "e2e-local-director", name: "The Glass Harbor" };

async function book(): Promise<SeedBook> {
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0, title: BOOK.name }));
  return { ...BOOK, files: store.toObject() };
}

async function bookMd(page: Page): Promise<string> {
  return (await filesUnder(page, BOOK.repo, "book.md")).find((file) => file.path === "book.md")?.text ?? "";
}

let ai: StubProvider;
let turns: Array<() => unknown> = [];
test.beforeAll(async () => {
  ai = await startProvider({ answers: { copilot_turn: () => (turns.shift() ?? (() => ({ reply: "Done." })))() } });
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

test("a director profile is created, chosen and deleted with the Copilot, each as a review the author applies", async ({ page }) => {
  const seeded = await book();
  await seed(page, settingsOf(ai.url, [seeded]), [seeded]);
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  const before = await bookMd(page);

  // Create: the review shows the new profile; book.md is not touched, and the profile is not used by the book yet.
  turns = [() => ({ reply: "A strict director called Marta.", calls: [{ tool: "propose_director_profile", args: { create: [{ name: "Marta", set: { strictness: 9, approvalScore: 8 } }] } }] })];
  let panel = await openPanel(page, "director");
  await ask(panel, "Create a director called Marta, strict, approval score 8");
  let review = panel.locator('[data-page-review="director"]');
  await expect(review).toBeVisible({ timeout: 30_000 });
  await expect(review.locator('tr[data-change="created"]')).toContainText("Marta");
  expect((await filesUnder(page, BOOK.repo, "directors/")).map((file) => file.path), "nothing is written before Apply").toEqual([]);
  await review.getByRole("button", { name: "Apply" }).click();
  await expect(review.getByRole("status")).toContainText("Applied", { timeout: 20_000 });
  const created = await filesUnder(page, BOOK.repo, "directors/");
  expect(created.map((file) => file.path)).toEqual(["directors/marta.md"]);
  expect(created[0].text).toContain("strictness: 9");
  expect(await bookMd(page), "book.md is unchanged until the author chooses the profile").toBe(before);

  // Choose: a reviewed edit of book.md.
  turns = [() => ({ reply: "Marta it is.", calls: [{ tool: "propose_director_profile", args: { select: "Marta" } }] })];
  let reviews = await panel.locator('[data-page-review="director"]').count();
  await ask(panel, "Use Marta as the director of this book");
  // The new review is the next one: the last one on screen may still be the one applied before.
  review = panel.locator('[data-page-review="director"]').nth(reviews);
  await expect(review.locator('tr[data-change="edited"]')).toContainText("Marta", { timeout: 30_000 });
  expect(await bookMd(page)).toBe(before);
  await review.getByRole("button", { name: "Apply" }).click();
  await expect(review.getByRole("status")).toContainText("Applied", { timeout: 20_000 });
  expect(await bookMd(page)).toContain("director_profile: director:custom:marta");

  // Delete: the profile in use is refused; once the default is chosen again, the profile is removed in a reviewed proposal.
  turns = [() => ({ reply: "Back to the default.", calls: [{ tool: "propose_director_profile", args: { select: "default" } }] })];
  reviews = await panel.locator('[data-page-review="director"]').count();
  await ask(panel, "Go back to the default director");
  // The new review is the next one: the last one on screen may still be the one applied before.
  review = panel.locator('[data-page-review="director"]').nth(reviews);
  await expect(review.locator('tr[data-change="edited"]')).toBeVisible({ timeout: 30_000 });
  await review.getByRole("button", { name: "Apply" }).click();
  await expect(review.getByRole("status")).toContainText("Applied", { timeout: 20_000 });
  turns = [() => ({ reply: "Deleting Marta.", calls: [{ tool: "propose_director_profile", args: { remove: ["Marta"] } }] })];
  reviews = await panel.locator('[data-page-review="director"]').count();
  await ask(panel, "Delete the director Marta");
  // The new review is the next one: the last one on screen may still be the one applied before.
  review = panel.locator('[data-page-review="director"]').nth(reviews);
  await expect(review.locator('tr[data-change="removed"]')).toContainText("Marta", { timeout: 30_000 });
  expect((await filesUnder(page, BOOK.repo, "directors/")).map((file) => file.path), "still there before Apply").toEqual(["directors/marta.md"]);
  await review.getByRole("button", { name: "Apply" }).click();
  await expect(review.getByRole("status")).toContainText("Applied", { timeout: 20_000 });
  expect(await filesUnder(page, BOOK.repo, "directors/")).toEqual([]);
});

test("autonomy «full» is not proposed unless the author asks, and then it carries a warning", async ({ page }) => {
  const seeded = await book();
  await seed(page, settingsOf(ai.url, [seeded]), [seeded]);
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);

  turns = [
    () => ({ reply: "Trying.", calls: [{ tool: "propose_director_changes", args: { set: { autonomy: "full" } } }] }),
    () => ({ reply: "I did not propose full autonomy: it needs your explicit request." }),
  ];
  const panel = await openPanel(page, "director");
  await ask(panel, "Make the director a bit more relaxed");
  await expect(panel.getByRole("log").getByRole("paragraph").filter({ hasText: "I did not propose full autonomy" })).toBeVisible({ timeout: 30_000 });
  await expect(panel.locator('[data-page-review="director"]')).toHaveCount(0);

  turns = [() => ({ reply: "As you asked.", calls: [{ tool: "propose_director_changes", args: { set: { autonomy: "full" } } }] })];
  await ask(panel, "Let the director decide alone, fully autonomous");
  const review = panel.locator('[data-page-review="director"]');
  await expect(review).toBeVisible({ timeout: 30_000 });
  await expect(review).toContainText("lets the director decide alone");
});

test("on the Team page the Copilot reads the team and changes nothing", async ({ page }) => {
  const seeded = await book();
  await seed(page, settingsOf(ai.url, [seeded]), [seeded]);
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  const before = (await filesUnder(page, BOOK.repo, "")).map((file) => `${file.path}:${file.text.length}`).sort();

  turns = [
    () => ({ reply: "Let me look.", calls: [{ tool: "read_team_overview", args: {} }] }),
    () => ({ reply: "Your team has a director, ghostwriters, readers and more; to change any of them, open its page." }),
  ];
  const panel = await openPanel(page, "team");
  await ask(panel, "Who is on my team?");
  await expect(panel.getByRole("log").getByRole("paragraph").filter({ hasText: /to change any of them, open its page/ })).toBeVisible({ timeout: 30_000 });
  await expect(panel.locator("[data-page-review]")).toHaveCount(0);
  expect((await filesUnder(page, BOOK.repo, "")).map((file) => `${file.path}:${file.text.length}`).sort()).toEqual(before);
});
