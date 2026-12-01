import { expect, test, type Page } from "@playwright/test";
import { autopilotFacts, engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, type SeedBook, type StubProvider } from "./helpers/autopilot";

// #131, Phase 3, on a book kept on this device with GitHub out of reach: «Review the design» asked to write again the chapters under a target. The autopilot's chapter is
// rewritten in place and judged again; the author's chapters are never rewritten: the review's versions of them wait in «Before and after», where one is used (her entry
// from then on) and one let go. The review is then asked again as it was with one click.

test.use({ serviceWorkers: "block" });
test.setTimeout(240_000);

const BOOK = { id: "book-pass", repo: "e2e-local-pass", name: "The Glass Harbor" };
const IDEA = "A harbor town built on glass hides a lie that the tide will tell: a glassmaker's daughter must expose it before the sea wall gives way.";
const RUN_AT = "2026-11-27T09:00:00.000Z";

async function designedBook(): Promise<SeedBook> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0, title: BOOK.name }));
  await engine.writeOutlineBrief(store, { idea: IDEA, genre: "mystery", audience: "adults", wordsPerScene: 300 });
  const mine = (number: number, title: string, body: string) => ({ path: engine.outlineChapterPath(number), content: engine.serializeOutlineChapter({ number, title, body, origin: "author" }) });
  // The autopilot's own entry: written with the digest of what it wrote, as a design run writes it.
  const design = { goal: "Find the key before Orrin." };
  const digest = await engine.outlineEntryDigest({ title: "The key under the wall", body: "Mira finds the key under the sea wall.", design });
  const autopilot = { path: engine.outlineChapterPath(2), content: engine.serializeOutlineChapter({ number: 2, title: "The key under the wall", body: "Mira finds the key under the sea wall.", design, origin: "autopilot", digest }) };
  const entries = [mine(1, "Arrival", "Mira arrives at the glass harbor."), autopilot, mine(3, "The vault", "Mira opens the vault, and Orrin is waiting.")];
  const before = [entries[0], mine(2, "The key", "Mira finds the key."), entries[2]];
  const version = engine.designSnapshotChange([...[...store.files].map(([path, content]) => ({ path, content })), ...before], { at: RUN_AT, reason: "run", run: RUN_AT });
  const state = engine.createAutopilotState(new Date(RUN_AT), { idea: IDEA });
  state.design = { startedAt: RUN_AT, chapters: 3, endedAt: RUN_AT, outcome: "target", rounds: [] };
  state.status = "paused";
  await store.commit([...entries.map((file) => ({ ...file, expectedHash: null })), { ...version, expectedHash: null }, { path: "autopilot/state.json", content: engine.serializeAutopilotState(state), expectedHash: null }], "A designed book");
  return { ...BOOK, files: store.toObject() };
}

function watchGitHub(page: Page): string[] {
  const requests: string[] = [];
  page.on("request", (request) => { if (/^https:\/\/(?:api\.)?github\.com\//.test(request.url())) requests.push(`${request.method()} ${request.url()}`); });
  void page.route(/^https:\/\/(?:api\.)?github\.com\//, (route) => route.abort("internetdisconnected"));
  return requests;
}

let ai: StubProvider;
test.beforeAll(async () => { ai = await startProvider({}); });
test.afterAll(async () => { await ai.close(); });

const entryOf = async (page: Page, number: number) => (await filesUnder(page, BOOK.repo, `outline/chapters/00${number}.md`))[0]?.text ?? null;

test("a review that writes again what falls short rewrites the autopilot's chapter, keeps a version of each chapter of the author's for her to use or let go, and is asked again as it was", async ({ page }) => {
  const github = watchGitHub(page);
  const book = await designedBook();
  const { openAi } = await seed(page, settingsOf(ai.url, [book]), [book]);
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  await page.goto(`app/books/${BOOK.id}/planning?tab=studio`, { waitUntil: "domcontentloaded" });
  const card = page.locator("[data-design-review-request]");
  await expect(card).toBeVisible({ timeout: 30_000 });
  const one = await entryOf(page, 1);
  const three = await entryOf(page, 3);

  // The review, asked to write again the chapters under 8.
  await card.getByLabel("Write again the chapters under the target").check();
  await card.getByLabel("Target", { exact: true }).selectOption("8");
  await expect(card.locator("[data-review-estimate]")).toContainText("calls");
  await card.getByRole("button", { name: "Review the whole design" }).click();
  await expect.poll(async () => {
    const facts = await autopilotFacts(page, BOOK.repo);
    return facts?.status === "paused" && facts.done.some((step) => step.startsWith("design-coherence")) ? [...new Set(facts.done.map((step) => step.split(":")[0]))].sort() : null;
  }, { timeout: 180_000 }).toEqual(["design-chapter-review", "design-coherence", "design-finding-solutions", "design-review-rewrite"]);
  expect([...new Set(ai.asked)].sort(), "it judges, writes again, analyses and proposes solutions for what the analysis found (#134): nothing is planned or written of the book").toEqual(["design_chapter_review", "design_coherence", "design_finding_solutions", "design_review_rewrite"]);

  // The autopilot's chapter, written again in place; the author's, as they were.
  const two = await entryOf(page, 2);
  expect(two).toContain("written again by the review");
  expect(two).toContain("origin: autopilot");
  expect(await entryOf(page, 1)).toBe(one);
  expect(await entryOf(page, 3)).toBe(three);

  // In «Before and after», against the version the review kept when it began: the review's versions of the author's chapters.
  const review = page.locator("[data-synopsis-review]");
  const versions = review.locator("[data-review-versions]");
  await expect(versions).toBeVisible({ timeout: 30_000 });
  const first = versions.locator("[data-review-version-chapter='1']");
  const third = versions.locator("[data-review-version-chapter='3']");
  await expect(first).toHaveAttribute("data-review-version-state", "proposed");
  await expect(first).toContainText("the target was 8");
  await third.getByRole("button", { name: "Let it go" }).click();
  await expect(review.locator("[data-review-outcome='reviewDiscarded']")).toHaveText("The review's version of chapter 3 is let go.");
  await first.getByRole("button", { name: "Use the review's version" }).click();
  await expect(review.locator("[data-review-outcome='reviewUsed']")).toHaveText("Used: chapter 1 is the review's version now.");
  const used = await entryOf(page, 1);
  expect(used).toContain("Chapter 1, written again");
  expect(used).toContain("origin: author");
  expect(await entryOf(page, 3)).toBe(three);

  // The review is asked again as it was.
  const again = card.locator("[data-review-again-block]");
  await expect(again).toContainText("The whole design · written again under 8 out of 10, at most 2 times");
  await expect(card.getByRole("button", { name: "Review again as last time" })).toBeEnabled();

  expect(github, "no request went to GitHub").toEqual([]);
  expect(openAi).toEqual([]);
});
