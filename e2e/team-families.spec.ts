import { expect, test, type Locator, type Page } from "@playwright/test";
import { autopilotFacts, engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, type SeedBook, type StubProvider } from "./helpers/autopilot";

// Mandate 2 §4 (B35, B36, A42) — the editorial team's two families in a real browser, on a book kept on this device with GitHub out of reach and a stub
// provider. The Provocateurs and the Guardians each have a section of their own; the book's old voice (`wildcards/poet.md`, «Fuori dal coro») is read until
// the author moves it, in one commit; the author changes a Guardian's mandate, and an editorial run with one Provocateur and one Guardian reads the
// Guardian as the author left it: each voice is a call of its own, and the run shows the two contributions apart, each with its family.

test.use({ serviceWorkers: "block" });
test.setTimeout(240_000);

const BOOK = { id: "book-team", repo: "e2e-local-team", name: "The Glass Harbor" };
const MANDATE = "Defends the quiet ending of every chapter against louder ideas.";
const ENDED = ["cancelled", "failed", "budget_exhausted", "incomplete", "needs_human", "completed_proposed", "approved", "applied", "verified", "superseded"];

type RunFile = { status: string; config: { runId: string; participants: { provocateurs: string[]; guardians: string[] }; profiles?: Array<{ id: string; hash: string }> }; rounds: Array<{ ideas?: Array<{ by: { role: string; participant: string } }> }>; stop?: unknown };

async function book(): Promise<SeedBook> {
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore({ ...seedBookFiles({ chapters: 1, title: BOOK.name }), "wildcards/poet.md": "---\ntype: wildcard\nid: wildcard:poet\nenabled: false\nmood: nocturnal\n---\n" });
  return { ...BOOK, files: store.toObject() };
}

async function textsUnder(page: Page, prefix: string): Promise<Record<string, string>> {
  return Object.fromEntries((await filesUnder(page, BOOK.repo, prefix)).map((file) => [file.path, file.text]));
}

async function editorialRuns(page: Page): Promise<RunFile[]> {
  return (await filesUnder(page, BOOK.repo, "editorial/runs/")).filter((file) => /^editorial\/runs\/[^/]+\/run\.json$/.test(file.path)).map((file) => JSON.parse(file.text) as RunFile);
}

async function runEnded(page: Page, timeout = 150_000): Promise<RunFile> {
  const started = Date.now();
  let run: RunFile | undefined;
  while (Date.now() - started < timeout) {
    run = (await editorialRuns(page))[0];
    if (run && ENDED.includes(run.status)) return run;
    const facts = await autopilotFacts(page, BOOK.repo);
    if (facts?.status === "error" || facts?.status === "waiting-author") throw new Error(`The autopilot stopped (${facts.status}) before the run ended: ${JSON.stringify({ facts, run })}`);
    await page.waitForTimeout(500);
  }
  throw new Error(`The editorial run did not end: ${JSON.stringify(run ?? null)}`);
}

