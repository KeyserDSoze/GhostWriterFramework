import { expect, test, type Page, type Route } from "@playwright/test";
import { engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, waitForAutopilot, type SeedBook, type StubProvider } from "./helpers/autopilot";

// B44, A58 — the one archive of the research: on a book kept on this device, with GitHub out of reach, a stub AI and the research providers faked at the
// network (Wikipedia answers, everything else is out of reach). The author makes a research from the Deep Research page; then an editorial run of the
// Synopsis, with the Researcher in the room, has its Director ask a structured research of the General researcher. Both reports are in `research/`, in the
// same archive and the same list, each saying who asked it — the Director's with its run, round, step and request — and the report of the run links to
// that very run in the Studio. Nothing of the research is written into the canon.

test.use({ serviceWorkers: "block" });
test.setTimeout(240_000);

const BOOK = { id: "book-research", repo: "e2e-local-research", name: "The Glass Harbor" };
const IDEA = "A glassmaker's daughter follows the water of an old aqueduct.";
const AUTHOR_QUERY = "Roman roads in the first century";
const DIRECTOR_QUERY = "How did Roman aqueducts carry water";
const ARTICLE = "https://en.wikipedia.org/wiki/Roman_aqueduct";
const ENDED = ["cancelled", "failed", "budget_exhausted", "incomplete", "needs_human", "completed_proposed", "approved", "applied", "verified", "superseded"];

/**
 * The book, made in Node by the engine: a description, three entries of the Synopsis, and an editorial run of the Synopsis the author created and has not
 * started yet — one exact round, the result left to her, no voice but the Director, and the Researcher in the room (one research at most).
 */
async function outlinedBook(): Promise<{ book: SeedBook; runId: string }> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0, title: BOOK.name }));
  await engine.writeOutlineBrief(store, { idea: IDEA });
  await store.commit([1, 2, 3].map((number) => ({ path: engine.outlineChapterPath(number), content: engine.serializeOutlineChapter({ number, title: `Water ${number}`, body: `Chapter ${number}: Mira follows the water.`, origin: "author" }), expectedHash: null })), "The author's Synopsis");
  const created = await engine.createEditorialRun({ store, now: () => new Date() }, {
    preset: "synopsis",
    scope: { kind: "book", ref: "book:self", label: "The Synopsis" },
    rounds: { count: 1, mode: "exact" },
    apply: "ask",
    participants: { provocateurs: [], guardians: [], readers: [], auditors: [], researcher: true },
    research: { enabled: true, maxRequests: 1, depth: "low" },
  }, { createdBy: "author" });
  if (!created.state) throw new Error(`The run could not be made: ${created.problems.join("; ")}`);
  return { book: { ...BOOK, files: store.toObject() }, runId: created.state.config.runId };
}

/** The Director: in its first decision it asks one structured research of the General researcher; told what the research found, it approves. */
function directorDecision(user: string): unknown {
  if (/THE RESEARCH OF THIS RUN/.test(user)) return { verdict: "approve", score: 9, summary: "The aqueduct is right now: approved.", decisions: [], instructions: [], preserve: [] };
  return {
    verdict: "revise",
    score: 6,
    summary: "Chapter 2 needs the facts of the aqueduct.",
    decisions: [],
    instructions: ["Use the facts of the research."],
    preserve: [],
    research: [{ researcher: "researcher:deep-research", mode: "deep", query: DIRECTOR_QUERY, reason: "Chapter 2 follows the water of an aqueduct.", period: "first century AD", place: "Rome", constraints: ["Ask only about the world, never the plot."], intents: ["encyclopedia"], output: "How the water moved, with the evidence", depth: "low" }],
  };
}

function synopsisVersion(user: string): unknown {
  if (/preset ([a-z-]+), mode/.exec(user)?.[1] !== "synopsis") return undefined;
  return { unchanged: false, rationale: "A Synopsis that follows the water.", changes: ["Every chapter follows the aqueduct."], version: { chapters: [1, 2, 3].map((number) => ({ number, title: `The Aqueduct ${number}`, text: `In chapter ${number} Mira follows the aqueduct to the city.` })) } };
}

