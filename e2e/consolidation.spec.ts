import { expect, test, type Page } from "@playwright/test";
import { engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, type SeedBook, type StubProvider } from "./helpers/autopilot";

// B03 (mandate 2 §5.2; D15): the author consolidates chapters of the Synopsis in one batch and then reopens one of them, by hand, on a book kept on this
// device: consolidating writes the ledger of Design and the baselines (never an entry), a consolidated entry is read-only; reopening keeps the baseline,
// and neither touches the locks of the Bible, the freeze of a chapter, the Scripts, the drafts or the prose. No AI call is made.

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

  // Chapters 1 and 2 selected and consolidated in one batch: what happened to each is said.
  await page.getByRole("checkbox", { name: "Select chapter 1", exact: true }).check();
  await page.getByRole("checkbox", { name: "Select chapter 2", exact: true }).check();
  const bar = page.getByRole("group", { name: "Consolidation of the selected chapters", exact: true });
  await expect(bar).toContainText("2 chapters selected");
  await bar.getByRole("button", { name: "Consolidate selected", exact: true }).click();
  const results = page.locator("[data-consolidation-results]");
  await expect(results).toContainText("consolidated", { timeout: 30_000 });
  await expect(page.locator("[data-outline-entry='1'] [data-unit-phase='consolidated']")).toBeVisible();
  await expect(page.locator("[data-outline-entry='1']")).toContainText("Consolidated: the Script and the prose build on this design.");
  await expect(page.locator("[data-outline-entry='1']").getByLabel("Hypothetical title of chapter 1", { exact: true }), "a consolidated entry is read-only").not.toBeEditable();
  let records = (await ledger(page)).records;
  expect(records.map((record) => [record.ref, record.status])).toEqual([[`chapter:${UIDS[0]}`, "consolidated"], [`chapter:${UIDS[1]}`, "consolidated"]]);
  const baseline = records[1].baseline?.path;
  expect(baseline, "a baseline of each consolidated entry").toBeTruthy();
  const baselineText = (await texts(page, baseline!))[baseline!];
  expect(baselineText).toContain("What happens in the storm.");

  // Chapter 2 reopened alone: its baseline is kept, its record says it, and nothing else changes.
  await page.getByRole("button", { name: "Clear the selection", exact: true }).click();
  await page.getByRole("checkbox", { name: "Select chapter 2", exact: true }).check();
  await bar.getByRole("button", { name: "Reopen selected", exact: true }).click();
  await expect(page.locator("[data-outline-entry='2'] [data-unit-phase='reopened']")).toBeVisible({ timeout: 30_000 });
  records = (await ledger(page)).records;
  expect(records.map((record) => [record.ref, record.status])).toEqual([[`chapter:${UIDS[0]}`, "consolidated"], [`chapter:${UIDS[1]}`, "reopened"]]);
  expect(records[1].baseline?.path, "the baseline stays the last consolidated version").toBe(baseline);
  expect((await texts(page, baseline!))[baseline!]).toBe(baselineText);
  expect(records[1].history.map((event) => event.status)).toEqual(["consolidated", "reopened"]);

  // The entries, the locks of the Bible, the freeze of chapter 2 (in its chapter.md), its Script, its draft and its prose: as they were.
  expect(await texts(page, "outline/chapters/")).toEqual(before.entries);
  expect(await texts(page, "bible/")).toEqual(before.bible);
  expect(await texts(page, "chapters/")).toEqual(before.chapters);
  expect(await texts(page, "scripts/")).toEqual(before.scripts);
  expect(await texts(page, "drafts/")).toEqual(before.drafts);
  expect(ai.asked, "no AI call").toEqual([]);
  expect(github, "no request went to GitHub").toEqual([]);
  expect(openAi).toEqual([]);
});
