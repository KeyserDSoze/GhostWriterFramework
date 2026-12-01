import { expect, test, type Page } from "@playwright/test";
import { engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, waitForAutopilot, type SeedBook, type StubProvider } from "./helpers/autopilot";

// #131 on a book kept on this device, with GitHub out of reach: a design run of a book whose Synopsis already has the autopilot's entries keeps, when it begins, the
// Synopsis it began from; the Studio shows it next to the Synopsis the run left, chapter by chapter and field by field; the author keeps what she had for one chapter
// and the new one for another (the choices survive a reload), applies them, and then throws everything else away. Nothing is written without a confirmation.

test.use({ serviceWorkers: "block" });
test.setTimeout(240_000);

const BOOK = { id: "book-before-after", repo: "e2e-local-before-after", name: "The Glass Harbor" };
const IDEA = "A harbor town built on glass hides a lie that the tide will tell: a glassmaker's daughter must expose it before the sea wall gives way.";
const OLD = (number: number) => `The old plan of chapter ${number}: Mira walks the sea wall at night.`;

/** A book with its description and three entries the autopilot wrote and nobody touched since (the design run may rewrite them). */
async function bookWithEntries(): Promise<SeedBook> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0, title: BOOK.name }));
  await engine.writeOutlineBrief(store, { idea: IDEA, genre: "mystery", audience: "adults", wordsPerScene: 300 });
  const changes = [];
  for (const number of [1, 2, 3]) {
    const title = `Night ${number}`;
    const digest = await engine.outlineEntryDigest({ title, body: OLD(number) });
    changes.push({ path: engine.outlineChapterPath(number), content: engine.serializeOutlineChapter({ number, title, body: OLD(number), origin: "autopilot", digest }), expectedHash: null });
  }
  await store.commit(changes, "The autopilot's entries");
  return { ...BOOK, files: store.toObject() };
}

function chapterDesign(user: string) {
  const range = /numbered (\d+) to (\d+)/.exec(user) ?? /chapters (\d+)-(\d+)/.exec(user);
  const [from, to] = range ? [Number(range[1]), Number(range[2])] : [1, 3];
  return {
    chapters: Array.from({ length: to - from + 1 }, (_, index) => from + index).map((number) => ({
      number,
      title: `The Tide ${number}`,
      summary: `Mira follows the lie of the sea wall, step ${number}.`,
      design: { goal: `Goal of chapter ${number}.`, pov: ["Mira Vale"], events: [`Event ${number}`], ending: `Chapter ${number} ends on a door closing.`, cliffhanger: number === 1 },
    })),
  };
}

