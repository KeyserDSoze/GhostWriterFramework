import { expect, test, type Page } from "@playwright/test";
import { engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, type SeedBook, type StubProvider } from "./helpers/autopilot";
import { openEntry, stateChip } from "./helpers/synopsis";

// B03 (mandate 2 §5.2; D15): the author approves (consolidates) entries of the Synopsis in one confirmed batch and then reopens one of them, by hand, on a
// book kept on this device: approving writes the ledger of Design and the baselines (never an entry), a consolidated entry is read-only; reopening keeps
// the baseline, and neither touches the locks of the Bible, the freeze of a chapter, the Scripts, the drafts or the prose. The card «Approve the Synopsis
// entries» approves every ready entry, in the Synopsis and on the hub of Scripting, which cannot generate Scripts before an entry is approved and says so.
// No AI call is made.

test.use({ serviceWorkers: "block" });
test.setTimeout(120_000);

const BOOK = { id: "book-consolidation-b03", repo: "e2e-local-consolidation-b03", name: "The Glass Harbor" };
const UIDS = ["ch-cons00000001", "ch-cons00000002", "ch-cons00000003"];
const DECISIONS = "---\ntype: bible\nid: bible:decisions\ndecisions:\n  - id: d-001\n    date: 2026-11-30\n    decision: Elio never dies.\n    reason: The author wants it.\n    by: author\n    status: locked\n    chapters: [2]\n    avoid: [Elio dies]\n---\n";

async function book(): Promise<SeedBook> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const files: Record<string, string> = { ...seedBookFiles({ title: BOOK.name }), "bible/decisions.md": DECISIONS };
  ["The Gate", "The Storm", "The Light"].forEach((title, index) => {
    files[engine.outlineChapterPath(index + 1)] = engine.serializeOutlineChapter({ number: index + 1, title, body: `What happens in ${title.toLowerCase()}.`, origin: "author", frontmatter: { uid: UIDS[index] } });
  });
  files["chapters/002-storm/chapter.md"] = `---\ntype: chapter\nid: chapter:002-storm\nnumber: 2\ntitle: The Storm\nuid: ${UIDS[1]}\n---\n\n# The Storm\n`;
  files["chapters/002-storm/001-wall.md"] = "---\ntype: paragraph\nid: paragraph:002-storm:001-wall\nchapter: chapter:002-storm\nnumber: 1\ntitle: The Wall\n---\n\nThe wall breaks.\n";
  files["scripts/002-storm/001-wall.md"] = "---\ntype: script\nid: script:002-storm:001-wall\n---\n\n{section title=\"The wall\"\n  [action] The wall breaks.\n}\n";
  files["drafts/002-storm/001-wall.md"] = "---\ntype: paragraph-draft\nid: draft:paragraph:002-storm:001-wall\n---\n\nThe author's draft of the wall.\n";
  const store = new MemoryBookStore(files);
  await store.commit(engine.freezeChapterChanges(await engine.loadBookSnapshot(store), "002-storm", "author", "2026-12-01T10:00:00.000Z"), "freeze chapter 2");
  return { ...BOOK, files: store.toObject() };
}

