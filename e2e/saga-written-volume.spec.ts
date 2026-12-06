import { expect, test, type Page, type Route } from "@playwright/test";
import { engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, type SeedBook, type StubProvider } from "./helpers/autopilot";

// B70 (mandate 2 §27) — a saga whose volume is already written, on a book kept on this device with GitHub out of reach, a stub AI and the research
// providers faked at the network. The volume has three chapters, each with its entry of the Synopsis, the Script of its scene and its prose, all three
// consolidated in Design, Scripting and Writing; a decision of the Bible is locked and chapter 3 is frozen. The library makes the saga and the book becomes
// its first volume. The author reopens the design of chapter 2 alone (the other entries stay consolidated, their records and files byte for byte), makes a
// research that lands in the archive (nothing of the canon changes), has the Brainstormer propose a new entry for the reopened chapter (a proposal beside
// it: nothing changes until she chooses) and uses it. The impact is then said, never acted on: the Scripts of chapter 2 are possibly stale and were made
// from an earlier entry, its prose is possibly stale in Writing — and their files are not rewritten, no Script or prose is proposed or asked of an AI.
// Consolidated again, the design of chapter 2 holds the new entry; the files of chapters 1 and 3, the locks, the freeze, the ledgers of Scripting and
// Writing and every baseline but the new one are as they were.

test.use({ serviceWorkers: "block" });
test.setTimeout(240_000);

const BOOK = { id: "book-saga-volume-b70", repo: "e2e-local-saga-volume-b70", name: "The Glass Harbor" };
const SAGA = { title: "The Glass Chronicles", description: "The books of a harbor town built on glass." };
const AT = "2026-12-01T10:00:00.000Z";
const CHAPTERS = [
  { number: 1, slug: "001-the-gate", title: "The Gate", uid: "ch-b70gate00001", scene: "001-the-arrival", sceneTitle: "The Arrival", sceneUid: "sc-b70arrival01", entry: "Mira comes home and finds the gate shut.", event: "Mira reaches the gate before the tide.", prose: "Mira walked to the gate and waited for the tide to turn." },
  { number: 2, slug: "002-the-wall", title: "The Wall", uid: "ch-b70wall00001", scene: "001-the-crack", sceneTitle: "The Crack", sceneUid: "sc-b70crack0001", entry: "The storm cracks the sea wall.", event: "The storm opens a crack in the sea wall.", prose: "The wall held, and Orrin smiled at the crack as if it were an old friend." },
  { number: 3, slug: "003-the-light", title: "The Light", uid: "ch-b70light0001", scene: "001-the-lamp", sceneTitle: "The Lamp", sceneUid: "sc-b70lamp00001", entry: "The lighthouse goes dark.", event: "The lamp of the lighthouse goes out.", prose: "The lamp went out, and the harbour listened to the dark." },
];
type Chapter = (typeof CHAPTERS)[number];
const [FIRST, SECOND, THIRD] = CHAPTERS;
const DECISIONS = "---\ntype: bible\nid: bible:decisions\ndecisions:\n  - id: d-001\n    date: 2026-11-30\n    decision: The lighthouse is never rebuilt.\n    reason: The author wants it.\n    by: author\n    status: locked\n    chapters: [3]\n    avoid: [the lighthouse is rebuilt]\n---\n";
const PROMPT = "Let Orrin hide the crack from the council.";
const NEW_ENTRY = "The storm cracks the sea wall, and Orrin hides the crack from the council.";
const QUERY = "How sea walls were built in the eighteenth century";
const ARTICLE = "https://en.wikipedia.org/wiki/Seawall";

