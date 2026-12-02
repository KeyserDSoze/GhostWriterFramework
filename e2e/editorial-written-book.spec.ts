import { expect, test, type Page } from "@playwright/test";
import { autopilotFacts, engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, waitForAutopilot, type SeedBook, type StubProvider } from "./helpers/autopilot";

// A74 — a written book worked on again, on a book kept on this device, with GitHub out of reach and a stub provider. The book has two written chapters
// and their entries in the Synopsis. In the configuration of the autopilot the author chooses «Alternative in drafts, I choose» for the prose, asks to
// work on what exists for chapter 1, reads the plan and starts it: the room writes chapter 1 again, the finals stay as they are and the drafts hold
// the alternative. On the chapter's page the draft is beside the final; the author lets the Director choose (one real, blind call): its recommendation
// is shown and nothing changes until she applies it. Then the final is the draft's text, and the old final is archived.

test.use({ serviceWorkers: "block" });
test.setTimeout(240_000);

const BOOK = { id: "book-editorial-written", repo: "e2e-local-editorial-written", name: "The Glass Harbor" };
const IDEA = "A glassmaker's daughter reads the lie the tide tells.";
const CHAPTERS = [
  { slug: "001-the-cellar", number: 1, title: "The Cellar", scene: "001-the-jars", sceneTitle: "The Jars", text: "The cellar was dry that night, and Mira counted the jars twice before she slept." },
  { slug: "002-the-wall", number: 2, title: "The Wall", scene: "001-the-crack", sceneTitle: "The Crack", text: "The wall held, and Orrin smiled at the crack as if it were an old friend." },
];
const [FIRST, SECOND] = CHAPTERS;
const DRAFT_PHRASE = "the second ledger smelled of brine";
const DRAFT = `Mira lifted the cover and ${DRAFT_PHRASE}: her father's hand filled the margins, and every figure in it was a tide he had lied about.`;
const RATIONALE = "The draft brings the ledger into the scene and keeps the voice of the book.";
const ENDED = ["cancelled", "failed", "budget_exhausted", "incomplete", "needs_human", "completed_proposed", "approved", "applied", "verified", "superseded"];

const chapterFile = (chapter: typeof FIRST) => `---\ntype: chapter\nid: chapter:${chapter.slug}\nnumber: ${chapter.number}\ntitle: ${chapter.title}\n---\n\n# ${chapter.title}\n`;
const sceneFile = (chapter: typeof FIRST) => `---\ntype: paragraph\nid: paragraph:${chapter.slug}:${chapter.scene}\nchapter: chapter:${chapter.slug}\nnumber: 1\ntitle: ${chapter.sceneTitle}\n---\n\n${chapter.text}\n`;
const finalsOf = (chapter: typeof FIRST) => ({ [`chapters/${chapter.slug}/chapter.md`]: chapterFile(chapter), [`chapters/${chapter.slug}/${chapter.scene}.md`]: sceneFile(chapter) });

/** The book, made in Node by the engine: its description, the entries of the two chapters in the Synopsis, and the two chapters written. */
async function writtenBook(): Promise<SeedBook> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0, title: BOOK.name }));
  await engine.writeOutlineBrief(store, { idea: IDEA });
  await store.commit(CHAPTERS.map((chapter) => ({ path: engine.outlineChapterPath(chapter.number), content: engine.serializeOutlineChapter({ number: chapter.number, title: chapter.title, body: `Chapter ${chapter.number} of the plan: ${chapter.text}`, origin: "author" }), expectedHash: null })), "The author's Synopsis");
  return { ...BOOK, files: { ...store.toObject(), ...finalsOf(FIRST), ...finalsOf(SECOND) } };
}

/** The prose an editorial run's Ghostwriter returns: every scene the request lists (`=== SCENE n [key]: title`), written again; any other version is the engine's fake. */
function editorialVersion(user: string): unknown {
  if (/preset ([a-z-]+), mode/.exec(user)?.[1] !== "chapter-writing") return undefined;
  const scenes = new Map<string, { key: string; number: number; title: string }>();
  for (const match of user.matchAll(/=== SCENE (\d+) \[([^\]]+)\]: ([^\n]*)/g)) if (!scenes.has(match[2])) scenes.set(match[2], { key: match[2], number: Number(match[1]), title: match[3].trim() });
  return { unchanged: false, rationale: "The ledger enters the scene.", changes: ["The scene is written again around the ledger."], version: { scenes: [...scenes.values()].map((scene) => ({ ...scene, mode: "rewrite", text: DRAFT })) } };
}

/**
 * The Director's blind choice between the two versions (`VERSION A` and `VERSION B`, in an order the seed decides): it picks the one that holds the
 * draft's phrase, so that the recommendation is the draft whatever the order.
 */
function directorChoice(user: string): unknown {
  const a = user.indexOf("VERSION A");
  const b = user.indexOf("VERSION B");
  const draft = a >= 0 && b > a && user.slice(a, b).includes(DRAFT_PHRASE) ? "A" : "B";
  const current = draft === "A" ? "B" : "A";
  return {
    choice: draft,
    rationale: RATIONALE,
    strengths: { [draft]: ["The ledger enters the story"], [current]: ["A quiet opening"] },
    weaknesses: { [draft]: [], [current]: ["Nothing happens in the cellar"] },
    risks: ["The ledger must pay off later."],
    evidence: [{ version: draft, quote: DRAFT_PHRASE }],
    decision_applicable: true,
  };
}

