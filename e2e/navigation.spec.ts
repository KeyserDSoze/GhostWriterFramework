import { expect, test, type Page } from "@playwright/test";
import { engineModule, openApp, seed, settingsOf, startProvider, waitForAiSettings, type SeedBook, type StubProvider } from "./helpers/autopilot";

// The navigation of a book, as an author with a long book meets it: the menu with its groups (the three of every day open, the two others closed), the Team page and the members under it with their
// trail, «Needs you» with its direct links, «Go to…» on a key and on a phone, and every page the menu opens, none of them a dead link. On a computer and on a phone.

test.use({ serviceWorkers: "block" });
test.setTimeout(240_000);

const BOOK = { id: "book-nav", repo: "e2e-local-nav", name: "The Glass Harbor", ...{} };
const ROOT = `/app/books/${BOOK.id}`;

/** A book with eight entries of the Synopsis (the third has a draft that waits for the author), two of them written as chapters. */
async function book(): Promise<SeedBook> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0, title: BOOK.name }));
  await engine.writeOutlineBrief(store, { idea: "A harbor town built on glass hides a lie that the tide will tell.", genre: "mystery", audience: "adults", wordsPerScene: 300 });
  const files: Array<{ path: string; content: string; expectedHash: null }> = [];
  for (let number = 1; number <= 8; number += 1) {
    files.push({ path: engine.outlineChapterPath(number), content: engine.serializeOutlineChapter({ number, title: `The Tide ${number}`, body: `Mira follows the lie of the sea wall, step ${number}.`, origin: "author" }), expectedHash: null });
  }
  for (const [number, slug] of [[1, "001-the-tide-1"], [2, "002-the-tide-2"]] as const) {
    files.push({ path: `chapters/${slug}/chapter.md`, content: `---\ntype: chapter\nid: chapter:${slug}\nnumber: ${number}\ntitle: The Tide ${number}\n---\n\n# The Tide ${number}\n`, expectedHash: null });
    files.push({ path: `chapters/${slug}/001-scene.md`, content: `---\ntype: paragraph\nid: paragraph:${slug}:001-scene\nchapter: chapter:${slug}\nnumber: 1\ntitle: Scene\n---\n\nMira walks the wall.\n`, expectedHash: null });
  }
  files.push({ path: "characters/mira-vale.md", content: "---\ntype: character\nid: character:mira-vale\nname: Mira Vale\n---\n\nA glassmaker's daughter.\n", expectedHash: null });
  await store.commit(files, "The book");
  const read = async (number: number) => { const file = await store.read(engine.outlineChapterPath(number)); return (await engine.readOutlineChapter(file.path, number, file.content, file.hash)).entry; };
  const entry = await read(3);
  await store.commit([engine.writeSynopsisCandidate({ id: "draft-nav-3", target: { kind: "entry", number: 3 }, op: "update", active: { hash: entry.hash, contentDigest: entry.contentDigest }, origin: "editorial", run: "run-nav00001", round: 1, now: new Date("2026-12-01T09:00:00.000Z"), title: "The Tide 3, sharper", body: "A sharper chapter three.", note: "Sharper." })], "draft");
  return { ...BOOK, files: store.toObject() };
}

let ai: StubProvider;
test.beforeAll(async () => { ai = await startProvider(); });
test.afterAll(async () => { await ai.close(); });

async function start(page: Page): Promise<void> {
  const seeded = await book();
  await seed(page, settingsOf(ai.url, [seeded]), [seeded]);
  await page.addInitScript(() => { localStorage.setItem("narrarium-onboarding-completed", "1"); });
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
}

