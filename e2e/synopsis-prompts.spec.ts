import { expect, test, type Page } from "@playwright/test";
import { autopilotFacts, engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, type SeedBook, type StubProvider } from "./helpers/autopilot";

// #131, Phase 2, on a book kept on this device with GitHub out of reach: next to a chapter of «Before and after» the author writes a prompt, which is saved as she types;
// «Execute all the actions» brings back the chapter she wants as it was and has the AI carry out the prompt in a run of its own, which writes nothing in the Synopsis; the
// AI's version waits in the Studio, and once used it is the author's entry.

test.use({ serviceWorkers: "block" });
test.setTimeout(180_000);

const BOOK = { id: "book-prompts", repo: "e2e-local-prompts", name: "The Glass Harbor" };
const IDEA = "A harbor town built on glass hides a lie that the tide will tell: a glassmaker's daughter must expose it before the sea wall gives way.";
const RUN_AT = "2026-11-27T09:00:00.000Z";

async function bookAfterRun(): Promise<SeedBook & { before: Record<string, string> }> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0, title: BOOK.name }));
  await engine.writeOutlineBrief(store, { idea: IDEA, genre: "mystery", audience: "adults", wordsPerScene: 300 });
  const chapter = (number: number, title: string, body: string, extra: Record<string, unknown> = {}) => ({ path: engine.outlineChapterPath(number), content: engine.serializeOutlineChapter({ number, title, body, origin: "author", ...extra }) });
  const before = [chapter(1, "Arrival", "Mira arrives at the glass harbor."), chapter(2, "The key", "Mira finds the key.", { design: { goal: "Find the key." } }), chapter(3, "The vault", "Mira opens the vault.")];
  const after = [before[0], chapter(2, "The key under the wall", "Mira finds the key under the sea wall.", { design: { goal: "Find the key before Orrin." } }), chapter(3, "The vault", "Mira opens the vault, and Orrin is waiting.")];
  const files = [...[...store.files].map(([path, content]) => ({ path, content })), ...before];
  const version = engine.designSnapshotChange(files, { at: RUN_AT, reason: "run", run: RUN_AT });
  const state = engine.createAutopilotState(new Date(RUN_AT), { idea: IDEA });
  state.design = { startedAt: RUN_AT, chapters: 3, endedAt: RUN_AT, outcome: "target", rounds: [] };
  state.status = "paused";
  await store.commit([...after.map((file) => ({ ...file, expectedHash: null })), { ...version, expectedHash: null }, { path: "autopilot/state.json", content: engine.serializeAutopilotState(state), expectedHash: null }], "The book after a run");
  return { ...BOOK, files: store.toObject(), before: Object.fromEntries(before.map((file) => [file.path, file.content])) };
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

test("a prompt next to a chapter is saved as the author types, carried out by the AI with every other action, and its version, once used, is the author's entry", async ({ page }) => {
  const github = watchGitHub(page);
  const book = await bookAfterRun();
  const { openAi } = await seed(page, settingsOf(ai.url, [book]), [book]);
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  await page.goto(`app/books/${BOOK.id}/planning?tab=studio`, { waitUntil: "domcontentloaded" });
  const review = page.locator("[data-synopsis-review]");
  const two = review.locator("[data-review-chapter='2']");
  const three = review.locator("[data-review-chapter='3']");
  await expect(two).toBeVisible({ timeout: 30_000 });

  // Chapter 3 goes back to what the author had; chapter 2 gets a prompt, saved as she types.
  await three.getByLabel("Keep what I had").check();
  await expect(three).toHaveAttribute("data-review-state", "old");
  await two.getByLabel("Use a prompt").check();
  const prompt = two.getByLabel("Your prompt for chapter 2");
  await prompt.fill("Keep the new place under the wall, but the old goal.");
  await expect(two.locator("[data-review-prompt-status]")).toHaveText("Saved in the book on this device.", { timeout: 10_000 });
  const [choice] = (await filesUnder(page, BOOK.repo, "outline-review/")).filter((file) => file.path.endsWith("/002.md"));
  expect(choice.text).toContain("choice: prompt");
  expect(choice.text).toContain("Keep the new place under the wall, but the old goal.");
  expect(await entryOf(page, 2), "nothing of the Synopsis is written by a prompt").toContain("The key under the wall");

  // «Execute all the actions»: chapter 3 comes back now, and the AI carries out the prompt of chapter 2 in a run of its own.
  await review.getByRole("button", { name: "Execute all the actions" }).click();
  const confirm = review.locator("[data-review-confirm='execute']");
  await expect(confirm).toContainText("Chapter 3 goes back to what you had.");
  await expect(confirm.locator("[data-review-confirm-prompts]")).toContainText("The AI carries out the prompt of chapter 2: 1–2 calls,");
  await confirm.getByRole("button", { name: "Execute", exact: true }).click();
  await expect(review.locator("[data-review-outcome='prompts']")).toContainText("The AI is carrying out the prompt of chapter 2");
  expect(await entryOf(page, 3)).toBe(book.before["outline/chapters/003.md"]);
  // The book was paused before (its design was over): the run of the prompts is over once a step of it is done and the run is paused again.
  await expect.poll(async () => {
    const facts = await autopilotFacts(page, BOOK.repo);
    return facts?.status === "paused" ? facts.done.map((step) => step.split(":")[0]) : null;
  }, { timeout: 120_000 }).toEqual(["synopsis-merge"]);
  expect(await entryOf(page, 2), "the AI's version is not written in the Synopsis").toContain("The key under the wall");

  // The AI's version waits; used, it is the author's entry.
  await expect(two.locator("[data-review-badge]")).toHaveText("The AI's version waits for you", { timeout: 30_000 });
  const result = two.locator("[data-review-result='proposed']");
  await expect(result).toContainText("What the AI did: The dive of the new version, the ending of the old one.");
  await result.getByRole("button", { name: "Use the AI's version" }).click();
  await expect(review.locator("[data-review-outcome='used']")).toHaveText("Used: chapter 2 is the AI's version now.");
  const used = await entryOf(page, 2);
  expect(used).toContain("title: The merged chapter 2");
  expect(used).toContain("origin: author");

  expect(github, "no request went to GitHub").toEqual([]);
  expect(openAi).toEqual([]);
  expect(ai.asked).toEqual(["synopsis_merge"]);
});
