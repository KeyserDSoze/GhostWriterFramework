import { expect, test, type Page } from "@playwright/test";
import { autopilotFacts, engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, waitForAutopilot, type SeedBook, type StubProvider } from "./helpers/autopilot";

// B04/B34 (mandate 2 §5.2, §9): the selective autopilot on a written book of four chapters kept on this device, with GitHub out of reach and a stub
// provider. In the configuration of the autopilot («Chosen units») the author picks chapters 2 and 3 and the Writing phase; their designs are
// consolidated, so the plan works on them (the others have no item); the autopilot writes a proposal of the prose of each, and nothing else: the
// finals of 2 and 3 stay as they are until the author chooses, and chapters 1 and 4 — their entries, their folders — are byte for byte as they were.

test.use({ serviceWorkers: "block" });
test.setTimeout(240_000);

const BOOK = { id: "book-selective-b04", repo: "e2e-local-selective-b04", name: "The Glass Harbor" };
const CHAPTERS = [
  { slug: "001-gate", number: 1, title: "The Gate", uid: "ch-select000001" },
  { slug: "002-pier", number: 2, title: "The Pier", uid: "ch-select000002" },
  { slug: "003-storm", number: 3, title: "The Storm", uid: "ch-select000003" },
  { slug: "004-light", number: 4, title: "The Light", uid: "ch-select000004" },
];
const ENDED = ["cancelled", "failed", "budget_exhausted", "incomplete", "needs_human", "completed_proposed", "approved", "applied", "verified", "superseded"];
const REWRITTEN = "The tide came in twice that night, and the town pretended it had come once.";

async function book(): Promise<SeedBook> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const files: Record<string, string> = { ...seedBookFiles({ title: BOOK.name }) };
  for (const chapter of CHAPTERS) {
    files[engine.outlineChapterPath(chapter.number)] = engine.serializeOutlineChapter({ number: chapter.number, title: chapter.title, body: `What happens in chapter ${chapter.number}.`, origin: "author", frontmatter: { uid: chapter.uid } });
    files[`chapters/${chapter.slug}/chapter.md`] = `---\ntype: chapter\nid: chapter:${chapter.slug}\nnumber: ${chapter.number}\ntitle: ${chapter.title}\nuid: ${chapter.uid}\n---\n\n# ${chapter.title}\n`;
    files[`chapters/${chapter.slug}/001-scene.md`] = `---\ntype: paragraph\nid: paragraph:${chapter.slug}:001-scene\nchapter: chapter:${chapter.slug}\nnumber: 1\ntitle: Scene\n---\n\nThe prose of chapter ${chapter.number}, as the author wrote it.\n`;
  }
  const store = new MemoryBookStore(files);
  // The author consolidated the designs of chapters 2 and 3: the Writing builds on them.
  const outline = await engine.loadOutline(store, await engine.loadBookSnapshot(store));
  await engine.consolidateUnits(store, { level: "design", units: engine.designUnits(outline).filter((unit: { chapter?: number }) => unit.chapter === 2 || unit.chapter === 3), now: new Date("2026-12-02T10:00:00.000Z") });
  return { ...BOOK, files: store.toObject() };
}

/** The prose an editorial run's Ghostwriter returns: every scene the request lists, written again; any other version is the engine's fake. */
function editorialVersion(user: string): unknown {
  if (/preset ([a-z-]+), mode/.exec(user)?.[1] !== "chapter-writing") return undefined;
  const scenes = new Map<string, { key: string; number: number; title: string }>();
  for (const match of user.matchAll(/=== SCENE (\d+) \[([^\]]+)\]: ([^\n]*)/g)) if (!scenes.has(match[2])) scenes.set(match[2], { key: match[2], number: Number(match[1]), title: match[3].trim() });
  return { unchanged: false, rationale: "The tide enters the scene.", changes: ["The scene is written again around the tide."], version: { scenes: [...scenes.values()].map((scene) => ({ ...scene, mode: "rewrite", text: REWRITTEN })) } };
}

