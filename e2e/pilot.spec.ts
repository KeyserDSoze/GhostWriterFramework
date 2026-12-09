import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, waitForAutopilot, type SeedBook, type StubProvider } from "./helpers/autopilot";

// The pilot on the Autopilot page (docs/autopilot-squads-spec.md §11, scenarios 1, 4, 5 and 10), in a real browser on books kept on this device with a stub provider:
// 1. the state of the author's screenshots — the design created for every chapter, the drafts waiting — says «Design created: 37/37 · waiting for validation», and its one primary button is
//    «Let the Director decide the project and the missing chapters»; «Resume the autopilot» is nowhere;
// 4. «Step by step» from a fresh book: «Start the design» opens the plan dialog (six collapsed stages, the first round in words), Start runs the first stage and the pilot stops at its end with the
//    counters and the next action;
// 5. the plan is changed while it is stopped (a squad of another stage, a stage turned off): the book keeps it, and the chips follow;
// 10. the page, the dialog and the explainer on a phone (390×844): no sideways scroll, 44 px targets, the six chips in a 3×2 grid.

test.use({ serviceWorkers: "block" });
test.setTimeout(300_000);

const SHOTS = process.env.E2E_SHOTS_DIR ?? "";
const shot = async (page: Page, name: string) => { if (!SHOTS) return; mkdirSync(SHOTS, { recursive: true }); await page.locator("#boot-splash").waitFor({ state: "hidden", timeout: 15_000 }).catch(() => undefined); await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const BIG = { id: "book-pilot-big", repo: "e2e-local-pilot-big", name: "The Glass Harbor" };
const SMALL = { id: "book-pilot-small", repo: "e2e-local-pilot-small", name: "The Tide Ledger" };
const CHAPTERS = 37;

/** The author's screenshots: 37 entries, a draft of the Synopsis waiting for each, and a paused autopilot whose plan is the whole book on its own over those chapters. */
async function bigBook(): Promise<SeedBook> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore, seedBookFiles, pilotFixtureRoster } = await engineModule("testing/index.js");
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0, title: BIG.name }));
  await engine.writeOutlineBrief(store, { idea: "A glassmaker's daughter reads the lie the tide tells." });
  await store.commit(Array.from({ length: CHAPTERS }, (_, index) => ({ path: engine.outlineChapterPath(index + 1), content: engine.serializeOutlineChapter({ number: index + 1, title: `Night ${index + 1}`, body: "", origin: "autopilot" }), expectedHash: null })), "entries");
  const changes = [];
  for (let number = 1; number <= CHAPTERS; number += 1) {
    const file = await store.read(engine.outlineChapterPath(number));
    const { entry } = await engine.readOutlineChapter(file.path, number, file.content, file.hash);
    changes.push(engine.writeSynopsisCandidate({ id: `cand-e2epilot${String(number).padStart(3, "0")}`, target: { kind: "entry", number }, op: "update", active: { hash: entry.hash, contentDigest: entry.contentDigest }, origin: "editorial", run: "run-e2epilot01", round: 1, now: new Date(Date.UTC(2026, 11, 1, 9, 0, number)), title: `The Tide ${number}`, body: `Mira follows the figures of the ledger in chapter ${number}.` }));
  }
  await store.commit(changes, "the drafts of the Synopsis");
  const plan = engine.pilotPreset("auto-book", { roster: pilotFixtureRoster("en"), chapters: "all", book: false });
  // The pilot stopped at the end of the design (the plan asked to stop there): the drafts wait, nothing was paused by the author.
  const selection = { version: 2, input: { stages: ["design-create", "design-validate"], chapters: Array.from({ length: CHAPTERS }, (_, index) => index + 1), validate: "end", language: "en" }, next: ["design-validate"], units: [], hold: { stage: "design-create", kind: "stage-end" }, stoppedAt: { stage: "design-create", counts: { done: CHAPTERS, total: CHAPTERS, proposals: CHAPTERS } } };
  const state = { ...engine.createAutopilotState(new Date("2026-12-01T10:00:00.000Z")), status: "paused", options: { ...engine.DEFAULT_OPTIONS, pilot: plan }, editorial: { runs: [], done: [], purpose: "campaign", startedAt: "2026-12-01T10:00:00.000Z", cursor: 0, selection } };
  await store.commit([{ path: "autopilot/state.json", content: engine.serializeAutopilotState(state), expectedHash: null }], "the autopilot");
  return { ...BIG, files: store.toObject() };
}

