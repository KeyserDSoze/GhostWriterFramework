import { expect, test, type Page } from "@playwright/test";
import { engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, type SeedBook, type StubProvider } from "./helpers/autopilot";

// B21, B22, B25, B26 (wave 2) — the Writing area, by hand and with the Ghostwriter alone, on a book kept on this device with GitHub out of reach and a stub
// provider. A legacy book (no Script anywhere) whose chapter 1 is written and whose first scene has a draft the author wrote by hand: from the Writing hub
// to the chapter, the scene's working draft, consolidated text and proposals side by side; «Generate the consolidated from the draft» asks the Ghostwriter
// alone (no Director, no reader, the autopilot never started) for a PROPOSAL that joins the other two without replacing either; «Keep the current text»
// calls no AI and writes no text; «Use the proposal» for the scene writes the final in one change — every key kept, the summary of the adopted text, the old
// text archived — and the author's draft stays as she wrote it.

test.use({ serviceWorkers: "block" });
test.setTimeout(180_000);

const BOOK = { id: "book-writing-area", repo: "e2e-local-writing-area", name: "The Glass Harbor" };
const CHAPTER = "001-the-gate";
const SCENE = "001-the-arrival";
const FINAL = "Mira walked to the gate and waited for the tide to turn.";
const DRAFT = "mira runs, the tide behind her, hammers on the gate, nobody comes, the lamp goes out";
const PROSE = "The tide was at her heels when Mira reached the gate. She hammered on the iron until her hands hurt, and nobody came; then the lamp above her went out.";
const SUMMARY = "Mira reaches the gate before the tide, and nobody opens.";
const CHAPTER_FILE = `---\ntype: chapter\nid: chapter:${CHAPTER}\nnumber: 1\ntitle: The Gate\nuid: ch-gate00000001\n---\n\n# The Gate\n`;
const SCENE_FILE = `---\ntype: paragraph\nid: paragraph:${CHAPTER}:${SCENE}\nchapter: chapter:${CHAPTER}\nnumber: 1\ntitle: The Arrival\nuid: sc-arrival00001\nmood: grey\n---\n\n${FINAL}\n`;
const DRAFT_FILE = `---\ntype: paragraph-draft\nid: draft:paragraph:${CHAPTER}:${SCENE}\nparagraph: paragraph:${CHAPTER}:${SCENE}\nchapter: chapter:${CHAPTER}\nnumber: 1\ntitle: The Arrival\ncanon: draft\n---\n\n${DRAFT}\n`;

async function writingBook(): Promise<SeedBook> {
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore(seedBookFiles({ chapters: 1, title: BOOK.name }));
  return { ...BOOK, files: { ...store.toObject(), [`chapters/${CHAPTER}/chapter.md`]: CHAPTER_FILE, [`chapters/${CHAPTER}/${SCENE}.md`]: SCENE_FILE, [`drafts/${CHAPTER}/${SCENE}.md`]: DRAFT_FILE } };
}

async function textsUnder(page: Page, prefix: string): Promise<Record<string, string>> {
  return Object.fromEntries((await filesUnder(page, BOOK.repo, prefix)).map((file) => [file.path, file.text]));
}

let ai: StubProvider;
test.beforeAll(async () => {
  ai = await startProvider({ answers: { ghostwriter_scene: () => ({ prose: PROSE, summary: SUMMARY }) } });
});
test.afterAll(async () => { await ai.close(); });

