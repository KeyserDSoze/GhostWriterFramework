import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { boxOf, expectNoOverlap, expectOnScreen, type Box } from "./helpers/layout";
import { engineModule, openApp, seed, settingsOf, startProvider, waitForAiSettings, type SeedBook, type StubProvider } from "./helpers/autopilot";

// #136: the phone in portrait. The pages the owner photographed (the autopilot's page with its bar of actions, the live panel) at 390x844 and 360x740, in the light and in the
// dark: what is fixed to the screen never covers a control or the last line of the page, and nothing needs a second look to be found.

test.use({ serviceWorkers: "block", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
test.setTimeout(240_000);

const BOOK = { id: "book-mobile", repo: "e2e-local-mobile", name: "The Glass Harbor and the Long Tide of Lies" };
const IDEA = "A harbor town built on glass hides a lie that the tide will tell: a glassmaker's daughter must expose it before the sea wall gives way.";
const at = "2026-11-26T09:00:00.000Z";
const SHOTS = process.env.MOBILE_SHOTS_DIR;

const SCREENS = [{ width: 390, height: 844 }, { width: 360, height: 740 }] as const;
const SCHEMES = ["light", "dark"] as const;

/** A book with a paused autopilot, a Synopsis of seven chapters, and the cost of a call that nothing measured. */
async function mobileBook(): Promise<SeedBook> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0, title: BOOK.name }));
  await engine.writeOutlineBrief(store, { idea: IDEA, genre: "mystery", audience: "adults", wordsPerScene: 300 });
  const entry = (number: number, body: string) => ({ path: engine.outlineChapterPath(number), content: engine.serializeOutlineChapter({ number, title: `The Tide ${number}`, body, origin: "author" }) });
  const files = [1, 2, 3, 4, 5, 6, 7].map((number) => entry(number, `Mira follows the lie of the sea wall, step ${number}.`));
  const state = engine.createAutopilotState(new Date(at), { idea: IDEA });
  state.concept = { done: true, generated: true, secrets: [] };
  state.plan = { chapters: [1, 2, 3].map((number) => ({ number, title: `The Tide ${number}`, slug: `00${number}-the-tide-${number}`, summary: "", goal: "", pov: [], keyEvents: [], reveals: [], status: number === 1 ? "done" : "planned", scenes: [] })), approved: true, rounds: 1, revision: 1 };
  state.status = "paused";
  state.stats = { ...state.stats, aiCalls: 14, costUnknownCalls: 1, usageUnknownCalls: 0 };
  await store.commit([...files.map((file) => ({ ...file, expectedHash: null })), { path: "autopilot/state.json", content: engine.serializeAutopilotState(state), expectedHash: null }], "The book");
  return { ...BOOK, files: store.toObject() };
}

let ai: StubProvider;
test.beforeAll(async () => { ai = await startProvider({}); });
test.afterAll(async () => { await ai.close(); });

async function shoot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const original = page.viewportSize() ?? { width: 390, height: 844 };
  for (const screen of SCREENS) {
    for (const scheme of SCHEMES) {
      await page.setViewportSize(screen);
      await page.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), scheme === "dark");
      await page.waitForTimeout(300);
      await page.screenshot({ path: join(SHOTS, `${name}-${screen.width}x${screen.height}-${scheme}.png`) });
    }
  }
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  await page.setViewportSize(original);
}

async function open(page: Page, path: string): Promise<void> {
  const book = await mobileBook();
  const { openAi } = await seed(page, settingsOf(ai.url, [book]), [book]);
  void openAi;
  await page.addInitScript(() => { localStorage.setItem("narrarium-onboarding-completed", "1"); });
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  await page.goto(path, { waitUntil: "domcontentloaded" });
}

const tools = (page: Page) => page.locator("[data-tools-toggle]");

/** The controls of the stack of floating tools, once it is open. */
const stackControls = (page: Page) => page.locator("#floating-tools button:not([data-tools-toggle]):visible, #floating-tools a:visible");

/** The bottom of the lowest thing the page itself draws (what is fixed to the screen is not the page's, and what a closed disclosure holds is not drawn). */
const lastContentBottom = (page: Page) => page.locator("main").evaluate((main) => {
  let lowest = 0;
  for (const element of main.querySelectorAll("*")) {
    if (!(element instanceof HTMLElement)) continue;
    let node: HTMLElement | null = element;
    let fixed = false;
    while (node && node !== main) { if (getComputedStyle(node).position === "fixed") fixed = true; node = node.parentElement; }
    const box = element.getBoundingClientRect();
    const closed = element.closest("details:not([open])") && !element.closest("summary");
    if (fixed || closed || box.height <= 1 || box.width <= 1) continue;
    lowest = Math.max(lowest, box.bottom);
  }
  return lowest;
});

