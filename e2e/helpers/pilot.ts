import { expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { engineModule, filesUnder, openApp, seed, settingsOf, waitForAiSettings, type SeedBook, type StubProvider } from "./autopilot";

// What the specs of the pilot share: a book of N empty entries kept on this device, the Autopilot page opened on it, the plan dialog filled the way the author does, and the state of
// the pilot read back from the files (the units' runs, the ledgers, the squads that made them).

export const SHOTS = process.env.E2E_SHOTS_DIR ?? "";
export const shot = async (page: Page, name: string): Promise<void> => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.locator("#boot-splash").waitFor({ state: "hidden", timeout: 15_000 }).catch(() => undefined);
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false });
};

export const STAGES = ["design-create", "design-validate", "scripting-create", "scripting-validate", "writing-create", "writing-validate"] as const;
export type Stage = (typeof STAGES)[number];

/** A book with a description and `chapters` empty entries of the Synopsis: the autopilot makes everything else. */
export async function entriesBook(book: { id: string; repo: string; name: string }, chapters: number): Promise<SeedBook> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0, title: book.name }));
  await engine.writeOutlineBrief(store, { idea: "A harbor town built on glass hides a lie that the tide will tell.", genre: "mystery", audience: "adults", wordsPerScene: 200 });
  await store.commit(Array.from({ length: chapters }, (_, index) => ({ path: engine.outlineChapterPath(index + 1), content: engine.serializeOutlineChapter({ number: index + 1, origin: "autopilot", frontmatter: { uid: `ch-${book.id.replace(/[^a-z0-9]/g, "").padEnd(8, "x").slice(-8)}${String(index + 1).padStart(4, "0")}` } }), expectedHash: null })), "The book");
  return { ...book, files: store.toObject() };
}

export async function openPilot(page: Page, ai: StubProvider, seeded: SeedBook, path = "autopilot"): Promise<void> {
  await seed(page, settingsOf(ai.url, [seeded]), [seeded]);
  await page.addInitScript(() => { localStorage.setItem("narrarium-onboarding-completed", "1"); });
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  await page.goto(`app/books/${seeded.id}/${path}`, { waitUntil: "domcontentloaded" });
}

export interface PilotUnit { stage: Stage; chapter?: number; ref?: string; status: string; squad?: string; approved?: boolean; endStatus?: string; message?: string }
export interface PilotFacts {
  status: string;
  lastError: { message?: string } | null;
  plan: { stages: Record<Stage, { on: boolean; squad: string }>; validate: string; stopAfter: string | null; confirmEach: boolean; directorMayApprove: boolean; budget: { maxCost?: number }; preset?: string } | null;
  units: PilotUnit[];
  hold: { stage: string; kind: string } | null;
  stats: { aiCalls: number; cost: number } | null;
  budgetLimit: number;
  limitReached: unknown;
  raw?: unknown;
}

export async function pilotFacts(page: Page, repo: string): Promise<PilotFacts | null> {
  const file = (await filesUnder(page, repo, "autopilot/state.json"))[0];
  if (!file) return null;
  const state = JSON.parse(file.text);
  return {
    status: state.status,
    lastError: state.lastError ?? null,
    plan: state.options?.pilot ?? null,
    units: state.editorial?.selection?.units ?? [],
    hold: state.editorial?.selection?.hold ?? null,
    stats: state.stats ?? null,
    budgetLimit: state.options?.budgetLimit ?? 0,
    limitReached: state.limitReached ?? null,
    raw: { message: state.message, pause: state.pause, pausedBy: state.pausedBy, question: state.question, waiting: state.waiting, phase: state.phase, gates: Object.fromEntries(Object.entries(state.planning?.gates ?? {}).map(([key, gate]) => [key, (gate as { status: string }).status])) },
  };
}

/** Waits for the pilot to stop (paused, waiting, completed, error…), watching the page for the text that must never be there. Returns what the Autopilot page's main button said along the way. */
export async function waitForPilot(page: Page, repo: string, until: (facts: PilotFacts) => boolean, timeout = 280_000): Promise<{ facts: PilotFacts; labels: string[] }> {
  const started = Date.now();
  const labels: string[] = [];
  let facts: PilotFacts | null = null;
  while (Date.now() - started < timeout) {
    facts = await pilotFacts(page, repo);
    const label = (await page.locator("[data-next-action] [data-pilot-action]").first().textContent({ timeout: 1000 }).catch(() => null))?.trim();
    if (label && labels[labels.length - 1] !== label) labels.push(label);
    expect(await page.locator("body").innerText().catch(() => ""), "no «Resume the autopilot» on the page").not.toContain("Resume the autopilot");
    if (facts && until(facts)) return { facts, labels };
    if (facts?.status === "error") throw new Error(`The pilot of ${repo} failed: ${JSON.stringify(facts.lastError)}`);
    await page.waitForTimeout(400);
  }
  throw new Error(`The pilot of ${repo} did not get there: ${JSON.stringify(facts && { status: facts.status, hold: facts.hold, units: facts.units.map((unit) => `${unit.stage}:${unit.chapter ?? unit.ref}:${unit.status}${unit.endStatus ? `:${unit.endStatus}` : ""}${unit.message ? `:${unit.message}` : ""}`), limit: facts.limitReached, raw: facts.raw })}`);
}

