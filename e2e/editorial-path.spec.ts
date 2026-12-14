import { expect, test, type Locator, type Page } from "@playwright/test";
import { autopilotFacts, engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, waitForAutopilot, type SeedBook, type StubProvider } from "./helpers/autopilot";

// A73 — the whole editorial path, on a book kept on this device, with GitHub out of reach and a stub provider. The library makes a saga and the book
// (a one-line description, three entries of the Synopsis, a written chapter 1) becomes its first volume. In the Studio the room proposes a Synopsis in
// one exact round without readers: its drafts wait beside the active entries, nothing of the Synopsis changed; the author uses one, keeps another and
// leaves the third, and only the entry she used changes. The room designs chapter 1 (a draft of its entry, beside the entry), then writes the prose of
// chapter 1 again (in the drafts, the final untouched); on the chapter's page the draft is beside the final and, once confirmed, becomes the final, the
// old text archived. No run applies anything by itself, the Director is never asked to choose, and nothing goes to GitHub.

test.use({ serviceWorkers: "block" });
test.setTimeout(240_000);

const BOOK = { id: "book-editorial-path", repo: "e2e-local-editorial-path", name: "The Glass Harbor" };
const SAGA = { title: "The Glass Chronicles", description: "The books of a harbor town built on glass." };
const IDEA = "A glassmaker's daughter reads the lie the tide tells.";
const CHAPTER = "001-the-cellar";
const SCENE = "001-the-jars";
const FINAL = "The cellar was dry that night, and Mira counted the jars twice before she slept.";
const DRAFT = "Mira lifted the cover and the second ledger smelled of brine: her father's hand filled the margins, and every figure in it was a tide he had lied about.";
const CHAPTER_FILE = `---\ntype: chapter\nid: chapter:${CHAPTER}\nnumber: 1\ntitle: The Cellar\n---\n\n# The Cellar\n`;
const SCENE_FILE = `---\ntype: paragraph\nid: paragraph:${CHAPTER}:${SCENE}\nchapter: chapter:${CHAPTER}\nnumber: 1\ntitle: The Jars\n---\n\n${FINAL}\n`;
/** The entries of the Synopsis the author wrote, and what the room proposes for them. */
const ENTRY = (number: number) => `The old plan of chapter ${number}: Mira walks the sea wall at night.`;
const TITLE = (number: number) => `The Tide Ledger ${number}`;
const PLAN = (number: number) => `In chapter ${number} Mira follows the figures of the ledger to the sea wall and learns what the tide hides.`;
const DESIGN = { title: "The ledger in the cellar", text: "Mira finds her father's second ledger among the jars and hides it from Orrin.", goal: "The second ledger enters the story." };
const ENDED = ["cancelled", "failed", "budget_exhausted", "incomplete", "needs_human", "completed_proposed", "approved", "applied", "verified", "superseded"];

/** The book, made in Node by the engine: a one-line description, three entries of the author's, and chapter 1 written (one scene). */
async function volumeBook(): Promise<SeedBook> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0, title: BOOK.name }));
  await engine.writeOutlineBrief(store, { idea: IDEA });
  await store.commit([1, 2, 3].map((number) => ({ path: engine.outlineChapterPath(number), content: engine.serializeOutlineChapter({ number, title: `Night ${number}`, body: ENTRY(number), origin: "author" }), expectedHash: null })), "The author's Synopsis");
  return { ...BOOK, files: { ...store.toObject(), [`chapters/${CHAPTER}/chapter.md`]: CHAPTER_FILE, [`chapters/${CHAPTER}/${SCENE}.md`]: SCENE_FILE } };
}

/**
 * The version the writer of an editorial run returns, by the preset the request names (`THE WORK: … — preset <id>, mode <mode>.`): the Synopsis, the
 * design of a chapter and the prose of its scenes (each scene the request lists, rewritten) are this spec's own; any other is the engine's fake.
 */