async function scrollToEnd(page: Page): Promise<void> {
  await page.locator("main").evaluate((main) => { main.scrollTo({ top: main.scrollHeight }); });
  await page.waitForTimeout(150);
}

for (const screen of SCREENS) {
  test.describe(`${screen.width}x${screen.height}`, () => {
    test.use({ viewport: screen });

    test("the autopilot page: the bar of actions is in one row and nothing floats over it, the stack of tools opens above it, the last line scrolls clear of both", async ({ page }) => {
      await open(page, `app/books/${BOOK.id}/autopilot`);
      const bar = page.locator("[data-autopilot-bottom-bar]");
      await expect(bar).toBeVisible({ timeout: 30_000 });
      await shoot(page, `autopilot-page-${screen.width}`);

      const barBox = await boxOf(bar);
      const buttons = await bar.getByRole("button").all();
      expect(buttons.length, "Resume, Run and More").toBeGreaterThanOrEqual(3);
      const boxes: Array<[string, Box]> = [];
      for (const button of buttons) boxes.push([(await button.innerText()).trim() || (await button.getAttribute("aria-label")) || "button", await boxOf(button)]);
      expect(Math.max(...boxes.map(([, box]) => box.top)) - Math.min(...boxes.map(([, box]) => box.top)), "the bar's buttons are in one row").toBeLessThan(6);
      expectNoOverlap(boxes);
      expectOnScreen(page, [["the bar", barBox], ...boxes]);

      const toggle = await boxOf(tools(page));
      expect(toggle.width, "a target a thumb can hit").toBeGreaterThanOrEqual(44);
      expect(toggle.bottom, "the button of the tools stands above the bar").toBeLessThanOrEqual(barBox.top + 0.5);
      expectNoOverlap([["the bar", barBox], ["the tools button", toggle]]);

      await tools(page).click();
      const stack: Array<[string, Box]> = [];
      for (const control of await stackControls(page).all()) stack.push([(await control.innerText()).trim() || (await control.getAttribute("aria-label")) || "control", await boxOf(control)]);
      expect(stack.length, "Copilot, its voice, the autopilot and the book actions").toBeGreaterThanOrEqual(3);
      expectOnScreen(page, stack);
      expectNoOverlap([["the bar", barBox], ["the tools button", await boxOf(tools(page))], ...stack]);
      await shoot(page, `autopilot-page-tools-${screen.width}`);
      await page.keyboard.press("Escape");
      await expect(tools(page)).toHaveAttribute("aria-expanded", "false");

      await scrollToEnd(page);
      const lastBottom = await lastContentBottom(page);
      expect(lastBottom, "the last line of the page scrolls above the bar").toBeLessThanOrEqual(barBox.top + 0.5);
      expect(lastBottom, "and above the tools button").toBeLessThanOrEqual((await boxOf(tools(page))).top + 0.5);

      // What the page opens at the end of itself (the explanation of the call without a measured cost) is as long as it is: it scrolls clear of the bar too.
      await page.getByText("What does this mean? How to fix it").click();
      await scrollToEnd(page);
      expect(await lastContentBottom(page), "an opened explanation at the end of the page scrolls above the bar").toBeLessThanOrEqual(barBox.top + 0.5);
      expect(await lastContentBottom(page), "and above the tools button").toBeLessThanOrEqual((await boxOf(tools(page))).top + 0.5);
    });

    test("the live panel: its actions are a grid of two equal columns, and nothing leaves the sheet", async ({ page }) => {
      await open(page, `app/books/${BOOK.id}`);
      await tools(page).click();
      await page.getByRole("button", { name: /^Show what the autopilot is doing/ }).click({ timeout: 8000 });
      const sheet = page.getByRole("dialog", { name: "Autopilot live" });
      await expect(sheet).toBeVisible();
      await expect(sheet.getByRole("button", { name: /^Resume/ })).toBeVisible({ timeout: 15_000 });
      await shoot(page, `autopilot-dock-${screen.width}`);
      const resume = await boxOf(sheet.getByRole("button", { name: /^Resume/ }));
      const run = await boxOf(sheet.getByRole("button", { name: /^Run/ }).first());
      expect(Math.abs(resume.top - run.top), "Resume and Run share a row").toBeLessThan(2);
      expect(Math.abs(resume.height - run.height), "of the same height").toBeLessThan(2);
      expect(Math.abs(resume.width - run.width), "and the same width").toBeLessThan(6);
      expectNoOverlap([["Resume", resume], ["Run", run]]);
      const sheetBox = await boxOf(sheet);
      expectOnScreen(page, [["the sheet", sheetBox], ["Resume", resume], ["Run", run]]);
      const overflow = await sheet.evaluate((element) => [...element.querySelectorAll("*")].filter((node) => node.getBoundingClientRect().right > element.getBoundingClientRect().right + 1).length);
      expect(overflow, "nothing of the sheet leaves it on the right").toBe(0);
    });

    test("hiding the floating buttons takes the button of the tools away too, and showing them brings it back", async ({ page }) => {
      await open(page, `app/books/${BOOK.id}`);
      await expect(tools(page)).toBeVisible({ timeout: 30_000 });
      await page.getByRole("button", { name: /^More:/ }).click();
      await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: "Hide floating buttons" }).click();
      await expect(tools(page)).toHaveCount(0);
      await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: "Show floating buttons" }).click();
      await expect(tools(page)).toBeVisible();
    });

    test("the floating tools step aside while a field of the page is written in, and let the tap through", async ({ page }) => {
      await open(page, `app/books/${BOOK.id}/autopilot/settings`);
      await page.locator("#autopilot-tab-review").click();
      const field = page.locator("#autopilot-review-target");
      await expect(field).toBeVisible({ timeout: 30_000 });
      await field.focus();
      await expect(page.locator("[data-floating-layers]")).toHaveAttribute("data-stepped-aside", "", { timeout: 5000 });
      expect(await page.locator("[data-floating-layers]").evaluate((element) => getComputedStyle(element).pointerEvents)).toBe("none");
    });
  });
}

