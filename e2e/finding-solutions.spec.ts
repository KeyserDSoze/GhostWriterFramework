import { expect, test, type Page } from "@playwright/test";
import { autopilotFacts, engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, type SeedBook, type StubProvider } from "./helpers/autopilot";

// #134, Phase 1, on a book kept on this device with GitHub out of reach, on a phone: every problem of the design shows its solution; «Another solution» has the
// Brainstormer write a new one in a run of its own; the author sees all of them, chooses the one that stands, writes her own, and the choice survives a reload.

test.use({ serviceWorkers: "block", viewport: { width: 390, height: 844 } });
test.setTimeout(180_000);

const BOOK = { id: "book-solutions", repo: "e2e-local-solutions", name: "The Glass Harbor" };
const IDEA = "A harbor town built on glass hides a lie that the tide will tell: a glassmaker's daughter must expose it before the sea wall gives way.";
const AT = "2026-11-28T09:00:00.000Z";
const FERRY = "a-0000000a";
const ORRIN = "c-0000000b";

async function bookWithFindings(): Promise<SeedBook> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0, title: BOOK.name }));
  await engine.writeOutlineBrief(store, { idea: IDEA, genre: "mystery", audience: "adults", wordsPerScene: 300 });
  const chapter = (number: number, title: string, body: string) => ({ path: engine.outlineChapterPath(number), content: engine.serializeOutlineChapter({ number, title, body, origin: "author" }), expectedHash: null });
  const state = engine.createAutopilotState(new Date(AT), { idea: IDEA });
  const finding = (extra: Record<string, unknown>) => ({ source: "ai", kind: "contradiction", severity: "major", chapters: [2], requires: [2], owner: "autopilot", status: "open", round: 1, seen: 1, ...extra });
  state.design = {
    startedAt: AT, chapters: 3, rounds: [], endedAt: AT, outcome: "target",
    coherence: { sig: "abc12345", round: 1, at: AT, summary: "Two things.", findings: [
      finding({ id: FERRY, kind: "timeline", text: "The ferry runs on a closed day.", proposal: "Move it a day.", chapters: [2, 3], requires: [3] }),
      finding({ id: ORRIN, source: "check", kind: "character", severity: "minor", text: "Orrin is kind for no reason.", solving: { solutions: [{ id: "s-0000000c", text: "Give Orrin a debt to Mira's father.", chapters: [2], by: "ai", at: AT }] } }),
    ] },
  };
  state.status = "paused";
  await store.commit([
    chapter(1, "Arrival", "Mira arrives at the glass harbor."),
    chapter(2, "The key", "Mira finds the key while Orrin keeps watch."),
    chapter(3, "The vault", "Mira opens the vault on the day the ferry runs."),
    { path: "autopilot/state.json", content: engine.serializeAutopilotState(state), expectedHash: null },
  ], "A design with two problems");
  return { ...BOOK, files: store.toObject() };
}

function watchGitHub(page: Page): string[] {
  const requests: string[] = [];
  page.on("request", (request) => { if (/^https:\/\/(?:api\.)?github\.com\//.test(request.url())) requests.push(`${request.method()} ${request.url()}`); });
  void page.route(/^https:\/\/(?:api\.)?github\.com\//, (route) => route.abort("internetdisconnected"));
  return requests;
}

const stateOf = async (page: Page) => JSON.parse((await filesUnder(page, BOOK.repo, "autopilot/state.json"))[0]?.text ?? "null");

let ai: StubProvider;
test.beforeAll(async () => { ai = await startProvider({}); });
test.afterAll(async () => { await ai.close(); });

test("on a phone, every problem shows its solution, another one is asked of the Brainstormer, and the author chooses the one that stands or writes her own", async ({ page }) => {
  const github = watchGitHub(page);
  const book = await bookWithFindings();
  const { openAi } = await seed(page, settingsOf(ai.url, [book]), [book]);
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  await page.goto(`app/books/${BOOK.id}/planning?tab=studio`, { waitUntil: "domcontentloaded" });
  const orrin = page.locator(`[data-finding='${ORRIN}']`);
  const ferry = page.locator(`[data-finding='${FERRY}']`);
  await expect(orrin).toBeVisible({ timeout: 30_000 });
  await expect(ferry.locator("[data-finding-solution]")).toContainText("Move it a day.");
  await expect(orrin.locator("[data-finding-solution]")).toContainText("Give Orrin a debt to Mira's father.");

  // Another solution: a run of its own, one call, the newest stands.
  await orrin.getByRole("button", { name: "Another solution" }).click();
  await expect.poll(async () => {
    const facts = await autopilotFacts(page, BOOK.repo);
    return facts?.status === "paused" ? facts.done.map((step) => step.split(":")[0]) : null;
  }, { timeout: 120_000 }).toEqual(["design-finding-solutions"]);
  expect(ai.asked).toEqual(["design_finding_solutions"]);
  await expect(orrin.locator("[data-finding-solution]")).toContainText("Solution 2 for c-0000000b", { timeout: 30_000 });

  // All of them, the newest first; the earlier one chosen; then her own.
  await orrin.getByText("All the solutions (2)").click();
  await expect(orrin.locator("[data-finding-solution-option]").first()).toContainText("Solution 2 for c-0000000b");
  const earlier = orrin.getByRole("radio", { name: /Give Orrin a debt/ });
  await earlier.click();
  await expect(earlier).toBeChecked();
  await expect(orrin.locator("[data-finding-solution]")).toContainText("Give Orrin a debt to Mira's father.");
  await orrin.getByLabel("Your solution").fill("Orrin owes Mira's father his boat, in chapter 2.");
  await orrin.getByRole("button", { name: "Use my solution" }).click();
  await expect(orrin.locator("[data-finding-solution]")).toContainText("Orrin owes Mira's father his boat, in chapter 2.");
  await expect(orrin.locator("[data-finding-solution]")).toHaveAttribute("data-finding-solution-by", "author");
  const saved = (await stateOf(page)).design.coherence.findings.find((entry: { id: string }) => entry.id === ORRIN);
  expect(saved.solving.solutions.map((entry: { by: string }) => entry.by)).toEqual(["ai", "ai", "author"]);

  // It survives a reload.
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator(`[data-finding='${ORRIN}'] [data-finding-solution]`)).toContainText("Orrin owes Mira's father his boat, in chapter 2.", { timeout: 30_000 });
  expect(github, "no request went to GitHub").toEqual([]);
  expect(openAi).toEqual([]);
});
