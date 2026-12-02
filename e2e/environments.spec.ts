import { expect, test, type Page } from "@playwright/test";
import { engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, type SeedBook, type StubProvider } from "./helpers/autopilot";

// B01 (mandate 2 §2): the three environments of a book — Design (the Synopsis), Scripting (the Scripts of every chapter) and Writing (the drafts and the
// prose) — are reached from the book's navigation and show the book's real data, on a book kept on this device with GitHub out of reach, and with no
// autopilot: the state of each chapter in each environment is read from its files and from the ledgers of consolidation; the switcher keeps the chapter
// from one environment to the next; the author's persistent instructions are shown where the prose is written by hand. No AI call is made.

test.use({ serviceWorkers: "block" });
test.setTimeout(120_000);

const BOOK = { id: "book-environments-b01", repo: "e2e-local-environments-b01", name: "The Glass Harbor" };
const UID1 = "ch-gate00000001";
const UID2 = "ch-pier00000002";
const CHAPTERS = [
  { slug: "001-gate", number: 1, title: "The Gate", uid: UID1, scene: "001-arrival", text: "Mira walks to the gate." },
  { slug: "002-pier", number: 2, title: "The Pier", uid: UID2, scene: "001-boats", text: "Mira counts the boats." },
];

async function book(): Promise<SeedBook> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const files: Record<string, string> = { ...seedBookFiles({ title: BOOK.name }) };
  for (const chapter of CHAPTERS) {
    files[engine.outlineChapterPath(chapter.number)] = engine.serializeOutlineChapter({ number: chapter.number, title: chapter.title, body: `Chapter ${chapter.number}: ${chapter.text}`, origin: "author", frontmatter: { uid: chapter.uid } });
    files[`chapters/${chapter.slug}/chapter.md`] = `---\ntype: chapter\nid: chapter:${chapter.slug}\nnumber: ${chapter.number}\ntitle: ${chapter.title}\nuid: ${chapter.uid}\n---\n\n# ${chapter.title}\n`;
    files[`chapters/${chapter.slug}/${chapter.scene}.md`] = `---\ntype: paragraph\nid: paragraph:${chapter.slug}:${chapter.scene}\nchapter: chapter:${chapter.slug}\nnumber: 1\ntitle: Scene\n---\n\n${chapter.text}\n`;
  }
  // Chapter 3 is planned in the Synopsis, not written; chapter 1 has the Script of its scene; the book has one instruction of the author.
  files[engine.outlineChapterPath(3)] = engine.serializeOutlineChapter({ number: 3, title: "The Light", body: "The lighthouse goes dark.", origin: "author" });
  files[`scripts/${CHAPTERS[0].slug}/${CHAPTERS[0].scene}.md`] = `---\ntype: script\nid: script:${CHAPTERS[0].slug}:${CHAPTERS[0].scene}\n---\n\n{section title="The gate"\n  [action] Mira walks to the gate.\n}\n`;
  files["editorial/instructions.md"] = ["---", "type: instructions", "instructions:", "  - id: in-001", "    scope: book", "    text: No flashbacks in this book.", "    status: active", "    by: author", "    created: 2026-12-01T10:00:00.000Z", "    updated: 2026-12-01T10:00:00.000Z", "    rev: 1", "---", ""].join("\n");
  const store = new MemoryBookStore(files);
  // The author consolidated the entry of chapter 1 by hand: the environments read it from the ledger.
  const outline = await engine.loadOutline(store, await engine.loadBookSnapshot(store));
  await engine.consolidateUnits(store, { level: "design", units: engine.designUnits(outline).filter((unit: { chapter?: number }) => unit.chapter === 1), now: new Date("2026-12-02T10:00:00.000Z") });
  return { ...BOOK, files: store.toObject() };
}

function watchGitHub(page: Page): string[] {
  const requests: string[] = [];
  page.on("request", (request) => { if (/^https:\/\/(?:api\.)?github\.com\//.test(request.url())) requests.push(`${request.method()} ${request.url()}`); });
  void page.route(/^https:\/\/(?:api\.)?github\.com\//, (route) => route.abort("internetdisconnected"));
  return requests;
}

let ai: StubProvider;
test.beforeAll(async () => { ai = await startProvider(); });
test.afterAll(async () => { await ai.close(); });

test("B01: Design, Scripting and Writing are reached from the book and show its real data, with no autopilot and no AI call", async ({ page }) => {
  const github = watchGitHub(page);
  const seeded = await book();
  const { openAi } = await seed(page, settingsOf(ai.url, [seeded]), [seeded]);
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);

  // Design: the Synopsis, every entry with its state read from the ledger.
  await page.goto(`app/books/${BOOK.id}/planning`, { waitUntil: "domcontentloaded" });
  const first = page.locator("[data-outline-entry='1']");
  await expect(first).toBeVisible({ timeout: 30_000 });
  await expect(first.locator("[data-unit-phase='consolidated'][data-unit-level='design']")).toBeVisible();
  await expect(page.locator("[data-outline-entry='2'] [data-unit-phase='working']")).toBeVisible();
  await expect(page.locator("[data-outline-entry='3']")).toBeVisible();

  // The switcher of the environments, kept with the page: Scripting lists every chapter with its Scripts.
  const switcher = page.getByRole("navigation", { name: "Environments" });
  await expect(switcher).toBeVisible({ timeout: 30_000 });
  await switcher.locator("[data-environment-link='scripting']").click();
  await expect(page).toHaveURL(new RegExp(`/app/books/${BOOK.id}/scripting`));
  const scripting = page.locator("[data-environment-hub='scripting']");
  await expect(scripting).toBeVisible({ timeout: 30_000 });
  await expect(scripting.locator("[data-chapter='1']")).toContainText("1 of 1 scene scripted");
  await expect(scripting.locator("[data-chapter='2']")).toContainText("No Script yet");
  await expect(scripting.locator("[data-chapter='3']")).toContainText("Planned in the Synopsis, not written yet");

  // Writing: the prose of every chapter, each opened from its row.
  await page.getByRole("navigation", { name: "Environments" }).locator("[data-environment-link='writing']").click();
  await expect(page).toHaveURL(new RegExp(`/app/books/${BOOK.id}/writing`));
  await expect(page.locator("[data-writing-hub]")).toBeVisible({ timeout: 30_000 });
  for (const chapter of CHAPTERS) await expect(page.locator(`[data-writing-open='${chapter.slug}']`)).toBeVisible();

  // The chapter page, where the prose is written by hand, shows the author's persistent instructions that hold for it (B32).
  await page.goto(`app/books/${BOOK.id}/chapters/${CHAPTERS[0].slug}`, { waitUntil: "domcontentloaded" });
  const instructions = page.locator(`[data-unit-instructions='chapter:${UID1}']`);
  await expect(instructions).toBeVisible({ timeout: 30_000 });
  await instructions.locator("summary").click();
  await expect(instructions).toContainText("No flashbacks in this book.");

  // Nothing of the autopilot, and no AI call: the environments are views over the book's files.
  expect(await filesUnder(page, BOOK.repo, "autopilot/")).toEqual([]);
  expect(ai.asked, "no AI call").toEqual([]);
  expect(github, "no request went to GitHub").toEqual([]);
  expect(openAi).toEqual([]);
});