export interface PlanChoice {
  preset?: string;
  squads?: Partial<Record<Stage, string>>;
  off?: Stage[];
  validate?: "end" | "each";
  stopAfter?: Stage | "";
  budget?: number;
  confirmEach?: boolean;
}

/** Opens the plan dialog from the card's main button, fills it the way an author does (a preset, a squad for each stage, the budget, the consent) and starts the pilot. */
export async function startPlan(page: Page, choice: PlanChoice): Promise<void> {
  const card = page.locator("[data-next-action]");
  await card.locator("[data-pilot-action]").first().click();
  const dialog = page.getByRole("dialog", { name: "Plan and start the pilot" });
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  await fillPlan(dialog, choice);
  await expect(dialog.locator("[data-pilot-start]")).toBeEnabled();
  await dialog.locator("[data-pilot-start]").click();
  await expect(dialog).toBeHidden({ timeout: 60_000 });
}

export async function fillPlan(dialog: ReturnType<Page["locator"]>, choice: PlanChoice): Promise<void> {
  if (choice.preset) await dialog.locator(`[data-pilot-preset='${choice.preset}'] input`).check();
  for (const stage of choice.off ?? []) {
    const toggle = dialog.locator(`[data-stage-row='${stage}'] [role='switch']`);
    if ((await toggle.getAttribute("aria-checked")) === "true") await toggle.click();
  }
  for (const [stage, squad] of Object.entries(choice.squads ?? {})) await dialog.locator(`select[data-stage-squad='${stage}']`).selectOption(squad);
  if (choice.validate) await dialog.locator(`[data-pilot-validate='${choice.validate}']`).check();
  if (choice.confirmEach !== undefined) await dialog.locator("[data-pilot-confirm-each]").setChecked(choice.confirmEach);
  if (choice.stopAfter !== undefined) await dialog.locator("[data-pilot-stop-after]").selectOption(choice.stopAfter);
  if (choice.budget !== undefined) await dialog.locator("[data-pilot-budget]").fill(String(choice.budget));
  const consent = dialog.locator("[data-pilot-consent]");
  if (!(await consent.isChecked())) await consent.check();
}

/** The consolidation ledger of a level: the records the Director (or the author) made. */
export async function ledgerOf(page: Page, repo: string, level: "design" | "scripting" | "writing"): Promise<Array<{ ref: string; status: string; by?: string; how?: string }>> {
  const engine = await engineModule("index.js");
  const path = `editorial/consolidation/${level}.yml`;
  const file = (await filesUnder(page, repo, path)).find((entry) => entry.path === path);
  return (engine.readConsolidationLedger(file?.text ?? null, level).value as { records: Array<{ ref: string; status: string; by?: string; how?: string }> }).records;
}

/** The card's main button as the author uses it once the pilot is stopped at the end of a stage: it opens the stage dialog (or runs at once); the dialog's Start goes on. */
export async function continuePilot(page: Page): Promise<string> {
  const button = page.locator("[data-next-action] [data-pilot-action]").first();
  const label = ((await button.textContent()) ?? "").trim();
  await button.click();
  const dialog = page.locator("[data-pilot-stage-dialog]");
  if (await dialog.waitFor({ state: "visible", timeout: 20_000 }).then(() => true, () => false)) {
    await dialog.locator("[data-pilot-start]").click();
    await expect(dialog).toBeHidden({ timeout: 60_000 });
  }
  return label;
}

/** «Change the plan or the editorial squad» on the card: the dialog in edit mode, filled and saved. */
export async function editPlan(page: Page, choice: PlanChoice): Promise<void> {
  await page.locator("[data-next-action]").getByRole("button", { name: "Change the plan or the editorial squad" }).click();
  const dialog = page.getByRole("dialog", { name: "Change the plan" });
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  await fillPlan(dialog, choice);
  await dialog.locator("[data-pilot-save]").click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
}
