import { expect, test, type Page } from "@playwright/test";
import { filesUnder, startProvider, type StubProvider } from "./helpers/autopilot";
import { entriesBook, ledgerOf, openPilot, pilotFacts, shot, startPlan, waitForPilot, type PilotFacts } from "./helpers/pilot";

// The whole book through the pilot on the stub provider (docs-internal/autopilot-squads-spec.md §11): three empty entries, the plan «The whole book on its own» with a squad chosen for each of the six stages
// and a budget, run to the end — design, Scripts, chapters, validated and consolidated — and the book's files read at the end: the Synopsis approved, the Scripts consolidated, the chapters written and frozen,
// the maintenance files refreshed, what was spent under the budget. The Autopilot page never says «Resume the autopilot» along the way, and its labels are the pilot's.

test.use({ serviceWorkers: "block" });
test.setTimeout(420_000);

const BOOK = { id: "book-pilot-full", repo: "e2e-local-pilot-full", name: "The Glass Harbor" };
const CHAPTERS = 3;
const BUDGET = 200;
const SQUADS = {
  "design-create": "builtin-design-light",
  "design-validate": "builtin-design-complete",
  "scripting-create": "builtin-scripting-minimal",
  "scripting-validate": "builtin-scripting-light",
  "writing-create": "builtin-writing-complete",
  "writing-validate": "builtin-writing-light",
} as const;

let ai: StubProvider;
test.beforeAll(async () => { ai = await startProvider({ chapters: CHAPTERS, scenes: 2, approving: true }); });
test.afterAll(async () => { await ai.close(); });

const over = (facts: PilotFacts) => facts.status !== "running" && facts.units.filter((unit) => unit.stage === "writing-validate" && unit.status === "validated").length === CHAPTERS;

/** The Autopilot page as an author sees it at the end: both languages, a computer and a phone. */
async function shots(page: Page): Promise<void> {
  for (const [language, label] of [["en", "en"], ["it", "it"]] as const) {
    // The language is the account's setting (the app reads it after the page's own): set both, then reload.
    await page.evaluate((value) => new Promise<void>((done, fail) => {
      localStorage.setItem("narrarium-language", value);
      const open = indexedDB.open("narrarium-local-account");
      open.onerror = () => fail(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const transaction = db.transaction("core", "readwrite");
        const cursor = transaction.objectStore("core").openCursor();
        cursor.onsuccess = () => {
          const at = cursor.result;
          if (!at) return;
          const record = at.value as { settings?: { ui?: Record<string, unknown> } };
          if (record.settings) record.settings.ui = { ...(record.settings.ui ?? {}), language: value };
          at.update(record);
          at.continue();
        };
        transaction.oncomplete = () => { db.close(); done(); };
        transaction.onerror = () => fail(transaction.error);
      };
    }), language);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator("html")).toHaveAttribute("lang", language, { timeout: 30_000 });
    for (const [name, size] of [["desktop", { width: 1280, height: 1000 }], ["mobile", { width: 390, height: 844 }]] as const) {
      await page.setViewportSize(size);
      await expect(page.locator("[data-next-action]")).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(600);
      await shot(page, `pilot-full-book-${label}-${name}`);
    }
  }
}