function editorialVersion(user: string): unknown {
  const preset = /preset ([a-z-]+), mode/.exec(user)?.[1];
  if (preset === "synopsis") {
    return { unchanged: false, rationale: "A Synopsis that follows the ledger.", changes: ["Every chapter follows the ledger."], version: { chapters: [1, 2, 3].map((number) => ({ number, title: TITLE(number), text: PLAN(number) })) } };
  }
  if (preset === "chapter-design") {
    return { unchanged: false, rationale: "The ledger enters in chapter 1.", changes: ["A goal and the events of the chapter."], version: { title: DESIGN.title, text: DESIGN.text, design: { goal: DESIGN.goal, events: ["Mira goes down to the cellar.", "She finds the second ledger."], ending: "She hides it from Orrin." } } };
  }
  if (preset === "chapter-writing") {
    const scenes = new Map<string, { key: string; number: number; title: string }>();
    for (const match of user.matchAll(/=== SCENE (\d+) \[([^\]]+)\]: ([^\n]*)/g)) if (!scenes.has(match[2])) scenes.set(match[2], { key: match[2], number: Number(match[1]), title: match[3].trim() });
    return { unchanged: false, rationale: "The ledger enters the scene.", changes: ["The scene is written again around the ledger."], version: { scenes: [...scenes.values()].map((scene) => ({ ...scene, mode: "rewrite", text: DRAFT })) } };
  }
  return undefined;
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
  proposed?: string;
  rounds: unknown[];
  config: { runId: string; preset: string; mode: string; apply: string; scope: { kind: string; chapter?: number }; rounds: { count: number; mode: string }; participants: { readers: string[] } };
}

async function editorialRuns(page: Page): Promise<RunFile[]> {
  return (await filesUnder(page, BOOK.repo, "editorial/runs/")).filter((file) => /^editorial\/runs\/[^/]+\/run\.json$/.test(file.path)).map((file) => JSON.parse(file.text) as RunFile);
}

