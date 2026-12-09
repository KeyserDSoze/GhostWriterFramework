import { expect, test, type Locator, type Page } from "@playwright/test";
import { autopilotFacts, engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, waitForAutopilot, type SeedBook, type StubProvider } from "./helpers/autopilot";

// «Resolve the proposals»: the autopilot stopped after an editorial run that proposed the Synopsis. The card of that stop offers a link to the drafts in the Studio (the Studio is also in the
// «More» menu of the quick bar and in the floating actions) and two buttons that have the Director — or the Director and the Brainstormer — decide the proposals. In a
// real browser, on a book kept on this device with a stub provider: the dialog explains what it does and never does, runs, says what happened to each proposal, and the
// Synopsis changes only through the choices the Director made and the book records. The Studio follows the job (its summary at the top, the drafts it goes through beside
// them, the chapters decided as it ends); there the author also lets the Director decide only the drafts she selected, and deletes the drafts already decided.

test.use({ serviceWorkers: "block" });
test.setTimeout(240_000);

const BOOK = { id: "book-resolve", repo: "e2e-local-resolve", name: "The Glass Harbor" };
const ENTRY = (number: number) => `The old plan of chapter ${number}: Mira walks the sea wall at night.`;
const TITLE = (number: number) => `The Tide Ledger ${number}`;
const PLAN = (number: number) => `In chapter ${number} Mira follows the figures of the ledger to the sea wall and learns what the tide hides.`;

async function book(): Promise<SeedBook> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0, title: BOOK.name }));
  await engine.writeOutlineBrief(store, { idea: "A glassmaker's daughter reads the lie the tide tells." });
  await store.commit([1, 2, 3].map((number) => ({ path: engine.outlineChapterPath(number), content: engine.serializeOutlineChapter({ number, title: `Night ${number}`, body: ENTRY(number), origin: "author" }), expectedHash: null })), "entries");
  return { ...BOOK, files: store.toObject() };
}

function editorialVersion(user: string): unknown {
  if (/preset synopsis, mode/.test(user)) {
    return { unchanged: false, rationale: "A Synopsis that follows the ledger.", changes: ["Every chapter follows the ledger."], version: { chapters: [1, 2, 3].map((number) => ({ number, title: TITLE(number), text: PLAN(number) })) } };
  }
  return undefined;
}

/** A book whose three entries each have a draft of the Synopsis that waits (the plan of the ledger), as an editorial run leaves them. */
const DRAFTS_BOOK = { id: "book-resolve-drafts", repo: "e2e-local-resolve-drafts", name: "The Tide Ledger" };
const DRAFT = (number: number) => `cand-e2eledger${number}`;

async function draftsBook(): Promise<SeedBook> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0, title: DRAFTS_BOOK.name }));
  await engine.writeOutlineBrief(store, { idea: "A glassmaker's daughter reads the lie the tide tells." });
  await store.commit([1, 2, 3].map((number) => ({ path: engine.outlineChapterPath(number), content: engine.serializeOutlineChapter({ number, title: `Night ${number}`, body: ENTRY(number), origin: "author" }), expectedHash: null })), "entries");
  const changes = [];
  for (const number of [1, 2, 3]) {
    const file = await store.read(engine.outlineChapterPath(number));
    const { entry } = await engine.readOutlineChapter(file.path, number, file.content, file.hash);
    changes.push(engine.writeSynopsisCandidate({ id: DRAFT(number), target: { kind: "entry", number }, op: "update", active: { hash: entry.hash, contentDigest: entry.contentDigest }, origin: "editorial", run: "run-e2eledger01", round: 1, now: new Date(Date.UTC(2026, 11, 1, 9, number)), title: TITLE(number), body: PLAN(number), note: "The ledger drives the plan." }));
  }
  await store.commit(changes, "the drafts of the Synopsis");
  return { ...DRAFTS_BOOK, files: store.toObject() };
}

async function candidates(page: Page, repo = BOOK.repo): Promise<Array<{ chapter: number; status: string; by: string; origin: string }>> {
  return (await filesUnder(page, repo, "editorial/candidates/synopsis/")).map((file) => ({
    chapter: Number(/^target:\n {2}kind: [a-z-]+\n {2}number: (\d+)$/m.exec(file.text)?.[1] ?? 0),
    status: /^status: ([a-z_]+)$/m.exec(file.text)?.[1] ?? "",
    by: /^\s+by: (\w+)$/m.exec(file.text)?.[1] ?? "",
    origin: /^origin: (\S+)$/m.exec(file.text)?.[1] ?? "",
  })).sort((left, right) => left.chapter - right.chapter);
}

