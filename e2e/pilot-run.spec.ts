import { expect, test, type Page } from "@playwright/test";
import { filesUnder, startProvider, type StubProvider } from "./helpers/autopilot";
import { continuePilot, editPlan, entriesBook, fillPlan, ledgerOf, openPilot, pilotFacts, shot, type PilotFacts, startPlan, waitForPilot } from "./helpers/pilot";

// The pilot run through the stages in a real browser with the stub provider (docs-internal/autopilot-squads-spec.md §11, scenarios 2, 3 and 6):
// 2. a plan with a different squad for each stage, validated «at the end» and «each unit»;
// 3. stop after a stage, change the plan (a squad, a stage turned off) and resume: the next units use what the author changed;
// 6. writing: the create with the FULL squad (the room writes the chapter scene by scene, the first final is in place before the next chapter) and the fallback (the Ghostwriter alone).

test.use({ serviceWorkers: "block" });
test.setTimeout(420_000);

const SQUADS = {
  "design-create": "builtin-design-minimal",
  "design-validate": "builtin-design-complete",
  "scripting-create": "builtin-scripting-light",
  "scripting-validate": "builtin-scripting-complete",
  "writing-create": "builtin-writing-minimal",
  "writing-validate": "builtin-writing-complete",
} as const;

let ai: StubProvider;
test.beforeAll(async () => { ai = await startProvider({ chapters: 3, scenes: 2, approving: true }); });
test.afterAll(async () => { await ai.close(); });

/** The pilot is over: the units of the last stage are all there and the autopilot is not running. */
const pilotDone = (chapters: number) => (facts: PilotFacts) => facts.status !== "running" && facts.units.filter((unit) => unit.stage === "writing-validate" && unit.chapter && unit.status === "validated").length === chapters;
const unitsOf = (facts: NonNullable<Awaited<ReturnType<typeof pilotFacts>>>, stage: string) => facts.units.filter((unit) => unit.stage === stage && unit.chapter);

test("2. a plan with a different squad for each stage runs create(1,2,3) then validate at the end, and each unit records the squad that made it", async ({ page }) => {
  const book = { id: "book-pilot-2", repo: "e2e-local-pilot-2", name: "The Glass Harbor" };
  await openPilot(page, ai, await entriesBook(book, 3));
  await expect(page.locator("[data-next-action] [data-pilot-action]").first()).toBeVisible({ timeout: 30_000 });
  await startPlan(page, { preset: "auto-book", squads: SQUADS, validate: "end", budget: 500 });
  const { facts, labels } = await waitForPilot(page, book.repo, pilotDone(3), 280_000);
  console.log("labels", JSON.stringify(labels));
  console.log("units", JSON.stringify(facts.units.map((unit) => `${unit.stage}:${unit.chapter ?? unit.ref}:${unit.status}:${unit.squad}:${unit.approved}`)), facts.status, JSON.stringify(facts.raw));
  expect(facts.plan?.validate).toBe("end");
  for (const [stage, squad] of Object.entries(SQUADS)) expect(facts.plan?.stages[stage as keyof typeof SQUADS].squad).toBe(squad);
  await page.waitForTimeout(3000);
  for (const level of ["design", "scripting", "writing"] as const) console.log("ledger", level, JSON.stringify((await ledgerOf(page, book.repo, level)).map((record) => `${record.ref}:${record.status}:${record.by}:${record.how}`)));
  console.log("raw", JSON.stringify((await pilotFacts(page, book.repo))?.raw)); console.log("card", (await page.locator("[data-next-action]").innerText()).replace(/\n+/g, " | "), "||", (await page.locator("[data-pilot-panel]").innerText()).replace(/\n+/g, " | "));
  await shot(page, "pilot-run-2");
});

const MINIMAL = { "design-create": "builtin-design-minimal", "design-validate": "builtin-design-minimal", "scripting-create": "builtin-scripting-light", "scripting-validate": "builtin-scripting-complete", "writing-create": "builtin-writing-minimal", "writing-validate": "builtin-writing-light" } as const;