// A22, B18, A75 — the comparison of a draft of the Synopsis and the findings of the Audit on a phone (the phone checks of the old Studio went with D9;
// the component tests can only read class names, jsdom draws nothing): measured here on the boxes the browser draws.
const COMPARE_BOOK = { id: "book-mobile-compare", repo: "e2e-local-mobile-compare", name: "The Glass Harbor" };
const AUDIT_BOOK = { id: "book-mobile-audit", repo: "e2e-local-mobile-audit", name: "The Glass Harbor" };
const DRAFT_ID = "cand-e2ephone00001";
const ENTRY = "Mira reaches the harbour at dawn and finds the boats gone, every mooring cut by the same hand.";
const DRAFT = "Mira reaches the harbour at night: the lamp is out, the tide runs the wrong way, and the boats are gone.";
const CHAPTER = "001-the-gate";

async function compareBook(): Promise<SeedBook> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore({
    ...seedBookFiles({ title: COMPARE_BOOK.name }),
    [engine.OUTLINE_BOOK_FILE]: engine.serializeOutlineBook({ body: IDEA, origin: "author" }),
    [engine.outlineChapterPath(1)]: engine.serializeOutlineChapter({ number: 1, title: "The Harbour", body: ENTRY, origin: "author", frontmatter: { uid: "ch-harbour00001" }, design: { goal: "Reach the harbour before the council wakes.", pov: ["Mira Vale"] } }),
  });
  const file = await store.read(engine.outlineChapterPath(1));
  const { entry } = await engine.readOutlineChapter(file.path, 1, file.content, file.hash);
  const change = engine.writeSynopsisCandidate({ id: DRAFT_ID, target: { kind: "entry", number: 1 }, op: "update", active: { hash: entry.hash, contentDigest: entry.contentDigest }, origin: "editorial", run: "run-e2ephone001", round: 1, now: new Date(at), title: "The Harbour at Night", body: DRAFT, design: { goal: "Reach the harbour unseen, at night.", pov: ["Mira Vale"] }, note: "Night raises the stakes from the first page." });
  await store.commit([change], "a draft of the Synopsis");
  return { ...COMPARE_BOOK, files: store.toObject() };
}

