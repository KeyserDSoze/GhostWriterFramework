import { expect, test, type Locator, type Page } from "@playwright/test";
import { engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, type SeedBook, type StubProvider } from "./helpers/autopilot";

// The Copilot does what the three environments do (mandate 2 §10), on a book kept on this device with GitHub out of reach and a fake provider: the author
// asks in words, the model calls a tool of the environments (its turn is the forced function `copilot_turn`), the panel shows the change as a card with the
// persistent instructions that apply, nothing is written before the author confirms, and once confirmed the same services as the pages do it — the
// chapter's entry of the Synopsis consolidated (its ledger and baseline), a Script proposal written by the Scripting's own request (one call, never a
// Script overwritten), a scoped editorial run created in the book; and the controls the Studio has — cancel or resume a run, restore a version of the Design history —
// each a card with the status or the files as they are now and as they will be, nothing done before the author confirms.

test.use({ serviceWorkers: "block" });

const BOOK = { id: "book-environments", repo: "e2e-local-environments", name: "The Glass Harbor" };
const UID = "ch-gate0000001";
const SLUG = "001-the-gate";
const SCRIPT = (title: string) => `{section title="${title}" id=b-${title.toLowerCase().replace(/\s+/g, "-")}\n  [action] Mira moves through ${title.toLowerCase()}.\n  [emotion] cold\n}`;

async function book(): Promise<SeedBook> {
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore({
    ...seedBookFiles({ title: BOOK.name }),
    "outline/chapters/001.md": `---\ntype: outline-chapter\nid: outline-chapter:001\nnumber: 1\ntitle: The Gate\norigin: author\nuid: ${UID}\n---\n\nMira comes home and finds the gate shut.\n`,
    [`chapters/${SLUG}/chapter.md`]: `---\ntype: chapter\nid: chapter:${SLUG}\nnumber: 1\ntitle: The Gate\nuid: ${UID}\n---\n\n# The Gate\n`,
    [`chapters/${SLUG}/001-arrival.md`]: `---\ntype: paragraph\nid: paragraph:${SLUG}:001-arrival\nchapter: chapter:${SLUG}\nnumber: 1\ntitle: Arrival\nuid: sc-arrival0001\n---\n\nMira walks to the gate.\n`,
    "editorial/instructions.md": ["---", "type: instructions", "id: editorial:instructions", "instructions:", "  - id: in-001", "    scope: chapter", `    target: chapter:${UID}`, "    label: Chapter 1 — The Gate", "    text: Mira never raises her voice.", "    status: active", "    by: author", "    created: 2026-12-01T10:00:00.000Z", "    updated: 2026-12-01T10:00:00.000Z", "    rev: 1", "---", ""].join("\n"),
  });
  return { ...BOOK, files: store.toObject() };
}

const SAVED_AT = "2026-11-02T10:15:00.000Z";
const OUTLINE_OLD = `---\ntype: outline-chapter\nid: outline-chapter:001\nnumber: 1\ntitle: The Gate\norigin: author\nuid: ${UID}\n---\n\nMira comes home and finds the gate shut.\n`;
const OUTLINE_NEW = `---\ntype: outline-chapter\nid: outline-chapter:001\nnumber: 1\ntitle: The Gate\norigin: author\nuid: ${UID}\n---\n\nMira never comes home.\n`;

/** The ids of the runs the book of the Studio cases has: one waiting to start, one paused. */
const studio = { queued: "", paused: "" };

