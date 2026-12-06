import { expect, test, type Locator, type Page } from "@playwright/test";
import { autopilotFacts, engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, type SeedBook, type StubProvider } from "./helpers/autopilot";

// Mandate 2 §6 (B08, B11, B15, B17, B18) — the Scripting area of a book kept on this device, with a stub provider. The hub of Scripting lists every chapter
// (a planned one too) and opens the page of a chapter: the whole chapter, its scenes in order, each with its Script. «Generate scene scripts» makes a
// proposal — the Scripts and the prose untouched — compared scene by scene, the two versions of a block side by side on a wide screen; «Use the proposal»
// writes the Scripts. The chapter's Scripts are consolidated and reopened: the prose stays as it is and is marked as possibly stale. The readers are asked
// from the page and what they said stays after a reload. On a phone the comparison is one column, without scrolling sideways, and «Keep current» leaves
// the Scripts as they are. No prose is ever written by the Scripting.

test.use({ serviceWorkers: "block" });
test.setTimeout(240_000);

const BOOK = { id: "book-scripting", repo: "e2e-local-scripting", name: "The Glass Harbor" };
const CHAPTER = "001-arrival";
const UID = "ch-arrival00001";
const paragraph = (slot: string, number: number, title: string, uid: string, text: string) => `---\ntype: paragraph\nid: paragraph:${CHAPTER}:${slot}\nchapter: chapter:${CHAPTER}\nnumber: ${number}\ntitle: ${title}\nuid: ${uid}\n---\n\n${text}\n`;
const SCRIPT = `---\ntype: script\nid: script:${CHAPTER}:001-quay\nchapter: chapter:${CHAPTER}\nparagraph: paragraph:${CHAPTER}:001-quay\nnumber: 1\ntitle: Quay\nscene_uid: sc-quay00000001\n---\n\n[action id=b-quay] Mira walks to the end of the quay.\n[gesture id=b-look] She looks at the empty moorings.\n`;

/** The book, made in Node by the engine: two entries of the Synopsis (the first consolidated in Design), chapter 1 written (two scenes, one with a Script). */
async function scriptingBook(): Promise<SeedBook> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore({
    ...seedBookFiles({ chapters: 0, title: BOOK.name }),
    "outline/chapters/001.md": engine.serializeOutlineChapter({ number: 1, title: "Arrival", body: "Mira reaches the harbour and finds the moorings empty.", origin: "author", frontmatter: { uid: UID, design: { goal: "Mira finds the moorings empty." } } }),
    "outline/chapters/002.md": engine.serializeOutlineChapter({ number: 2, title: "The Storm", body: "The sea wall breaks.", origin: "author", frontmatter: { design: { scene_plan: [{ title: "The wall", goal: "The sea wall breaks." }] } } }),
    [`chapters/${CHAPTER}/chapter.md`]: `---\ntype: chapter\nid: chapter:${CHAPTER}\nnumber: 1\ntitle: Arrival\nuid: ${UID}\n---\n\n# Arrival\n`,
    [`chapters/${CHAPTER}/001-quay.md`]: paragraph("001-quay", 1, "Quay", "sc-quay00000001", "Mira stood on the quay and counted the empty moorings."),
    [`chapters/${CHAPTER}/002-lantern.md`]: paragraph("002-lantern", 2, "Lantern", "sc-lantern00001", "The lantern swung over the black water."),
    [`scripts/${CHAPTER}/001-quay.md`]: SCRIPT,
  });
  const outline = await engine.parseOutline(await store.readMany([...store.files.keys()].filter((path: string) => path.startsWith("outline/"))));
  await engine.consolidateUnits(store, { level: "design", units: engine.designUnits(outline).filter((unit: { chapter?: number }) => unit.chapter === 1), now: new Date("2026-12-02T10:00:00.000Z") });
  return { ...BOOK, files: store.toObject() };
}

/** The texts of the book's files under a folder, by path. */
async function textsUnder(page: Page, prefix: string): Promise<Record<string, string>> {
  return Object.fromEntries((await filesUnder(page, BOOK.repo, prefix)).map((file) => [file.path, file.text]));
}

const ENDED = ["cancelled", "failed", "budget_exhausted", "incomplete", "needs_human", "completed_proposed", "approved", "applied", "verified", "superseded"];