/** A scene and the report of its Audit, as the Audit writes it, with two findings to act on. */
async function auditBook(): Promise<SeedBook> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const scene = `chapters/${CHAPTER}/001-arrival.md`;
  const report = `audit/chapters/${CHAPTER}/paragraphs/001-arrival.md`;
  const finding = (id: string, severity: string, description: string, excerpt: string) => ({
    id, stableKey: id, category: "continuity", severity, certainty: "probable", status: "open",
    position: { bookId: AUDIT_BOOK.id, chapterId: CHAPTER, paragraphId: "001-arrival", textOffset: 0, excerpt, sourcePath: scene },
    description, evidence: `«${excerpt}»`, structuredSourceRef: { path: scene, chapterId: CHAPTER, paragraphId: "001-arrival", textOffset: 0 },
    conflictExplanation: "The departure is on the second night, in the timeline of the book.", correctionSuggestion: "Write «the second night», or move the departure.", authorNote: "",
    createdAt: at, updatedAt: at, criteria: [], kind: "semantic", origin: { kind: "audit" }, sources: [], graphRefs: [], history: [],
  });
  const store = new MemoryBookStore({
    ...seedBookFiles({ title: AUDIT_BOOK.name }),
    [`chapters/${CHAPTER}/chapter.md`]: `---\ntype: chapter\nid: chapter:${CHAPTER}\nnumber: 1\ntitle: The Gate\n---\n\n# The Gate\n`,
    [scene]: `---\ntype: paragraph\nid: paragraph:${CHAPTER}:001-arrival\nchapter: chapter:${CHAPTER}\nnumber: 1\ntitle: Arrival\n---\n\nOn the third night the gate was open, and the harbour slept under a fog that smelled of salt and of glass.\n`,
  });
  const raw = engine.serializeAuditReportFile({
    schemaVersion: 1, type: "audit", id: `audit:paragraph:${CHAPTER}:001-arrival`, scope: "paragraph", bookId: AUDIT_BOOK.id, chapterId: CHAPTER, paragraphId: "001-arrival", paragraphNum: "001",
    targetId: `paragraph:${CHAPTER}:001-arrival`, targetTitle: "Arrival", reportPath: report, sourcePath: scene, href: "", sourceHref: "", language: "en", depth: "standard", status: "completed",
    createdAt: at, updatedAt: at, sourceManifest: [], sourceHash: "", timelineVersion: "", secretsVersion: "", entityContextHash: "", contextSettings: { severityThreshold: "low" },
    strategy: "hierarchical-complete-coverage", passCount: 1, chunkCount: 1, maxChunkCharacters: 45_000, generationRuns: [], requestIds: [], providers: [], integrationIds: [], models: [],
    inputTokens: 0, cachedInputTokens: 0, outputTokens: 0,
    findings: [finding("audit-00000000000000000001", "high", "The third night contradicts the timeline of the departure, which the book sets on the second night.", "On the third night"), finding("audit-00000000000000000002", "low", "The fog is said twice in one sentence.", "a fog that smelled of salt")],
    executiveSummary: "Two findings.", recommendedFixOrder: [], finalAssessment: "Review.", auditResult: "needs-review", missingContext: [], body: "", stale: false,
  });
  await store.commit([{ path: report, content: raw, expectedHash: null }], "An audit");
  return { ...AUDIT_BOOK, files: store.toObject() };
}

const WRITING_BOOK = { id: "book-mobile-writing", repo: "e2e-local-mobile-writing", name: "The Glass Harbor" };
const SCENE = "001-the-arrival";
const FINAL = "Mira walked to the gate and waited for the tide to turn, and the lamp above the iron burned low.";
const WORKING_DRAFT = "mira runs, the tide behind her, hammers on the gate, nobody comes, the lamp goes out";
const PROPOSAL = "The tide was at her heels when Mira reached the gate. She hammered on the iron until her hands hurt, and nobody came; then the lamp above her went out.";

/** A written scene with the author's working draft and a proposal of its prose (an editorial run's, in its own folder: D11). */
async function writingBook(): Promise<SeedBook> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore({
    ...seedBookFiles({ chapters: 0, title: WRITING_BOOK.name }),
    [`chapters/${CHAPTER}/chapter.md`]: `---\ntype: chapter\nid: chapter:${CHAPTER}\nnumber: 1\ntitle: The Gate\nuid: ch-gate00000001\n---\n\n# The Gate\n`,
    [`chapters/${CHAPTER}/${SCENE}.md`]: `---\ntype: paragraph\nid: paragraph:${CHAPTER}:${SCENE}\nchapter: chapter:${CHAPTER}\nnumber: 1\ntitle: The Arrival\nuid: sc-arrival00001\n---\n\n${FINAL}\n`,
    [`drafts/${CHAPTER}/${SCENE}.md`]: `---\ntype: paragraph-draft\nid: draft:paragraph:${CHAPTER}:${SCENE}\nparagraph: paragraph:${CHAPTER}:${SCENE}\nchapter: chapter:${CHAPTER}\nnumber: 1\ntitle: The Arrival\ncanon: draft\n---\n\n${WORKING_DRAFT}\n`,
  });
  const written = await engine.writeProseCandidate({ read: (path: string) => store.read(path), chapter: { slug: CHAPTER, title: "The Gate" }, scenes: [{ slug: SCENE, number: 1, title: "The Arrival", body: PROPOSAL, uid: "sc-arrival00001" }], id: "cand-e2ephoneprose", run: "run-e2ephone002", origin: "editorial", now: new Date(at) });
  await store.commit(written.changes, "a proposal of the prose");
  return { ...WRITING_BOOK, files: store.toObject() };
}