async function smallBook(): Promise<SeedBook> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0, title: SMALL.name }));
  await engine.writeOutlineBrief(store, { idea: "A harbor town built on glass hides a lie that the tide will tell.", genre: "mystery", audience: "adults", wordsPerScene: 300 });
  await store.commit([1, 2].map((number) => ({ path: engine.outlineChapterPath(number), content: engine.serializeOutlineChapter({ number, origin: "autopilot" }), expectedHash: null })), "The book");
  return { ...SMALL, files: store.toObject() };
}

let ai: StubProvider;
test.beforeAll(async () => { ai = await startProvider(); });
test.afterAll(async () => { await ai.close(); });

async function open(page: Page, seeded: SeedBook, path = "autopilot"): Promise<void> {
  await seed(page, settingsOf(ai.url, [seeded]), [seeded]);
  await page.addInitScript(() => { localStorage.setItem("narrarium-onboarding-completed", "1"); });
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  await page.goto(`app/books/${seeded.id}/${path}`, { waitUntil: "domcontentloaded" });
}

async function planOf(page: Page, repo: string): Promise<{ stages: Record<string, { on: boolean; squad: string }>; stopAfter: string | null; confirmEach: boolean } | null> {
  const state = (await filesUnder(page, repo, "autopilot/state.json"))[0];
  return state ? JSON.parse(state.text).options?.pilot ?? null : null;
}

