import { expect, test, type Page } from "@playwright/test";
import { filesUnder, startProvider, type StubProvider } from "./helpers/autopilot";
import { entriesBook, openPilot, startPlan, waitForPilot } from "./helpers/pilot";

// «Choices from the director», the way the app really starts a run: the pilot (auto-design) on a book of entries, with Design set to «At every loop» in the configuration. After the Director's
// verdict of the first round the run stops with the questions; the author takes an option that is not the recommended one, the unit goes one more round that follows it, the run finishes and the history shows it.

test.use({ serviceWorkers: "block" });
test.setTimeout(420_000);

const BOOK = { id: "book-choices", repo: "e2e-local-choices", name: "The Glass Harbor" };
const BOLD = "She trusts him and tells him everything";
const SQUADS = { "design-create": "builtin-design-minimal", "design-validate": "builtin-design-minimal" } as const;

let ai: StubProvider;
test.beforeAll(async () => { ai = await startProvider({ delayMs: 80, chapters: 2, scenes: 1, approving: true }); });
test.afterAll(async () => { await ai.close(); });

interface Stored {
  status: string;
  options?: { authorChoices?: Record<string, string> };
  authorChoices?: { id: string; runId?: string; unit?: string; trigger: string; round?: number } | null;
  authorChoiceEffect?: unknown;
  authorChoiceHistory?: Array<{ stage: string; trigger: string; unit?: string; answers: Array<{ chosen: string; kind: string; applied: boolean }> }>;
}
const stateOf = async (page: Page): Promise<Stored | null> => {
  const file = (await filesUnder(page, BOOK.repo, "autopilot/state.json"))[0];
  return file ? JSON.parse(file.text) as Stored : null;
};

test("Design at every loop: the run started from the plan dialog stops with the director's questions, a non-recommended answer makes one more round, and the run finishes", async ({ page }) => {
  await openPilot(page, ai, await entriesBook(BOOK, 2), "autopilot/settings");

  // The setting, in the configuration: Design «At every loop», saved before the run starts.
  await page.getByRole("tab", { name: "Review" }).click();
  const setting = page.getByRole("group", { name: "Choices from the director", exact: true });
  await expect(setting).toBeVisible({ timeout: 30_000 });
  await expect(setting.getByRole("radiogroup", { name: "Design" }).getByRole("radio", { name: "Never" })).toBeChecked();
  await expect(setting.getByRole("radiogroup", { name: "Writing" }).getByRole("radio", { name: "At every loop" })).toBeVisible();
  await setting.getByRole("radiogroup", { name: "Design" }).getByRole("radio", { name: "At every loop" }).check();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled({ timeout: 30_000 });
  await expect.poll(async () => (await stateOf(page))?.options?.authorChoices?.planning, { timeout: 30_000 }).toBe("loop");

  // The run is started from the Autopilot page, the real way.
  await page.goto(`app/books/${BOOK.id}/autopilot`, { waitUntil: "domcontentloaded" });
  await expect(page.locator("[data-next-action] [data-pilot-action]").first()).toBeVisible({ timeout: 30_000 });
  await startPlan(page, { preset: "auto-design", squads: SQUADS, validate: "end", budget: 500 });
  await waitForPilot(page, BOOK.repo, (facts) => facts.status === "waiting-author", 200_000);
  expect((await stateOf(page))?.options?.authorChoices?.planning, "the start keeps the setting").toBe("loop");

  // The questions: the unit, the moment and the round in the heading; the recommended option is preselected; the focus is on the panel.
  const panel = page.locator("[data-author-choices]");
  await expect(panel.getByRole("heading", { name: "The director asks for your choices" })).toBeVisible({ timeout: 30_000 });
  const asked = (await stateOf(page))?.authorChoices;
  expect(asked?.unit, "the set names its unit").toBeTruthy();
  await expect(panel.locator("[data-author-choices-about]")).toContainText(asked!.unit!);
  await expect(panel.locator("[data-author-choices-about]")).toContainText("after the Director's verdict");
  await expect(panel.getByRole("radio", { name: /She does not trust him/ })).toBeChecked();
  await expect(panel.locator('[data-author-choice-kind="bold"]').first()).toHaveText("Out of the box");
  await expect(panel).toBeFocused();
  const rounds = asked!.round;

  // The author takes the bold option and sends: the questions close and the run goes on with one more round.
  await panel.getByRole("radio", { name: new RegExp(BOLD) }).check();
  await panel.getByRole("button", { name: "Send my choices" }).click();
  await expect.poll(async () => (await stateOf(page))?.authorChoiceHistory?.length ?? 0, { timeout: 60_000 }).toBeGreaterThanOrEqual(1);
  const first = (await stateOf(page))?.authorChoiceHistory?.[0];
  expect(first).toMatchObject({ stage: "planning", trigger: "loop", unit: asked!.unit });
  expect(first?.answers[0]).toMatchObject({ chosen: BOLD, kind: "bold", applied: true });

  // The answer pauses the run and the page resumes it: the unit's run (it was set to one round) gets the one more round the choice asks for. That is the proof that it went on, not the pause before it.
  const runPath = `editorial/runs/${asked!.runId}/run.json`;
  const roundsOfRun = async () => {
    const file = (await filesUnder(page, BOOK.repo, runPath))[0];
    return file ? (JSON.parse(file.text) as { config: { rounds: { count: number } } }).config.rounds.count : 0;
  };
  await expect.poll(roundsOfRun, { timeout: 120_000, message: "the unit goes one more round" }).toBe(2);

  // Any set that comes next (the next round, the next unit) takes the recommended options; the run ends when it is not running, asks nothing and has no choice left to hand on.
  for (let guard = 0; guard < 12; guard += 1) {
    await waitForPilot(page, BOOK.repo, (value) => value.status !== "running", 200_000);
    const state = await stateOf(page);
    if (!state?.authorChoices) {
      if (state?.status === "paused" && state.authorChoiceEffect) { await page.waitForTimeout(500); continue; }
      break;
    }
    const before = state.authorChoices.id;
    await page.locator("[data-author-choices]").getByRole("button", { name: "Accept all recommended" }).click();
    await expect.poll(async () => (await stateOf(page))?.authorChoices?.id ?? null, { timeout: 60_000 }).not.toBe(before);
  }
  expect((await stateOf(page))?.authorChoices ?? null).toBeNull();
  expect(rounds, "the first set follows the verdict of a round").toBeGreaterThanOrEqual(1);
  expect(await roundsOfRun()).toBe(2);

  // What was chosen is in the history of the page, with its unit.
  await page.goto(`app/books/${BOOK.id}/autopilot`, { waitUntil: "domcontentloaded" });
  const history = page.locator("[data-author-choice-history]");
  await expect(history).toBeVisible({ timeout: 30_000 });
  await history.locator("summary").click();
  await expect(history).toContainText(BOLD);
  await expect(history).toContainText(asked!.unit!);
  expect(ai.asked.filter((tool) => tool === "author_choices").length, "the director was asked").toBeGreaterThanOrEqual(1);
});