let ai: StubProvider;
test.beforeAll(async () => { ai = await startProvider({ answers: {
  editorial_version: (user) => editorialVersion(user),
  director_version_choice: (user) => {
    const a = user.indexOf("VERSION A");
    const b = user.indexOf("VERSION B");
    const draft = a >= 0 && b > a && /In chapter \d+ Mira follows the figures/.test(user.slice(a, b)) ? "A" : "B";
    return { choice: draft, rationale: "The draft follows the ledger in every chapter.", strengths: { [draft]: ["The ledger drives the plan"] }, weaknesses: { [draft === "A" ? "B" : "A"]: ["The promise is not connected chapter by chapter"] }, risks: [], evidence: [], decision_applicable: true };
  },
} }); });
test.afterAll(async () => { await ai.close(); });

async function proposeSynopsis(page: Page): Promise<void> {
  await page.goto(`app/books/${BOOK.id}/planning/studio`, { waitUntil: "domcontentloaded" });
  await page.locator("[data-editorial-new]").click();
  const dialog = page.getByRole("dialog", { name: "New editorial run" });
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  await dialog.getByRole("radio", { name: "Synopsis of the book", exact: true }).check();
  await dialog.getByLabel("Number of rounds", { exact: true }).selectOption("1");
  await dialog.getByRole("radio", { name: "Exactly this many", exact: true }).check();
  await dialog.getByRole("radio", { name: "Ask me", exact: true }).check();
  await dialog.locator("[data-editorial-start]").click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  await waitForAutopilot(page, BOOK.repo, ["paused"], 120_000);
}