test("the Writing area: a hand-written draft, a proposal of the Ghostwriter alone beside it and the final, kept without AI, then used safely", async ({ page }) => {
  const github: string[] = [];
  page.on("request", (request) => { if (/^https:\/\/(?:api\.)?github\.com\//.test(request.url())) github.push(`${request.method()} ${request.url()}`); });
  await page.route(/^https:\/\/(?:api\.)?github\.com\//, (route) => route.abort("internetdisconnected"));
  const book = await writingBook();
  const { openAi } = await seed(page, settingsOf(ai.url, [book]), [book]);
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);

  // 1. The hub of Writing: the chapter with what it has, and the way into it.
  await page.goto(`app/books/${BOOK.id}/writing`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { level: 1, name: "Writing" })).toBeVisible({ timeout: 30_000 });
  const row = page.locator("#writing-chapter-1");
  await expect(row).toContainText("1 with a draft", { timeout: 30_000 });
  await expect(row).toContainText("1 with consolidated text");
  await row.getByRole("link", { name: "Work on chapter 1 in Writing" }).click();
  await expect(page).toHaveURL(new RegExp(`/app/books/${BOOK.id}/writing/${CHAPTER}$`), { timeout: 30_000 });

  // 2. The chapter: the scene's working draft, its consolidated text and no proposal yet, side by side.
  const card = page.locator(`[data-writing-scene='${SCENE}']`);
  await expect(card.locator("[data-writing-object='draft']")).toContainText(DRAFT, { timeout: 30_000 });
  await expect(card.locator("[data-writing-object='final']")).toContainText(FINAL);
  await expect(card.locator("[data-writing-object='proposals']")).toContainText("No proposal waiting.");

  // 3. «Generate the consolidated from the draft»: the Ghostwriter alone, with the author's prompt; a proposal, nothing written over.
  await card.locator("[data-writing-scene-action='from-draft']").click();
  const dialog = page.locator("[data-ghostwriter-dialog]");
  await expect(dialog).toHaveAttribute("data-ghostwriter-dialog", "form", { timeout: 30_000 });
  await dialog.locator("[data-ghostwriter-prompt]").fill("Keep it tense, end on the lamp.");
  await dialog.locator("[data-ghostwriter-generate]").click();
  await expect(dialog.locator("[data-ghostwriter-outcome='proposed']")).toBeVisible({ timeout: 60_000 });
  expect(ai.asked, "the Ghostwriter alone: no Director, no reader").toEqual(["ghostwriter_scene"]);
  const proposalRow = dialog.locator(`[data-prose-scene='${SCENE}']`);
  await expect(proposalRow.locator("[data-version='final'] [data-version-text]")).toContainText(FINAL);
  await expect(proposalRow.locator("[data-version='draft'] [data-version-text]")).toContainText(PROSE);
  expect(await textsUnder(page, `chapters/${CHAPTER}/`), "the consolidated text does not change").toEqual({ [`chapters/${CHAPTER}/chapter.md`]: CHAPTER_FILE, [`chapters/${CHAPTER}/${SCENE}.md`]: SCENE_FILE });
  expect(await textsUnder(page, `drafts/${CHAPTER}/`), "the working draft is the author's").toEqual({ [`drafts/${CHAPTER}/${SCENE}.md`]: DRAFT_FILE });
  const manifest = Object.entries(await textsUnder(page, "editorial/candidates/prose/")).find(([path]) => path.endsWith("/candidate.md"))?.[1] ?? "";
  expect(manifest).toMatch(/^origin: ghostwriter$/m);
  expect(manifest).toContain("prompt: Keep it tense, end on the lamp.");
  expect(Object.keys(await textsUnder(page, "autopilot/")), "the autopilot never started").not.toContain("autopilot/state.json");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden({ timeout: 30_000 });

  // B22: the three objects coexist on the chapter's page.
  await expect(card.locator("[data-writing-proposal-state='pending']")).toBeVisible({ timeout: 30_000 });
  await expect(card.locator("[data-writing-object='draft']")).toContainText(DRAFT);
  await expect(card.locator("[data-writing-object='final']")).toContainText(FINAL);

  // 4. «Keep the current text»: no AI, no text written.
  await card.locator(`[data-writing-compare='${SCENE}']`).click();
  const panel = card.locator("[data-prose-drafts]");
  await expect(panel.locator("[data-prose-badge]")).toHaveAttribute("data-prose-badge", "pending", { timeout: 30_000 });
  const askedBefore = ai.asked.length;
  await panel.locator("[data-prose-action='keep']").click();
  await expect(panel.locator("[data-prose-outcome='kept']")).toBeVisible({ timeout: 30_000 });
  expect(ai.asked.length, "keeping the current text asks no AI").toBe(askedBefore);
  expect((await textsUnder(page, `chapters/${CHAPTER}/${SCENE}.md`))[`chapters/${CHAPTER}/${SCENE}.md`]).toBe(SCENE_FILE);

  // 5. The author changes her mind: «Use the proposal for this scene» — one change, every key kept, the old text archived, the draft untouched.
  await panel.locator("[data-prose-scene-action='use']").click();
  await expect(panel.locator("[data-prose-outcome='sceneUsed']")).toBeVisible({ timeout: 30_000 });
  expect(ai.asked.length, "using a proposal asks no AI").toBe(askedBefore);
  const final = (await textsUnder(page, `chapters/${CHAPTER}/${SCENE}.md`))[`chapters/${CHAPTER}/${SCENE}.md`];
  expect(final).toContain(PROSE);
  expect(final).toMatch(/^uid: sc-arrival00001$/m);
  expect(final).toMatch(/^mood: grey$/m);
  expect(final).toMatch(new RegExp(`^summary: ${SUMMARY.replace(/[.,]/g, "\\$&")}$`, "m"));
  expect(Object.values(await textsUnder(page, `history/prose/${CHAPTER}/${SCENE}/`)), "the previous text is archived as it was").toEqual([SCENE_FILE]);
  expect(await textsUnder(page, `drafts/${CHAPTER}/`), "the working draft is still the author's").toEqual({ [`drafts/${CHAPTER}/${SCENE}.md`]: DRAFT_FILE });
  const maintenance = (await textsUnder(page, "editorial/maintenance.yml"))["editorial/maintenance.yml"] ?? "";
  expect(maintenance, "what needs an AI to refresh is recorded, never pretended done").toContain("kind: chapter-resume");

  expect(github, "no request went to GitHub").toEqual([]);
  expect(openAi).toEqual([]);
});