/** A book whose Studio has two runs (one waiting, one paused) and a saved version of the Design history older than the Synopsis entry. */
async function studioBook(): Promise<SeedBook> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore } = await engineModule("testing/index.js");
  const base = await book();
  const store = new MemoryBookStore(base.files);
  const now = () => new Date("2026-12-01T09:00:00.000Z");
  const request = { preset: "brainstorm", mode: "refine", scope: { kind: "book", ref: "book:self", label: "The book" }, rounds: { count: 1, mode: "exact" }, participants: { provocateurs: [], guardians: [], readers: [], auditors: [] } };
  const queued = await engine.createEditorialRun({ store, now }, request, { createdBy: "author" });
  const paused = await engine.createEditorialRun({ store, now }, request, { createdBy: "author" });
  if (!queued.state || !paused.state) throw new Error("The runs of the fixture could not be made.");
  studio.queued = queued.state.config.runId;
  studio.paused = paused.state.config.runId;
  const pausedPath = engine.runStatePath(studio.paused);
  const file = await store.read(pausedPath);
  await store.commit([{ path: pausedPath, content: `${JSON.stringify({ ...JSON.parse(file.content), status: "paused" }, null, 2)}\n`, expectedHash: file.hash }], "Pause the run");
  const version = engine.designSnapshotChange([{ path: "outline/chapters/001.md", content: OUTLINE_OLD }], { at: SAVED_AT, reason: "request" });
  await store.commit([version], "Save a version");
  const entry = await store.read("outline/chapters/001.md");
  await store.commit([{ path: "outline/chapters/001.md", content: OUTLINE_NEW, expectedHash: entry.hash }], "The author rewrites the entry");
  return { ...base, files: store.toObject() };
}

/** The Copilot's turn, by the author's words: one tool of the environments each time. */
const ASK = { consolidate: "Consolidate the design of chapter 1", script: "Write the Script of chapter 1", run: "Start an editorial run on chapter 1", cancel: "Cancel the waiting run of the Studio", resume: "Resume the paused run of the Studio", restore: "Restore the saved version of the Synopsis" };

function turn(user: string) {
  if (user.includes(ASK.consolidate)) return { reply: "I propose to consolidate the entry of chapter 1.", calls: [{ tool: "consolidate-units", args: { level: "design", chapters: [1] } }] };
  if (user.includes(ASK.script)) return { reply: "I propose a Script for the scene of chapter 1.", calls: [{ tool: "generate-script-proposal", args: { chapter: 1 } }] };
  if (user.includes(ASK.cancel)) return { reply: "I propose to cancel the waiting run.", calls: [{ tool: "control-run", args: { run: studio.queued, action: "cancel" } }] };
  if (user.includes(ASK.resume)) return { reply: "I propose to resume the paused run.", calls: [{ tool: "control-run", args: { run: studio.paused, action: "resume" } }] };
  if (user.includes(ASK.restore)) return { reply: "I propose to restore that version.", calls: [{ tool: "restore-design-version", args: { version: SAVED_AT } }] };
  if (user.includes(ASK.run)) return { reply: "I propose a run on chapter 1.", calls: [{ tool: "start-editorial-run", args: { preset: "chapter-design", chapters: [1], rounds: 1, objective: "Sharpen the gate." } }] };
  return { reply: "Done.", calls: [] };
}

