import { expect, test } from "@playwright/test";
import { engineModule, openApp, seed, settingsOf, startProvider, waitForAiSettings, type SeedBook, type StubProvider } from "./helpers/autopilot";
import { openEntry, stateChip } from "./helpers/synopsis";

// The drafts of a chapter (to decide / decided) and its entry in Design (approved / not approved) are two things, said apart, and the Synopsis and the Studio agree about them: a chapter whose
// draft was decided and whose entry is not approved offers «Approve» in the Synopsis (enabled), approving it makes the Studio say «Entry approved» and the hub of Scripting count it; a chapter
// whose draft really waits says so in both, and its link opens the Studio on that chapter. A draft the entry changed under (stale) waits for nobody. No AI call is made.

test.use({ serviceWorkers: "block" });
test.setTimeout(120_000);

const BOOK = { id: "book-drafts-approval", repo: "e2e-local-drafts-approval", name: "The Glass Harbor" };
const AT = "2026-12-01T09:00:00.000Z";

async function book(): Promise<SeedBook> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const files: Record<string, string> = { ...seedBookFiles({ title: BOOK.name }) };
  ["The Gate", "The Storm", "The Light"].forEach((title, index) => {
    files[engine.outlineChapterPath(index + 1)] = engine.serializeOutlineChapter({ number: index + 1, title, body: `What happens in ${title.toLowerCase()}.`, origin: "author", frontmatter: { uid: `ch-approval0000${index + 1}` } });
  });
  const store = new MemoryBookStore(files);
  const draft = async (id: string, number: number, status?: string) => {
    const path = engine.outlineChapterPath(number);
    const file = await store.read(path);
    const { entry } = await engine.readOutlineChapter(path, number, file.content, file.hash);
    const change = engine.writeSynopsisCandidate({ id, target: { kind: "entry", number }, op: "update", active: { hash: entry.hash, contentDigest: entry.contentDigest }, origin: "editorial", run: "run-e2eapproval1", round: 1, now: new Date(AT), title: `${entry.title}, again`, body: `The draft ${id}.`, note: "Sharper." });
    await store.commit([status ? { ...change, content: change.content.replace(/^status: .*$/m, `status: ${status}`) } : change], `draft ${id}`);
  };
  await draft("cand-e2eapproval01", 1, "kept_current");
  await draft("cand-e2eapproval02", 2);
  await draft("cand-e2eapproval03", 3);
  // The entry of chapter 3 changed after its draft was made: the draft can never be used, and waits for nobody.
  await store.commit([{ path: engine.outlineChapterPath(3), content: engine.serializeOutlineChapter({ number: 3, title: "The Light", body: "The author rewrote the light.", origin: "author", frontmatter: { uid: "ch-approval00003" } }), expectedHash: (await store.read(engine.outlineChapterPath(3))).hash }], "the author rewrote chapter 3");
  return { ...BOOK, files: store.toObject() };
}

let ai: StubProvider;
test.beforeAll(async () => { ai = await startProvider(); });
test.afterAll(async () => { await ai.close(); });

test("a decided draft with an entry not approved offers Approve; a draft that really waits says so and opens the Studio on its chapter; Studio and Scripting follow the approval", async ({ page }) => {
  const seeded = await book();
  await seed(page, settingsOf(ai.url, [seeded]), [seeded]);
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  await page.goto(`app/books/${BOOK.id}/planning`, { waitUntil: "domcontentloaded" });
  const entry = (number: number) => page.locator(`[data-outline-entry='${number}']`);
  await expect(entry(1)).toBeVisible({ timeout: 30_000 });

  const approve = (number: number) => entry(number).locator("[data-outline-action='approve']");
  await expect(approve(1)).toBeEnabled({ timeout: 30_000 });
  await expect(approve(3), "a draft the entry changed under waits for nobody").toBeEnabled();
  await expect(entry(1).locator("[data-outline-approve-blocked]")).toHaveCount(0);
  await expect(approve(2), "a draft that waits: the row offers to decide it, not an approval that waits").toHaveCount(0);
  await expect(entry(2).locator("a[data-outline-action='decide']")).toHaveAttribute("href", /planning\/studio\?studioChapter=2#synopsis-drafts$/);
  await openEntry(page, 2);
  const reason = entry(2).locator("[data-outline-approve-blocked='drafts']");
  await expect(reason).toContainText("1 draft of this chapter waits for your choice");
  await expect(reason.getByRole("link", { name: "Decide chapter 2 in the Studio" })).toHaveAttribute("href", /planning\/studio\?studioChapter=2#synopsis-drafts$/);

  // The link opens the Studio on that chapter alone.
  await reason.getByRole("link", { name: "Decide chapter 2 in the Studio" }).click();
  await expect(page.locator("[data-studio-chapter-position]").first()).toContainText("Chapter 2", { timeout: 30_000 });
  await expect(page.locator("[data-drafts-group='2']")).toBeVisible();
  await expect(page.locator("[data-drafts-group='1']")).toHaveCount(0);

  // The whole book: chapter 1 has its drafts decided and its entry not approved; approving it from the header says «Entry approved».
  await page.locator("[data-studio-chapters-all]").first().click();
  await page.locator("[data-drafts-view='book']").click();
  const group = (number: number) => page.locator(`[data-drafts-group='${number}']`);
  await expect(group(1).locator("[data-group-state='decided']")).toHaveText("Drafts decided");
  await expect(group(1).locator("[data-group-entry]")).toHaveText("Entry not approved yet");
  await expect(group(3).locator("[data-group-state='decided']")).toHaveText("Drafts decided");
  await expect(group(2).locator("[data-group-approve-entry]")).toHaveCount(0);
  await group(1).locator("[data-group-approve-entry]").click();
  await page.getByRole("dialog").getByRole("button", { name: "Approve 1 entry", exact: true }).click();
  await expect(group(1).locator("[data-group-entry]")).toHaveText("Entry approved", { timeout: 30_000 });

  // The hub of Scripting counts it, and the Synopsis agrees.
  await page.goto(`app/books/${BOOK.id}/scripting`, { waitUntil: "domcontentloaded" });
  await expect(page.locator("[data-design-approval='scripting'] [data-design-approval-count]")).toHaveAttribute("data-design-approval-count", "1/3", { timeout: 30_000 });
  const held = page.locator("[data-design-approval='scripting'] [data-design-approval-reason='drafts']");
  await expect(held.locator("a[data-design-approval-first]")).toHaveAttribute("href", /studioChapter=2#synopsis-drafts$/);
  await page.goto(`app/books/${BOOK.id}/planning`, { waitUntil: "domcontentloaded" });
  await expect(stateChip(page, 1, "approved")).toBeVisible({ timeout: 30_000 });
  await expect(stateChip(page, 2, "decide")).toBeVisible();
  await expect(approve(2)).toHaveCount(0);
});