async function visit(page: Page, path: string): Promise<void> {
  await page.goto(path.replace(/^\//, ""), { waitUntil: "domcontentloaded" });
  await expect(page.locator("main h1").first()).toBeVisible({ timeout: 30_000 });
}

const menu = (page: Page) => page.getByRole("navigation", { name: BOOK.name });
const current = (page: Page) => menu(page).locator("[aria-current='page']");

test.describe("on a computer", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("the menu marks where the author is, opens the group of the page, and starts with the two rare groups closed", async ({ page }) => {
    await start(page);
    await visit(page, `${ROOT}/planning`);
    await expect(page.getByRole("heading", { level: 1, name: "Design" })).toBeVisible();
    await expect(current(page)).toHaveCount(1);
    await expect(current(page)).toHaveText("Synopsis");
    await expect(current(page)).toHaveAttribute("aria-current", "page");
    await expect(menu(page).getByRole("button", { name: "Check & publish" })).toHaveAttribute("aria-expanded", "false");
    await expect(menu(page).getByRole("button", { name: "Materials" })).toHaveAttribute("aria-expanded", "false");
    await expect(menu(page).getByRole("button", { name: "Design" })).toHaveAttribute("aria-expanded", "true");

    // A page of a closed group opens it, and the choice to open it again is remembered after a reload.
    await visit(page, `${ROOT}/audit`);
    await expect(menu(page).getByRole("button", { name: "Check & publish" })).toHaveAttribute("aria-expanded", "true");
    await expect(current(page)).toHaveText("Audit");
    await visit(page, `${ROOT}/planning`);
    await expect(menu(page).getByRole("button", { name: "Check & publish" })).toHaveAttribute("aria-expanded", "false");
    await menu(page).getByRole("button", { name: "Materials" }).click();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator("main h1").first()).toBeVisible({ timeout: 30_000 });
    await expect(menu(page).getByRole("button", { name: "Materials" })).toHaveAttribute("aria-expanded", "true");
  });

  test("the Team is a group that opens: its page, then the Squads and the members as rows under it, with a trail back to it", async ({ page }) => {
    await start(page);
    await visit(page, `${ROOT}/planning`);
    await expect(menu(page).getByRole("link", { name: "Director" })).toHaveCount(0);
    await menu(page).getByRole("link", { name: "Team", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${ROOT}/team$`));
    await expect(page.getByRole("heading", { level: 1, name: "Team" })).toBeVisible();
    await expect(page.locator("[data-team-member]")).toHaveCount(9);
    // On its own page the group is open, with the Squads first.
    await expect(menu(page).getByRole("button", { name: /Team/ })).toHaveAttribute("aria-expanded", "true");
    await expect(menu(page).getByRole("link", { name: "Editorial squads" })).toHaveAttribute("href", `${ROOT}/team/squads`);
    await page.locator("[data-team-member='guardians']").click();
    await expect(page).toHaveURL(new RegExp(`${ROOT}/guardians$`));
    const trail = page.getByRole("navigation", { name: "Where you are" });
    await expect(trail.getByRole("link", { name: "Team" })).toBeVisible();
    await expect(menu(page).locator("[aria-current='true']")).toHaveText("Team");
    await expect(menu(page).locator("[aria-current='page']")).toHaveText("Guardians");
    await trail.getByRole("link", { name: "Team" }).click();
    await expect(page).toHaveURL(new RegExp(`${ROOT}/team$`));
    await expect(current(page)).toHaveAttribute("aria-current", "page");
  });

  test("«Needs you» lists the draft that waits and leads straight to the entries it concerns", async ({ page }) => {
    await start(page);
    await visit(page, `${ROOT}`);
    const needs = page.locator("[data-needs-you]");
    await expect(needs).toBeVisible({ timeout: 30_000 });
    const drafts = needs.getByRole("link", { name: "1 chapter with a draft to choose" });
    await expect(drafts).toBeVisible();
    await expect(needs.getByRole("link", { name: /entries to approve$/ })).toBeVisible();
    await drafts.click();
    await expect(page).toHaveURL(new RegExp(`${ROOT}/planning\\?state=decision$`));
    await expect(page.locator("[data-outline-facet='decision']")).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
    await expect(current(page)).toHaveText("Synopsis");
  });

  test("«Go to…» opens on Ctrl+K and from the menu, finds a chapter by its number, and goes there", async ({ page }) => {
    await start(page);
    await visit(page, `${ROOT}/planning`);
    await page.keyboard.press("Control+k");
    const dialog = page.getByRole("dialog", { name: "Go to…" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("combobox")).toBeFocused();
    await dialog.getByRole("combobox").fill("2");
    await expect(dialog.getByRole("option").first()).toContainText("2 · The Tide 2");
    await expect(dialog.getByRole("option")).toHaveCount(4);
    await dialog.getByRole("combobox").press("Enter");
    await expect(page).toHaveURL(new RegExp(`${ROOT}/chapters/002-the-tide-2$`));
    await expect(dialog).toBeHidden();
    // The pages are found too, and the canon.
    await page.getByRole("button", { name: /^Go to…/ }).first().click();
    await page.getByRole("combobox").fill("mira");
    await page.getByRole("option").first().click();
    await expect(page).toHaveURL(new RegExp(`${ROOT}/canon/characters/mira-vale$`));
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox").fill("decision");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`${ROOT}/planning/memory$`));
  });

  test("every page the menu opens is a real page, and the pages under another are all reached from it", async ({ page }) => {
    await start(page);
    await visit(page, `${ROOT}/planning`);
    for (const group of ["Check & publish", "Materials"]) await menu(page).getByRole("button", { name: group }).click();
    const hrefs = await menu(page).getByRole("link").evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? "").filter((href) => href.startsWith("/app/books/") && !href.includes("#")));
    expect(hrefs.length).toBeGreaterThanOrEqual(18);
    const team = new Set<string>();
    for (const href of [...new Set(hrefs)]) {
      await page.goto(href.replace(/^\//, ""), { waitUntil: "domcontentloaded" });
      await expect(page.locator("main h1").first(), href).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole("heading", { level: 1, name: "Page not found" }), href).toHaveCount(0);
      const routeErrors = await page.locator("[data-route-error]").allInnerTexts();
      expect(routeErrors, `${href} shows a route error`).toEqual([]);
      if (href.endsWith("/team")) for (const member of await page.locator("[data-team-member]").evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""))) team.add(member);
    }
    expect(team.size).toBe(9);
    team.add(`${ROOT}/team/squads`);
    for (const href of team) {
      await page.goto(href.replace(/^\//, ""), { waitUntil: "domcontentloaded" });
      await expect(page.locator("main h1").first(), href).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole("heading", { level: 1, name: "Page not found" }), href).toHaveCount(0);
      await expect(page.getByRole("navigation", { name: "Where you are" }), href).toBeVisible();
    }
  });

  test("each environment keeps the name it has in the menu, the switcher and the page", async ({ page }) => {
    await start(page);
    for (const [path, name] of [["planning", "Design"], ["scripting", "Scripting"], ["writing", "Writing"]] as const) {
      await visit(page, `${ROOT}/${path}`);
      const switcher = page.getByRole("navigation", { name: "Environments" });
      await expect(switcher.locator("[aria-current='true']")).toHaveText(name);
      await expect(current(page)).toHaveText(name === "Design" ? "Synopsis" : name);
    }
  });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the menu is a short drawer with the groups of every day open, and its rows are targets a thumb can hit", async ({ page }) => {
    await start(page);
    await visit(page, `${ROOT}/planning`);
    await page.getByRole("button", { name: "Open navigation menu" }).click();
    const drawer = page.getByRole("dialog", { name: "Navigation menu" });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole("button", { name: "Go to…" })).toBeVisible();
    await expect(drawer.getByRole("button", { name: "Check & publish" })).toHaveAttribute("aria-expanded", "false");
    await expect(drawer.getByRole("link", { name: "Team", exact: true })).toBeVisible();
    await expect(drawer.getByRole("link", { name: "Director" })).toHaveCount(0);
    const rows = await drawer.getByRole("link").evaluateAll((links) => links.filter((link) => link.getBoundingClientRect().height > 0).map((link) => Math.round(link.getBoundingClientRect().height)));
    expect(Math.min(...rows), "every row of the menu is at least 44 px tall").toBeGreaterThanOrEqual(44);
    expect(rows.length).toBeLessThanOrEqual(30);
    await drawer.getByRole("link", { name: "Team", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${ROOT}/team$`));
    await expect(drawer).toBeHidden();
    await page.locator("[data-team-member='director']").click();
    await expect(page).toHaveURL(new RegExp(`${ROOT}/director$`));
    await expect(page.getByRole("navigation", { name: "Where you are" })).toBeVisible();
  });

  test("«Go to…» opens from the menu and from «More», finds a page, and goes there", async ({ page }) => {
    await start(page);
    await visit(page, `${ROOT}/planning`);
    await page.getByRole("button", { name: "Open navigation menu" }).click();
    await page.getByRole("dialog", { name: "Navigation menu" }).getByRole("button", { name: "Go to…" }).click();
    const dialog = page.getByRole("dialog", { name: "Go to…" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("combobox").fill("team");
    await dialog.getByRole("option").first().click();
    await expect(page).toHaveURL(new RegExp(`${ROOT}/team$`));
    await page.locator("[data-topbar-more]").click();
    await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: "Go to…" }).click();
    await expect(page.getByRole("dialog", { name: "Go to…" })).toBeVisible();
  });

  test("«Needs you» is at the top of the drawer too", async ({ page }) => {
    await start(page);
    await visit(page, `${ROOT}/planning`);
    await page.getByRole("button", { name: "Open navigation menu" }).click();
    const needs = page.getByRole("dialog", { name: "Navigation menu" }).locator("[data-needs-you]");
    await expect(needs.getByRole("link", { name: "1 chapter with a draft to choose" })).toBeVisible({ timeout: 30_000 });
    await needs.getByRole("link", { name: "1 chapter with a draft to choose" }).click();
    await expect(page).toHaveURL(new RegExp(`${ROOT}/planning\\?state=decision$`));
    await expect(page.getByRole("dialog", { name: "Navigation menu" })).toBeHidden();
  });
});