test("3. stop after a stage and resume with a changed squad: the next units use the squad the author chose, and a stage turned off stays off", async ({ page }) => {
  const book = { id: "book-pilot-3", repo: "e2e-local-pilot-3", name: "The Glass Harbor" };
  await openPilot(page, ai, await entriesBook(book, 3));
  await expect(page.locator("[data-next-action] [data-pilot-action]").first()).toBeVisible({ timeout: 30_000 });
  await startPlan(page, { preset: "auto-book", squads: MINIMAL, validate: "end", stopAfter: "scripting-create" });
  const stopped = await waitForPilot(page, book.repo, (facts) => facts.status === "paused" && facts.hold?.stage === "scripting-create", 150_000);
  expect(stopped.facts.hold?.kind).toBe("stage-end");
  expect(unitsOf(stopped.facts, "scripting-create").map((unit) => unit.status)).toEqual(["created", "created", "created"]);
  expect(unitsOf(stopped.facts, "scripting-validate")).toHaveLength(0);
  await expect(page.locator("[data-stage-chip='scripting-create'] [data-stage-counter]")).toHaveText("3/3", { timeout: 30_000 });
  await expect(page.locator("body")).not.toContainText("Resume the autopilot");
  await shot(page, "pilot-run-3-stopped");

  await editPlan(page, { squads: { "scripting-validate": "builtin-scripting-minimal" }, off: ["writing-validate"], stopAfter: "" });
  await expect.poll(async () => (await pilotFacts(page, book.repo))?.plan?.stages["scripting-validate"].squad, { timeout: 30_000 }).toBe("builtin-scripting-minimal");
  expect((await pilotFacts(page, book.repo))?.plan?.stages["writing-validate"].on).toBe(false);
  await expect(page.locator("[data-stage-chip='writing-validate']")).toHaveAttribute("data-stage-state", "off");

  const label = await continuePilot(page);
  expect(label).not.toMatch(/Resume the autopilot/);
  const { facts } = await waitForPilot(page, book.repo, (state) => state.status !== "running" && unitsOf(state, "writing-create").length === 3 && unitsOf(state, "writing-create").every((unit) => unit.status === "created"), 90_000);
  expect(unitsOf(facts, "scripting-create").map((unit) => unit.squad), "what was made before the change keeps its squad").toEqual(Array(3).fill("builtin-scripting-light"));
  expect(unitsOf(facts, "scripting-validate").map((unit) => unit.squad), "the units after the change use the new squad").toEqual(Array(3).fill("builtin-scripting-minimal"));
  expect(facts.units.filter((unit) => unit.stage === "writing-validate")).toHaveLength(0);
  expect(facts.plan?.stages["writing-validate"].on).toBe(false);
  expect((await ledgerOf(page, book.repo, "scripting")).filter((record) => record.ref.startsWith("chapter:") && record.status === "consolidated")).toHaveLength(3);
  await expect(page.locator("[data-stage-chip='writing-validate']")).toHaveAttribute("data-stage-state", "off");
});

// 6. Writing: the create with the full squad (the room calls) and, with the capability off, the fallback (the Ghostwriter alone, the room only in the validation).
const ROOM = ["editorial_ideas", "editorial_guardian", "editorial_reading", "editorial_decision"];
const WRITING_PLAN = { "design-create": "builtin-design-minimal", "design-validate": "builtin-design-minimal", "scripting-create": "builtin-scripting-minimal", "scripting-validate": "builtin-scripting-minimal", "writing-create": "builtin-writing-complete", "writing-validate": "builtin-writing-light" } as const;