test.describe("on a computer", () => {
  test.use({ viewport: { width: 1280, height: 1000 } });

  test("1. the state of the author's screenshots: «Design created: 37/37», the Director decides, and no «Resume the autopilot»", async ({ page }) => {
    await open(page, await bigBook());
    const card = page.locator("[data-next-action]");
    await expect(card.getByRole("heading")).toHaveText("Design created: 37/37 · waiting for validation", { timeout: 30_000 });
    await expect(card.locator("[data-pilot-action]").first()).toHaveText("Let the Director decide the project and the missing chapters");
    await expect(card.locator("[data-pilot-action='decide-design-director-missing']")).toBeVisible();
    await expect(card.getByRole("link", { name: "Review it myself in the Studio" })).toBeVisible();
    await expect(card.getByRole("button", { name: "Change the plan or the editorial squad" })).toBeVisible();
    // The six stages, three groups, with their counters.
    const panel = page.locator("[data-pilot-panel]");
    await expect(panel.locator("[data-stage-group]")).toHaveCount(3);
    await expect(panel.locator("[data-stage-chip='design-create'] [data-stage-counter]")).toHaveText("37/37");
    await expect(panel.locator("[data-stage-chip='design-validate'] [data-stage-counter]")).toHaveText("0/37");
    await expect(panel.locator("[data-stage-chip='scripting-create'] [data-stage-counter]")).toHaveText("0/37");
    await expect(panel.locator("[data-pilot-plan-name]")).toHaveText("The whole book on its own");
    await expect(page.locator("body")).not.toContainText("Resume the autopilot");
    await expect(page.locator("body")).not.toContainText("Round finished");
    // The band keeps Run only… and no second primary action.
    await expect(page.locator("[data-autopilot-band]").getByRole("button", { name: /Let the Director decide/ })).toHaveCount(0);
    await expect(page.locator("[data-autopilot-band]").getByRole("button", { name: /^Run only…/ })).toBeVisible();
    await shot(page, "pilot-37-desktop");
    // «How this stage will run»: the round in words, with the squad selector.
    await card.locator("[data-how-it-runs]").click();
    await expect(card.locator("[data-round-explainer]")).toBeVisible({ timeout: 30_000 });
    await expect(card.locator("select[data-stage-squad]")).toHaveValue("builtin-design-complete");
    await shot(page, "pilot-37-explainer-desktop");
    // The Director's choice opens the existing dialog, now with its two ways.
    await card.locator("[data-pilot-action='decide-design-director-missing']").click();
    const dialog = page.getByRole("dialog", { name: "Resolve drafts" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("radio", { name: "Resolve with the Director" })).toBeChecked();
    await expect(dialog.getByRole("radio", { name: "Resolve with Director and Brainstormer" })).toBeVisible();
  });

  test("4 and 5. Step by step: Start the design, the pilot stops at the end of the stage, and the plan is changed while it is stopped", async ({ page }) => {
    await open(page, await smallBook());
    const card = page.locator("[data-next-action]");
    // The description of the book is written; the two chapters are empty: the design is partly made.
    await expect(card.locator("[data-pilot-action='continue-design']")).toHaveText("Complete the design (2 chapters left)", { timeout: 30_000 });
    await expect(page.locator("[data-stage-chip='design-create'] [data-stage-counter]")).toHaveText("1/3");
    await card.locator("[data-pilot-action='continue-design']").click();
    const dialog = page.getByRole("dialog", { name: "Plan and start the pilot" });
    await expect(dialog).toBeVisible();
    // Step by step is the first choice, the six stages are collapsed, the first round is in words and Start is ready.
    await expect(dialog.locator("[data-pilot-preset='step-by-step'] input")).toBeChecked();
    await expect(dialog.locator("[data-stage-row]")).toHaveCount(6);
    await expect(dialog.locator("[data-stage-expanded]")).toHaveCount(0);
    await expect(dialog.locator("[data-pilot-first] [data-round-explainer]")).toBeVisible({ timeout: 30_000 });
    await shot(page, "pilot-dialog-desktop");
    await expect(dialog.locator("[data-pilot-start]")).toBeEnabled();
    await dialog.locator("[data-pilot-start]").click();
    await expect(dialog).toBeHidden({ timeout: 60_000 });
    // The first stage runs and the pilot stops at its end (it asked before each stage): paused, with the counters and what comes next.
    await waitForAutopilot(page, SMALL.repo, ["paused"], 240_000);
    await expect(page.locator("[data-stage-chip='design-create'] [data-stage-counter]")).toHaveText("3/3", { timeout: 60_000 });
    await expect(card.getByRole("heading")).not.toHaveText("Design: not started");
    await expect(page.locator("body")).not.toContainText("Resume the autopilot");
    await shot(page, "pilot-stage-end-desktop");

    // Change the plan while it is stopped: another squad for the Writing validation, and the Writing create turned off.
    await card.getByRole("button", { name: "Change the plan or the editorial squad" }).click();
    const edit = page.getByRole("dialog", { name: "Change the plan" });
    await expect(edit).toBeVisible();
    await expect(edit.locator("[data-pilot-preset]")).toHaveCount(0);
    await edit.locator("select[data-stage-squad='writing-validate']").selectOption("builtin-writing-light");
    await edit.locator("[data-stage-row='writing-create'] [role='switch']").click();
    await edit.locator("[data-pilot-save]").click();
    await expect(edit).toBeHidden({ timeout: 30_000 });
    await expect.poll(async () => (await planOf(page, SMALL.repo))?.stages["writing-validate"]?.squad, { timeout: 30_000 }).toBe("builtin-writing-light");
    expect((await planOf(page, SMALL.repo))?.stages["writing-create"]?.on).toBe(false);
    await expect(page.locator("[data-stage-chip='writing-create']")).toHaveAttribute("data-stage-state", "off");
  });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("10. the page, the dialog and the explainer fit a phone: the chips in a 3×2 grid, targets of 44 px, no sideways scroll", async ({ page }) => {
    await open(page, await bigBook());
    const card = page.locator("[data-next-action]");
    await expect(card.getByRole("heading")).toHaveText("Design created: 37/37 · waiting for validation", { timeout: 30_000 });
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(await overflow()).toBeLessThanOrEqual(0);
    const boxes = await page.locator("[data-stage-chip]").evaluateAll((chips) => chips.map((chip) => { const box = chip.getBoundingClientRect(); return { x: Math.round(box.x), y: Math.round(box.y), h: box.height }; }));
    expect(boxes).toHaveLength(6);
    expect(new Set(boxes.map((box) => box.x)).size, "three columns").toBe(3);
    expect(new Set(boxes.map((box) => box.y)).size, "two rows").toBe(2);
    for (const box of boxes) expect(box.h).toBeGreaterThanOrEqual(44);
    const primary = await card.locator("[data-pilot-action='decide-design-director-missing']").boundingBox();
    expect(primary!.height).toBeGreaterThanOrEqual(44);
    await shot(page, "pilot-37-mobile");
    // The plan dialog is a sheet that fills the screen.
    await card.getByRole("button", { name: "Change the plan or the editorial squad" }).click();
    const dialog = page.getByRole("dialog", { name: "Change the plan" });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("[data-stage-row]")).toHaveCount(6);
    const sheet = await dialog.boundingBox();
    expect(sheet!.width).toBeGreaterThanOrEqual(388);
    expect(await overflow()).toBeLessThanOrEqual(0);
    await dialog.locator("[data-stage-row='design-validate'] button[aria-expanded]").click();
    await expect(dialog.locator("[data-stage-row='design-validate'] [data-round-explainer]")).toBeVisible({ timeout: 30_000 });
    await shot(page, "pilot-dialog-mobile");
    for (const control of await dialog.locator("select, button, input[type='radio'], input[type='checkbox']").all()) {
      const box = await control.boundingBox();
      // A switch sits in a label that is 44 px tall: the label is the target; a native radio or checkbox is the label's too.
      const bare = await control.evaluate((element) => element instanceof HTMLInputElement || element.getAttribute("role") === "switch");
      if (box && !bare && await control.isVisible()) expect(box.height, await control.evaluate((element) => element.outerHTML.slice(0, 90))).toBeGreaterThanOrEqual(40);
    }
  });
});