async function openBook(page: Page, book: SeedBook, path: string): Promise<void> {
  await seed(page, settingsOf(ai.url, [book]), [book]);
  await page.addInitScript(() => { localStorage.setItem("narrarium-onboarding-completed", "1"); });
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  await page.goto(path, { waitUntil: "domcontentloaded" });
}

/** Neither the page nor its scrolling area scrolls sideways. */
async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const widths = await page.evaluate(() => {
    const main = document.querySelector("main");
    return { page: document.documentElement.scrollWidth, window: window.innerWidth, main: main ? main.scrollWidth - main.clientWidth : 0 };
  });
  expect(widths.page, "the page does not scroll sideways").toBeLessThanOrEqual(widths.window + 1);
  expect(widths.main, "nor does the area of the page").toBeLessThanOrEqual(1);
}

/** Each control is reached by scrolling, drawn whole across the screen, and large enough to be tapped (24 × 24 at least, WCAG 2.2). */
async function expectReachable(page: Page, controls: Locator, name: string): Promise<void> {
  const count = await controls.count();
  expect(count, `${name}: there are controls`).toBeGreaterThan(0);
  const width = page.viewportSize()!.width;
  for (let index = 0; index < count; index += 1) {
    const control = controls.nth(index);
    await control.scrollIntoViewIfNeeded();
    const box = await boxOf(control);
    const label = `${name} ${index + 1} «${(await control.innerText()).trim().slice(0, 30)}»`;
    expect(box.left, `${label} leaves the left edge`).toBeGreaterThanOrEqual(-0.5);
    expect(box.right, `${label} leaves the right edge`).toBeLessThanOrEqual(width + 0.5);
    expect(Math.min(box.width, box.height), `${label} is large enough to tap`).toBeGreaterThanOrEqual(24);
  }
}