function watchGitHub(page: Page): string[] {
  const requests: string[] = [];
  page.on("request", (request) => { if (/^https:\/\/(?:api\.)?github\.com\//.test(request.url())) requests.push(`${request.method()} ${request.url()}`); });
  void page.route(/^https:\/\/(?:api\.)?github\.com\//, (route) => route.abort("internetdisconnected"));
  return requests;
}

/** An editorial run of the book as its `run.json` says it. */
interface RunFile {
  status: string;
  stop?: { code: string; message: string };
  config: { runId: string; preset: string; mode: string; apply: string; scope: { kind: string; chapter?: number } };
}

async function editorialRuns(page: Page): Promise<RunFile[]> {
  return (await filesUnder(page, BOOK.repo, "editorial/runs/")).filter((file) => /^editorial\/runs\/[^/]+\/run\.json$/.test(file.path)).map((file) => JSON.parse(file.text) as RunFile);
}

/** Waits for the first editorial run of the book to end, and fails with what its file and the autopilot say when it does not. */
async function runEnded(page: Page, timeout = 150_000): Promise<RunFile> {
  const started = Date.now();
  let run: RunFile | undefined;
  while (Date.now() - started < timeout) {
    [run] = await editorialRuns(page);
    if (run && ENDED.includes(run.status)) return run;
    const facts = await autopilotFacts(page, BOOK.repo);
    if (facts?.status === "error" || facts?.status === "waiting-author") throw new Error(`The autopilot stopped (${facts.status}) before the editorial run ended: ${JSON.stringify({ facts, run })}`);
    await page.waitForTimeout(500);
  }
  throw new Error(`The editorial run did not end: ${JSON.stringify(run ?? null)}`);
}

/** The texts of the book's files under a folder, by path. */
async function textsUnder(page: Page, prefix: string): Promise<Record<string, string>> {
  return Object.fromEntries((await filesUnder(page, BOOK.repo, prefix)).map((file) => [file.path, file.text]));
}

let ai: StubProvider;
test.beforeAll(async () => {
  ai = await startProvider({ answers: { editorial_version: (user) => editorialVersion(user), director_version_choice: (user) => directorChoice(user) } });
});
test.afterAll(async () => { await ai.close(); });

test("a written chapter worked on again: an alternative in the drafts, the finals untouched, the Director's choice applied only when the author says so", async ({ page }) => {
  const github = watchGitHub(page);
  const book = await writtenBook();
  const { openAi } = await seed(page, settingsOf(ai.url, [book]), [book]);
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);

  // 1. The configuration of the autopilot: what is done with what exists. The prose: an alternative in the drafts, the author chooses.
  await page.goto(`app/books/${BOOK.id}/autopilot/settings`, { waitUntil: "domcontentloaded" });
  await page.locator("#autopilot-tab-review").click();
  await expect(page.getByRole("heading", { name: "What already exists", exact: true })).toBeVisible({ timeout: 30_000 });
  const prosePolicy = page.getByRole("group", { name: "Prose of the written chapters", exact: true }).getByRole("radio", { name: "Alternative in drafts, I choose", exact: true });
  await prosePolicy.check();
  await expect(prosePolicy).toBeChecked();

  // «Work on what exists» for chapter 1 only: the plan first, which writes nothing; then it starts.
  const existing = page.locator("[data-existing-run]");
  await expect(existing.getByRole("heading", { name: "Work on what exists" })).toBeVisible();
  await existing.getByRole("checkbox", { name: `Chapter 1: ${FIRST.title}`, exact: true }).check();
  await expect(existing.getByRole("checkbox", { name: `Chapter 2: ${SECOND.title}`, exact: true })).not.toBeChecked();
  await existing.getByRole("button", { name: "Show the plan", exact: true }).click();
  const plan = existing.locator("[data-existing-plan]");
  await expect(plan).toContainText(/1 editorial runs, from \d+ to \d+ calls in all\./, { timeout: 30_000 });
  await expect(plan.getByRole("listitem")).toHaveText([/^The prose of chapter 1: an alternative in drafts that you choose \(\d+–\d+ calls\)\.$/]);
  await expect(plan.getByRole("checkbox"), "nothing is applied without her choice: no authorisation is asked").toHaveCount(0);
  expect(await editorialRuns(page), "the plan writes nothing").toEqual([]);
  await plan.getByRole("button", { name: "Start 1 runs", exact: true }).click();
  await expect(existing.getByText("1 editorial runs started: follow them in the Studio and in the autopilot.")).toBeVisible({ timeout: 30_000 });

  // The run ends with an alternative in the drafts: the finals of both chapters are untouched.
  const run = await runEnded(page);
  expect(["completed_proposed", "approved"], JSON.stringify(run.stop)).toContain(run.status);
  expect([run.config.preset, run.config.mode, run.config.scope.chapter, run.config.apply]).toEqual(["chapter-writing", "rewrite", 1, "ask"]);
  await waitForAutopilot(page, BOOK.repo, ["paused"], 60_000);
  expect(await textsUnder(page, "chapters/"), "the finals are untouched").toEqual({ ...finalsOf(FIRST), ...finalsOf(SECOND) });
  const drafts = await textsUnder(page, "drafts/");
  expect(Object.keys(drafts).sort(), "the alternative of chapter 1 is in its drafts, and chapter 2 has none").toEqual([`drafts/${FIRST.slug}/${FIRST.scene}.md`, `drafts/${FIRST.slug}/chapter.md`]);
  const candidate = /^candidate: (\S+)$/m.exec(drafts[`drafts/${FIRST.slug}/chapter.md`])?.[1];
  expect(candidate, "the draft of the chapter names its candidate").toBeTruthy();
  expect(drafts[`drafts/${FIRST.slug}/chapter.md`]).toContain(`run: ${run.config.runId}`);
  expect(drafts[`drafts/${FIRST.slug}/${FIRST.scene}.md`]).toContain(`candidate: ${candidate}`);
  expect(drafts[`drafts/${FIRST.slug}/${FIRST.scene}.md`]).toContain(DRAFT);

  // 2. The chapter's page: the draft beside the final.
  await page.goto(`app/books/${BOOK.id}/chapters/${FIRST.slug}`, { waitUntil: "domcontentloaded" });
  const panel = page.locator("[data-prose-drafts]");
  await expect(panel.getByRole("heading", { name: "A draft of this chapter waits for your choice" })).toBeVisible({ timeout: 30_000 });
  await expect(panel.locator("[data-prose-badge]")).toHaveAttribute("data-prose-badge", "pending");
  await expect(panel.locator("[data-prose-meta]")).toContainText("Proposed by an editorial run");
  const row = panel.locator(`[data-prose-scene='${FIRST.scene}']`);
  await expect(row.locator("[data-version='final'] [data-version-text]")).toContainText(FIRST.text);
  await expect(row.locator("[data-version='draft'] [data-version-text]")).toContainText(DRAFT);

  // «Let the Director choose»: one blind call, and a recommendation that applies nothing by itself.
  const choices = () => ai.asked.filter((tool) => tool === "director_version_choice").length;
  expect(choices(), "the run never asked the Director to choose").toBe(0);
  await panel.locator("[data-prose-action='director']").click();
  const recommendation = panel.locator("[data-director-panel='ready']");
  await expect(recommendation).toBeVisible({ timeout: 30_000 });
  await expect(recommendation.locator("[data-director-choice]")).toHaveAttribute("data-director-choice", "draft");
  await expect(recommendation.locator("[data-director-choice]")).toHaveText("Use the draft");
  await expect(recommendation).toContainText(RATIONALE);
  await expect(recommendation).toContainText("The Director read the two versions without knowing which one is in the book.");
  expect(choices(), "one real call of the Director").toBe(1);
  expect(await textsUnder(page, `chapters/${FIRST.slug}/`), "nothing is applied before the author applies the choice").toEqual(finalsOf(FIRST));
  expect(await textsUnder(page, "history/prose/")).toEqual({});

  // Applied: the final is the draft's text, with all its frontmatter; the old final is archived as it was, and stays in the drafts.
  await recommendation.getByRole("button", { name: "Apply the Director's choice", exact: true }).click();
  await expect(panel.locator("[data-prose-outcome='directorUsed']")).toHaveText("The Director's choice is applied: the chapter now has the draft's text, and the previous texts are archived.", { timeout: 30_000 });
  expect(choices(), "applying the choice asks nothing more").toBe(1);
  const finalPath = `chapters/${FIRST.slug}/${FIRST.scene}.md`;
  const final = (await textsUnder(page, finalPath))[finalPath];
  expect(final, "the final is the draft's text").toContain(DRAFT);
  expect(final).not.toContain(FIRST.text);
  expect(final, "with every key of its frontmatter").toMatch(new RegExp(`^---\\ntype: paragraph\\nid: paragraph:${FIRST.slug}:${FIRST.scene}\\nchapter: chapter:${FIRST.slug}\\nnumber: 1\\ntitle: ${FIRST.sceneTitle}\\n---\\n`));
  const archive = await textsUnder(page, `history/prose/${FIRST.slug}/${FIRST.scene}/`);
  expect(Object.values(archive), "the old final is archived as it was").toEqual([sceneFile(FIRST)]);
  const slot = (await textsUnder(page, `drafts/${FIRST.slug}/${FIRST.scene}.md`))[`drafts/${FIRST.slug}/${FIRST.scene}.md`];
  expect(slot, "and it stays in the drafts").toContain(FIRST.text);
  expect(slot).toContain("origin: previous-final");
  expect(slot).toContain(`replaced_by: ${candidate}`);
  expect(await textsUnder(page, `chapters/${SECOND.slug}/`), "chapter 2 is untouched").toEqual(finalsOf(SECOND));

  expect(github, "no request went to GitHub").toEqual([]);
  expect(openAi).toEqual([]);
});