test("the whole book on its own: six stages with a squad each and a budget run to the end, and the files say so", async ({ page }) => {
  await openPilot(page, ai, await entriesBook(BOOK, CHAPTERS));
  await expect(page.locator("[data-next-action] [data-pilot-action]").first()).toBeVisible({ timeout: 30_000 });
  await startPlan(page, { preset: "auto-book", squads: SQUADS, validate: "end", budget: BUDGET });

  const { facts, labels } = await waitForPilot(page, BOOK.repo, over, 300_000);
  expect(labels.join(" | ")).not.toMatch(/Resume the autopilot/);
  for (const [stage, squad] of Object.entries(SQUADS)) expect(facts.plan?.stages[stage as keyof typeof SQUADS].squad).toBe(squad);

  // The order: every create of a family before its validations; the families in order.
  const order = facts.units.filter((unit) => unit.chapter).map((unit) => `${unit.stage}:${unit.chapter}`);
  expect(order.slice(0, 3)).toEqual(["design-create:1", "design-create:2", "design-create:3"]);
  const stages = facts.units.map((unit) => unit.stage);
  const firstValidate = (family: string) => stages.findIndex((stage) => stage === `${family}-validate`);
  const lastCreate = (family: string) => stages.map((stage, index) => (stage === `${family}-create` ? index : -1)).reduce((left, right) => Math.max(left, right), -1);
  for (const family of ["design", "scripting", "writing"]) expect(lastCreate(family), `${family}: every create before the first validation`).toBeLessThan(firstValidate(family));
  expect(lastCreate("design")).toBeLessThan(stages.indexOf("scripting-create"));
  expect(lastCreate("scripting")).toBeLessThan(stages.indexOf("writing-create"));
  for (const stage of ["scripting-create", "scripting-validate", "writing-create", "writing-validate"]) expect(facts.units.filter((unit) => unit.stage === stage && unit.chapter)).toHaveLength(CHAPTERS);

  // The ledgers of the three levels: consolidated by the Director.
  for (const level of ["design", "scripting", "writing"] as const) {
    const records = (await ledgerOf(page, BOOK.repo, level)).filter((record) => record.status === "consolidated");
    expect(records.filter((record) => record.ref.startsWith("chapter:")), `${level}: every chapter consolidated`).toHaveLength(CHAPTERS);
    expect(records.every((record) => record.by === "director"), `${level}: by the Director`).toBe(true);
  }

  // The book's files: the Synopsis approved, the Scripts and the chapters written, the chapters frozen, the maintenance files refreshed.
  const outline = await filesUnder(page, BOOK.repo, "outline/");
  expect(outline.filter((file) => /outline\/chapters\/\d+\.md$/.test(file.path) && /\S/.test(file.text.replace(/^---[\s\S]*?---/, "")))).toHaveLength(CHAPTERS);
  expect((await filesUnder(page, BOOK.repo, "scripts/")).filter((file) => file.path.endsWith(".md"))).not.toHaveLength(0);
  const chapterFiles = (await filesUnder(page, BOOK.repo, "chapters/")).filter((file) => /\/chapter\.md$/.test(file.path));
  expect(chapterFiles).toHaveLength(CHAPTERS);
  expect(chapterFiles.every((file) => /^frozen:/m.test(file.text)), "every chapter is frozen").toBe(true);
  expect((await filesUnder(page, BOOK.repo, "chapters/")).filter((file) => !/chapter\.md$/.test(file.path) && file.path.endsWith(".md")).length).toBeGreaterThanOrEqual(CHAPTERS);
  const plot = (await filesUnder(page, BOOK.repo, "plot.md"))[0]?.text ?? "";
  expect(plot, "plot.md is refreshed with the chapters").toMatch(/Chapter Title 1|chapter 1/i);
  expect((await filesUnder(page, BOOK.repo, "resumes/")).length, "the resumes are refreshed").toBeGreaterThan(0);

  // The budget: it is the autopilot's own cap, and the run stayed under it.
  expect(facts.budgetLimit).toBe(BUDGET);
  expect(facts.limitReached).toBeNull();
  expect(facts.stats?.cost ?? 0).toBeLessThanOrEqual(BUDGET);

  // The page at the end: the stages are all done, no «Resume the autopilot», the headline is the pilot's.
  await page.waitForTimeout(2000);
  const body = await page.locator("body").innerText();
  expect(body).not.toContain("Resume the autopilot");
  for (const stage of ["design-create", "design-validate", "scripting-create", "scripting-validate", "writing-create", "writing-validate"]) await expect(page.locator(`[data-stage-chip='${stage}']`)).toHaveAttribute("data-stage-state", "done");
  console.log("labels", JSON.stringify(labels), "| card:", (await page.locator("[data-next-action]").innerText()).replace(/\n+/g, " | "));
  await shots(page);
  expect(await pilotFacts(page, BOOK.repo)).not.toBeNull();
});
