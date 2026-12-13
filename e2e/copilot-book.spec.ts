import { expect, test, type Page } from "@playwright/test";
import { engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, type SeedBook, type StubProvider } from "./helpers/autopilot";

// The Copilot on the canon and chapter pages, on a book kept on this device: a new character is proposed as a batch the author reviews and applies, and a
// change of a frozen chapter's title says that the chapter is frozen, is reviewed, and keeps the freeze once applied.

test.use({ serviceWorkers: "block" });

const BOOK = { id: "book-copilot-book", repo: "e2e-local-copilot-book", name: "The Glass Harbor" };
const SLUG = "001-dawn";

async function book(): Promise<SeedBook> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore({
    ...seedBookFiles({ chapters: 0, title: BOOK.name }),
    "characters/mara.md": "---\ntype: character\nid: character:mara\nname: Mara Vell\n---\n\nA pilot.\n",
    [`chapters/${SLUG}/chapter.md`]: `---\ntype: chapter\nid: chapter:${SLUG}\nnumber: 1\ntitle: Dawn\n---\n\n# Dawn\n`,
    [`chapters/${SLUG}/001-quay.md`]: `---\ntype: paragraph\nid: paragraph:${SLUG}:001-quay\nchapter: chapter:${SLUG}\nnumber: 1\ntitle: The quay\n---\n\nMara walks the quay.\n`,
  });
  await store.commit(engine.freezeChapterChanges(await engine.loadBookSnapshot(store), SLUG, "author", "2026-12-01T10:00:00.000Z"), "freeze chapter 1");
  return { ...BOOK, files: store.toObject() };
}

let ai: StubProvider;
let turns: Array<() => unknown> = [];
test.beforeAll(async () => {
  ai = await startProvider({ answers: { copilot_turn: () => (turns.shift() ?? (() => ({ reply: "Done." })))() } });
});
test.afterAll(async () => { await ai.close(); });

async function openPanel(page: Page, path: string) {
  const seeded = await book();
  await seed(page, settingsOf(ai.url, [seeded]), [seeded]);
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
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

test("a new character is proposed as a review, written only when the author applies it", async ({ page }) => {
  turns = [() => ({ reply: "Here is Ilan.", calls: [{ tool: "propose_canon_entries", args: { entries: [{ kind: "character", name: "Ilan", description: "A fisherman who owes Mara a favor.", set: { story_role: "ally" } }] } }] })];
  const panel = await openPanel(page, "canon/characters/mara");
  await ask(panel, "Create a character called Ilan, a fisherman who owes Mara a favor");
  const review = panel.locator('[data-page-review="canon"]');
  await expect(review).toBeVisible({ timeout: 30_000 });
  await expect(review.locator('tr[data-change="created"]')).toContainText("Ilan");
  expect((await filesUnder(page, BOOK.repo, "characters/")).map((file) => file.path), "nothing is written before Apply").toEqual(["characters/mara.md"]);
  await review.getByRole("button", { name: "Apply" }).click();
  await expect(review.getByRole("status")).toContainText("Applied", { timeout: 20_000 });
  const created = (await filesUnder(page, BOOK.repo, "characters/")).find((file) => /ilan/.test(file.path));
  expect(created?.text).toContain("name: Ilan");
  expect(created?.text).toContain("story_role: ally");
});

test("the title of a frozen chapter is changed in a review that says it is frozen, and the freeze stays", async ({ page }) => {
  turns = [() => ({ reply: "Renaming it.", calls: [{ tool: "propose_chapter_changes", args: { set: { title: "First light" } } }] })];
  const panel = await openPanel(page, `chapters/${SLUG}`);
  await ask(panel, "Rename this chapter First light");
  const review = panel.locator('[data-page-review="chapter"]');
  await expect(review).toBeVisible({ timeout: 30_000 });
  await expect(review.locator('tr[data-change="edited"]')).toContainText("title");
  await expect(panel).toContainText("is frozen");
  const before = (await filesUnder(page, BOOK.repo, `chapters/${SLUG}/chapter.md`)).find((file) => file.path.endsWith("chapter.md"))?.text ?? "";
  expect(before).toContain("title: Dawn");
  await review.getByRole("button", { name: "Apply" }).click();
  await expect(review.getByRole("status")).toContainText("Applied", { timeout: 20_000 });
  const after = (await filesUnder(page, BOOK.repo, `chapters/${SLUG}/chapter.md`)).find((file) => file.path.endsWith("chapter.md"))?.text ?? "";
  expect(after).toContain("title: First light");
  expect(after).toMatch(/^frozen:/m);
});