/** The report a research writes from what it found: the article it was given, as its source. */
function report(system: string, user: string): string | undefined {
  if (!/You write the report of a research/.test(system)) return undefined;
  const title = /Roman roads/.test(user) ? "Roman roads" : "Roman aqueducts";
  return `# ${title}\n\nThe water ran by gravity along a gentle slope [1].\n\n## Sources\n\n- [1] ${ARTICLE}\n\n## Limits\n\nOne encyclopedia only.\n`;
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
      ? { pages: [{ key: "Roman_aqueduct", title: "Roman aqueduct", excerpt: "Roman aqueduct" }] }
      : { title: "Roman aqueduct", extract: "The Romans built aqueducts to bring water into cities, by gravity along a gentle downward slope.", content_urls: { desktop: { page: ARTICLE } } });
  });
  await page.route(/^https:\/\/www\.wikidata\.org\//, (route) => { asked.push("www.wikidata.org"); return answer(route, { search: [] }); });
  await page.route(/^https:\/\/(api\.gdeltproject\.org|api\.duckduckgo\.com|api\.search\.brave\.com|api\.tavily\.com)\//, (route) => { asked.push(new URL(route.request().url()).hostname); return route.abort("internetdisconnected"); });
  return asked;
}

function watchGitHub(page: Page): string[] {
  const requests: string[] = [];
  page.on("request", (request) => { if (/^https:\/\/(?:api\.)?github\.com\//.test(request.url())) requests.push(`${request.method()} ${request.url()}`); });
  void page.route(/^https:\/\/(?:api\.)?github\.com\//, (route) => route.abort("internetdisconnected"));
  return requests;
}

interface RunFile {
  status: string;
  stop?: { code: string; message: string };
  config: { runId: string };
  research: Array<{ id: string; round: number; status: string; researcher?: string; mode?: string; report?: string; period?: string; usage?: { calls: number } }>;
  usage: { calls: number };
}

async function runEnded(page: Page, timeout = 150_000): Promise<RunFile> {
  const started = Date.now();
  let run: RunFile | undefined;
  while (Date.now() - started < timeout) {
    run = (await filesUnder(page, BOOK.repo, "editorial/runs/")).filter((file) => /^editorial\/runs\/[^/]+\/run\.json$/.test(file.path)).map((file) => JSON.parse(file.text) as RunFile)[0];
    if (run && ENDED.includes(run.status)) return run;
    await page.waitForTimeout(500);
  }
  throw new Error(`The editorial run did not end: ${JSON.stringify(run ?? null)}`);
}

/** The reports of the archive, with the keys of their frontmatter that say where they come from. */
async function reports(page: Page): Promise<Array<{ path: string; text: string; field: (key: string) => string | undefined }>> {
  return (await filesUnder(page, BOOK.repo, "research/")).filter((file) => /^research\/[^/]+\.md$/.test(file.path)).map((file) => ({
    path: file.path,
    text: file.text,
    field: (key: string) => new RegExp(`^${key}: (.+)$`, "m").exec(file.text.split("\n---")[0])?.[1]?.trim(),
  }));
}

let ai: StubProvider;
test.beforeAll(async () => {
  ai = await startProvider({ answers: { editorial_decision: (user) => directorDecision(user), editorial_version: (user) => synopsisVersion(user), research_queries: () => ({ queries: ["Roman aqueduct"] }) }, prose: (user, system) => report(system, user) });
});
test.afterAll(async () => { await ai.close(); });

test("a research of the author and one the Director asks in an editorial run land in the same archive, each with who asked it; the run's report links to the run", async ({ page }) => {
  const github = watchGitHub(page);
  const { book, runId } = await outlinedBook();
  const { openAi } = await seed(page, settingsOf(ai.url, [book]), [book]);
  const providers = await fakeProviders(page);
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  const canon = Object.fromEntries((await filesUnder(page, BOOK.repo, "")).filter((file) => !/^(research|editorial|autopilot|memory)\//.test(file.path)).map((file) => [file.path, file.text]));

  // 1. The author's research, from the Deep Research page: the General researcher, with the encyclopedia.
  await page.goto(`app/books/${BOOK.id}/research`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "New research", exact: true }).click();
  await page.locator("#research-query").fill(AUTHOR_QUERY);
  await page.getByRole("button", { name: "Encyclopedia", exact: true }).click();
  await page.getByRole("button", { name: "Run research", exact: true }).click();
  await expect(page.getByRole("button", { name: /Roman roads/ })).toBeVisible({ timeout: 60_000 });
  let archive = await reports(page);
  expect(archive).toHaveLength(1);
  expect(archive[0].field("origin")).toBe("author");
  expect(archive[0].field("researcher")).toBe("researcher:deep-research");

  // 2. The editorial run of the Synopsis with the Researcher in the room, continued from the Studio: the autopilot carries it out.
  await page.goto(`app/books/${BOOK.id}/planning/studio`, { waitUntil: "domcontentloaded" });
  const item = page.locator(`[data-editorial-run='${runId}']`);
  await expect(item).toBeVisible({ timeout: 30_000 });
  await item.getByRole("button", { name: /^Continue/ }).click();
  const run = await runEnded(page);
  await waitForAutopilot(page, BOOK.repo, ["paused"], 60_000).catch(() => undefined);
  expect(ENDED, JSON.stringify(run.stop)).toContain(run.status);
  const [asked] = run.research;
  expect(asked, JSON.stringify(run.research)).toMatchObject({ round: 1, status: "done", researcher: "researcher:deep-research", mode: "deep", period: "first century AD" });
  expect(asked.usage?.calls, "the research's calls are counted in the run").toBeGreaterThan(0);

  // 3. One archive: the author's report and the Director's, the latter with its run, round, step and request.
  archive = await reports(page);
  expect(archive).toHaveLength(2);
  const directors = archive.filter((entry) => entry.field("origin") === "director");
  expect(directors).toHaveLength(1);
  const director = directors[0];
  expect(director.path).toBe(asked.report);
  expect([director.field("run_id"), director.field("round"), director.field("request_id"), director.field("step"), director.field("researcher"), director.field("period")]).toEqual([run.config.runId, "1", asked.id, `r1:research:researcher:${asked.id}`, "researcher:deep-research", "first century AD"]);
  expect(director.text).toContain(ARTICLE);
  expect(new Set(providers), "only the encyclopedia was asked").toEqual(new Set(["en.wikipedia.org", "www.wikidata.org"]));
  const after = Object.fromEntries((await filesUnder(page, BOOK.repo, "")).filter((file) => !/^(research|editorial|autopilot|memory)\//.test(file.path)).map((file) => [file.path, file.text]));
  expect(after, "nothing of the research reached the canon or the Synopsis").toEqual(canon);

  // 4. The Deep Research page lists both; «Who asked: the Director» keeps the run's; its provenance links to the run, which opens in the Studio.
  await page.goto(`app/books/${BOOK.id}/research`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("button", { name: /Roman roads/ })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: /Roman aqueducts/ })).toBeVisible();
  await page.getByText("Filter the archive", { exact: true }).click();
  await page.getByLabel("Who asked", { exact: true }).selectOption("director");
  await expect(page.getByRole("button", { name: /Roman roads/ })).toBeHidden();
  await page.getByRole("button", { name: /Roman aqueducts/ }).click();
  // The report's provenance (not the filter's option with the same words): who asked it, and the link to its run.
  const provenance = page.getByRole("region", { name: "Where it comes from", exact: true });
  await expect(provenance.getByText("Asked by the Director", { exact: true })).toBeVisible({ timeout: 30_000 });
  await provenance.getByRole("link", { name: run.config.runId, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/app/books/${BOOK.id}/planning/studio`), { timeout: 30_000 });
  const detail = page.locator(`[data-editorial-run='${run.config.runId}']`).getByRole("region", { name: "Details of the run" });
  await expect(detail).toBeVisible({ timeout: 30_000 });
  await expect(detail.locator(`[data-editorial-research='done']`)).toContainText(DIRECTOR_QUERY);
  await expect(detail.locator("[data-research-facts]")).toContainText("first century AD");

  expect(github, "no request went to GitHub").toEqual([]);
  expect(openAi).toEqual([]);
});