async function writingRun(page: Page, room: boolean): Promise<{ scene: string[]; seen: string[]; afterScripts: string[]; afterCreate: string[]; chapters: number }> {
  const sceneUsers: string[] = [];
  const own = await startProvider({
    chapters: 2, scenes: 2, approving: true,
    answers: {
      ghostwriter_scene: (user) => { sceneUsers.push(user); return undefined; },
      chapter_summary: (user) => ({ summary: `FRESH-CHAPTER-SUMMARY of ${/chapter (\d+)/i.exec(user)?.[1] ?? "?"}.` }),
    },
  });
  try {
    const book = { id: `book-pilot-6${room ? "" : "b"}`, repo: `e2e-local-pilot-6${room ? "" : "b"}`, name: "The Glass Harbor" };
    if (!room) await page.addInitScript(() => { (window as unknown as { __NARRARIUM_ENABLE_E2E_BRIDGE__: boolean }).__NARRARIUM_ENABLE_E2E_BRIDGE__ = true; });
    await openPilot(page, own, await entriesBook(book, 2));
    await expect(page.locator("[data-next-action] [data-pilot-action]").first()).toBeVisible({ timeout: 30_000 });
    if (!room) await page.waitForFunction(() => Boolean((window as unknown as { __narrariumE2e?: unknown }).__narrariumE2e));
    if (!room) await page.evaluate(() => (window as unknown as { __narrariumE2e: { setPilotCapabilities(value: { writingCreateRoom: boolean }): Promise<void> } }).__narrariumE2e.setPilotCapabilities({ writingCreateRoom: false }));
    await startPlan(page, { preset: "auto-book", squads: WRITING_PLAN, validate: "end", stopAfter: "scripting-validate" });
    await waitForPilot(page, book.repo, (facts) => facts.status === "paused" && facts.hold?.stage === "scripting-validate", 200_000);
    const afterScripts = own.calls.length;
    await editPlan(page, { stopAfter: "writing-create" });
    await continuePilot(page);
    await waitForPilot(page, book.repo, (facts) => facts.status === "paused" && facts.hold?.stage === "writing-create", 200_000);
    const afterCreate = own.calls.length;
    const created = (await filesUnder(page, book.repo, "chapters/")).filter((file) => /chapter\.md$/.test(file.path));
    expect((await ledgerOf(page, book.repo, "writing")).filter((record) => record.ref.startsWith("chapter:") && record.status === "consolidated"), "nothing is consolidated before the validation").toHaveLength(0);
    await shot(page, `pilot-run-6${room ? "" : "b"}-created`);
    await editPlan(page, { stopAfter: "" });
    await continuePilot(page);
    const { facts } = await waitForPilot(page, book.repo, (state) => state.status !== "running" && state.units.filter((unit) => unit.stage === "writing-validate").length >= 2 && state.units.filter((unit) => unit.stage === "writing-validate").every((unit) => unit.status === "validated"), 280_000);
    expect(facts.units.filter((unit) => unit.stage === "writing-create").every((unit) => unit.status === "created")).toBe(true);
    const frozen = (await filesUnder(page, book.repo, "chapters/")).filter((file) => /chapter\.md$/.test(file.path) && /^frozen:/m.test(file.text));
    expect(frozen, "the chapters approved by the Director are frozen").toHaveLength(created.length);
    return { scene: sceneUsers, seen: own.calls.map((call) => call.tool), afterScripts, afterCreate, chapters: created.length } as never;
  } finally { await own.close(); }
}

test("6. writing create with the full squad: the Ghostwriter writes scene by scene, the room reviews the version, the first final is in place and the next chapter carries its refreshed summary", async ({ page }) => {
  const run = (await writingRun(page, true)) as unknown as { scene: string[]; seen: string[]; afterScripts: number; afterCreate: number; chapters: number };
  const createCalls = run.seen.slice(run.afterScripts, run.afterCreate);
  expect(run.chapters, "the first finals are in place when the stage ends").toBeGreaterThanOrEqual(2);
  expect(createCalls.filter((tool) => tool === "ghostwriter_scene").length, "one call a scene, at least one a chapter").toBeGreaterThanOrEqual(2);
  for (const tool of ROOM) expect(createCalls, `the room calls ${tool} in the create`).toContain(tool);
  expect(createCalls).toContain("chapter_summary");
  expect(run.scene.some((user) => user.includes("FRESH-CHAPTER-SUMMARY of 1.")), "chapter 2 is written with chapter 1's refreshed summary").toBe(true);
  expect(run.scene[0]).not.toContain("FRESH-CHAPTER-SUMMARY");
});

test("6b. the same plan with the room off: the Ghostwriter alone writes the chapters and the room reviews only in the validation", async ({ page }) => {
  const run = (await writingRun(page, false)) as unknown as { seen: string[]; afterScripts: number; afterCreate: number };
  const createCalls = run.seen.slice(run.afterScripts, run.afterCreate);
  expect(createCalls.filter((tool) => tool === "ghostwriter_scene").length).toBeGreaterThanOrEqual(2);
  for (const tool of ROOM) expect(createCalls, `no ${tool} in the create of the fallback`).not.toContain(tool);
  for (const tool of ["editorial_reading", "editorial_decision"]) expect(run.seen.slice(run.afterCreate), `the validation has the room: ${tool}`).toContain(tool);
});