function watchGitHub(page: Page): string[] {
  const requests: string[] = [];
  page.on("request", (request) => { if (/^https:\/\/(?:api\.)?github\.com\//.test(request.url())) requests.push(`${request.method()} ${request.url()}`); });
  void page.route(/^https:\/\/(?:api\.)?github\.com\//, (route) => route.abort("internetdisconnected"));
  return requests;
}

async function texts(page: Page, prefix: string): Promise<Record<string, string>> {
  return Object.fromEntries((await filesUnder(page, BOOK.repo, prefix)).map((file) => [file.path, file.text]));
}

/** The files of the chapters given: their entries and their folders. */
async function chapterFiles(page: Page, numbers: number[]): Promise<Record<string, string>> {
  const all = { ...(await texts(page, "outline/chapters/")), ...(await texts(page, "chapters/")), ...(await texts(page, "drafts/")), ...(await texts(page, "scripts/")) };
  const chosen = CHAPTERS.filter((chapter) => numbers.includes(chapter.number));
  return Object.fromEntries(Object.entries(all).filter(([path]) => chosen.some((chapter) => path === `outline/chapters/00${chapter.number}.md` || path.includes(`/${chapter.slug}/`))).sort(([left], [right]) => left.localeCompare(right)));
}

interface RunFile { status: string; config: { preset: string; mode: string; apply: string; scope: { chapter?: number } } }

async function runsEnded(page: Page, count: number, timeout = 180_000): Promise<RunFile[]> {
  const started = Date.now();
  let runs: RunFile[] = [];
  while (Date.now() - started < timeout) {
    runs = (await filesUnder(page, BOOK.repo, "editorial/runs/")).filter((file) => /^editorial\/runs\/[^/]+\/run\.json$/.test(file.path)).map((file) => JSON.parse(file.text) as RunFile);
    if (runs.length === count && runs.every((run) => ENDED.includes(run.status))) return runs;
    const facts = await autopilotFacts(page, BOOK.repo);
    if (facts?.status === "error") throw new Error(`The autopilot stopped with an error: ${JSON.stringify({ facts, runs })}`);
    await page.waitForTimeout(500);
  }
  throw new Error(`The runs did not end: ${JSON.stringify(runs)}`);
}

let ai: StubProvider;
test.beforeAll(async () => { ai = await startProvider({ answers: { editorial_version: (user) => editorialVersion(user) } }); });
test.afterAll(async () => { await ai.close(); });

test("B04/B34: the autopilot on chapters 2 and 3 only, in Writing: a proposal of each, and chapters 1 and 4 byte for byte as they were", async ({ page }) => {
  const github = watchGitHub(page);
  const seeded = await book();
  const { openAi } = await seed(page, settingsOf(ai.url, [seeded]), [seeded]);
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  const untouched = await chapterFiles(page, [1, 4]);
  const finals = await texts(page, "chapters/");

  // «Chosen units», opened with the chapters and the phase in its address (as the environments link to it).
  await page.goto(`app/books/${BOOK.id}/autopilot/settings?units=2,3&phases=writing#autopilot-selective`, { waitUntil: "domcontentloaded" });
  const card = page.locator("[data-selective-run]");
  await expect(card.getByRole("heading", { name: "Work on chosen units" })).toBeVisible({ timeout: 30_000 });
  await expect(card.getByRole("checkbox", { name: "Chapter 2 — The Pier", exact: true })).toBeChecked();
  await expect(card.getByRole("checkbox", { name: "Chapter 3 — The Storm", exact: true })).toBeChecked();
  await expect(card.getByRole("checkbox", { name: "Chapter 1 — The Gate", exact: true })).not.toBeChecked();
  await expect(card.getByRole("checkbox", { name: "Writing (the prose, as proposals)", exact: true })).toBeChecked();
  await card.getByRole("radio", { name: "A lean room: the materializer, the readers and the Director", exact: true }).check();
  await card.getByLabel("Quality target (readers' score, 1–10)", { exact: true }).fill("8");
  await card.getByRole("button", { name: "Prepare the plan", exact: true }).click();

  // The plan: the prose of 2 and 3 rewritten as proposals that the author chooses; nothing of 1 and 4; nothing written yet.
  const plan = card.locator("[data-selective-plan]");
  await expect(plan.locator("[data-selective-item='run']")).toHaveCount(2, { timeout: 30_000 });
  await expect(plan).toContainText("The prose of chapter 2: The Pier: rewritten as a proposal, you choose");
  await expect(plan).toContainText("The prose of chapter 3: The Storm: rewritten as a proposal, you choose");
  await expect(plan).not.toContainText("chapter 1");
  await expect(plan).not.toContainText("chapter 4");
  expect(await texts(page, "editorial/runs/"), "the plan writes nothing").toEqual({});
  await plan.getByRole("button", { name: "Start the autopilot (2 runs)", exact: true }).click();
  await expect(card.getByText("The autopilot is working on the chosen units: 2 runs now.")).toBeVisible({ timeout: 30_000 });

  // Two runs, one per chosen chapter, each with the author's target; they end with a proposal of the prose.
  const runs = await runsEnded(page, 2);
  expect(runs.map((run) => [run.config.preset, run.config.mode, run.config.scope.chapter, run.config.apply]).sort()).toEqual([["chapter-writing", "rewrite", 2, "ask"], ["chapter-writing", "rewrite", 3, "ask"]]);
  await waitForAutopilot(page, BOOK.repo, ["paused"], 60_000);
  const proposals = Object.entries(await texts(page, "editorial/candidates/prose/")).filter(([path]) => path.endsWith("/candidate.md")).map(([, text]) => /^\s*slug: (\S+)$/m.exec(text)?.[1]).sort();
  expect(proposals, "a proposal of the prose of chapters 2 and 3, and of no other").toEqual(["002-pier", "003-storm"]);

  // Nothing is applied before the author chooses, and the chapters not chosen are byte for byte as they were.
  expect(await texts(page, "chapters/"), "the finals stay as they are").toEqual(finals);
  expect(await chapterFiles(page, [1, 4]), "chapters 1 and 4 are untouched").toEqual(untouched);
  expect(github, "no request went to GitHub").toEqual([]);
  expect(openAi).toEqual([]);
});