const entryPath = (chapter: Chapter) => `outline/chapters/${String(chapter.number).padStart(3, "0")}.md`;
const chapterFile = (chapter: Chapter) => `---\ntype: chapter\nid: chapter:${chapter.slug}\nnumber: ${chapter.number}\ntitle: ${chapter.title}\nuid: ${chapter.uid}\n---\n\n# ${chapter.title}\n`;
const sceneFile = (chapter: Chapter) => `---\ntype: paragraph\nid: paragraph:${chapter.slug}:${chapter.scene}\nchapter: chapter:${chapter.slug}\nnumber: 1\ntitle: ${chapter.sceneTitle}\nuid: ${chapter.sceneUid}\n---\n\n${chapter.prose}\n`;
/** The Script of a chapter's scene, saying which entry of the Synopsis (and at which fingerprint) it was made from. */
const scriptFile = (chapter: Chapter, made: { ref: string; fingerprint: string }) => [
  "---",
  "type: script",
  `id: script:${chapter.slug}:${chapter.scene}`,
  `chapter: chapter:${chapter.slug}`,
  `paragraph: paragraph:${chapter.slug}:${chapter.scene}`,
  "number: 1",
  `title: ${chapter.sceneTitle}`,
  `scene_uid: ${chapter.sceneUid}`,
  "upstream:",
  "  - level: design",
  `    ref: ${JSON.stringify(made.ref)}`,
  `    fingerprint: ${JSON.stringify(made.fingerprint)}`,
  "---",
  "",
  `{section title="${chapter.sceneTitle}" id=b-scene`,
  `  [event id=b-event] ${chapter.event}`,
  "}",
  "",
].join("\n");

/**
 * The volume, made in Node by the engine: three chapters written, each with its entry and the Script of its scene; a locked decision; chapter 3 frozen; and
 * everything consolidated — the entries in Design, the Scripts in Scripting, the prose in Writing — as the author left it.
 */
async function writtenVolume(): Promise<SeedBook> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const entries = Object.fromEntries(CHAPTERS.map((chapter) => [entryPath(chapter), engine.serializeOutlineChapter({ number: chapter.number, title: chapter.title, body: chapter.entry, origin: "author", frontmatter: { uid: chapter.uid } })]));
  const outline = await engine.parseOutline(Object.entries(entries).map(([path, content]) => ({ path, content, hash: path })));
  const files: Record<string, string> = { ...seedBookFiles({ title: BOOK.name }), ...entries, "bible/decisions.md": DECISIONS };
  for (const chapter of CHAPTERS) {
    const made = engine.designDependency(outline.chapters.find((entry: { number: number }) => entry.number === chapter.number));
    if (!made) throw new Error(`The entry of chapter ${chapter.number} has no design to depend on.`);
    files[`chapters/${chapter.slug}/chapter.md`] = chapterFile(chapter);
    files[`chapters/${chapter.slug}/${chapter.scene}.md`] = sceneFile(chapter);
    files[`scripts/${chapter.slug}/${chapter.scene}.md`] = scriptFile(chapter, made);
  }
  const store = new MemoryBookStore(files);
  await store.commit(engine.freezeChapterChanges(await engine.loadBookSnapshot(store), THIRD.slug, "author", AT), "freeze chapter 3");
  const consolidated = async (level: string, units: unknown[]) => {
    const result = await engine.consolidateUnits(store, { level, units, now: new Date(AT) });
    const skipped = result.outcomes.filter((outcome: { outcome: string }) => outcome.outcome === "skipped");
    if (!result.committed || skipped.length) throw new Error(`The ${level} of the volume was not consolidated: ${JSON.stringify(skipped)}`);
  };
  await consolidated("design", engine.designUnits(await engine.loadOutline(store, await engine.loadBookSnapshot(store))).filter((unit: { chapter?: number }) => unit.chapter !== undefined));
  await consolidated("scripting", await engine.scriptingConsolidationUnits(store));
  await consolidated("writing", await engine.writingConsolidationUnits(store));
  return { ...BOOK, files: store.toObject() };
}