function watchGitHub(page: Page): string[] {
  const requests: string[] = [];
  page.on("request", (request) => { if (/^https:\/\/(?:api\.)?github\.com\//.test(request.url())) requests.push(`${request.method()} ${request.url()}`); });
  void page.route(/^https:\/\/(?:api\.)?github\.com\//, (route) => route.abort("internetdisconnected"));
  return requests;
}

let ai: StubProvider;
test.beforeAll(async () => {
  const { fakeRubric } = await engineModule("testing/index.js");
  ai = await startProvider({
    answers: {
      chapter_design: (user) => chapterDesign(user),
      design_review: () => ({ verdict: "approve", score: 8.5, summary: "The design holds.", strengths: ["Clear stakes"], changes: [], guidance: [], rubric: fakeRubric(8.5), critical: [], counterProposal: "Open on the flood itself." }),
    },
  });
});
test.afterAll(async () => { await ai.close(); });

const entryOf = async (page: Page, number: number) => (await filesUnder(page, BOOK.repo, `outline/chapters/00${number}.md`))[0]?.text ?? null;

test("a design run keeps the Synopsis it began from; the Studio compares it with the end of the run, and the author's choices are saved, applied, or everything is thrown away", async ({ page }) => {
  const github = watchGitHub(page);
  const book = await bookWithEntries();
  const { openAi } = await seed(page, settingsOf(ai.url, [book]), [book]);
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  const original = await Promise.all([1, 2, 3].map((number) => entryOf(page, number)));

  // The design run, from the Studio, rewrites the autopilot's entries.
  await page.goto(`app/books/${BOOK.id}/planning?tab=studio`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Design the book with the autopilot" }).click();
  const dialog = page.getByRole("dialog", { name: "Design the book" });
  await dialog.getByLabel("Chapters").fill("3");
  await dialog.getByRole("button", { name: "Design 3 chapters" }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await waitForAutopilot(page, BOOK.repo, ["paused"], 180_000);
  const [version] = (await filesUnder(page, BOOK.repo, "history/design/")).filter((file) => file.path.endsWith("-run.json"));
  expect(version, "the Synopsis the run began from is a version").toBeTruthy();
  expect(JSON.parse(version.text).files["outline/chapters/001.md"]).toBe(original[0]);
  expect(await entryOf(page, 1)).toContain("The Tide 1");

  // The Studio: the version kept when the run began, next to the Synopsis now.
  await page.reload({ waitUntil: "domcontentloaded" });
  const review = page.locator("[data-synopsis-review]");
  await expect(review.getByRole("heading", { name: "Before and after" })).toBeVisible({ timeout: 30_000 });
  await expect(review.getByLabel("Compare with")).toHaveValue(version.path);
  await expect(review.locator("[data-review-counts]")).toContainText("3 chapters changed");
  await expect(review.locator("[data-review-counts]")).toContainText("0 of 3 decided");
  const one = review.locator("[data-review-chapter='1']");
  await one.getByText(/^Show the \d+ differences$/).click();
  await expect(one.locator("[data-review-field='body'] [data-side='before']")).toContainText(OLD(1));
  await expect(one.locator("[data-review-field='body'] [data-side='now']")).toContainText("Mira follows the lie of the sea wall, step 1.");
  await expect(one.locator("[data-review-field='goal'] [data-side='before']")).toContainText("(nothing)");

  // The choices are saved at once, outside the Synopsis, and survive a reload.
  await one.getByLabel("Keep what I had").check();
  await expect(one).toHaveAttribute("data-review-state", "old");
  await review.locator("[data-review-chapter='2']").getByLabel("Keep the new one").check();
  await expect(review.locator("[data-review-chapter='2']")).toHaveAttribute("data-review-state", "new");
  expect((await filesUnder(page, BOOK.repo, "outline-review/")).map((file) => file.path).sort()).toEqual([
    version.path.replace("history/design/", "outline-review/").replace(/\.json$/, "/001.md"),
    version.path.replace("history/design/", "outline-review/").replace(/\.json$/, "/002.md"),
  ]);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(review.locator("[data-review-chapter='1']").getByLabel("Keep what I had")).toBeChecked({ timeout: 30_000 });
  await expect(review.locator("[data-review-counts]")).toContainText("2 of 3 decided");

  // Applied once confirmed: chapter 1 is what it was, chapter 2 keeps the design.
  await review.getByRole("button", { name: "Execute all the actions" }).click();
  await expect(review.locator("[data-review-confirm='execute']")).toContainText("Chapter 1 goes back to what you had");
  expect(await entryOf(page, 1), "nothing before the confirmation").toContain("The Tide 1");
  await review.locator("[data-review-confirm='execute']").getByRole("button", { name: "Execute", exact: true }).click();
  await expect(review.locator("[data-review-outcome='applied']")).toHaveText("Applied: chapter 1 is back to what you had.");
  expect(await entryOf(page, 1)).toBe(original[0]);
  expect(await entryOf(page, 2)).toContain("The Tide 2");
  await expect(review.locator("[data-review-restored]")).toHaveText("Back to what you had: chapter 1.");
  await expect(review.locator("[data-review-chapter='1']")).toHaveCount(0);

  // Thrown away once confirmed: everything the run changed goes back, after the files as they are are kept as a version.
  await review.getByRole("button", { name: "Throw it all away" }).click();
  const confirm = review.locator("[data-review-confirm='throwAll']");
  await expect(confirm.locator("[data-review-throw-list]")).toContainText("outline/chapters/002.md");
  await confirm.getByRole("button", { name: "Throw it all away" }).click();
  await expect(review.locator("[data-review-outcome='thrown']")).toContainText("Thrown away: the Synopsis is back to the version");
  expect(await Promise.all([1, 2, 3].map((number) => entryOf(page, number)))).toEqual(original);
  await expect(review.locator("[data-review-same]")).toBeVisible();
  const kept = (await filesUnder(page, BOOK.repo, "history/design/")).filter((file) => file.path.endsWith("-restore.json"));
  expect(kept.length, "every action kept the files as they were").toBe(2);

  expect(github, "no request went to GitHub").toEqual([]);
  expect(openAi).toEqual([]);
});
