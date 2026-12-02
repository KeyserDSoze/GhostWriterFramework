import { expect, test, type Locator, type Page } from "@playwright/test";
import { engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, type SeedBook, type StubProvider } from "./helpers/autopilot";

// The Copilot does what the three environments do (mandate 2 §10), on a book kept on this device with GitHub out of reach and a fake provider: the author
// asks in words, the model calls a tool of the environments (its turn is the forced function `copilot_turn`), the panel shows the change as a card with the
// persistent instructions that apply, nothing is written before the author confirms, and once confirmed the same services as the pages do it — the
// chapter's entry of the Synopsis consolidated (its ledger and baseline), a Script proposal written by the Scripting's own request (one call, never a
// Script overwritten), a scoped editorial run created in the book.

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

/** The Copilot's turn, by the author's words: one tool of the environments each time. */
const ASK = { consolidate: "Consolidate the design of chapter 1", script: "Write the Script of chapter 1", run: "Start an editorial run on chapter 1" };

function turn(user: string) {
  if (user.includes(ASK.consolidate)) return { reply: "I propose to consolidate the entry of chapter 1.", calls: [{ tool: "consolidate-units", args: { level: "design", chapters: [1] } }] };
  if (user.includes(ASK.script)) return { reply: "I propose a Script for the scene of chapter 1.", calls: [{ tool: "generate-script-proposal", args: { chapter: 1 } }] };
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

async function openCopilot(page: Page): Promise<{ panel: Locator; github: string[]; ask: (words: string) => Promise<Locator> }> {
  const github = watchGitHub(page);
  const seeded = await book();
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
