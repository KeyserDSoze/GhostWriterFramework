import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { engineModule, openApp, seed, settingsOf, startProvider, waitForAiSettings, type SeedBook, type StubProvider } from "./helpers/autopilot";

// #136: the phone in portrait. The pages the owner photographed (the autopilot's page with its bar of actions, the live panel, the findings of the Synopsis' Studio) at 390x844 and 360x740, in the
// light and in the dark: what is fixed to the screen never covers a control or the last line of the page, and nothing needs a second look to be found.

test.use({ serviceWorkers: "block", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
test.setTimeout(240_000);

const BOOK = { id: "book-mobile", repo: "e2e-local-mobile", name: "The Glass Harbor and the Long Tide of Lies" };
const IDEA = "A harbor town built on glass hides a lie that the tide will tell: a glassmaker's daughter must expose it before the sea wall gives way.";
const at = "2026-11-26T09:00:00.000Z";
const SHOTS = process.env.MOBILE_SHOTS_DIR;

const SCREENS = [{ width: 390, height: 844 }, { width: 360, height: 740 }] as const;
const SCHEMES = ["light", "dark"] as const;

const FINDINGS = [
  ["critical", "contradiction", [2, 3], "Orrin knows about the wall in chapter 2 but asks Mira about it in chapter 3, so the reveal that the book builds toward lands on a question he already has the answer to."],
  ["major", "plot-hole", [4], "Nobody explains how the glass reaches the harbor in winter, when the road is closed and the boats do not sail."],
  ["major", "timeline", [5, 6], "The tide table of chapter 5 says high water at dawn, and chapter 6 begins at the same dawn with the water already low."],
  ["minor", "repetition", [1, 7], "The sea wall is described with the same image in the first and the last chapter."],
  ["minor", "character", [3], "Mira's reaction to the council changes from fear to contempt between two scenes with no beat to carry it."],
  ["major", "secret", [2], "The secret of the wall is guessed by a reader in chapter 1, before it is hinted at."],
] as const;

/** A book with a paused autopilot, a design whose analysis has six findings, and the cost of a call that nothing measured. */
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
  state.design = {
    startedAt: at, chapters: 7, endedAt: at, outcome: "target", review: { targetScore: 8 }, rounds: [{ round: 1, score: 6.5, verdict: "revise", readers: 7, critical: 1, findings: FINDINGS.length, at, texts: { summary: "The reveal costs Mira nothing." } }],
    workflow: { coherence: true },
    coherence: {
      sig: "1a2b3c4d", round: 1, at, summary: "The structure mostly holds, with a few places that do not.",
      findings: FINDINGS.map(([severity, kind, chapters, text], index) => ({ id: `a-0000000${index + 1}`, source: "ai", kind, severity, chapters, requires: chapters, text, proposal: "Move the question of chapter 3 to chapter 2, or let Orrin pretend.", owner: "autopilot", status: "open", round: 1, seen: 1 })),
    },
  };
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

interface Box { left: number; top: number; right: number; bottom: number; width: number; height: number }
const boxOf = async (target: Locator): Promise<Box> => {
  const box = await target.boundingBox();
  if (!box) throw new Error("not on the screen");
  return { left: box.x, top: box.y, right: box.x + box.width, bottom: box.y + box.height, width: box.width, height: box.height };
};
const overlap = (a: Box, b: Box) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
const describe = (name: string, box: Box) => `${name} [${Math.round(box.left)},${Math.round(box.top)} ${Math.round(box.width)}x${Math.round(box.height)}]`;

/** No two of the boxes cover each other: a control never hides another, whatever is fixed to the screen. */
function expectNoOverlap(boxes: Array<[string, Box]>): void {
  for (let first = 0; first < boxes.length; first += 1) {
    for (let second = first + 1; second < boxes.length; second += 1) {
      expect(overlap(boxes[first][1], boxes[second][1]), `${describe(boxes[first][0], boxes[first][1])} covers ${describe(boxes[second][0], boxes[second][1])}`).toBe(false);
    }
  }
}

/** Every box is entirely on the screen. */
function expectOnScreen(page: Page, boxes: Array<[string, Box]>): void {
  const size = page.viewportSize()!;
  for (const [name, box] of boxes) {
    expect(box.left, `${describe(name, box)} leaves the left edge`).toBeGreaterThanOrEqual(-0.5);
    expect(box.right, `${describe(name, box)} leaves the right edge`).toBeLessThanOrEqual(size.width + 0.5);
    expect(box.top, `${describe(name, box)} leaves the top`).toBeGreaterThanOrEqual(-0.5);
    expect(box.bottom, `${describe(name, box)} leaves the bottom`).toBeLessThanOrEqual(size.height + 0.5);
  }
}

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

    test("the findings of the Synopsis: the tools are one button, and the last finding scrolls clear of it", async ({ page }) => {
      await open(page, `app/books/${BOOK.id}/outline?tab=studio`);
      const findings = page.locator("[data-design-findings]");
      await expect(findings).toBeVisible({ timeout: 30_000 });
      await page.evaluate(() => document.querySelector("[data-design-findings] li:nth-of-type(3)")?.scrollIntoView({ block: "center" }));
      await shoot(page, `findings-${screen.width}`);
      expect(await page.locator("[data-floating-layers] button:visible").count(), "closed, the floating tools are ONE button on the screen").toBe(1);
      await tools(page).click();
      await shoot(page, `findings-tools-${screen.width}`);
      const stack: Array<[string, Box]> = [["the tools button", await boxOf(tools(page))]];
      for (const control of await stackControls(page).all()) stack.push([(await control.innerText()).trim() || (await control.getAttribute("aria-label")) || "control", await boxOf(control)]);
      expectOnScreen(page, stack);
      expectNoOverlap(stack);
      await page.keyboard.press("Escape");
      await scrollToEnd(page);
      const cards = await findings.locator("li").all();
      const lastCard = await boxOf(cards[cards.length - 1]);
      expect(lastCard.bottom, "the last card scrolls above the tools button").toBeLessThanOrEqual((await boxOf(tools(page))).top + 0.5);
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
      await page.locator("header").getByRole("button", { name: /^[A-Z?]{1,2}$/ }).click();
      await page.getByRole("menuitem", { name: "Hide floating buttons" }).click();
      await expect(tools(page)).toHaveCount(0);
      await page.locator("header").getByRole("button", { name: /^[A-Z?]{1,2}$/ }).click();
      await page.getByRole("menuitem", { name: "Show floating buttons" }).click();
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
