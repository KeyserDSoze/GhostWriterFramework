import { expect, test, type Page } from "@playwright/test";
import { autopilotFacts, engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, type SeedBook, type StubProvider } from "./helpers/autopilot";
import { chapterDesign, watchGitHub } from "./helpers/design";

// #134, Phase 2, on a book kept on this device with GitHub out of reach, on a phone: the problems of the design the autopilot can fix are selected all at once and resolved
// together in one design run: the confirmation says what each one will use and what the run costs; the director reads each with its solution, the Brainstormer rewrites
// the chapters, the analysis no longer finds them, and each keeps the run that resolved it and the solution it used. The author's own problem is left to her.

test.use({ serviceWorkers: "block", viewport: { width: 390, height: 844 } });
test.setTimeout(240_000);

const BOOK = { id: "book-resolve", repo: "e2e-local-resolve", name: "The Glass Harbor" };
const IDEA = "A harbor town built on glass hides a lie that the tide will tell: a glassmaker's daughter must expose it before the sea wall gives way.";
const FERRY = { severity: "major", kind: "timeline", chapters: [2, 3], requires: [3], text: "The ferry runs on the day the harbor is closed.", proposal: "Move the ferry to Tuesday in chapter 3." };
const ORRIN = { severity: "minor", kind: "character", chapters: [2], requires: [2], text: "Orrin helps Mira for no reason." };
const HERS = { severity: "minor", kind: "structure", chapters: [1], requires: [1], text: "The first chapter ends twice." };

/** A book the autopilot designed (its first chapter is the author's entry), whose analysis found the ferry, Orrin, and a problem of the author's entry. */
async function designedBook(): Promise<SeedBook> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore, TestingAutopilotSession, createFakeAutopilotAi, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0, title: BOOK.name }));
  await engine.writeOutlineBrief(store, { idea: IDEA, genre: "mystery", audience: "adults", wordsPerScene: 300 });
  await store.commit([{ path: engine.outlineChapterPath(1), content: engine.serializeOutlineChapter({ number: 1, title: "Arrival", body: "Mira arrives at the glass harbor.", origin: "author" }), expectedHash: null }], "The author's first chapter");
  let tick = Date.parse("2026-11-29T09:00:00.000Z");
  const session = new TestingAutopilotSession({ bookId: BOOK.id, store, ai: createFakeAutopilotAi({ coherence: () => ({ findings: [FERRY, ORRIN, HERS], summary: "Three things." }) }), host: "browser", hostLabel: "seed", retryDelayMs: 0, now: () => new Date((tick += 1000)) });
  await session.start({ design: { chapters: 4, workflow: { rubric: true, coherence: true } }, options: { readersOnPlan: false, pauseAfterPlan: false } });
  await session.waitForIdle();
  const state = engine.parseAutopilotState(store.files.get("autopilot/state.json"));
  if (state.design?.outcome !== "target" || state.design.coherence?.findings.length !== 3) throw new Error(`The seed design did not end as expected: ${state.lastError?.message ?? state.design?.outcome}`);
  return { ...BOOK, files: store.toObject() };
}

type Finding = { id: string; text: string; status: string; owner: string; solving?: { solutions?: Array<{ id: string; text: string }>; applied?: { run: string; at: string; solution?: string } } };
const stateOf = async (page: Page) => JSON.parse((await filesUnder(page, BOOK.repo, "autopilot/state.json"))[0]?.text ?? "null");
const findingsOf = async (page: Page): Promise<Finding[]> => (await stateOf(page))?.design?.coherence?.findings ?? [];

let ai: StubProvider;
let analyses = 0;
test.beforeAll(async () => {
  ai = await startProvider({
    answers: {
      // The Brainstormer writes again the chapters a batch asks for.
      chapter_design: (user) => chapterDesign(user),
      // The analysis finds the three problems until the chapters are written again; then only the author's own is left.
      design_coherence: () => {
        analyses += 1;
        return analyses === 1 ? { findings: [FERRY, ORRIN, HERS], summary: "Three things." } : { findings: [HERS], summary: "One thing is left, in your entry." };
      },
    },
  });
});
test.afterAll(async () => { await ai.close(); });
test.beforeEach(() => { analyses = 0; });