test.describe("the comparison and the Audit at 390x844", () => {
  test("a draft of the Synopsis: the entry above, the draft below, readable, nothing sideways, every action reached and «Keep current» by a tap; side by side on a wide screen", async ({ page }) => {
    await openBook(page, await compareBook(), `app/books/${COMPARE_BOOK.id}/planning/studio`);
    const drafts = page.locator("[data-synopsis-drafts]");
    await expect(drafts.locator("[data-drafts-view='pending']")).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
    let card = page.locator(`li[data-draft-candidate='${DRAFT_ID}']`);
    await expect(card).toBeVisible({ timeout: 30_000 });
    let active = card.locator("[data-version='active']");
    let draft = card.locator("[data-version='draft']");
    await expect(active).toContainText(ENTRY);
    await expect(draft).toContainText(DRAFT);
    await active.scrollIntoViewIfNeeded();
    const [above, below] = [await boxOf(active), await boxOf(draft)];
    expect(below.top, "the draft is under the entry").toBeGreaterThanOrEqual(above.bottom - 1);
    for (const [name, box] of [["the entry", above], ["the draft", below]] as const) expect(box.right, `${name} fits the screen`).toBeLessThanOrEqual(390.5);
    const size = await draft.locator("[data-version-text]").evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize));
    expect(size, "the text is readable (12 px at least)").toBeGreaterThanOrEqual(12);
    await expectNoSidewaysScroll(page);
    await expectReachable(page, card.locator("[data-draft-action]:visible"), "the action");
    await card.locator("[data-draft-action='keep']").tap();
    await expect(page.locator(`[data-draft-candidate='${DRAFT_ID}']`)).toHaveAttribute("data-draft-state", "kept_current", { timeout: 30_000 });
    // The chapter stays in the list, decided, with what was done and its entry in place of the comparison.
    const decided = drafts.locator("[data-drafts-group='1']");
    await expect(decided).toHaveAttribute("data-chapter-state", "decided");
    await expect(decided.locator("[data-group-outcome='kept']")).toBeVisible();
    await expect(decided.locator("[data-active-only]")).toContainText(ENTRY);
    await expectNoSidewaysScroll(page);

    // The decided draft is kept in the history («History and tidying up» › «Current entry kept»), reached by taps; then its comparison is measured on the wide layout.
    await drafts.locator("[data-drafts-maintenance] > summary").tap();
    await drafts.locator("[data-drafts-history-mode='kept']").tap();
    await expect(drafts.locator("[data-drafts-history-active='kept']")).toBeVisible();
    card = page.locator(`li[data-draft-candidate='${DRAFT_ID}']`);
    active = card.locator("[data-version='active']");
    draft = card.locator("[data-version='draft']");
    await expect(card).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 900 });
    await active.scrollIntoViewIfNeeded();
    const [left, right] = [await boxOf(active), await boxOf(draft)];
    expect(right.left, "on a wide screen the draft is on the right of the entry").toBeGreaterThanOrEqual(left.right - 1);
    expect(Math.abs(right.top - left.top), "on the same row").toBeLessThan(2);
  });

  test("a scene in Writing: its working draft, its consolidated text and its proposal one under the other; the comparison of the prose stacked, its actions reached", async ({ page }) => {
    await openBook(page, await writingBook(), `app/books/${WRITING_BOOK.id}/writing/${CHAPTER}`);
    const card = page.locator(`[data-writing-scene='${SCENE}']`);
    const objects = ["draft", "final", "proposals"].map((name) => card.locator(`[data-writing-object='${name}']`));
    await expect(objects[0]).toContainText(WORKING_DRAFT, { timeout: 30_000 });
    await expect(objects[1]).toContainText(FINAL);
    // Measured together, at one scroll position: where each is against the others.
    const boxes = await card.evaluate((element) => ["draft", "final", "proposals"].map((name) => {
      const box = element.querySelector(`[data-writing-object='${name}']`)!.getBoundingClientRect();
      return { top: box.top, bottom: box.bottom, left: box.left, right: box.right };
    }));
    for (let index = 1; index < boxes.length; index += 1) expect(boxes[index].top, `the ${["draft", "final", "proposals"][index]} is under the one before`).toBeGreaterThanOrEqual(boxes[index - 1].bottom - 1);
    for (const box of boxes) {
      expect(box.left, "each starts on the screen").toBeGreaterThanOrEqual(-0.5);
      expect(box.right, "each fits the screen").toBeLessThanOrEqual(390.5);
    }
    await expectNoSidewaysScroll(page);

    await card.locator(`[data-writing-compare='${SCENE}']`).tap();
    const panel = card.locator("[data-prose-drafts]");
    const row = panel.locator(`[data-prose-scene='${SCENE}']`);
    await expect(row).toBeVisible({ timeout: 30_000 });
    const final = row.locator("[data-version='final']");
    const proposal = row.locator("[data-version='draft']");
    await expect(proposal).toContainText(PROPOSAL);
    await final.scrollIntoViewIfNeeded();
    const [above, below] = [await boxOf(final), await boxOf(proposal)];
    expect(below.top, "the proposal is under the consolidated text").toBeGreaterThanOrEqual(above.bottom - 1);
    await expectNoSidewaysScroll(page);
    await expectReachable(page, panel.locator("[data-prose-action]:visible, [data-prose-scene-action]:visible"), "the action of the comparison");
  });

  test("the findings of the Audit: each card across the screen, its passage and severity readable, its actions reached, nothing sideways", async ({ page }) => {
    await openBook(page, await auditBook(), `app/books/${AUDIT_BOOK.id}/chapters/${CHAPTER}/paragraphs/001/audit`);
    const cards = page.getByRole("article", { name: /^The third night contradicts|^The fog is said twice/ });
    await expect(cards.first()).toBeVisible({ timeout: 30_000 });
    await expect(cards).toHaveCount(2);
    for (let index = 0; index < 2; index += 1) {
      const card = cards.nth(index);
      await card.scrollIntoViewIfNeeded();
      const box = await boxOf(card);
      expect(box.left, `card ${index + 1} on the screen`).toBeGreaterThanOrEqual(-0.5);
      expect(box.right, `card ${index + 1} fits the screen`).toBeLessThanOrEqual(390.5);
      await expectReachable(page, card.locator("button:visible"), `the action of card ${index + 1}`);
    }
    await expect(cards.first()).toContainText("High");
    await expectNoSidewaysScroll(page);
  });
});
