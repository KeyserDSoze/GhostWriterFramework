import { expect, test, type Page } from "@playwright/test";
import { engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, type SeedBook, type StubProvider } from "./helpers/autopilot";

// «Choices from the director»: with Writing set to «At every loop», the autopilot stops after a round of review and asks the author about the story. The book is seeded by the engine's own run
// (the fake AI) up to the questions, so the state is the real one; the browser then shows them, the author answers with an option that is not the recommended one, and the run goes on with the stub provider.

test.use({ serviceWorkers: "block" });
test.setTimeout(300_000);

const BOOK = { id: "book-choices", repo: "e2e-local-choices", name: "The Glass Harbor" };
const BOLD = "She trusts him and tells him everything";

let ai: StubProvider;

test.beforeAll(async () => { ai = await startProvider({ delayMs: 100, chapters: 1, scenes: 1, approving: true }); });
test.afterAll(async () => { await ai.close(); });

/** A book whose autopilot ran with «Writing: at every loop» and stopped with the director's questions after the first round of review. */
async function bookWithQuestions(): Promise<SeedBook> {
  const { writeOutlineBrief } = await engineModule("index.js");
  const { MemoryBookStore, TestingAutopilotSession, createFakeAutopilotAi, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore(seedBookFiles({ chapters: 1, title: BOOK.name }));
  await writeOutlineBrief(store, { idea: "A harbor town built on glass hides a lie that the tide will tell.", genre: "mystery", audience: "adults", wordsPerScene: 200 });
  const fake = createFakeAutopilotAi({ scenes: 1, words: 120, chapters: 1, reviewVerdict: () => "approve" });
  const session = new TestingAutopilotSession({ bookId: BOOK.id, store, ai: fake, host: "browser", hostLabel: "seed", retryDelayMs: 0 });
  await session.start({ options: { readers: false, specialists: false, readersOnPlan: false, authorChoices: { planning: "off", scripting: "off", writing: "loop" } } });
  await session.waitForIdle();
  const state = (await session.snapshot()).state;
  if (state?.status !== "waiting-author" || !state.authorChoices) throw new Error(`The seed did not stop with questions: ${state?.status} ${state?.lastError?.message ?? ""}`);
  return { ...BOOK, files: store.toObject() };
}

const stateOf = async (page: Page) => {
  const file = (await filesUnder(page, BOOK.repo, "autopilot/")).find((entry) => entry.path === "autopilot/state.json");
  return JSON.parse(file?.text ?? "null") as { status: string; options?: { authorChoices?: Record<string, string> }; authorChoices?: { id: string } | null; authorChoiceHistory?: Array<{ stage: string; trigger: string; answers: Array<{ chosen: string; kind: string }> }> } | null;
};

test("the run stopped with the director's questions: the author takes an option that is not the recommended one, and the run goes on", async ({ page }) => {
  const book = await bookWithQuestions();
  const { openAi } = await seed(page, settingsOf(ai.url, [book]), [book]);
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  const seeded = await stateOf(page);
  expect(seeded?.options?.authorChoices?.writing).toBe("loop");

  // The setting shows what the run was started with, for each stage.
  await page.goto(`app/books/${BOOK.id}/autopilot/settings`, { waitUntil: "domcontentloaded" });
  await page.getByRole("tab", { name: "Review" }).click();
  const setting = page.getByRole("group", { name: "Choices from the director", exact: true });
  await expect(setting).toBeVisible({ timeout: 30_000 });
  await expect(setting.getByRole("radiogroup", { name: "Writing" }).getByRole("radio", { name: "At every loop" })).toBeChecked();
  await expect(setting.getByRole("radiogroup", { name: "Planning" }).getByRole("radio", { name: "Never" })).toBeChecked();

  // The questions: what they are about in the heading, the recommended option preselected, the focus on the panel.
  await page.goto(`app/books/${BOOK.id}/autopilot`, { waitUntil: "domcontentloaded" });
  const panel = page.locator("[data-author-choices]");
  await expect(panel.getByRole("heading", { name: "The director asks for your choices" })).toBeVisible({ timeout: 30_000 });
  await expect(panel.locator("[data-author-choices-about]")).toContainText("Writing · end of a loop");
  await expect(panel.getByRole("radio", { name: /She does not trust him/ })).toBeChecked();
  await expect(panel.locator('[data-author-choice-kind="bold"]').first()).toHaveText("Out of the box");
  await expect(panel).toBeFocused();

  // The author takes the bold option and sends: the questions close and the run goes on.
  await panel.getByRole("radio", { name: new RegExp(BOLD) }).check();
  await panel.getByRole("button", { name: "Send my choices" }).click();
  await expect.poll(async () => (await stateOf(page))?.authorChoiceHistory?.length ?? 0, { timeout: 60_000 }).toBeGreaterThanOrEqual(1);
  const history = (await stateOf(page))?.authorChoiceHistory ?? [];
  expect(history[0]).toMatchObject({ stage: "writing", trigger: "loop" });
  expect(history[0]?.answers[0]).toMatchObject({ chosen: BOLD, kind: "bold" });

  // The run is no longer waiting for the first set: it works (the choice repairs the scenes and the chapter is judged again), then ends or asks again; a set that comes takes the recommended options.
  for (let guard = 0; guard < 6; guard += 1) {
    await expect.poll(async () => (await stateOf(page))?.status, { timeout: 120_000 }).not.toBe("running");
    const state = await stateOf(page);
    if (state?.status === "completed") break;
    if (!state?.authorChoices) break;
    await page.locator("[data-author-choices]").getByRole("button", { name: "Accept all recommended" }).click();
    await expect.poll(async () => (await stateOf(page))?.authorChoices?.id, { timeout: 60_000 }).not.toBe(state.authorChoices.id);
  }
  expect((await stateOf(page))?.authorChoices ?? null).toBeNull();
  await expect(page.locator("[data-author-choice-history]")).toBeVisible();
  expect(openAi, "no request went to the real OpenAI").toEqual([]);
});