const voiceSwitch = (page: Page, name: string) => page.getByRole("switch", { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}: `) });

async function openLauncher(page: Page): Promise<Locator> {
  await page.locator("[data-editorial-new]").click();
  const dialog = page.getByRole("dialog", { name: "New editorial run" });
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  return dialog;
}

/** Unchecks every checked box of a group, one at a time (the list of the checked ones changes with each). */
async function uncheckAll(group: Locator): Promise<void> {
  const checked = group.getByRole("checkbox", { checked: true });
  while (await checked.count()) await checked.first().uncheck();
}

let ai: StubProvider;
/** What each call of a tool was told (its system and user texts): the Guardian's must carry the mandate the author gave it. */
const told: Array<{ tool: string; text: string }> = [];
test.beforeAll(async () => {
  ai = await startProvider({ usage: (request) => { told.push({ tool: request.tool ?? "prose", text: `${request.system}\n${request.user}` }); return { prompt_tokens: 100 }; } });
});
test.afterAll(async () => { await ai.close(); });

test("the Provocateurs and the Guardians: two sections, the old voice moved once, a Guardian changed, and a run with one of each shows their contributions apart", async ({ page }) => {
  const github: string[] = [];
  page.on("request", (request) => { if (/^https:\/\/(?:api\.)?github\.com\//.test(request.url())) github.push(`${request.method()} ${request.url()}`); });
  await page.route(/^https:\/\/(?:api\.)?github\.com\//, (route) => route.abort("internetdisconnected"));
  const seeded = await book();
  const { openAi } = await seed(page, settingsOf(ai.url, [seeded]), [seeded]);
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);

  // 1. The Provocateurs: their own section (the menu of the book lists both families); the old address leads here.
  await page.goto(`app/books/${BOOK.id}/wildcards`, { waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL(new RegExp(`/app/books/${BOOK.id}/provocateurs$`), { timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1, name: "Provocateurs" })).toBeVisible({ timeout: 30_000 });
  await expect(voiceSwitch(page, "The Devil's Advocate")).toHaveAttribute("aria-checked", "true");
  await expect(voiceSwitch(page, "The Poet"), "the old file turned the Poet off, and it is read as it is").toHaveAttribute("aria-checked", "false");

  // The old voice is moved once, in one commit: its new file keeps its id, its old id and what this app does not know.
  const banner = page.locator("[data-team-migration]");
  await expect(banner).toContainText("1 in this book", { timeout: 30_000 });
  await banner.getByRole("button", { name: "Move them", exact: true }).click();
  await expect(banner).toBeHidden({ timeout: 30_000 });
  const moved = await textsUnder(page, "provocateurs/");
  expect(Object.keys(moved)).toEqual(["provocateurs/poet.md"]);
  expect(moved["provocateurs/poet.md"]).toMatch(/type: provocateur\nid: provocateur:poet[\s\S]*legacy_id: wildcard:poet[\s\S]*mood: nocturnal/);
  expect(await textsUnder(page, "wildcards/")).toEqual({});
  await expect(voiceSwitch(page, "The Poet")).toBeEnabled();

  // 2. The Guardians: the author changes the mandate of the Author's Advocate, written into the book.
  await page.goto(`app/books/${BOOK.id}/guardians`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { level: 1, name: "Guardians" })).toBeVisible({ timeout: 30_000 });
  await expect(voiceSwitch(page, "The Plot Weaver")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("button", { name: /^The Devil's Advocate/ })).toHaveCount(0);
  await page.getByRole("list", { name: "Guardians" }).getByRole("button", { name: /^The Author's Advocate/ }).click();
  const editor = page.locator("[data-team-editor]");
  await expect(editor.getByRole("heading", { name: "The Author's Advocate" })).toBeVisible();
  await expect(editor.locator("[data-team-route]")).toContainText("Asked through the router's task «Guardians».");
  await editor.getByLabel("Mandate", { exact: true }).fill(MANDATE);
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(async () => (await textsUnder(page, "guardians/"))["guardians/authors-advocate.md"] ?? "", { timeout: 30_000 }).toContain(MANDATE);

  // 3. An editorial run with one Provocateur and one Guardian: every voice of each family is listed, the run calls the two chosen.
  await page.goto(`app/books/${BOOK.id}/planning/studio`, { waitUntil: "domcontentloaded" });
  const runs = page.locator("[data-editorial-runs]");
  await expect(runs.getByRole("heading", { name: "Editorial runs" })).toBeVisible({ timeout: 30_000 });
  const dialog = await openLauncher(page);
  await dialog.getByRole("radio", { name: "Write a chapter", exact: true }).check();
  await dialog.getByLabel("How", { exact: true }).selectOption("review");
  await dialog.getByLabel("Chapter", { exact: true }).selectOption("1");
  await dialog.getByLabel("Number of rounds", { exact: true }).selectOption("1");
  await dialog.getByRole("radio", { name: "Exactly this many", exact: true }).check();
  await dialog.getByRole("radio", { name: "Ask me", exact: true }).check();
  const provocateurs = dialog.locator("[data-editorial-family='provocateur']");
  const guardians = dialog.locator("[data-editorial-family='guardian']");
  await expect(provocateurs.getByRole("checkbox")).toHaveCount(9);
  await expect(guardians.getByRole("checkbox")).toHaveCount(7);
  await expect(provocateurs.getByRole("checkbox", { name: "The Poet", exact: true }), "a voice turned off is listed, and says why").toBeDisabled();
  await uncheckAll(provocateurs);
  await uncheckAll(guardians);
  await provocateurs.getByRole("checkbox", { name: "The Devil's Advocate", exact: true }).check();
  await guardians.getByRole("checkbox", { name: "The Author's Advocate", exact: true }).check();
  await uncheckAll(dialog.getByRole("group", { name: "Simulated readers", exact: true }));
  await dialog.locator("[data-editorial-start]").click();
  await expect(dialog, "the run started: the launcher closed").toBeHidden({ timeout: 30_000 });

  const run = await runEnded(page);
  expect(ENDED, JSON.stringify(run.stop)).toContain(run.status);
  expect([run.config.participants.provocateurs, run.config.participants.guardians]).toEqual([["devils-advocate"], ["authors-advocate"]]);
  const ideas = run.rounds.flatMap((round) => round.ideas ?? []);
  const said = JSON.stringify({ status: run.status, stop: run.stop, rounds: run.rounds.map((round) => Object.keys(round)), ideas: ideas.map((idea) => idea.by), told: told.map((call) => call.tool) }).slice(0, 3000);
  expect(ideas.some((idea) => idea.by.role === "provocateur" && /(?:^|:)devils-advocate$/.test(idea.by.participant)), `the Provocateur's contribution: ${said}`).toBe(true);
  expect(ideas.some((idea) => idea.by.role === "guardian" && /(?:^|:)authors-advocate$/.test(idea.by.participant)), `the Guardian's contribution: ${said}`).toBe(true);
  expect(run.config.profiles?.map((profile) => profile.id).sort(), "the run recorded the profiles it used").toEqual(["guardian:authors-advocate", "provocateur:devils-advocate"]);

  // The run shows the two contributions apart, each with its family; the Guardian read the mandate the author gave it.
  await page.reload({ waitUntil: "domcontentloaded" });
  // An ended run is kept under «Ended runs», closed until the author opens it.
  await runs.locator("[data-editorial-history] > summary").click({ timeout: 30_000 });
  const item = runs.locator(`[data-editorial-run='${run.config.runId}']`);
  await expect(item).toBeVisible({ timeout: 30_000 });
  await item.getByRole("button", { name: /^Details/ }).click();
  await expect(item).toContainText("Provocateurs: The Devil's Advocate", { timeout: 30_000 });
  await expect(item).toContainText("Guardians: The Author's Advocate");
  await expect(item).toContainText("From The Devil's Advocate (Provocateur)");
  await expect(item).toContainText("From The Author's Advocate (Guardian)");
  const guardianCalls = told.filter((call) => call.tool === "editorial_guardian");
  expect(guardianCalls.length, told.map((call) => call.tool).join(", ")).toBeGreaterThan(0);
  expect(guardianCalls.every((call) => call.text.includes(MANDATE)), "the Guardian was asked with the mandate the author gave it").toBe(true);
  expect(told.some((call) => call.tool === "editorial_ideas" && call.text.includes("Devil's Advocate")), "the Provocateur was asked on its own").toBe(true);

  expect(github, "nothing went to GitHub").toEqual([]);
  expect(openAi, "every call went to the stub").toEqual([]);
});