function watchGitHub(page: Page): string[] {
  const requests: string[] = [];
  page.on("request", (request) => { if (/^https:\/\/(?:api\.)?github\.com\//.test(request.url())) requests.push(`${request.method()} ${request.url()}`); });
  void page.route(/^https:\/\/(?:api\.)?github\.com\//, (route) => route.abort("internetdisconnected"));
  return requests;
}

/** The research providers at the network: Wikipedia answers (with its CORS header), Wikidata finds nothing, every other provider is out of reach. */
async function fakeProviders(page: Page): Promise<string[]> {
  const asked: string[] = [];
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET, POST, OPTIONS" };
  const answer = (route: Route, body: unknown) => (route.request().method() === "OPTIONS" ? route.fulfill({ status: 204, headers: cors }) : route.fulfill({ status: 200, headers: { ...cors, "content-type": "application/json" }, body: JSON.stringify(body) }));
  await page.route(/^https:\/\/[a-z]+\.wikipedia\.org\//, (route) => {
    const url = new URL(route.request().url());
    asked.push(url.hostname);
    return answer(route, url.pathname.includes("/search/page")
      ? { pages: [{ key: "Seawall", title: "Seawall", excerpt: "Seawall" }] }
      : { title: "Seawall", extract: "A seawall is a wall built along the shore to protect the land behind it from the waves and the tides.", content_urls: { desktop: { page: ARTICLE } } });
  });
  await page.route(/^https:\/\/www\.wikidata\.org\//, (route) => { asked.push("www.wikidata.org"); return answer(route, { search: [] }); });
  await page.route(/^https:\/\/(api\.gdeltproject\.org|api\.duckduckgo\.com|api\.search\.brave\.com|api\.tavily\.com)\//, (route) => { asked.push(new URL(route.request().url()).hostname); return route.abort("internetdisconnected"); });
  return asked;
}

/** The report a research writes from what it found: the article it was given, as its source. */
function report(system: string): string | undefined {
  if (!/You write the report of a research/.test(system)) return undefined;
  return `# Sea walls\n\nThe walls were built of stone along the shore, to stop the waves and the tides [1].\n\n## Sources\n\n- [1] ${ARTICLE}\n\n## Limits\n\nOne encyclopedia only.\n`;
}

/** The texts of the book's files under a folder, by path. */
async function textsUnder(page: Page, prefix: string): Promise<Record<string, string>> {
  return Object.fromEntries((await filesUnder(page, BOOK.repo, prefix)).map((file) => [file.path, file.text]));
}

/** The files of a chapter: its entry of the Synopsis, its folder, its Scripts and its drafts. */
function filesOf(files: Record<string, string>, chapter: Chapter): Record<string, string> {
  return Object.fromEntries(Object.entries(files).filter(([path]) => path === entryPath(chapter) || [`chapters/${chapter.slug}/`, `scripts/${chapter.slug}/`, `drafts/${chapter.slug}/`].some((folder) => path.startsWith(folder))));
}

/** The records of the consolidation of an environment, as the engine reads its ledger. */
async function records(page: Page, level: "design" | "scripting" | "writing"): Promise<Array<{ ref: string; status: string; history: Array<{ status: string }> }>> {
  const engine = await engineModule("index.js");
  const path = `editorial/consolidation/${level}.yml`;
  return (engine.readConsolidationLedger((await textsUnder(page, path))[path] ?? null, level).value as { records: Array<{ ref: string; status: string; history: Array<{ status: string }> }> }).records;
}

/** The reports of the research archive, with the keys of their frontmatter that say where they come from. */
async function reports(page: Page): Promise<Array<{ path: string; text: string; field: (key: string) => string | undefined }>> {
  return (await filesUnder(page, BOOK.repo, "research/")).filter((file) => /^research\/[^/]+\.md$/.test(file.path)).map((file) => ({
    path: file.path,
    text: file.text,
    field: (key: string) => new RegExp(`^${key}: (.+)$`, "m").exec(file.text.split("\n---")[0])?.[1]?.trim(),
  }));
}

/** Every file of the book but the research archive and what the editorial work and the autopilot keep: the canon and the book's own files. */
async function canon(page: Page): Promise<Record<string, string>> {
  return Object.fromEntries(Object.entries(await textsUnder(page, "")).filter(([path]) => !/^(research|editorial|autopilot)\//.test(path)));
}

let ai: StubProvider;
const regenerateAsks: string[] = [];
test.beforeAll(async () => {
  ai = await startProvider({
    answers: {
      synopsis_entry: (user, system) => {
        regenerateAsks.push(`${system}\n${user}`);
        return { title: SECOND.title, text: NEW_ENTRY, rationale: "The crack becomes a secret of the harbour master." };
      },
      research_queries: () => ({ queries: ["Seawall"] }),
    },
    prose: (_user, system) => report(system),
  });
});
test.afterAll(async () => { await ai.close(); });

test("B70: a written volume of a saga — one chapter's design reopened, a research in the archive, a proposal chosen, its impact said and nothing else lost", async ({ page }) => {
  const github = watchGitHub(page);
  const book = await writtenVolume();
  const { openAi } = await seed(page, settingsOf(ai.url, [book]), [book]);
  // The library is saved on this device; a copy for the Drive of the test is accepted, should one be made.
  await page.route("https://www.googleapis.com/upload/drive/v3/files/**", (route) => route.fulfill({ json: { id: "e2e-settings" } }));
  const providers = await fakeProviders(page);
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);

  // 1. The library makes a saga, and the written book becomes its first volume.
  await page.getByRole("link", { name: "New saga", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "New saga" })).toBeVisible({ timeout: 30_000 });
  const sagaForm = page.locator("form").filter({ has: page.getByRole("button", { name: "Create saga", exact: true }) });
  await sagaForm.getByLabel("Saga title", { exact: true }).fill(SAGA.title);
  await sagaForm.getByLabel("Description", { exact: true }).fill(SAGA.description);
  await sagaForm.getByRole("button", { name: "Create saga", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/books\/[^/]+\/saga$/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1, name: SAGA.title })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("combobox", { name: "Book of your library" }).click();
  await page.getByRole("option", { name: BOOK.name, exact: true }).click();
  await page.getByRole("button", { name: "Add to the saga", exact: true }).click();
  await expect(page.getByTestId("saga-status")).toContainText(`«${BOOK.name}» is now volume 1 of the saga.`, { timeout: 30_000 });
  const volumes = page.getByRole("list", { name: "Volumes in reading order" }).getByRole("listitem");
  await expect(volumes).toHaveCount(1);
  await expect(volumes.first().getByRole("link", { name: BOOK.name, exact: true })).toHaveAttribute("href", new RegExp(`/app/books/${BOOK.id}$`));
  const bookFile = (await textsUnder(page, "book.md"))["book.md"];
  expect(bookFile, "the book names its saga").toMatch(/^saga: saga:\S+$/m);
  expect(bookFile, "and has its stable identity").toMatch(/^uid: bk-\S+$/m);

  // What must never be lost: the files of chapters 1 and 3, the entry, Scripts and prose of chapter 2, the locks, the ledgers and their baselines.
  const engine = await engineModule("index.js");
  const seeded = await textsUnder(page, "");
  const keptChapters = { ...filesOf(seeded, FIRST), ...filesOf(seeded, THIRD) };
  expect(Object.keys(keptChapters).sort()).toEqual([entryPath(FIRST), entryPath(THIRD), `chapters/${FIRST.slug}/${FIRST.scene}.md`, `chapters/${FIRST.slug}/chapter.md`, `chapters/${THIRD.slug}/${THIRD.scene}.md`, `chapters/${THIRD.slug}/chapter.md`, `scripts/${FIRST.slug}/${FIRST.scene}.md`, `scripts/${THIRD.slug}/${THIRD.scene}.md`].sort());
  expect(seeded[`chapters/${THIRD.slug}/chapter.md`], "chapter 3 is frozen").toMatch(/^frozen:/m);
  const secondWork = Object.fromEntries(Object.entries(filesOf(seeded, SECOND)).filter(([path]) => path !== entryPath(SECOND)));
  const ledgers = { scripting: seeded["editorial/consolidation/scripting.yml"], writing: seeded["editorial/consolidation/writing.yml"] };
  expect(ledgers.scripting && ledgers.writing, "the Scripts and the prose are consolidated").toBeTruthy();
  const baselines = await textsUnder(page, "editorial/consolidation/baselines/");
  const secondBaseline = engine.consolidationBaselinePath("design", `chapter:${SECOND.uid}`);
  expect(Object.keys(baselines)).toContain(secondBaseline);
  const designBefore = await records(page, "design");
  expect(designBefore.map((record) => [record.ref, record.status])).toEqual(CHAPTERS.map((chapter) => [`chapter:${chapter.uid}`, "consolidated"]));
  const otherDesign = designBefore.filter((record) => record.ref !== `chapter:${SECOND.uid}`);

  // 2. The design of chapter 2 reopened, alone: its record says so; the others stay consolidated, their records as they were; only the ledger of Design
  //    is written. Scripting and Writing say that its design is reopened, and change nothing.
  await page.goto(`app/books/${BOOK.id}/planning`, { waitUntil: "domcontentloaded" });
  await expect(page.locator("[data-outline-entry='3']")).toBeVisible({ timeout: 30_000 });
  for (const chapter of CHAPTERS) await expect(page.locator(`[data-outline-entry='${chapter.number}'] [data-unit-phase='consolidated']`)).toBeVisible({ timeout: 30_000 });
  await page.getByRole("checkbox", { name: "Select chapter 2", exact: true }).check();
  const bar = page.getByRole("group", { name: "Selected entries", exact: true });
  await expect(bar).toContainText("1 entry selected");
  await bar.getByRole("button", { name: "Reopen the selected entries", exact: true }).click();
  await page.getByRole("dialog", { name: "Reopen 1 Synopsis entry?" }).getByRole("button", { name: "Reopen 1 entry", exact: true }).click();
  await expect(page.locator("[data-outline-entry='2'] [data-unit-phase='reopened']")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("[data-outline-entry='1'] [data-unit-phase='consolidated']")).toBeVisible();
  await expect(page.locator("[data-outline-entry='3'] [data-unit-phase='consolidated']")).toBeVisible();
  const reopened = await records(page, "design");
  expect(reopened.map((record) => [record.ref, record.status])).toEqual(CHAPTERS.map((chapter) => [`chapter:${chapter.uid}`, chapter === SECOND ? "reopened" : "consolidated"]));
  expect(reopened.filter((record) => record.ref !== `chapter:${SECOND.uid}`), "the other chapters stay consolidated, their records as they were").toEqual(otherDesign);
  const afterReopen = await textsUnder(page, "");
  expect(Object.keys({ ...seeded, ...afterReopen }).filter((path) => afterReopen[path] !== seeded[path]), "reopening writes only the ledger of Design").toEqual(["editorial/consolidation/design.yml"]);

  await page.goto(`app/books/${BOOK.id}/scripting/${SECOND.slug}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { level: 1, name: `Chapter 2 — ${SECOND.title}` })).toBeVisible({ timeout: 30_000 });
  const scriptsState = page.getByRole("list", { name: "The chapter's Scripts", exact: true });
  await expect(scriptsState.locator("[data-unit-level='design']")).toHaveAttribute("data-unit-phase", "reopened", { timeout: 30_000 });
  await expect(scriptsState.locator("[data-unit-level='scripting']")).toHaveAttribute("data-unit-phase", "consolidated");
  await expect(scriptsState.locator("[data-unit-flag='upstream-reopened']")).toBeVisible();
  await expect(page.locator("[data-scripting-stale]"), "nothing is stale yet: the entry did not change").toHaveCount(0);
  await page.goto(`app/books/${BOOK.id}/writing`, { waitUntil: "domcontentloaded" });
  await expect(page.locator("#writing-chapter-2 [data-unit-flag='upstream-reopened']")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("#writing-chapter-1 [data-unit-flag]")).toHaveCount(0);
  await expect(page.locator("#writing-chapter-3 [data-writing-flag='frozen']")).toBeVisible();

  // 3. A research of the author, from the Deep Research page (the encyclopedia, faked at the network): its report is in the archive and listed, and
  //    nothing of the canon changes.
  const canonBefore = await canon(page);
  await page.goto(`app/books/${BOOK.id}/research`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "New research", exact: true }).click();
  await page.locator("#research-query").fill(QUERY);
  await page.getByRole("button", { name: "Encyclopedia", exact: true }).click();
  await page.getByRole("button", { name: "Run research", exact: true }).click();
  await expect(page.getByRole("button", { name: /sea walls/i })).toBeVisible({ timeout: 60_000 });
  const archive = await reports(page);
  expect(archive).toHaveLength(1);
  expect([archive[0].field("origin"), archive[0].field("researcher")]).toEqual(["author", "researcher:deep-research"]);
  expect(archive[0].text).toContain(ARTICLE);
  expect(providers, "the encyclopedia was asked").toContain("en.wikipedia.org");
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("button", { name: /sea walls/i }), "the report stays in the archive").toBeVisible({ timeout: 30_000 });
  expect(await canon(page), "nothing of the research reached the canon or the Synopsis").toEqual(canonBefore);

  // 4. A proposal for the reopened chapter: «Regenerate with a prompt» on its entry, one call of the Brainstormer; the proposal waits beside the entry,
  //    which does not change, and nothing is stale yet.
  await page.goto(`app/books/${BOOK.id}/planning`, { waitUntil: "domcontentloaded" });
  await expect(page.locator("[data-outline-entry='2'] [data-unit-phase='reopened']")).toBeVisible({ timeout: 30_000 });
  let asked = ai.asked.length;
  await page.locator("[data-outline-entry='2'] [data-outline-action='ai']").click();
  await page.locator("[data-outline-action='regenerate']").click();
  const regenerate = page.locator("[data-regenerate-entry]");
  await expect(regenerate).toBeVisible({ timeout: 30_000 });
  await regenerate.getByLabel("What should change?", { exact: true }).fill(PROMPT);
  await regenerate.getByRole("button", { name: "Generate the proposal", exact: true }).click();
  await expect(regenerate.getByText(`A proposal for Chapter 2 — ${SECOND.title} is ready beside the active entry.`)).toBeVisible({ timeout: 60_000 });
  expect(ai.asked.slice(asked), "one call of the Brainstormer").toEqual(["synopsis_entry"]);
  expect(regenerateAsks.at(-1)).toContain(PROMPT);
  expect(regenerateAsks.at(-1)).toContain(SECOND.entry);
  const beforeChoice = await textsUnder(page, "");
  expect(beforeChoice[entryPath(SECOND)], "the entry waits for the author's choice").toBe(seeded[entryPath(SECOND)]);
  expect(Object.keys(beforeChoice).filter((path) => path.startsWith("editorial/candidates/synopsis/")), "the proposal is beside it").toHaveLength(1);

  // 5. The choice, in the Studio: the entry beside the proposal; used, with no AI.
  await regenerate.getByRole("link", { name: "Compare it in the Studio", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/app/books/${BOOK.id}/planning/studio`), { timeout: 30_000 });
  const card = page.locator("[data-synopsis-drafts] [data-drafts-group='2'] [data-draft-candidate]");
  await expect(card).toHaveCount(1, { timeout: 30_000 });
  await expect(card.locator("[data-version='active'] [data-version-text]")).toHaveText(SECOND.entry);
  await expect(card.locator("[data-version='draft'] [data-version-text]")).toHaveText(NEW_ENTRY);
  asked = ai.asked.length;
  await card.locator("[data-draft-action='use']").click();
  await expect(card.locator("[data-draft-outcome='used']")).toContainText("Review complete. The active version is shown.", { timeout: 30_000 });
  expect(ai.asked.length, "using the proposal asks no AI").toBe(asked);
  const chosen = await textsUnder(page, entryPath(SECOND));
  expect(chosen[entryPath(SECOND)]).toContain(NEW_ENTRY);
  expect(chosen[entryPath(SECOND)], "the entry keeps its identity").toMatch(new RegExp(`^uid: ${SECOND.uid}$`, "m"));

  // 6. The impact, said and never acted on: the Scripts of chapter 2 were made from an earlier entry and are possibly stale, its prose is possibly stale
  //    in Writing; their files are as they were, and no Script or prose is proposed. Chapters 1 and 3 say nothing.
  await page.goto(`app/books/${BOOK.id}/scripting/${SECOND.slug}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { level: 1, name: `Chapter 2 — ${SECOND.title}` })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("[data-scripting-stale]")).toHaveText("The Synopsis entry changed after these Scripts were consolidated: they may be stale.", { timeout: 30_000 });
  await expect(page.locator("[data-scripting-made-from='changed']")).toHaveText("The Synopsis entry changed after these Scripts were made from it: they may be stale. Nothing is rewritten.");
  await expect(scriptsState.locator("[data-unit-flag='stale']")).toBeVisible();
  const crack = page.locator(`[data-scripting-scene='${SECOND.scene}']`);
  await expect(crack.locator("[data-unit-flag='stale']")).toBeVisible();
  await expect(crack.locator("[data-scene-made-from='changed']")).toBeVisible();
  await page.goto(`app/books/${BOOK.id}/scripting/${THIRD.slug}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { level: 1, name: `Chapter 3 — ${THIRD.title}` })).toBeVisible({ timeout: 30_000 });
  await expect(scriptsState.locator("[data-unit-level='scripting']")).toHaveAttribute("data-unit-phase", "consolidated", { timeout: 30_000 });
  await expect(page.locator("[data-scripting-stale], [data-scripting-made-from], [data-unit-flag]"), "chapter 3 is not touched by the change").toHaveCount(0);
  await page.goto(`app/books/${BOOK.id}/writing`, { waitUntil: "domcontentloaded" });
  await expect(page.locator("#writing-chapter-2 [data-unit-flag='stale']")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("#writing-chapter-1 [data-unit-flag]")).toHaveCount(0);
  await expect(page.locator("#writing-chapter-3 [data-unit-flag]")).toHaveCount(0);
  const afterChoice = await textsUnder(page, "");
  expect(filesOf(afterChoice, SECOND), "the Scripts and the prose of chapter 2 are not rewritten").toEqual({ ...secondWork, [entryPath(SECOND)]: chosen[entryPath(SECOND)] });
  expect(Object.keys(afterChoice).filter((path) => /^editorial\/candidates\/(script|prose)\//.test(path)), "no Script and no prose is proposed by itself").toEqual([]);

  // 7. The new design consolidated again (the author's choice holds): chapter 2's design record has its whole story; its Scripts stay possibly stale.
  await page.goto(`app/books/${BOOK.id}/planning`, { waitUntil: "domcontentloaded" });
  await expect(page.locator("[data-outline-entry='2'] [data-unit-phase='reopened']")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("checkbox", { name: "Select chapter 2", exact: true }).check();
  await bar.getByRole("button", { name: "Approve the selected entries", exact: true }).click();
  await page.getByRole("dialog", { name: "Approve 1 Synopsis entry?" }).getByRole("button", { name: "Approve 1 entry", exact: true }).click();
  await expect(page.locator("[data-consolidation-results] [data-consolidation-outcome='reconsolidated']")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("[data-outline-entry='2'] [data-unit-phase='consolidated']")).toBeVisible();
  const final = await records(page, "design");
  expect(final.map((record) => [record.ref, record.status])).toEqual(CHAPTERS.map((chapter) => [`chapter:${chapter.uid}`, "consolidated"]));
  expect(final.find((record) => record.ref === `chapter:${SECOND.uid}`)?.history.map((event) => event.status)).toEqual(["consolidated", "reopened", "consolidated"]);
  expect(final.filter((record) => record.ref !== `chapter:${SECOND.uid}`), "the records of chapters 1 and 3 never changed").toEqual(otherDesign);
  await page.goto(`app/books/${BOOK.id}/scripting/${SECOND.slug}`, { waitUntil: "domcontentloaded" });
  await expect(page.locator("[data-scripting-stale]")).toBeVisible({ timeout: 30_000 });
  await expect(scriptsState.locator("[data-unit-flag='upstream-reopened']"), "its design is not reopened any more").toHaveCount(0);

  // 8. Nothing else was lost: chapters 1 and 3 (entries, prose, Scripts, the freeze), the Scripts and the prose of chapter 2, the locked decision, the
  //    ledgers of Scripting and Writing and every baseline but the new design of chapter 2 are byte for byte as they were.
  const end = await textsUnder(page, "");
  expect({ ...filesOf(end, FIRST), ...filesOf(end, THIRD) }, "the files of chapters 1 and 3").toEqual(keptChapters);
  expect(Object.fromEntries(Object.entries(filesOf(end, SECOND)).filter(([path]) => path !== entryPath(SECOND))), "the Scripts and the prose of chapter 2").toEqual(secondWork);
  expect(end["bible/decisions.md"], "the locks").toBe(DECISIONS);
  expect([end["editorial/consolidation/scripting.yml"], end["editorial/consolidation/writing.yml"]], "the ledgers of Scripting and Writing").toEqual([ledgers.scripting, ledgers.writing]);
  const endBaselines = await textsUnder(page, "editorial/consolidation/baselines/");
  expect(endBaselines[secondBaseline], "the new design is the baseline of chapter 2").toContain(NEW_ENTRY);
  expect({ ...endBaselines, [secondBaseline]: baselines[secondBaseline] }, "every other baseline").toEqual(baselines);
  expect(ai.asked.filter((tool) => /^(script_|editorial_|ghostwriter_|merge_)/.test(tool)), "no Script and no prose was asked of an AI").toEqual([]);
  expect(ai.asked.filter((tool) => tool === "synopsis_entry")).toHaveLength(1);
  expect(Object.keys(end).filter((path) => path.startsWith("autopilot/")), "the autopilot never started").toEqual([]);
  expect(github, "no request went to GitHub").toEqual([]);
  expect(openAi).toEqual([]);
});