/** The editorial run of the book (its `run.json`) once it ended; fails with what its file and the autopilot say when it does not. */
async function runEnded(page: Page, timeout = 120_000): Promise<{ status: string; stop?: unknown; config: { runId: string; preset: string; scope: { kind: string; chapter?: number } } }> {
  const started = Date.now();
  let run: { status: string; stop?: unknown; config: { runId: string; preset: string; scope: { kind: string; chapter?: number } } } | undefined;
  while (Date.now() - started < timeout) {
    run = (await filesUnder(page, BOOK.repo, "editorial/runs/")).filter((file) => /^editorial\/runs\/[^/]+\/run\.json$/.test(file.path)).map((file) => JSON.parse(file.text))[0];
    if (run && ENDED.includes(run.status)) return run;
    const facts = await autopilotFacts(page, BOOK.repo);
    if (facts?.status === "error" || facts?.status === "waiting-author") throw new Error(`The autopilot stopped (${facts.status}) before the run ended: ${JSON.stringify({ facts, run })}`);
    await page.waitForTimeout(500);
  }
  throw new Error(`The editorial run did not end: ${JSON.stringify(run ?? null)}`);
}

/** The two columns of the first pair of blocks of a scene in the comparison: the current block and the proposed one. */
async function columnsOf(compare: Locator, slot: string) {
  const row = compare.locator(`[data-compare-scene='${slot}'] [data-compare-block]`).first();
  await expect(row).toBeVisible();
  const [current, proposed] = await Promise.all([row.locator(":scope > div").nth(0).boundingBox(), row.locator(":scope > div").nth(1).boundingBox()]);
  if (!current || !proposed) throw new Error("The columns of the comparison are not drawn.");
  return { current, proposed };
}

let ai: StubProvider;
test.beforeAll(async () => {
  ai = await startProvider();
});
test.afterAll(async () => { await ai.close(); });

