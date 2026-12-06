import { expect, test, type Locator, type Page } from "@playwright/test";
import { autopilotFacts, engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, waitForAutopilot, type SeedBook, type StubProvider } from "./helpers/autopilot";

// «Resolve the proposals»: the autopilot stopped after an editorial run that proposed the Synopsis. The card of that stop offers a link to the drafts in the Studio (the Studio is also in the
// «More» menu of the quick bar and in the floating actions) and two buttons that have the Director — or the Director and the Brainstormer — decide the proposals. In a
// real browser, on a book kept on this device with a stub provider: the dialog explains what it does and never does, runs, says what happened to each proposal, and the
// Synopsis changes only through the choices the Director made and the book records.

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

async function candidates(page: Page): Promise<Array<{ chapter: number; status: string; by: string; origin: string }>> {
  return (await filesUnder(page, BOOK.repo, "editorial/candidates/synopsis/")).map((file) => ({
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
    const seeded = await book();
    await seed(page, settingsOf(ai.url, [seeded]), [seeded]);
    await page.route("https://www.googleapis.com/upload/drive/v3/files/**", (route) => route.fulfill({ json: { id: "e2e-settings" } }));
    await openApp(page);
    await page.goto("app/books", { waitUntil: "domcontentloaded" });
    await waitForAiSettings(page, ai.url);
    await proposeSynopsis(page);
    expect((await candidates(page)).map((draft) => draft.status), "three proposals wait").toEqual(["proposed", "proposed", "proposed"]);

    await page.goto(`app/books/${BOOK.id}/autopilot`, { waitUntil: "domcontentloaded" });
    const card = page.locator("[data-editorial-ready]");
    await expect(card).toBeVisible({ timeout: 30_000 });
    // The round is finished, and the autopilot says so: the main action leads to the drafts in the Studio, and the Director is the alternative.
    await expect(page.locator("[data-autopilot-band] [data-band-status]")).toContainText("Round finished");
    await expect(card.getByRole("link", { name: "See the result in the Studio" })).toHaveAttribute("href", new RegExp(`/app/books/${BOOK.id}/planning/studio#synopsis-drafts$`));
    // The same link is in the «More» menu of the quick bar.
    await page.getByRole("group", { name: /^Quick commands/ }).getByRole("button", { name: /^More/ }).click();
    await expect(page.getByRole("menuitem", { name: /Open the Studio/ }).or(page.getByRole("link", { name: /Open the Studio/ })).first()).toBeVisible();
    await page.keyboard.press("Escape");

    await card.getByRole("button", { name: mode === "director" ? "Resolve with the Director" : "Resolve with Director and Brainstormer" }).click();
    const dialog = page.getByRole("dialog", { name: "Resolve drafts" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("It never bypasses what is yours");
    await expect(dialog.getByRole("checkbox", { name: "Do the same for all the next rounds" })).not.toBeChecked();
    // Review-only leaves recommendations for the author. This test expects the Director's choices in the book, so request explicit one-run preapproval.
    await dialog.getByRole("checkbox", { name: "Preapprove valid Director choices for this run" }).check();
    await dialog.getByRole("button", { name: "Start", exact: true }).click();
    await expect(dialog.locator("[data-resolution-progress]")).toBeVisible();

    // The operation outlives the dialog: the Studio's live sidebar names every target and its outcome as work advances.
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await card.getByRole("link", { name: "See the result in the Studio" }).click();
    await expect(page).toHaveURL(new RegExp(`/app/books/${BOOK.id}/planning/studio#synopsis-drafts$`));
    const sidebar = page.locator("[data-resolution-sidebar]:visible");
    await expect(sidebar).toBeVisible({ timeout: 30_000 });
    await expect(sidebar.getByRole("list", { name: "3 drafts" }).getByRole("listitem")).toHaveCount(3);
    await expect.poll(async () => (await candidates(page)).filter((draft) => draft.origin !== "previous").map((draft) => draft.status), { timeout: 120_000 }).toEqual(["applied", "applied", "applied"]);

    await page.getByRole("navigation", { name: BOOK.name, exact: true }).getByRole("link", { name: "Live", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/app/books/${BOOK.id}/autopilot$`));
    await page.locator("[data-editorial-ready]").getByRole("button", { name: "Show the result" }).click();
    await expect(dialog).toBeVisible();
    const results = dialog.getByRole("list", { name: "What happened to each proposal" });
    await expect(results.getByRole("listitem")).toHaveCount(3, { timeout: 30_000 });
    const after = (await candidates(page)).filter((draft) => draft.origin !== "previous");
    expect(after.map((draft) => draft.status)).toEqual(["applied", "applied", "applied"]);
    await expect(dialog).toContainText("valid Director choices were adopted automatically");
    await expect(dialog.getByRole("button", { name: "Close" }).first()).toBeVisible();
  });
}