/** Waits for the run that is not in `before` to end, and fails with what its file and the autopilot say when it does not. */
async function runEnded(page: Page, before: ReadonlySet<string>, timeout = 120_000): Promise<RunFile> {
  const started = Date.now();
  let run: RunFile | undefined;
  while (Date.now() - started < timeout) {
    run = (await editorialRuns(page)).find((entry) => !before.has(entry.config.runId));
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

/** Where each draft of the Synopsis stands (`status` of its file), by the chapter it is about, the newest last. */
async function candidatesOf(page: Page): Promise<Array<{ chapter: number; status: string; run: string; text: string }>> {
  return (await filesUnder(page, BOOK.repo, "editorial/candidates/synopsis/")).map((file) => ({
    chapter: Number(/^target:\n {2}kind: [a-z-]+\n {2}number: (\d+)$/m.exec(file.text)?.[1] ?? 0),
    status: /^status: ([a-z_]+)$/m.exec(file.text)?.[1] ?? "",
    run: /^run: (\S+)$/m.exec(file.text)?.[1] ?? "",
    text: file.text,
  })).sort((left, right) => left.chapter - right.chapter);
}

/** «New editorial run»: the launcher, with the room of the book read. */
async function openLauncher(page: Page): Promise<Locator> {
  await page.locator("[data-editorial-new]").click();
  const dialog = page.getByRole("dialog", { name: "New editorial run" });
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  return dialog;
}

/** One round, exactly; the result left to the author; and no simulated reader in the room. */
async function oneRoundAskMe(dialog: Locator): Promise<void> {
  await dialog.getByLabel("Number of rounds", { exact: true }).selectOption("1");
  await dialog.getByRole("radio", { name: "Exactly this many", exact: true }).check();
  await dialog.getByRole("radio", { name: "Ask me", exact: true }).check();
  for (const reader of await dialog.getByRole("group", { name: "Simulated readers", exact: true }).getByRole("checkbox").all()) await expect(reader).not.toBeChecked();
  await expect(dialog.locator("[data-editorial-estimate]")).toContainText(/\d+ calls?\./);
}

let ai: StubProvider;
test.beforeAll(async () => {
  ai = await startProvider({ answers: { editorial_version: (user) => editorialVersion(user) } });
});
test.afterAll(async () => { await ai.close(); });

test("the editorial path: a saga and its volume, the Synopsis, the design of a chapter and its prose made by the room as drafts, each chosen by the author", async ({ page }) => {
  const github = watchGitHub(page);
  const book = await volumeBook();
  const { openAi } = await seed(page, settingsOf(ai.url, [book]), [book], { layout: 2 });
  // The library is saved on this device; a copy for the Drive of the test is accepted, should one be made.
  await page.route("https://www.googleapis.com/upload/drive/v3/files/**", (route) => route.fulfill({ json: { id: "e2e-settings" } }));
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);

  // 1. The library makes a saga, and the book becomes its first volume.
  // A saga lives in a project: it is made in the project of the book, which then becomes its first volume.
  await page.goto(`app/books/add?kind=saga&project=${BOOK.id}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { level: 1, name: "New saga" })).toBeVisible({ timeout: 30_000 });
  const sagaForm = page.locator("form").filter({ has: page.getByRole("button", { name: "Create saga", exact: true }) });
  await sagaForm.getByLabel("Saga title", { exact: true }).fill(SAGA.title);
  await sagaForm.getByLabel("Description", { exact: true }).fill(SAGA.description);
  await sagaForm.getByRole("button", { name: "Create saga", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/books\/[^/]+\/saga$/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1, name: SAGA.title })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("No volumes yet: add a book of your library, or create a new one in this saga.")).toBeVisible();
  await page.getByRole("combobox", { name: "Book of this project" }).click();
  await page.getByRole("option", { name: BOOK.name, exact: true }).click();
  await page.getByRole("button", { name: "Add to the saga", exact: true }).click();
  await expect(page.getByTestId("saga-status")).toContainText(`«${BOOK.name}» is now volume 1 of the saga.`, { timeout: 30_000 });
  const volumes = page.getByRole("list", { name: "Volumes in reading order" }).getByRole("listitem");
  await expect(volumes).toHaveCount(1);
  await expect(volumes.first()).toContainText("Volume 1");
  await expect(volumes.first().getByRole("link", { name: BOOK.name, exact: true })).toHaveAttribute("href", new RegExp(`/app/books/${BOOK.id}$`));
  const bookFile = (await textsUnder(page, "book.md"))["book.md"];
  expect(bookFile, "the book names its saga").toMatch(/^saga: saga:\S+$/m);
  expect(bookFile, "and has its stable identity").toMatch(/^uid: bk-\S+$/m);

  // 2. The Studio of the volume: a Synopsis by the room, in one exact round and without readers. Nothing is created before the confirmation.
  const seeded = await textsUnder(page, "outline/");
  await page.goto(`app/books/${BOOK.id}/planning/studio`, { waitUntil: "domcontentloaded" });
  const runs = page.locator("[data-editorial-runs]");
  await expect(runs.getByRole("heading", { name: "Editorial runs" })).toBeVisible({ timeout: 30_000 });
  await expect(runs).toContainText("No editorial run yet.", { timeout: 30_000 });
  let dialog = await openLauncher(page);
  await dialog.getByRole("radio", { name: "Synopsis of the book", exact: true }).check();
  await expect(dialog.getByText("The whole book", { exact: true })).toBeVisible();
  await oneRoundAskMe(dialog);
  expect(await editorialRuns(page), "nothing is created before the confirmation").toEqual([]);
  await dialog.locator("[data-editorial-start]").click();
  await expect(dialog, "the run started: the launcher closed").toBeHidden({ timeout: 30_000 });
  await expect(runs.locator("[data-editorial-outcome='started']")).toHaveText("The editorial run started: the autopilot carries it out one phase at a time.");
  const synopsis = await runEnded(page, new Set());
  expect(synopsis.status, JSON.stringify(synopsis.stop)).toBe("completed_proposed");
  expect([synopsis.config.preset, synopsis.config.apply, synopsis.config.rounds, synopsis.config.participants.readers]).toEqual(["synopsis", "ask", { count: 1, mode: "exact", forceFinalDecision: false }, []]);
  expect(synopsis.rounds, "one round, exactly").toHaveLength(1);
  await waitForAutopilot(page, BOOK.repo, ["paused"], 60_000);
  expect(await textsUnder(page, "outline/"), "the run changed nothing of the Synopsis: its versions are drafts").toEqual(seeded);
  const drafted = await candidatesOf(page);
  expect(drafted.map((draft) => [draft.chapter, draft.status, draft.run])).toEqual([1, 2, 3].map((chapter) => [chapter, "proposed", synopsis.config.runId]));

  // The list says how the run ended and that nothing was applied; the drafts wait beside the active entries.
  await page.reload({ waitUntil: "domcontentloaded" });
  const synopsisRun = runs.locator(`[data-editorial-run='${synopsis.config.runId}']`);
  // A run that ended is kept under «Ended runs», closed until the author opens it; the line of the runs counts it.
  await expect(runs.locator("[data-editorial-summary]")).toHaveText("1 run", { timeout: 30_000 });
  await expect(runs.locator("[data-editorial-nothing-waits]")).toHaveText("No run needs attention: every run has ended.");
  const endedRuns = runs.locator("[data-editorial-history]");
  await expect(endedRuns.locator("summary")).toHaveText("Ended runs (1)");
  await expect(synopsisRun).toBeHidden();
  await endedRuns.locator("summary").click();
  await expect(synopsisRun).toBeVisible();
  await expect(synopsisRun).toHaveAttribute("data-status", "completed_proposed", { timeout: 30_000 });
  await expect(synopsisRun.locator("[data-editorial-status]")).toHaveText("Done: a version is proposed");
  await expect(synopsisRun).toContainText("Rounds: 1 of 1");
  await expect(synopsisRun.locator("[data-editorial-not-applied]")).toHaveText("Not applied to the book: the drafts wait for you.");
  await expect(synopsisRun.locator("[data-editorial-drafts]")).toHaveAttribute("href", "#studio-drafts");
  // What waits is said once, at the top of the Studio, with the one «New editorial run».
  const overview = page.locator("[data-studio-overview]");
  await expect(overview.locator("[data-studio-status='pending']")).toContainText("To decide: 3 chapters (3 drafts)", { timeout: 30_000 });
  await expect(page.locator("[data-editorial-new]")).toHaveCount(1);
  const studioDrafts = page.locator("#studio-drafts");
  const drafts = studioDrafts.locator("[data-synopsis-drafts]");
  await expect(drafts.locator("[data-drafts-view='pending']")).toHaveAttribute("aria-pressed", "true");
  await expect(drafts.locator("[data-drafts-view='pending']")).toContainText("3");
  await expect(drafts.getByRole("heading", { name: "Drafts of the Synopsis" })).toBeVisible();
  const cardsOf = (chapter: number) => drafts.locator(`[data-drafts-group='${chapter}'] [data-draft-candidate]`);
  // The proposals of a chapter: never the version a use replaced, which is kept beside the new one as a draft of its own.
  const proposalsOf = (chapter: number) => drafts.locator(`[data-drafts-group='${chapter}'] [data-draft-candidate]:not([data-draft-origin='previous'])`);
  const isPrevious = (draft: { text: string }) => /^origin: previous$/m.test(draft.text);
  for (const chapter of [1, 2, 3]) {
    const card = cardsOf(chapter);
    await expect(card).toHaveCount(1, { timeout: 30_000 });
    await expect(card).toHaveAttribute("data-draft-state", "pending");
    await expect(card.locator("[data-draft-meta]")).toContainText("Proposed by an editorial run");
    await expect(card.locator("[data-version='active'] [data-version-text]")).toHaveText(ENTRY(chapter));
    await expect(card.locator("[data-version='draft'] [data-version-text]")).toHaveText(PLAN(chapter));
  }

  // The author uses the draft of chapter 1 and keeps the entry of chapter 2; chapter 3 waits. Only the entry she used changes.
  await proposalsOf(1).locator("[data-draft-action='use']").click();
  await expect(proposalsOf(1)).toHaveAttribute("data-draft-state", "applied", { timeout: 30_000 });
  await expect(drafts.locator("[data-drafts-group='1'] [data-active-only]")).toContainText(PLAN(1));
  // The entry the draft replaced is kept as a draft of its own, in the view «Previous versions», beside the entry now in use.
  const previousView = drafts.locator("[data-drafts-view='previous']");
  await expect(previousView).toContainText("1");
  await previousView.click();
  await expect(previousView).toHaveAttribute("aria-pressed", "true");
  const previousPair = drafts.locator("[data-drafts-group='1'] li[data-draft-origin='previous']");
  await expect(previousPair).toBeVisible();
  await expect(previousPair.locator("[data-version='active'] [data-version-text]")).toHaveText(PLAN(1));
  await expect(previousPair.locator("[data-version='draft'] [data-version-text]")).toHaveText(ENTRY(1));
  await expect(drafts.locator("[data-drafts-group='2']"), "the view shows only the chapters that have a previous version").toHaveCount(0);
  await drafts.locator("[data-drafts-view='pending']").click();
  await expect(drafts.locator("[data-drafts-view='pending']")).toContainText("2");
  await cardsOf(2).locator("[data-draft-action='keep']").click();
  await expect(cardsOf(2)).toHaveAttribute("data-draft-state", "kept_current", { timeout: 30_000 });
  await expect(cardsOf(3)).toHaveAttribute("data-draft-state", "pending");
  const chosen = await textsUnder(page, "outline/");
  // The journal of the Synopsis (outline/changes.yml) records the series: it is the only other file of outline/ that may change.
  const changed = Object.keys({ ...seeded, ...chosen }).filter((path) => path !== "outline/changes.yml" && chosen[path] !== seeded[path]);
  expect(changed, "outline/ changed only for the draft that was used").toEqual(["outline/chapters/001.md"]);
  expect(chosen["outline/chapters/001.md"]).toContain(`title: ${TITLE(1)}`);
  expect(chosen["outline/chapters/001.md"]).toContain(PLAN(1));
  expect((await candidatesOf(page)).filter((draft) => !isPrevious(draft)).map((draft) => [draft.chapter, draft.status])).toEqual([[1, "applied"], [2, "kept_current"], [3, "proposed"]]);
  expect((await candidatesOf(page)).filter(isPrevious).map((draft) => [draft.chapter, draft.status]), "the entry it replaced waits as a draft of its own").toEqual([[1, "proposed"]]);
  expect(Object.keys(await textsUnder(page, "history/design/")).some((path) => path.endsWith("-restore.json")), "the Synopsis as it was is kept as a version to restore").toBe(true);

  // 3. The design of chapter 1 by the room: a draft of its entry, beside the entry the author just adopted.
  dialog = await openLauncher(page);
  await dialog.getByRole("radio", { name: "Design of a chapter", exact: true }).check();
  await dialog.getByLabel("Chapter", { exact: true }).selectOption("1");
  await oneRoundAskMe(dialog);
  await dialog.locator("[data-editorial-start]").click();
  await expect(dialog, "the run started: the launcher closed").toBeHidden({ timeout: 30_000 });
  const design = await runEnded(page, new Set([synopsis.config.runId]));
  expect(design.status, JSON.stringify(design.stop)).toBe("completed_proposed");
  expect([design.config.preset, design.config.scope.chapter, design.config.apply]).toEqual(["chapter-design", 1, "ask"]);
  await waitForAutopilot(page, BOOK.repo, ["paused"], 60_000);
  expect(await textsUnder(page, "outline/chapters/"), "the design is a draft: the entries did not change").toEqual(Object.fromEntries(Object.entries(chosen).filter(([path]) => path.startsWith("outline/chapters/"))));
  const designDraft = (await candidatesOf(page)).find((draft) => draft.run === design.config.runId);
  expect([designDraft?.chapter, designDraft?.status]).toEqual([1, "proposed"]);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(cardsOf(1)).toHaveCount(3, { timeout: 30_000 });
  const designCard = drafts.locator("[data-drafts-group='1'] [data-draft-candidate][data-draft-state='pending']:not([data-draft-origin='previous'])");
  await expect(designCard).toHaveCount(1);
  await expect(designCard.locator("[data-version='active'] [data-version-text]")).toHaveText(PLAN(1));
  await expect(designCard.locator("[data-version='draft'] [data-version-text]")).toHaveText(DESIGN.text);
  await expect(designCard.locator("[data-version='draft'] [data-design-field='goal']")).toContainText(DESIGN.goal);

  // 4. The prose of chapter 1, written again by the room: a proposal of its own (D11), beside the final, which does not change, and out of the working drafts.
  dialog = await openLauncher(page);
  await dialog.getByRole("radio", { name: "Write a chapter", exact: true }).check();
  await dialog.getByLabel("How", { exact: true }).selectOption("rewrite");
  await dialog.getByLabel("Chapter", { exact: true }).selectOption("1");
  await expect(dialog.getByLabel("Chapter", { exact: true }).locator("option:checked")).toHaveText(/\(written\)$/);
  await oneRoundAskMe(dialog);
  await dialog.locator("[data-editorial-start]").click();
  await expect(dialog, "the run started: the launcher closed").toBeHidden({ timeout: 30_000 });
  const prose = await runEnded(page, new Set([synopsis.config.runId, design.config.runId]));
  expect(prose.status, JSON.stringify(prose.stop)).toBe("completed_proposed");
  expect([prose.config.preset, prose.config.mode, prose.config.scope.chapter, prose.config.apply]).toEqual(["chapter-writing", "rewrite", 1, "ask"]);
  await waitForAutopilot(page, BOOK.repo, ["paused"], 60_000);
  expect(await textsUnder(page, `chapters/${CHAPTER}/`), "the final is untouched").toEqual({ [`chapters/${CHAPTER}/chapter.md`]: CHAPTER_FILE, [`chapters/${CHAPTER}/${SCENE}.md`]: SCENE_FILE });
  expect(await textsUnder(page, `drafts/${CHAPTER}/`), "nothing goes to the working drafts").toEqual({});
  const proposal = await textsUnder(page, "editorial/candidates/prose/");
  const manifest = Object.entries(proposal).find(([path]) => path.endsWith("/candidate.md"));
  expect(manifest?.[1]).toContain(`run: ${prose.config.runId}`);
  expect(Object.entries(proposal).find(([path]) => path.endsWith(`/${SCENE}.md`))?.[1]).toContain(DRAFT);

  // The Studio says which chapter has a proposal for its prose, and leads to it.
  await page.reload({ waitUntil: "domcontentloaded" });
  const pendingProse = studioDrafts.locator("[data-pending-prose]");
  await expect(pendingProse).toContainText("1 chapter has a proposal for its prose to choose:", { timeout: 30_000 });
  await pendingProse.getByRole("link", { name: "The Cellar", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/app/books/${BOOK.id}/chapters/${CHAPTER}$`), { timeout: 30_000 });

  // 5. The chapter's page: the proposal beside the final; used for the whole chapter after a confirmation, the old text archived.
  const panel = page.locator("[data-prose-drafts]");
  await expect(panel.getByRole("heading", { name: "Proposals for this chapter wait for your choice" })).toBeVisible({ timeout: 30_000 });
  await expect(panel.locator("[data-prose-badge]")).toHaveAttribute("data-prose-badge", "pending");
  const row = panel.locator(`[data-prose-scene='${SCENE}']`);
  await expect(row.locator("[data-version='final'] [data-version-text]")).toContainText(FINAL);
  await expect(row.locator("[data-version='draft'] [data-version-text]")).toContainText(DRAFT);
  await panel.locator("[data-prose-action='use']").click();
  const confirm = panel.locator("[data-prose-confirm]");
  await expect(confirm).toContainText("Use the proposal for the whole chapter?");
  await expect(confirm).toContainText("The previous texts are archived and can be restored; your working draft does not change.");
  expect((await textsUnder(page, `chapters/${CHAPTER}/${SCENE}.md`))[`chapters/${CHAPTER}/${SCENE}.md`], "nothing before the confirmation").toBe(SCENE_FILE);
  await confirm.getByRole("button", { name: "Use the proposal", exact: true }).click();
  await expect(panel.locator("[data-prose-outcome='used']")).toContainText("The chapter now has the proposal's text", { timeout: 30_000 });
  const final = (await textsUnder(page, `chapters/${CHAPTER}/${SCENE}.md`))[`chapters/${CHAPTER}/${SCENE}.md`];
  expect(final, "the final is the draft's text").toContain(DRAFT);
  expect(final).not.toContain(FINAL);
  expect(final, "with every key of its frontmatter").toMatch(new RegExp(`^---\\ntype: paragraph\\nid: paragraph:${CHAPTER}:${SCENE}\\nchapter: chapter:${CHAPTER}\\nnumber: 1\\ntitle: The Jars\\n---\\n`));
  const archived = Object.values(await textsUnder(page, `history/prose/${CHAPTER}/${SCENE}/`));
  expect(archived, "the previous final is archived as it was").toEqual([SCENE_FILE]);
  expect(await textsUnder(page, `drafts/${CHAPTER}/`), "the working drafts are never written by a proposal").toEqual({});

  expect(ai.asked, "no run asked the Director to choose: the author did").not.toContain("director_version_choice");
  expect(github, "no request went to GitHub").toEqual([]);
  expect(openAi).toEqual([]);
});