function watchGitHub(page: Page): string[] {
  const requests: string[] = [];
  page.on("request", (request) => { if (/^https:\/\/(?:api\.)?github\.com\//.test(request.url())) requests.push(`${request.method()} ${request.url()}`); });
  void page.route(/^https:\/\/(?:api\.)?github\.com\//, (route) => route.abort("internetdisconnected"));
  return requests;
}

async function texts(page: Page, prefix: string): Promise<Record<string, string>> {
  return Object.fromEntries((await filesUnder(page, BOOK.repo, prefix)).map((file) => [file.path, file.text]));
}

async function ledger(page: Page) {
  const engine = await engineModule("index.js");
  const file = (await texts(page, "editorial/consolidation/design.yml"))["editorial/consolidation/design.yml"];
  return engine.readConsolidationLedger(file, "design").value as { records: Array<{ ref: string; status: string; baseline?: { path: string }; history: Array<{ status: string }> }> };
}

let ai: StubProvider;
test.beforeAll(async () => { ai = await startProvider(); });
test.afterAll(async () => { await ai.close(); });

test("B03: chapters consolidated in one batch and one reopened: the baseline kept, the entries, the locks, the freeze, the Script, the draft and the prose untouched", async ({ page }) => {
  const github = watchGitHub(page);
  const seeded = await book();
  const { openAi } = await seed(page, settingsOf(ai.url, [seeded]), [seeded]);
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  await page.goto(`app/books/${BOOK.id}/planning`, { waitUntil: "domcontentloaded" });
  await expect(page.locator("[data-outline-entry='1']")).toBeVisible({ timeout: 30_000 });
  const before = { entries: await texts(page, "outline/chapters/"), bible: await texts(page, "bible/"), chapters: await texts(page, "chapters/"), scripts: await texts(page, "scripts/"), drafts: await texts(page, "drafts/") };

  // Chapters 1 and 2 selected and approved in one batch, confirmed first: what happened to each is said.
  await page.getByRole("checkbox", { name: "Select chapter 1", exact: true }).check();
  await page.getByRole("checkbox", { name: "Select chapter 2", exact: true }).check();
  const bar = page.getByRole("group", { name: "Selected entries", exact: true });
  await expect(bar).toContainText("2 entries selected");
  await bar.getByRole("button", { name: "Approve the selected entries", exact: true }).click();
  const confirm = page.getByRole("dialog", { name: "Approve 2 Synopsis entries?" });
  await expect(confirm.locator("[data-batch-entry]")).toHaveText(["Chapter 1 — The Gate", "Chapter 2 — The Storm"]);
  await confirm.getByRole("button", { name: "Approve 2 entries", exact: true }).click();
  const results = page.locator("section[aria-labelledby='outline-chapters-title'] > [data-consolidation-results]");
  await expect(results).toContainText("approved: consolidated now", { timeout: 30_000 });
  await expect(results, "the focus goes to what happened to each entry").toBeFocused();
  await expect(stateChip(page, 1, "approved")).toBeVisible();
  const approvedRow = await openEntry(page, 1);
  await expect(approvedRow).toContainText("Consolidated: the Script and the prose build on this entry.");
  await expect(approvedRow.getByLabel("Hypothetical title of chapter 1", { exact: true }), "a consolidated entry is read-only").not.toBeEditable();
  let records = (await ledger(page)).records;
  expect(records.map((record) => [record.ref, record.status])).toEqual([[`chapter:${UIDS[0]}`, "consolidated"], [`chapter:${UIDS[1]}`, "consolidated"]]);
  const baseline = records[1].baseline?.path;
  expect(baseline, "a baseline of each consolidated entry").toBeTruthy();
  const baselineText = (await texts(page, baseline!))[baseline!];
  expect(baselineText).toContain("What happens in the storm.");

  // Chapter 2 reopened alone, confirmed first: its baseline is kept, its record says it, and nothing else changes.
  await page.getByRole("checkbox", { name: "Select chapter 2", exact: true }).check();
  await bar.getByRole("button", { name: "Reopen the selected entries", exact: true }).click();
  await page.getByRole("dialog", { name: "Reopen 1 Synopsis entry?" }).getByRole("button", { name: "Reopen 1 entry", exact: true }).click();
  await expect(stateChip(page, 2, "reopened")).toBeVisible({ timeout: 30_000 });
  records = (await ledger(page)).records;
  expect(records.map((record) => [record.ref, record.status])).toEqual([[`chapter:${UIDS[0]}`, "consolidated"], [`chapter:${UIDS[1]}`, "reopened"]]);
  expect(records[1].baseline?.path, "the baseline stays the last consolidated version").toBe(baseline);
  expect((await texts(page, baseline!))[baseline!]).toBe(baselineText);
  expect(records[1].history.map((event) => event.status)).toEqual(["consolidated", "reopened"]);

  // The card approves what is ready now: chapter 2, reopened, and chapter 3, never approved.
  const overview = page.locator("[data-outline-overview]");
  await expect(overview.locator("[data-outline-approved]")).toHaveText("1 of 3 approved");
  await overview.locator("[data-outline-next='approve']").getByRole("button", { name: "Approve the 2 ready entries", exact: true }).click();
  const ready = page.getByRole("dialog", { name: "Approve 2 Synopsis entries?" });
  await expect(ready.locator("[data-batch-entry]")).toHaveText(["Chapter 2 — The Storm · again: changed or reopened since it was approved", "Chapter 3 — The Light"]);
  await ready.getByRole("button", { name: "Approve 2 entries", exact: true }).click();
  await expect(page.locator("[data-consolidation-results]")).toBeFocused({ timeout: 30_000 });
  await expect(overview.locator("[data-outline-approved]")).toHaveText("3 of 3 approved");
  await expect(overview.locator("[data-outline-next='approve']"), "nothing is left to approve").toHaveCount(0);
  await expect(overview.locator("[data-outline-approve-ready]")).toHaveCount(0);
  records = (await ledger(page)).records;
  expect(records.map((record) => [record.ref, record.status])).toEqual(UIDS.map((uid) => [`chapter:${uid}`, "consolidated"]));

  // The entries, the locks of the Bible, the freeze of chapter 2 (in its chapter.md), its Script, its draft and its prose: as they were.
  expect(records[1].baseline?.path, "approving again keeps one baseline per entry").toBe(baseline);
  expect(await texts(page, "outline/chapters/")).toEqual(before.entries);
  expect(await texts(page, "bible/")).toEqual(before.bible);
  expect(await texts(page, "chapters/")).toEqual(before.chapters);
  expect(await texts(page, "scripts/")).toEqual(before.scripts);
  expect(await texts(page, "drafts/")).toEqual(before.drafts);
  expect(ai.asked, "no AI call").toEqual([]);
  expect(github, "no request went to GitHub").toEqual([]);
  expect(openAi).toEqual([]);
});

test("the hub of Scripting says why it cannot generate Scripts yet, approves the ready entries in its card (and leads to them in the Synopsis), and then can, on a phone too", async ({ page }) => {
  const github = watchGitHub(page);
  const seeded = await book();
  const { openAi } = await seed(page, settingsOf(ai.url, [seeded]), [seeded]);
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  await page.setViewportSize({ width: 390, height: 844 });

  await page.goto(`app/books/${BOOK.id}/scripting`, { waitUntil: "domcontentloaded" });
  const generate = page.locator("[data-scripting-generate-consolidated]");
  await expect(generate).toBeDisabled({ timeout: 30_000 });
  await expect(page.locator("[data-scripting-generate-hint]")).toHaveText("No Synopsis entry is consolidated yet: approve at least one (above, or in Design › Synopsis), then generate its Scripts.");
  const card = page.locator("[data-design-approval='scripting']");
  await expect(card).toContainText("Approving an entry consolidates it: it becomes the base of its chapter's Scripts and prose");
  await expect(card.locator("[data-design-approval-count]")).toHaveText("Consolidated in Design: 0 of 3");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "the hub does not scroll sideways on a phone").toBe(true);

  // The way to the entries to approve: the Synopsis, filtered on them.
  await card.getByRole("link", { name: "Open the entries to approve in the Synopsis", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/app/books/${BOOK.id}/planning\\?state=toApprove$`));
  await expect(page.locator("[data-outline-facet='toApprove']")).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
  await expect(page.locator("[data-outline-entry]")).toHaveCount(3);
  await page.goBack({ waitUntil: "domcontentloaded" });

  await card.getByRole("button", { name: "Approve the 3 ready entries", exact: true }).click();
  const confirm = page.getByRole("dialog", { name: "Approve 3 Synopsis entries?" });
  await expect(confirm.locator("[data-batch-entry]")).toHaveText(["Chapter 1 — The Gate", "Chapter 2 — The Storm", "Chapter 3 — The Light"]);
  expect((await ledger(page)).records, "nothing is written before the author confirms").toEqual([]);
  await confirm.getByRole("button", { name: "Approve 3 entries", exact: true }).click();
  await expect(card.locator("[data-consolidation-results] li")).toHaveCount(3, { timeout: 30_000 });
  await expect(card.locator("[data-consolidation-results]")).toBeFocused();
  await expect(generate).toBeEnabled({ timeout: 30_000 });
  await expect(page.locator("[data-scripting-generate-hint]")).toHaveText("For 3 chapters of 3, those whose Synopsis entry is consolidated: one proposal each, for their scenes without a Script. No prose is written.");
  for (const number of [1, 2, 3]) await expect(page.locator(`[data-chapter='${number}'] [data-unit-level='design'][data-unit-phase='consolidated']`)).toBeVisible();
  expect((await ledger(page)).records.map((record) => [record.ref, record.status])).toEqual(UIDS.map((uid) => [`chapter:${uid}`, "consolidated"]));
  expect(ai.asked, "no AI call").toEqual([]);
  expect(github, "no request went to GitHub").toEqual([]);
  expect(openAi).toEqual([]);
});
