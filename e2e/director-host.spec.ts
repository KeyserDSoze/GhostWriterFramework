import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, type SeedBook, type StubProvider } from "./helpers/autopilot";
import { startPersonalServer, type TestPersonalServer } from "./helpers/personal-server";

// The Director's start dialog chooses where it works: a book of this browser goes to the personal server first (the server has its own AI here), the job runs there,
// its choices are brought back to this browser's copy and checked before the summary says «applied … in the book you see», and the book is put back where it was.

test.use({ serviceWorkers: "block" });
test.setTimeout(240_000);

const BOOK = { id: "book-host", repo: "e2e-local-host", name: "The Tide Ledger" };
const DRAFT = (number: number) => `cand-e2ehost${number}`;
const SHOTS = process.env.SHOTS_DIR ?? "";

let ai: StubProvider;
let server: TestPersonalServer;
test.beforeAll(async () => {
  ai = await startProvider({ answers: {
    director_version_choice: (user) => {
      const a = user.indexOf("VERSION A");
      const b = user.indexOf("VERSION B");
      const draft = a >= 0 && b > a && /Mira follows the figures/.test(user.slice(a, b)) ? "A" : "B";
      return { choice: draft, rationale: "The draft follows the ledger.", strengths: { [draft]: ["ledger"] }, weaknesses: { [draft === "A" ? "B" : "A"]: ["loose"] }, risks: [], evidence: [], decision_applicable: true };
    },
  } });
});
test.beforeEach(async () => {
  // The server's own AI (the owner's approval of an endpoint is not what this spec is about): the Director's blind choice always prefers the draft.
  const { createFakeAutopilotAi } = await engineModule("testing/index.js");
  const fake = createFakeAutopilotAi({
    answer: (request: { json?: { name?: string }; user: string }) => {
      if (request.json?.name !== "director_version_choice") return undefined;
      const a = request.user.indexOf("VERSION A");
      const b = request.user.indexOf("VERSION B");
      const draft = a >= 0 && b > a && /Mira follows the figures/.test(request.user.slice(a, b)) ? "A" : "B";
      return { choice: draft, rationale: "The draft follows the ledger.", strengths: { A: [], B: [] }, weaknesses: { A: [], B: [] }, risks: [], evidence: [], decision_applicable: true };
    },
  });
  server = await startPersonalServer({ ai: fake });
});
test.afterEach(async () => { await server.close(); });
test.afterAll(async () => { await ai.close(); });

async function draftsBook(): Promise<SeedBook> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0, title: BOOK.name }));
  await engine.writeOutlineBrief(store, { idea: "A glassmaker's daughter reads the lie the tide tells." });
  await store.commit([1, 2].map((number) => ({ path: engine.outlineChapterPath(number), content: engine.serializeOutlineChapter({ number, title: `Night ${number}`, body: `The old plan of chapter ${number}.`, origin: "author" }), expectedHash: null })), "entries");
  const changes = [];
  for (const number of [1, 2]) {
    const file = await store.read(engine.outlineChapterPath(number));
    const { entry } = await engine.readOutlineChapter(file.path, number, file.content, file.hash);
    changes.push(engine.writeSynopsisCandidate({ id: DRAFT(number), target: { kind: "entry", number }, op: "update", active: { hash: entry.hash, contentDigest: entry.contentDigest }, origin: "editorial", run: "run-e2ehost01", round: 1, now: new Date(Date.UTC(2026, 11, 1, 9, number)), title: `Ledger ${number}`, body: `In chapter ${number} Mira follows the figures of the ledger.`, note: "Ledger." }));
  }
  await store.commit(changes, "the drafts");
  return { ...BOOK, files: store.toObject() };
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const [width, height] of [[1280, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/${name}-${width}x${height}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

test("the Director starts on the personal server from its own dialog: the book moves there, the job runs, its choices come back and are checked, and the book returns", async ({ page }) => {
  ai.delayMs = 0;
  const seeded = await draftsBook();
  await seed(page, { ...settingsOf(ai.url, [seeded]), personalServer: server.pairing }, [seeded]);
  await page.route("https://www.googleapis.com/upload/drive/v3/files/**", (route) => route.fulfill({ json: { id: "e2e-settings" } }));
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  await page.goto(`app/books/${BOOK.id}/planning/studio`, { waitUntil: "domcontentloaded" });
  const drafts = page.locator("[data-synopsis-drafts]");
  for (const number of [1, 2]) await drafts.locator(`li[data-draft-candidate='${DRAFT(number)}']`).getByRole("checkbox").check();
  const bar = page.locator("[data-drafts-bulk]");
  await bar.locator("[data-bulk-action='director']").click();
  const confirm = bar.locator("[data-bulk-summary='director']");
  await confirm.getByRole("radio", { name: "Apply the valid choices", exact: true }).check();
  const where = confirm.locator("[data-director-host-choice]");
  await expect(where.getByRole("radio", { name: "This browser", exact: true })).toBeChecked();
  await where.getByRole("radio", { name: "My personal server", exact: true }).check();
  await expect(where.locator("[data-director-host-moves='server']")).toBeVisible();
  await expect(where.getByRole("checkbox", { name: /Move the book back to this browser/ })).toBeChecked();
  await shot(page, "host-choice");

  await confirm.getByRole("button", { name: "Start the Director", exact: true }).click();
  await expect(confirm).toBeHidden({ timeout: 90_000 });
  const summary = page.locator("[data-studio-overview] [data-resolution-summary]");
  await expect(summary.locator("[data-resolution-host='server']")).toBeVisible({ timeout: 60_000 });
  await expect(summary).toHaveAttribute("data-state", "done", { timeout: 120_000 });
  // The choices are in the server's copy and in this browser's copy; the summary says so only after checking the copy.
  await expect(summary.locator("[data-resolution-applied='yes']")).toBeVisible({ timeout: 60_000 });
  await expect(summary.locator("[data-resolution-applied='yes']")).toContainText("in the book you see");
  await expect.poll(async () => (await filesUnder(page, BOOK.repo, "editorial/candidates/synopsis/")).filter((file) => /^status: applied$/m.test(file.text)).length, { timeout: 30_000 }).toBe(2);
  await shot(page, "summary-here");
  // The book went back where it was.
  await expect(summary.locator("[data-resolution-returned='ok']")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-book-status]").first()).toHaveAttribute("data-lives", "browser");
});