test("on a phone, the problems the autopilot can fix are selected all at once, confirmed with their solutions and their cost, and resolved together in one design run", async ({ page }) => {
  const github = watchGitHub(page);
  const book = await designedBook();
  const { openAi } = await seed(page, settingsOf(ai.url, [book]), [book]);
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  await page.goto(`app/books/${BOOK.id}/planning?tab=studio`, { waitUntil: "domcontentloaded" });
  const before = await findingsOf(page);
  const ferry = before.find((entry) => entry.text === FERRY.text)!;
  const orrin = before.find((entry) => entry.text === ORRIN.text)!;
  const hers = before.find((entry) => entry.text === HERS.text)!;
  expect(hers.owner).toBe("author");
  const card = (id: string) => page.locator(`[data-finding='${id}']`);
  await expect(card(ferry.id)).toBeVisible({ timeout: 30_000 });

  // Only the problems the autopilot can fix have a checkbox; «Select all» takes both.
  await expect(card(hers.id).locator("[data-finding-select]")).toHaveCount(0);
  const resolve = page.locator("[data-findings-resolve]");
  await resolve.getByRole("checkbox", { name: "Select all (2)" }).check();
  await expect(card(ferry.id).getByRole("checkbox", { name: /^Select: / })).toBeChecked();
  await expect(card(orrin.id).getByRole("checkbox", { name: /^Select: / })).toBeChecked();
  await resolve.getByRole("button", { name: "Resolve the 2 selected together" }).click();

  // The confirmation: what each one will use, the vote, the reviews, the money cap, and what it costs.
  const confirm = page.locator("[data-findings-resolve-confirm]");
  await expect(confirm.getByRole("heading", { name: "Resolve 2 problems together" })).toBeFocused();
  await expect(confirm.locator(`[data-findings-resolve-item='${ferry.id}']`)).toContainText("With: Move the ferry to Tuesday in chapter 3.");
  await expect(confirm.locator(`[data-findings-resolve-item='${orrin.id}']`)).toContainText(`With: Solution 1 for ${orrin.id}`);
  await expect(confirm.getByLabel("Reviews of the design at most")).toHaveValue("3");
  await expect(confirm.locator("[data-findings-resolve-estimate]")).toContainText(/This run: about \d+–\d+ calls/);
  await confirm.getByLabel(/Money cap of the book/).fill("5");
  const asked = ai.asked.length;
  await confirm.getByRole("button", { name: "Resolve 2 together" }).click();
  await expect(page.getByRole("status").filter({ hasText: "The design run that resolves the 2 problems has begun." })).toBeAttached({ timeout: 20_000 });

  // One design run: the director first, then the Brainstormer, the analysis again, the director again; the two are fixed, the author's own is left to her.
  await expect.poll(async () => {
    const facts = await autopilotFacts(page, BOOK.repo);
    const findings = await findingsOf(page);
    return facts?.status === "paused" && findings.filter((entry) => entry.status === "fixed").length === 2;
  }, { timeout: 150_000 }).toBe(true);
  const calls = ai.asked.slice(asked);
  expect(calls.indexOf("design_review"), calls.join(", ")).toBeGreaterThanOrEqual(0);
  expect(calls.indexOf("design_review")).toBeLessThan(calls.indexOf("chapter_design"));
  expect(calls.lastIndexOf("design_coherence")).toBeGreaterThan(calls.indexOf("chapter_design"));
  expect(calls).not.toContain("design_reaction");
  const state = await stateOf(page);
  const after = state.design.coherence.findings as Finding[];
  expect(after.find((entry) => entry.id === hers.id)?.status).toBe("open");
  expect(after.find((entry) => entry.id === ferry.id)?.solving?.applied).toEqual({ run: state.design.startedAt, at: state.design.startedAt, solution: "proposal" });
  expect(after.find((entry) => entry.id === orrin.id)?.solving?.applied?.solution).toMatch(/^s-[0-9a-f]{8}$/);
  expect(state.options.budgetLimit).toBe(5);

  // Each keeps the run that resolved it and the solution it used, in the problems resolved.
  const fixed = page.locator("[data-finding-group='fixed']");
  await fixed.locator("summary").first().click();
  await expect(card(ferry.id).locator("[data-finding-applied]")).toContainText("Resolved by the design run begun on");
  await expect(card(ferry.id).locator("[data-finding-applied]")).toContainText("Move the ferry to Tuesday in chapter 3.");
  await expect(card(hers.id).locator("[data-finding-select]")).toHaveCount(0);
  expect(github, "no request went to GitHub").toEqual([]);
  expect(openAi).toEqual([]);
});