for (const mode of ["director", "director-brainstormer"] as const) {
  test(`after an editorial run: the card links to the Studio and has the Director (${mode}) decide the proposals`, async ({ page }) => {
    ai.delayMs = 0;
    const seeded = await book();
    await seed(page, settingsOf(ai.url, [seeded]), [seeded]);
    await page.route("https://www.googleapis.com/upload/drive/v3/files/**", (route) => route.fulfill({ json: { id: "e2e-settings" } }));
    await openApp(page);
    await page.goto("app/books", { waitUntil: "domcontentloaded" });
    await waitForAiSettings(page, ai.url);
    await proposeSynopsis(page);
    expect((await candidates(page)).map((draft) => draft.status), "three proposals wait").toEqual(["proposed", "proposed", "proposed"]);

    await page.goto(`app/books/${BOOK.id}/autopilot`, { waitUntil: "domcontentloaded" });
    const card = page.locator("[data-next-action]");
    await expect(card).toBeVisible({ timeout: 30_000 });
    // The pilot says what comes next: the Director decides the drafts (the one primary button), or the author reviews them in the Studio (a secondary link).
    await expect(card.locator("[data-pilot-action='decide-design-director'], [data-pilot-action='decide-design-director-missing']")).toBeVisible();
    await expect(page.locator("body")).not.toContainText("Resume the autopilot");
    await expect(card.getByRole("link", { name: "Review it myself in the Studio" })).toHaveAttribute("href", new RegExp(`/app/books/${BOOK.id}/planning/studio#synopsis-drafts$`));
    // The same link is in the «More» menu of the quick bar.
    await page.getByRole("group", { name: /^Quick commands/ }).getByRole("button", { name: /^More/ }).click();
    await expect(page.getByRole("menuitem", { name: /Open the Studio/ }).or(page.getByRole("link", { name: /Open the Studio/ })).first()).toBeVisible();
    await page.keyboard.press("Escape");

    await card.locator("[data-pilot-action^='decide-design-director']").click();
    const dialog = page.getByRole("dialog", { name: "Resolve drafts" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("radio", { name: mode === "director" ? "Resolve with the Director" : "Resolve with Director and Brainstormer" }).check();
    await expect(dialog).toContainText("It never bypasses what is yours");
    // Before it starts the dialog says where it will run (this book is kept in this browser, which must stay open) and that of a chapter's drafts only the newest is judged.
    await expect(dialog.locator("[data-resolve-where='browser']")).toContainText("This browser");
    await expect(dialog.locator("[data-resolve-where='browser']")).toContainText("Keep this tab open");
    await expect(dialog).toContainText("the Director judges only the newest");
    await expect(dialog.getByRole("checkbox", { name: "Do the same for all the next rounds" })).not.toBeChecked();
    // Review-only leaves recommendations for the author. This test expects the Director's choices in the book, so request explicit one-run preapproval.
    await dialog.getByRole("checkbox", { name: "Preapprove valid Director choices for this run" }).check();
    // Each answer of the Director takes a while, so that the job is seen while it goes on.
    ai.delayMs = 3000;
    await dialog.getByRole("button", { name: "Start", exact: true }).click();
    const summary = dialog.locator("[data-resolution-summary]");
    await expect(summary).toBeVisible();
    await expect(summary.locator("[data-resolution-host='browser']")).toContainText("This browser");
    await expect(dialog.getByRole("button", { name: "Stop", exact: true })).toHaveCount(1);

    // The operation outlives the dialog: the Autopilot page has the job's card (where it runs, in words, how far it is, and the way to stop it), and the Studio follows it live.
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    const job = page.locator("[data-resolution-job]");
    await expect(job).toBeVisible({ timeout: 30_000 });
    await expect(job.locator("[data-resolution-host='browser']")).toContainText("This browser");
    await expect(job.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
    ai.delayMs = 0;
    await card.getByRole("link", { name: "Review it myself in the Studio" }).click();
    await expect(page).toHaveURL(new RegExp(`/app/books/${BOOK.id}/planning/studio#synopsis-drafts$`));
    // The Studio says the job once, at its top (what it is, where it runs, how far, Stop while it goes on), and beside the drafts the three drafts it goes through.
    const studioJob = page.locator("[data-studio-overview] [data-resolution-summary]");
    await expect(studioJob).toBeVisible({ timeout: 30_000 });
    await expect(studioJob.locator("[data-resolution-host='browser']")).toContainText("This browser");
    await expect(studioJob.locator("[data-resolution-mode='preapproved']")).toBeVisible();
    const side = page.locator("[data-resolution-sidebar] [data-resolution-progress]");
    await expect(side).toBeVisible();
    await expect(side.locator("[data-resolution-row-state]")).toHaveCount(3, { timeout: 30_000 });
    expect(await page.locator("[data-resolution-stop]").count(), "Stop is said once, by the summary").toBeLessThanOrEqual(1);
    await expect(page.locator("[data-resolution-drawer]")).toHaveCount(0);
    await expect.poll(async () => (await candidates(page)).filter((draft) => draft.origin !== "previous").map((draft) => draft.status), { timeout: 120_000 }).toEqual(["applied", "applied", "applied"]);
    // Once it ended: the summary says so, every chapter is decided — in the overview, in the navigator of the chapters (its dots and «Decided 3 of 3») and in the drafts.
    await expect(studioJob).toHaveAttribute("data-state", "done", { timeout: 60_000 });
    await expect(studioJob.getByRole("status")).toContainText("Done: 3 of 3 drafts examined.");
    await expect(page.locator("[data-resolution-stop]")).toHaveCount(0);
    await expect(page.locator("[data-studio-overview] [data-studio-status='decided']")).toHaveText("The drafts of all 3 chapters are decided.", { timeout: 30_000 });
    await page.getByRole("button", { name: "Open Studio chapter navigator" }).click();
    const navigator = page.locator("#studio-chapter-navigator-panel");
    await expect(navigator.locator("[data-studio-chapter-progress]")).toHaveText("Drafts decided: 3 of 3");
    for (const number of [1, 2, 3]) await expect(navigator.locator(`[data-studio-chapter-dot='${number}']`)).toHaveAttribute("data-state", "decided");
    await page.getByRole("button", { name: "Close Studio chapter navigator" }).click();
    for (const number of [1, 2, 3]) await expect(page.locator(`[data-synopsis-drafts] [data-drafts-group='${number}']`)).toHaveAttribute("data-chapter-state", "decided");

    await page.getByRole("navigation", { name: BOOK.name, exact: true }).getByRole("link", { name: "Live", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/app/books/${BOOK.id}/autopilot$`));
    await expect(job.locator("[data-resolution-summary]")).toHaveAttribute("data-state", "done", { timeout: 30_000 });
    await expect(job.getByRole("status")).toContainText("Done: 3 of 3 drafts examined.");
    await job.getByRole("button", { name: "Show the details" }).click();
    await expect(dialog).toBeVisible();
    const results = dialog.getByRole("list", { name: "What happened to each proposal" });
    await expect(results.getByRole("listitem")).toHaveCount(3, { timeout: 30_000 });
    const after = (await candidates(page)).filter((draft) => draft.origin !== "previous");
    expect(after.map((draft) => draft.status)).toEqual(["applied", "applied", "applied"]);
    await expect(dialog).toContainText("valid Director choices were adopted automatically");
    await expect(dialog.getByRole("button", { name: "Close" }).first()).toBeVisible();
  });
}

/** The Studio of the book of the drafts, read: what waits is shown first. */
async function openDraftsStudio(page: Page): Promise<Locator> {
  const seeded = await draftsBook();
  await seed(page, settingsOf(ai.url, [seeded]), [seeded]);
  await page.route("https://www.googleapis.com/upload/drive/v3/files/**", (route) => route.fulfill({ json: { id: "e2e-settings" } }));
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  await page.goto(`app/books/${DRAFTS_BOOK.id}/planning/studio`, { waitUntil: "domcontentloaded" });
  await expect(page.locator("[data-studio-overview] [data-studio-status='pending']")).toContainText("To decide: 3 chapters (3 drafts)", { timeout: 30_000 });
  const drafts = page.locator("[data-synopsis-drafts]");
  for (const number of [1, 2, 3]) await expect(drafts.locator(`li[data-draft-candidate='${DRAFT(number)}']`)).toBeVisible();
  return drafts;
}

test("in the Studio, the author selects two of the three drafts and lets the Director decide them, preapproved: it runs in this browser, and only those two chapters are decided", async ({ page }) => {
  ai.delayMs = 0;
  const drafts = await openDraftsStudio(page);
  for (const number of [1, 3]) await drafts.locator(`li[data-draft-candidate='${DRAFT(number)}']`).getByRole("checkbox").check();
  const bar = page.locator("[data-drafts-bulk]");
  await expect(bar).toContainText("2 drafts selected");
  await bar.locator("[data-bulk-action='director']").click();
  const confirm = bar.locator("[data-bulk-summary='director']");
  await expect(confirm).toContainText("Let the Director decide 2 selected drafts");
  await expect(confirm).toContainText("It judges 2 drafts, one for each chapter.");
  await expect(confirm.getByRole("radio", { name: "The Director", exact: true })).toBeChecked();
  await expect(confirm.getByRole("radio", { name: "Advice only: you decide", exact: true })).toBeChecked();
  await expect(confirm.locator("[data-director-job-warning]")).toHaveCount(0);
  await confirm.getByRole("radio", { name: "Apply the valid choices", exact: true }).check();
  await expect(confirm.locator("[data-director-job-warning]")).toContainText("without asking you again");
  // Where it runs, before it starts: this browser, which must stay open.
  const where = confirm.locator("[data-director-job-where='browser']");
  await expect(where.getByRole("radio", { name: "This browser", exact: true })).toBeChecked();
  await expect(where).toContainText("Keep this tab open until it ends");
  expect((await candidates(page, DRAFTS_BOOK.repo)).map((draft) => draft.status), "nothing is decided before the start").toEqual(["proposed", "proposed", "proposed"]);
  // Each answer of the Director takes a while, so that the job is seen while it goes on.
  ai.delayMs = 1500;
  await confirm.getByRole("button", { name: "Start the Director", exact: true }).click();
  await expect(confirm).toBeHidden({ timeout: 30_000 });
  const summary = page.locator("[data-studio-overview] [data-resolution-summary]");
  await expect(summary).toBeVisible({ timeout: 30_000 });
  await expect(summary.locator("[data-resolution-host='browser']")).toContainText("This browser");
  await expect(summary.locator("[data-resolution-mode='preapproved']")).toBeVisible();
  await expect(page.locator("[data-resolution-sidebar] [data-resolution-progress] [data-resolution-row-state]")).toHaveCount(2, { timeout: 30_000 });
  await expect(page.locator("[data-resolution-sidebar] [data-resolution-requested='2']")).toContainText("2 drafts selected.");
  await expect(summary).toHaveAttribute("data-state", "done", { timeout: 120_000 });
  ai.delayMs = 0;
  // Only the two chapters selected are decided; the third waits as it was.
  await expect.poll(async () => (await candidates(page, DRAFTS_BOOK.repo)).filter((draft) => draft.origin !== "previous").map((draft) => [draft.chapter, draft.status]), { timeout: 60_000 }).toEqual([[1, "applied"], [2, "proposed"], [3, "applied"]]);
  await expect(page.locator("[data-studio-overview] [data-studio-status='pending']")).toContainText("To decide: 1 chapter (1 draft)", { timeout: 30_000 });
  await page.getByRole("button", { name: "Open Studio chapter navigator" }).click();
  const navigator = page.locator("#studio-chapter-navigator-panel");
  await expect(navigator.locator("[data-studio-chapter-progress]")).toHaveText("Drafts decided: 2 of 3");
  await expect(navigator.locator("[data-studio-chapter-dot='1']")).toHaveAttribute("data-state", "decided");
  await expect(navigator.locator("[data-studio-chapter-dot='2']")).toHaveAttribute("data-state", "pending");
  await expect(navigator.locator("[data-studio-chapter-dot='3']")).toHaveAttribute("data-state", "decided");
  await page.getByRole("button", { name: "Close Studio chapter navigator" }).click();
  await expect(drafts.locator(`li[data-draft-candidate='${DRAFT(2)}']`)).toHaveAttribute("data-draft-state", "pending");
});

test("in the Studio, «Delete the drafts already decided» asks first, then removes their files in one change and keeps the ones still to decide", async ({ page }) => {
  ai.delayMs = 0;
  const drafts = await openDraftsStudio(page);
  // The author keeps the entry of chapter 1 and uses the draft of chapter 2; chapter 3 waits.
  await drafts.locator(`li[data-draft-candidate='${DRAFT(1)}'] [data-draft-action='keep']`).click();
  await expect(drafts.locator(`[data-draft-candidate='${DRAFT(1)}']`)).toHaveAttribute("data-draft-state", "kept_current", { timeout: 30_000 });
  await drafts.locator(`li[data-draft-candidate='${DRAFT(2)}'] [data-draft-action='use']`).click();
  await expect(drafts.locator(`[data-draft-candidate='${DRAFT(2)}']`)).toHaveAttribute("data-draft-state", "applied", { timeout: 30_000 });
  const before = await filesUnder(page, DRAFTS_BOOK.repo, "editorial/candidates/synopsis/");
  expect(before.map((file) => file.path).sort(), "three drafts and the entry the use replaced").toHaveLength(4);
  const previous = before.find((file) => /^origin: previous$/m.test(file.text))!.path;

  await drafts.locator("[data-drafts-maintenance] > summary").click();
  const open = drafts.locator("[data-cleanup-open]");
  await expect(open).toHaveText("Delete the drafts already decided (2)", { timeout: 30_000 });
  await open.click();
  const confirm = drafts.locator("[data-cleanup-confirm]");
  await expect(confirm).toContainText("Delete 2 drafts already decided?");
  await expect(confirm.getByRole("checkbox", { name: "Also the previous versions (1)", exact: true })).not.toBeChecked();
  await expect(confirm.getByRole("checkbox", { name: "Also the drafts still to decide (1)", exact: true })).not.toBeChecked();
  await expect(confirm).toContainText("The history of Git keeps every file deleted");
  expect(await filesUnder(page, DRAFTS_BOOK.repo, "editorial/candidates/synopsis/"), "nothing is deleted before the confirmation").toHaveLength(4);
  await confirm.getByRole("button", { name: "Delete 2 drafts", exact: true }).click();
  await expect(drafts.locator("[data-cleanup-outcome='done']")).toHaveText("Deleted 2 drafts: 2 already decided.", { timeout: 30_000 });
  const after = (await filesUnder(page, DRAFTS_BOOK.repo, "editorial/candidates/synopsis/")).map((file) => file.path).sort();
  expect(after, "the decided drafts' files are gone; the one still to decide and the previous version stay").toEqual([`editorial/candidates/synopsis/${DRAFT(3)}.md`, previous].sort());
  // The entries of the Synopsis are as the author's choices left them.
  const [second] = await filesUnder(page, DRAFTS_BOOK.repo, "outline/chapters/002.md");
  expect(second.text).toContain(PLAN(2));
  await expect(drafts.locator(`li[data-draft-candidate='${DRAFT(3)}']`)).toHaveAttribute("data-draft-state", "pending");
});