let ai: StubProvider;
test.beforeAll(async () => {
  ai = await startProvider({
    answers: {
      copilot_turn: (user) => turn(user),
      script_scenes: (user) => ({ rationale: "The gate, cold.", scenes: [...user.matchAll(/^- \[([^\]]+)\] scene (\d+): ([^\n(]+?)(?: \(|$)/gm)].map((match) => ({ key: match[1], number: Number(match[2]), title: match[3].trim(), mode: "rewrite", script: SCRIPT(match[3].trim()) })) }),
    },
  });
});
test.afterAll(async () => { await ai.close(); });

function watchGitHub(page: Page): string[] {
  const requests: string[] = [];
  page.on("request", (request) => { if (/^https:\/\/(?:api\.)?github\.com\//.test(request.url())) requests.push(`${request.method()} ${request.url()}`); });
  void page.route(/^https:\/\/(?:api\.)?github\.com\//, (route) => route.abort("internetdisconnected"));
  return requests;
}

async function openCopilot(page: Page, make: () => Promise<SeedBook> = book): Promise<{ panel: Locator; github: string[]; ask: (words: string) => Promise<Locator> }> {
  const github = watchGitHub(page);
  const seeded = await make();
  await seed(page, settingsOf(ai.url, [seeded]), [seeded]);
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  await page.goto(`app/books/${BOOK.id}/chapters/${SLUG}`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Copilot", exact: true }).click();
  const panel = page.locator('[data-assistant-mode="copilot"]');
  await expect(panel).toBeVisible();
  return {
    panel,
    github,
    ask: async (words: string) => {
      await panel.locator("textarea").fill(words);
      await panel.getByRole("button", { name: "Send" }).click();
      return panel.locator("section[data-environment-action]").last();
    },
  };
}

test("the Copilot consolidates a chapter's entry of the Synopsis once the author confirms the card, with the chapter's instructions shown", async ({ page }) => {
  const { panel, ask, github } = await openCopilot(page);
  const before = ai.asked.length;
  const card = await ask(ASK.consolidate);
  await expect(card).toHaveAttribute("data-environment-action", "consolidate-units", { timeout: 30_000 });
  // The message says what the change is, unit by unit; the card below it, the instructions that apply and the author's choice.
  await expect(panel).toContainText("Chapter 1 — The Gate: will be consolidated");
  await expect(card.locator("[data-environment-instructions]")).toContainText("Mira never raises her voice.");
  expect(await filesUnder(page, BOOK.repo, "editorial/consolidation/"), "nothing is written before the author confirms").toEqual([]);

  await card.getByRole("button", { name: "Consolidate" }).click();
  await expect(card).toHaveAttribute("data-environment-outcome", "done", { timeout: 30_000 });
  await expect(card.getByRole("status")).toContainText("consolidated");
  const ledger = (await filesUnder(page, BOOK.repo, "editorial/consolidation/")).map((file) => file.path);
  expect(ledger).toContain("editorial/consolidation/design.yml");
  expect(ai.asked.slice(before), "a consolidation calls no AI but the Copilot's turn").toEqual(["copilot_turn"]);
  expect(github, "no request went to GitHub").toEqual([]);
});

test("the Copilot proposes a Script from the Synopsis: one request of the Scripting once confirmed, a proposal written and no Script overwritten", async ({ page }) => {
  const { panel, ask, github } = await openCopilot(page);
  const before = ai.asked.length;
  const card = await ask(ASK.script);
  await expect(card).toHaveAttribute("data-environment-action", "generate-script-proposal", { timeout: 30_000 });
  await expect(panel).toContainText("Scene 1: Arrival");
  await expect(card.locator("[data-environment-instructions]")).toContainText("Mira never raises her voice.");
  expect(ai.asked.slice(before)).toEqual(["copilot_turn"]);

  await card.getByRole("button", { name: "Write the Scripts" }).click();
  await expect(card).toHaveAttribute("data-environment-outcome", "done", { timeout: 60_000 });
  expect(ai.asked.slice(before)).toEqual(["copilot_turn", "script_scenes"]);
  expect((await filesUnder(page, BOOK.repo, "editorial/candidates/script/")).length).toBeGreaterThan(0);
  expect(await filesUnder(page, BOOK.repo, "scripts/"), "no Script is written by a proposal").toEqual([]);
  expect(github, "no request went to GitHub").toEqual([]);
});

test("the Copilot starts a scoped editorial run on a chapter once the author confirms, the run created in the book", async ({ page }) => {
  const { panel, ask, github } = await openCopilot(page);
  const card = await ask(ASK.run);
  await expect(card).toHaveAttribute("data-environment-action", "start-editorial-run", { timeout: 30_000 });
  await expect(panel).toContainText("Objective: Sharpen the gate.");
  await expect(card).toContainText(/About \d+–\d+ AI calls/);
  expect(await filesUnder(page, BOOK.repo, "editorial/runs/"), "no run before the author confirms").toEqual([]);

  await card.getByRole("button", { name: "Start" }).click();
  await expect(card).toHaveAttribute("data-environment-outcome", "done", { timeout: 60_000 });
  await expect(card.getByRole("status")).toContainText(/Run \S+ created/);
  expect((await filesUnder(page, BOOK.repo, "editorial/runs/")).some((file) => file.path.endsWith("/run.json"))).toBe(true);
  expect(github, "no request went to GitHub").toEqual([]);
});

const runStatus = async (page: Page, runId: string) => JSON.parse((await filesUnder(page, BOOK.repo, `editorial/runs/${runId}/`)).find((file) => file.path.endsWith("/run.json"))!.text).status as string;

test("the Copilot cancels a run of the Studio: a card with its status as it is now and as it will be, the run cancelled only once the author confirms", async ({ page }) => {
  const { ask, github } = await openCopilot(page, studioBook);
  const before = ai.asked.length;
  const card = await ask(ASK.cancel);
  await expect(card).toHaveAttribute("data-environment-action", "control-run", { timeout: 30_000 });
  const change = card.locator("[data-environment-change]").first();
  await expect(change).toContainText("Waiting to start");
  await expect(change).toContainText("cancelled");
  // Cancelling spends nothing: the card carries no calls and no money.
  await expect(card).not.toContainText(/AI calls|AI credits/);
  expect(await runStatus(page, studio.queued), "nothing is cancelled before the author confirms").toBe("queued");

  await card.getByRole("button", { name: "Cancel the run", exact: true }).click();
  await expect(card).toHaveAttribute("data-environment-outcome", "done", { timeout: 30_000 });
  expect(await runStatus(page, studio.queued)).toBe("cancelled");
  expect(await runStatus(page, studio.paused), "the other run is untouched").toBe("paused");
  expect(ai.asked.slice(before), "cancelling calls no AI but the Copilot's turn").toEqual(["copilot_turn"]);
  expect(github, "no request went to GitHub").toEqual([]);
});

test("the Copilot resumes a paused run: the card says the calls and the money of the run at the most, and the run goes on only after the confirmation", async ({ page }) => {
  const { ask } = await openCopilot(page, studioBook);
  const card = await ask(ASK.resume);
  await expect(card).toHaveAttribute("data-environment-action", "control-run", { timeout: 30_000 });
  await expect(card.locator("[data-environment-change]").first()).toContainText("Paused");
  await expect(card).toContainText(/About \d+–\d+ AI calls for the whole run/);
  await expect(card).toContainText(/AI credits|cannot be estimated/);
  expect(await runStatus(page, studio.paused), "nothing is resumed before the author confirms").toBe("paused");

  await card.getByRole("button", { name: "Resume it", exact: true }).click();
  await expect(card).toHaveAttribute("data-environment-outcome", /done|refused/, { timeout: 60_000 });
  // The engine wrote the resumption first; whether the autopilot of this tab could take it on is said in the card.
  expect(await runStatus(page, studio.paused)).not.toBe("paused");
});

test("the Copilot restores a version of the Design history: every file that changes as it is now and as the version has it, the entry back only after the confirmation, the present kept first", async ({ page }) => {
  const { panel, ask, github } = await openCopilot(page, studioBook);
  const before = ai.asked.length;
  const card = await ask(ASK.restore);
  await expect(card).toHaveAttribute("data-environment-action", "restore-design-version", { timeout: 30_000 });
  await expect(panel).toContainText("outline/chapters/001.md");
  const change = card.locator("[data-environment-change]").first();
  await expect(change).toContainText("Mira never comes home.");
  await expect(change).toContainText("Mira comes home and finds the gate shut.");
  await expect(card).toContainText("No AI is called");
  const entry = async () => (await filesUnder(page, BOOK.repo, "outline/chapters/")).find((file) => file.path === "outline/chapters/001.md")!.text;
  expect(await entry(), "nothing is restored before the author confirms").toBe(OUTLINE_NEW);

  await card.getByRole("button", { name: "Restore this version", exact: true }).click();
  await expect(card).toHaveAttribute("data-environment-outcome", "done", { timeout: 30_000 });
  expect(await entry()).toBe(OUTLINE_OLD);
  const kept = (await filesUnder(page, BOOK.repo, "history/design/")).filter((file) => file.path.endsWith("-restore.json"));
  expect(kept, "the files as they were are a version of their own").toHaveLength(1);
  expect(JSON.parse(kept[0].text).files["outline/chapters/001.md"]).toBe(OUTLINE_NEW);
  expect(ai.asked.slice(before), "a restore calls no AI but the Copilot's turn").toEqual(["copilot_turn"]);
  expect(github, "no request went to GitHub").toEqual([]);
});