test("the Scripting area: a chapter's Scripts proposed, compared, used, consolidated and reopened, judged by the readers — on a wide screen and on a phone, the prose untouched", async ({ page }) => {
  const book = await scriptingBook();
  await seed(page, settingsOf(ai.url, [book]), [book]);
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  await page.setViewportSize({ width: 1280, height: 900 });
  const prose = await textsUnder(page, "chapters/");
  expect(Object.keys(prose)).toHaveLength(3);

  // 1. The hub of Scripting: every chapter of the book opens in Scripting, the planned one too.
  await page.goto(`app/books/${BOOK.id}/scripting`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { level: 1, name: "Scripting" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("link", { name: "Scripts of chapter 2", exact: true })).toHaveAttribute("href", new RegExp(`/app/books/${BOOK.id}/scripting/2$`), { timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Generate scene scripts for every consolidated chapter" })).toBeVisible();
  await page.getByRole("link", { name: "Scripts of chapter 1", exact: true }).click();

  // 2. The chapter's page: the Synopsis entry, consolidated, and every scene in order in its own section.
  await expect(page).toHaveURL(new RegExp(`/app/books/${BOOK.id}/scripting/${CHAPTER}$`));
  await expect(page.getByRole("heading", { level: 1, name: "Chapter 1 — Arrival" })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("[data-scripting-synopsis]")).toContainText("Consolidated in Design");
  const scenes = page.locator("[data-scripting-scene]");
  await expect(scenes).toHaveCount(2);
  await expect(scenes.nth(0).getByRole("heading", { level: 3 })).toHaveText("Scene 1 — Quay");
  await expect(scenes.nth(1).getByRole("heading", { level: 3 })).toHaveText("Scene 2 — Lantern");
  await page.getByRole("button", { name: "Show every Script" }).click();
  await expect(scenes.nth(0).locator("[data-scene-script]")).toContainText("Mira walks to the end of the quay.");
  await expect(scenes.nth(1)).toContainText("No Script yet.");

  // 3. «Generate scene scripts», every scene: a proposal to compare; the Scripts and the prose stay as they are.
  const scripts = await textsUnder(page, "scripts/");
  const actions = page.getByRole("toolbar", { name: "Actions of the chapter's Scripts" });
  await actions.getByRole("button", { name: "Generate scene scripts", exact: true }).click();
  let dialog = page.getByRole("dialog", { name: "Generate scene scripts" });
  await dialog.getByRole("radio", { name: /^Every scene/ }).check();
  await dialog.getByLabel("What you ask (optional)").fill("Colder, and slower.");
  await dialog.getByRole("button", { name: "Generate", exact: true }).click();
  let compare = page.locator("[data-script-compare]");
  await expect(compare.locator("[data-compare-scene]")).toHaveCount(2, { timeout: 60_000 });
  await expect(compare.locator("[data-compare-scene='002-lantern']")).toHaveAttribute("data-compare-status", "added");
  expect(await textsUnder(page, "scripts/"), "no Script is overwritten by a proposal").toEqual(scripts);
  expect(await textsUnder(page, "chapters/"), "no prose is written").toEqual(prose);
  expect(Object.keys(await textsUnder(page, "editorial/candidates/script/")).some((path) => path.endsWith("/candidate.md"))).toBe(true);
  // A wide screen: the current block on the left, the proposed one on the right, on the same row.
  const wide = await columnsOf(compare, "001-quay");
  expect(Math.abs(wide.current.y - wide.proposed.y)).toBeLessThan(2);
  expect(wide.proposed.x).toBeGreaterThanOrEqual(wide.current.x + wide.current.width - 1);

  // 4. «Use the proposal»: the Scripts of the chapter, with the script ledger; the prose untouched.
  await compare.locator("[data-version-action='use']").click();
  await expect(compare.getByText(/^The proposal is used/)).toBeVisible({ timeout: 30_000 });
  const used = await textsUnder(page, "scripts/");
  expect(used[`scripts/${CHAPTER}/001-quay.md`]).toMatch(/Mira reaches the harbour/);
  expect(used[`scripts/${CHAPTER}/001-quay.md`]).toMatch(/^scene_uid: sc-quay00000001$/m);
  expect(used[`scripts/${CHAPTER}/002-lantern.md`]).toMatch(/She stops at the empty moorings/);
  expect(await textsUnder(page, "chapters/")).toEqual(prose);

  // 5. The chapter's Scripts approved (consolidated), then reopened: the prose stays, marked as possibly stale.
  await actions.getByRole("button", { name: "Approve the chapter's Scripts" }).click();
  await expect(page.locator("[data-scripting-feedback='ok']")).toHaveText(/^Approved/, { timeout: 30_000 });
  await actions.getByRole("button", { name: "Reopen the chapter's Scripts" }).click();
  await expect(page.locator("[data-scripting-feedback='ok']")).toHaveText(/^Reopened/, { timeout: 30_000 });
  await expect(scenes.nth(0).locator("[data-scene-prose]")).toHaveAttribute("data-scene-prose", "stale");
  expect(await textsUnder(page, "chapters/"), "reopening never touches the prose").toEqual(prose);

  // 6. «Ask the readers»: an evaluation the autopilot carries out; the readers' judgements (the criteria of a Script) stay after a reload.
  const judged = await textsUnder(page, "scripts/");
  await actions.getByRole("button", { name: "More on the chapter's Scripts", exact: true }).click();
  await page.getByRole("menuitem", { name: "Ask the readers", exact: true }).click();
  await expect(page.locator("[data-scripting-feedback='ok']")).toHaveText(/^Asked/, { timeout: 30_000 });
  const evaluation = page.locator("[data-script-evaluation]").first();
  await expect(evaluation.locator("[data-script-reader]").first()).toBeVisible({ timeout: 120_000 });
  await expect(evaluation.locator("[data-script-director]")).toBeVisible({ timeout: 60_000 });
  await expect(evaluation).toContainText("Staging");
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("[data-script-evaluation] [data-script-reader]").first()).toBeVisible({ timeout: 30_000 });
  expect(await textsUnder(page, "scripts/"), "asking rewrites nothing").toEqual(judged);

  // 7. A phone: one scene asked again with a prompt; the comparison is one column, without scrolling sideways; «Keep current» keeps the Scripts.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("[data-scene-generate='002-lantern']").click();
  dialog = page.getByRole("dialog", { name: "Generate scene scripts" });
  await expect(dialog).toContainText("Only this scene: Lantern");
  await dialog.getByLabel("What you ask (optional)").fill("Darker.");
  await dialog.getByRole("button", { name: "Generate", exact: true }).click();
  compare = page.locator("[data-script-compare]");
  await expect(compare.locator("[data-compare-scene='002-lantern']")).toBeVisible({ timeout: 60_000 });
  const narrow = await columnsOf(compare, "002-lantern");
  expect(narrow.proposed.y).toBeGreaterThanOrEqual(narrow.current.y + narrow.current.height - 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "the page does not scroll sideways").toBe(true);
  await compare.locator("[data-version-action='keep']").click();
  await expect(compare.getByText(/^The current Scripts are kept/)).toBeVisible({ timeout: 30_000 });
  expect(await textsUnder(page, "scripts/")).toEqual(judged);
  expect(await textsUnder(page, "chapters/"), "the Scripting never writes prose").toEqual(prose);

  // 8. The planned chapter 2: its Synopsis entry is not approved yet, and its page approves it right there, in Design (not its Scripts), on a phone too.
  await page.goto(`app/books/${BOOK.id}/scripting/2`, { waitUntil: "domcontentloaded" });
  const synopsis = page.locator("[data-scripting-synopsis]");
  await expect(synopsis.locator("[data-scripting-entry-state]")).toHaveAttribute("data-scripting-entry-state", "open", { timeout: 30_000 });
  await expect(synopsis).toContainText("Approving it consolidates it in Design");
  await synopsis.getByRole("button", { name: "Approve the Synopsis entry", exact: true }).click();
  await expect(synopsis.locator("[data-consolidation-results]")).toContainText("Chapter 2 — The Storm: approved: consolidated now", { timeout: 30_000 });
  await expect(synopsis.locator("[data-consolidation-results]")).toBeFocused();
  await expect(synopsis.locator("[data-scripting-entry-state]")).toHaveAttribute("data-scripting-entry-state", "consolidated", { timeout: 30_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "the page does not scroll sideways").toBe(true);
  expect(await textsUnder(page, "scripts/"), "approving the entry writes no Script").toEqual(judged);
});

test("a Scripting run started from the Studio's launcher leaves a proposal of the chapter's Scripts, which the runs list opens in Scripting, compared", async ({ page }) => {
  const book = await scriptingBook();
  await seed(page, settingsOf(ai.url, [book]), [book]);
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  const scripts = await textsUnder(page, "scripts/");
  const prose = await textsUnder(page, "chapters/");

  // The launcher of the Studio offers the Scripts of a chapter: one exact round on chapter 1, the result left to the author.
  await page.goto(`app/books/${BOOK.id}/planning/studio`, { waitUntil: "domcontentloaded" });
  const runs = page.locator("[data-editorial-runs]");
  await expect(runs.getByRole("heading", { name: "Editorial runs" })).toBeVisible({ timeout: 30_000 });
  await page.locator("[data-editorial-new]").click();
  const dialog = page.getByRole("dialog", { name: "New editorial run" });
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  await dialog.getByRole("radio", { name: "Scripts of a chapter", exact: true }).check();
  await dialog.getByLabel("Chapter", { exact: true }).selectOption("1");
  await dialog.getByLabel("Number of rounds", { exact: true }).selectOption("1");
  await dialog.getByRole("radio", { name: "Exactly this many", exact: true }).check();
  await dialog.locator("[data-editorial-start]").click();
  await expect(dialog, "the run started: the launcher closed").toBeHidden({ timeout: 30_000 });
  const run = await runEnded(page);
  expect(["completed_proposed", "approved"], JSON.stringify(run.stop)).toContain(run.status);
  expect([run.config.preset, run.config.scope.kind, run.config.scope.chapter]).toEqual(["chapter-scripting", "chapter", 1]);
  expect(await textsUnder(page, "scripts/"), "a run of the Scripting overwrites no Script").toEqual(scripts);
  expect(await textsUnder(page, "chapters/"), "and writes no prose").toEqual(prose);

  // The runs list links its proposal to the chapter's page in Scripting, which compares it; the run ended, so it is under «Ended runs», opened by the author.
  await page.reload({ waitUntil: "domcontentloaded" });
  await runs.locator("[data-editorial-history] > summary").click({ timeout: 30_000 });
  const link = runs.locator(`[data-editorial-run='${run.config.runId}'] [data-editorial-scripting]`);
  await expect(link).toHaveAttribute("href", `/app/books/${BOOK.id}/scripting/${CHAPTER}?run=${run.config.runId}`, { timeout: 30_000 });
  await expect(link).toBeVisible();
  await link.click();
  await expect(page).toHaveURL(new RegExp(`/app/books/${BOOK.id}/scripting/${CHAPTER}\\?run=${run.config.runId}$`));
  const compare = page.locator("[data-script-compare]");
  await expect(compare.locator("[data-compare-scene]").first()).toBeVisible({ timeout: 30_000 });
  const proposal = await compare.getAttribute("data-script-compare");
  expect(Object.entries(await textsUnder(page, "editorial/candidates/script/")).some(([path, text]) => path === `editorial/candidates/script/${proposal}/candidate.md` && text.includes(`run: ${run.config.runId}`)), "the proposal compared is the run's").toBe(true);
});
