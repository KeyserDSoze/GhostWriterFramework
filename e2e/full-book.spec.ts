import { expect, test, type Page } from "@playwright/test";
import { autopilotFacts, engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, waitForAutopilot, type SeedBook, type StubProvider } from "./helpers/autopilot";

// B69 (mandate 2 §27) — a whole book from its Synopsis to a reviewed scene, on ONE book kept on this device, with GitHub out of reach and a stub provider.
// The book has chapter 1 written as the author first wrote it (one scene) and no Synopsis. In Design the author writes two entries by hand (no AI call),
// has the Brainstormer regenerate the first with a prompt (one call: a proposal beside the entry, which changes only when she uses it in the Studio) and
// consolidates both. In Scripting the Ghostwriter writes the scene's Script from the consolidated entry (a proposal, used by her); a Scripting run of
// exactly two rounds leaves a proposal of its own beside the Script; she merges the two versions with a prompt (Director, Ghostwriter, Director: C beside
// A and B, both untouched) and uses C. In Writing she writes the scene's draft by hand; «Generate the consolidated from the draft» asks the Ghostwriter
// alone for a proposal that joins the draft and the consolidated text without replacing either; she compares and uses it for the scene (the old text
// archived, the draft as she wrote it). Last, an editorial run only evaluates the chapter: readers and the Director judge it, nothing is rewritten. At
// every step the active text stays as it is until she chooses, and the autopilot never works on the book of its own: it is never started before the
// Scripting run, and then it only carries out, one phase a step, the two runs she launched.

test.use({ serviceWorkers: "block" });
test.setTimeout(420_000);

const BOOK = { id: "book-full-b69", repo: "e2e-local-full-b69", name: "The Glass Harbor" };
const CHAPTER = "001-the-cellar";
const SCENE = "001-the-jars";
const CHAPTER_UID = "ch-b69cellar0001";
const SCENE_UID = "sc-b69jars00001";
const SCRIPT_PATH = `scripts/${CHAPTER}/${SCENE}.md`;
const DRAFT_PATH = `drafts/${CHAPTER}/${SCENE}.md`;
const FINAL_PATH = `chapters/${CHAPTER}/${SCENE}.md`;
const FIRST = "The cellar was dry that night, and Mira counted the jars twice before she slept.";
const CHAPTER_FILE = `---\ntype: chapter\nid: chapter:${CHAPTER}\nnumber: 1\ntitle: The Cellar\nuid: ${CHAPTER_UID}\n---\n\n# The Cellar\n`;
const SCENE_FILE = `---\ntype: paragraph\nid: paragraph:${CHAPTER}:${SCENE}\nchapter: chapter:${CHAPTER}\nnumber: 1\ntitle: The Jars\nuid: ${SCENE_UID}\n---\n\n${FIRST}\n`;
/** The entries the author writes by hand. */
const ENTRIES = [
  { number: 1, title: "The Cellar", body: "Mira goes down to the cellar and counts the jars." },
  { number: 2, title: "The Wall", body: "The storm cracks the sea wall while the town sleeps." },
];
/** What she asks of the Brainstormer for entry 1, and what it proposes. */
const REGENERATE_PROMPT = "Let her find the second ledger among the jars.";
const ENTRY_AI = "Mira goes down to the cellar, finds her father's second ledger among the jars and hides it from Orrin.";
const ENTRY_AI_GOAL = "The second ledger enters the story.";
/** The Scripts: the one the Ghostwriter writes from the entry (A) and the one the merge makes of A and the run's version (C). */
const SCRIPT_PROMPT = "Slow, and keep the ledger hidden.";
const SCRIPT_GENERATED = `{section title="The jars" id=b-scene\n  [event id=b-cellar] Mira goes down to the cellar with a lamp.\n  [reaction id=b-ledger] She finds the second ledger among the jars.\n  {dialogue speakers="character:mira character:orrin" aim="keep the ledger hidden"\n    [line speaker=character:orrin] What did you find down there?\n  }\n}\n`;
const GENERATED_EVENT = "Mira goes down to the cellar with a lamp.";
const MERGE_PROMPT = "Keep the lamp and the dialogue of A, and the harbour of B.";
const MERGED_EVENT = "Mira goes down to the cellar with a lamp and hears the harbour through the wall.";
const SCRIPT_MERGED = `{section title="The jars" id=b-scene\n  [event id=b-cellar] ${MERGED_EVENT}\n  [reaction id=b-ledger] She finds the second ledger among the jars and hides it under her coat.\n  {dialogue speakers="character:mira character:orrin" aim="keep the ledger hidden"\n    [line speaker=character:orrin] What did you find down there?\n  }\n}\n`;
/** What every version of the run's Scripts says (the engine's fake writes them, one a round). */
const RUN_EVENT = "Mira reaches the harbour.";
/** The draft she writes by hand, and what the Ghostwriter makes of it. */
const DRAFT = "mira, the lamp, the jars, the ledger under the coat, orrin on the stairs asking";
const GHOST_PROMPT = "Keep it quiet and end on the question.";
const PROSE = "Mira held the lamp low over the jars until she found it: the second ledger, swollen with salt. She slid it under her coat as steps came down the stairs, and Orrin asked what she had found.";
const SUMMARY = "Mira finds the second ledger and hides it from Orrin.";
const ENDED = ["cancelled", "failed", "budget_exhausted", "incomplete", "needs_human", "completed_proposed", "approved", "applied", "verified", "superseded"];

/** The book, made in Node by the engine: no Synopsis, chapter 1 written (one scene, as the author first wrote it). */
async function writtenChapterBook(): Promise<SeedBook> {
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0, title: BOOK.name }));
  return { ...BOOK, files: { ...store.toObject(), [`chapters/${CHAPTER}/chapter.md`]: CHAPTER_FILE, [FINAL_PATH]: SCENE_FILE } };
}

function watchGitHub(page: Page): string[] {
  const requests: string[] = [];
  page.on("request", (request) => { if (/^https:\/\/(?:api\.)?github\.com\//.test(request.url())) requests.push(`${request.method()} ${request.url()}`); });
  void page.route(/^https:\/\/(?:api\.)?github\.com\//, (route) => route.abort("internetdisconnected"));
  return requests;
}

/** The texts of the book's files under a folder, by path. */
async function textsUnder(page: Page, prefix: string): Promise<Record<string, string>> {
  return Object.fromEntries((await filesUnder(page, BOOK.repo, prefix)).map((file) => [file.path, file.text]));
}

/** The entries of the Synopsis as the files on the device say them. */
async function entries(page: Page): Promise<Array<{ number: number; title: string; body: string; uid: string }>> {
  const engine = await engineModule("index.js");
  const files = (await filesUnder(page, BOOK.repo, "outline/chapters/")).map((file) => ({ path: file.path, content: file.text, hash: file.path }));
  const outline = await engine.parseOutline(files);
  return outline.chapters.map((entry: { number: number; title: string; body: string; frontmatter: Record<string, unknown> }) => ({ number: entry.number, title: entry.title, body: entry.body, uid: String(entry.frontmatter.uid ?? "") }));
}

async function writeEntry(page: Page, number: number, title: string, body: string): Promise<void> {
  const entry = page.locator(`[data-outline-entry='${number}']`);
  await entry.getByLabel(`Hypothetical title of chapter ${number}`, { exact: true }).fill(title);
  await entry.getByLabel(`What happens in chapter ${number}`, { exact: true }).fill(body);
  await entry.getByRole("button", { name: `Save chapter ${number}`, exact: true }).click();
  await expect(page.getByText(`Chapter ${number} saved.`).first()).toBeVisible({ timeout: 30_000 });
}

/** The records of the consolidation of an environment, as the engine reads its ledger. */
async function ledger(page: Page, level: "design" | "scripting" | "writing"): Promise<Array<{ ref: string; status: string }>> {
  const engine = await engineModule("index.js");
  const path = `editorial/consolidation/${level}.yml`;
  return (engine.readConsolidationLedger((await textsUnder(page, path))[path] ?? null, level).value as { records: Array<{ ref: string; status: string }> }).records;
}

/** The proposals of the Synopsis (`editorial/candidates/synopsis/`): the chapter each is about, where it stands, who made it. */
async function synopsisProposals(page: Page): Promise<Array<{ chapter: number; status: string; origin: string; text: string }>> {
  return (await filesUnder(page, BOOK.repo, "editorial/candidates/synopsis/")).map((file) => ({
    chapter: Number(/^target:\n {2}kind: [a-z-]+\n {2}number: (\d+)$/m.exec(file.text)?.[1] ?? 0),
    status: /^status: ([a-z_]+)$/m.exec(file.text)?.[1] ?? "",
    origin: /^origin: ([a-z_-]+)$/m.exec(file.text)?.[1] ?? "",
    text: file.text,
  }));
}

/** The proposals of the Scripts or of the prose (`editorial/candidates/<kind>/<id>/candidate.md`): their id, who made them and the run of one. */
async function proposals(page: Page, kind: "script" | "prose"): Promise<Array<{ id: string; origin: string; run: string; text: string }>> {
  return (await filesUnder(page, BOOK.repo, `editorial/candidates/${kind}/`)).flatMap((file) => {
    const id = new RegExp(`^editorial/candidates/${kind}/([^/]+)/candidate\\.md$`).exec(file.path)?.[1];
    return id ? [{ id, origin: /^origin: ([a-z_-]+)$/m.exec(file.text)?.[1] ?? "", run: /^run: (\S+)$/m.exec(file.text)?.[1] ?? "", text: file.text }] : [];
  });
}

/** Waits for the proposal of the Scripts a merge makes, and answers its id. */
async function mergedScripts(page: Page, timeout = 60_000): Promise<string> {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const merged = (await proposals(page, "script")).find((proposal) => proposal.origin === "merge");
    if (merged) return merged.id;
    await page.waitForTimeout(250);
  }
  throw new Error(`No merged proposal of the Scripts was made: ${JSON.stringify(await proposals(page, "script"))}`);
}

/** An editorial run of the book as its `run.json` says it. */
interface RunFile {
  status: string;
  stop?: { code: string; message: string };
  rounds: Array<{ round: number; judgements: Array<{ kind: string; score: number | null }>; decision?: { verdict: string } }>;
  config: { runId: string; preset: string; mode: string; apply: string; scope: { kind: string; chapter?: number }; rounds: { count: number; mode: string } };
}

async function editorialRuns(page: Page): Promise<RunFile[]> {
  return (await filesUnder(page, BOOK.repo, "editorial/runs/")).filter((file) => /^editorial\/runs\/[^/]+\/run\.json$/.test(file.path)).map((file) => JSON.parse(file.text) as RunFile);
}

/** Waits for the run that is not in `before` to end, and fails with what its file and the autopilot say when it does not. */
async function runEnded(page: Page, before: ReadonlySet<string>, timeout = 150_000): Promise<RunFile> {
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

/** What the autopilot's state says of its work: the editorial runs it carries out, and whether it has a plan of the book of its own. */
async function autopilotState(page: Page): Promise<{ editorial?: { purpose?: string; runs?: string[] }; plan?: { approved?: boolean } | null } | null> {
  const text = (await textsUnder(page, "autopilot/state.json"))["autopilot/state.json"];
  return text ? JSON.parse(text) : null;
}

let ai: StubProvider;
/** What the agents were asked, in order: the Brainstormer's regeneration, the Ghostwriter's Scripts, the Director's instructions of the merge, the Ghostwriter's prose. */
const regenerateAsks: string[] = [];
const scriptAsks: string[] = [];
const mergeAsks: string[] = [];
const ghostwriterAsks: string[] = [];

test.beforeAll(async () => {
  ai = await startProvider({
    answers: {
      synopsis_entry: (user, system) => {
        regenerateAsks.push(`${system}\n${user}`);
        return { title: ENTRIES[0].title, text: ENTRY_AI, design: { goal: ENTRY_AI_GOAL }, rationale: "The ledger gives the cellar a reason." };
      },
      // «Generate scene scripts»: every scene asked (`- [key] scene N: title`), with the Script of A.
      script_scenes: (user, system) => {
        scriptAsks.push(`${system}\n${user}`);
        const asked = [...user.matchAll(/^- \[([^\]]+)\] scene (\d+): ([^\n(]+?)(?: \(|$)/gm)].map((match) => ({ key: match[1], number: Number(match[2]), title: match[3].trim() }));
        const scenes = asked.length ? asked : [{ key: SCENE, number: 1, title: "The Jars" }];
        return { rationale: "The scene follows the consolidated entry.", assumptions: [], scenes: scenes.map((scene) => ({ ...scene, mode: "rewrite", script: SCRIPT_GENERATED })) };
      },
      merge_director_instructions: (user) => {
        mergeAsks.push(user);
        return { verdict: "merge", summary: "The lamp and the dialogue of A, the harbour of B.", keep_from_a: ["the lamp", "the dialogue"], keep_from_b: ["the harbour"], instructions: ["Let the harbour be heard from the cellar.", "Keep Orrin's question."], constraints: ["A Script, never prose."], conflicts: [], rationale: "Together they make the scene tense." };
      },
      merge_version: () => ({ rationale: "As instructed.", kept_from_a: ["the lamp", "the dialogue"], kept_from_b: ["the harbour"], version: { script: SCRIPT_MERGED } }),
      merge_validation: () => ({ valid: true, problems: [], repair: [], fix_parts: [], rationale: "C follows the instructions and is a valid Script." }),
      ghostwriter_scene: (user, system) => {
        ghostwriterAsks.push(`${system}\n${user}`);
        return { prose: PROSE, summary: SUMMARY };
      },
    },
  });
});
test.afterAll(async () => { await ai.close(); });

test("B69: a whole book — the Synopsis by hand and with a prompt, consolidated; a Script from it, a Scripting run and a merge with a prompt; a draft by hand, the consolidated text by the Ghostwriter alone, chosen; a review — each proposal beside the active text until the author chooses", async ({ page }) => {
  const github = watchGitHub(page);
  const book = await writtenChapterBook();
  const { openAi } = await seed(page, settingsOf(ai.url, [book]), [book]);
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  const firstText = await textsUnder(page, "chapters/");
  expect(firstText).toEqual({ [`chapters/${CHAPTER}/chapter.md`]: CHAPTER_FILE, [FINAL_PATH]: SCENE_FILE });
  const noAutopilot = async (when: string) => expect(Object.keys(await textsUnder(page, "autopilot/")), `${when}: the autopilot never started`).not.toContain("autopilot/state.json");

  // 1. Design by hand: the first chapter of an empty Synopsis and one more, each written and saved. No AI call; the entry of the written chapter takes
  //    the chapter's identity.
  await page.goto(`app/books/${BOOK.id}/planning`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Add the first chapter", exact: true }).click({ timeout: 30_000 });
  await expect(page.locator("[data-outline-entry='1']")).toBeVisible({ timeout: 30_000 });
  await writeEntry(page, 1, ENTRIES[0].title, ENTRIES[0].body);
  await page.getByRole("button", { name: "Add a chapter at the end", exact: true }).click();
  await expect(page.locator("[data-outline-entry='2']")).toBeVisible({ timeout: 30_000 });
  await writeEntry(page, 2, ENTRIES[1].title, ENTRIES[1].body);
  expect(ai.asked, "the Synopsis written by hand asks no AI").toEqual([]);
  const handWritten = await entries(page);
  expect(handWritten.map((entry) => [entry.number, entry.title, entry.body])).toEqual(ENTRIES.map((entry) => [entry.number, entry.title, entry.body]));
  expect(handWritten[0].uid, "the entry of the written chapter is the chapter's, in Design as in Writing").toBe(CHAPTER_UID);
  const handFiles = await textsUnder(page, "outline/chapters/");
  expect(await textsUnder(page, "chapters/"), "the Synopsis never touches the prose").toEqual(firstText);

  // 2. Entry 1 regenerated with a prompt: one call of the Brainstormer, with the prompt and the entry as it is; a proposal beside the entry, which does
  //    not change.
  let asked = ai.asked.length;
  await page.locator("[data-outline-entry='1'] [data-outline-action='ai']").click();
  await page.locator("[data-outline-action='regenerate']").click();
  const regenerate = page.locator("[data-regenerate-entry]");
  await expect(regenerate).toBeVisible({ timeout: 30_000 });
  await regenerate.getByLabel("What should change?", { exact: true }).fill(REGENERATE_PROMPT);
  await regenerate.getByRole("button", { name: "Generate the proposal", exact: true }).click();
  await expect(regenerate.getByText(`A proposal for Chapter 1 — ${ENTRIES[0].title} is ready beside the active entry.`)).toBeVisible({ timeout: 60_000 });
  expect(ai.asked.slice(asked), "one call of the Brainstormer, no loop").toEqual(["synopsis_entry"]);
  expect(regenerateAsks.at(-1)).toContain(REGENERATE_PROMPT);
  expect(regenerateAsks.at(-1)).toContain(ENTRIES[0].body);
  expect(await textsUnder(page, "outline/chapters/"), "the entry stays as the author wrote it").toEqual(handFiles);
  const proposed = await synopsisProposals(page);
  expect(proposed.map((proposal) => [proposal.chapter, proposal.status, proposal.origin])).toEqual([[1, "proposed", "brainstorming"]]);
  expect(proposed[0].text).toContain(ENTRY_AI);
  expect(proposed[0].text).toContain(REGENERATE_PROMPT);

  // 3. The Studio: the proposal beside the entry; used, with no AI: the entry takes it (and its design), the other entry as it was.
  await regenerate.getByRole("link", { name: "Compare it in the Studio", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/app/books/${BOOK.id}/planning/studio`), { timeout: 30_000 });
  const drafts = page.locator("[data-synopsis-drafts]");
  await expect(drafts.locator("[data-drafts-view='pending']")).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
  // The proposal (never the version it replaces, which appears beside it once it is used).
  const card = drafts.locator("[data-drafts-group='1'] li[data-draft-candidate]:not([data-draft-origin='previous'])");
  await expect(card).toHaveCount(1, { timeout: 30_000 });
  await expect(card).toHaveAttribute("data-draft-state", "pending");
  await expect(card.locator("[data-version='active'] [data-version-text]")).toHaveText(ENTRIES[0].body);
  await expect(card.locator("[data-version='draft'] [data-version-text]")).toHaveText(ENTRY_AI);
  asked = ai.asked.length;
  await card.locator("[data-draft-action='use']").click();
  await expect(drafts.locator("[data-drafts-group='1'] [data-active-only]")).toContainText(ENTRY_AI, { timeout: 30_000 });
  await expect(drafts.locator("[data-drafts-group='1'] [data-draft-candidate]:not([data-draft-origin='previous'])")).toHaveAttribute("data-draft-state", "applied");
  // The entry it replaced is in the view «Previous versions»: the new entry on the left, the previous one on the right.
  await drafts.locator("[data-drafts-view='previous']").click();
  const previous = drafts.locator("[data-drafts-group='1'] li[data-draft-origin='previous'] [data-draft-columns]");
  await expect(previous).toHaveCount(1, { timeout: 30_000 });
  await expect(previous.locator("[data-version='active'] [data-version-text]")).toHaveText(ENTRY_AI);
  await expect(previous.locator("[data-version='draft']")).toContainText("Previous version");
  await expect(previous.locator("[data-version='draft'] [data-version-text]")).toHaveText(ENTRIES[0].body);
  expect(ai.asked.length, "using a proposal asks no AI").toBe(asked);
  const adopted = await entries(page);
  expect(adopted.map((entry) => [entry.number, entry.title, entry.body, entry.uid])).toEqual([[1, ENTRIES[0].title, ENTRY_AI, CHAPTER_UID], [2, ENTRIES[1].title, ENTRIES[1].body, handWritten[1].uid]]);
  const adoptedFiles = await textsUnder(page, "outline/chapters/");
  expect(adoptedFiles["outline/chapters/001.md"]).toContain(ENTRY_AI_GOAL);
  expect(adoptedFiles["outline/chapters/002.md"], "the other entry is untouched").toBe(handFiles["outline/chapters/002.md"]);

  // 4. The Synopsis consolidated: both entries in one batch; the ledger of Design and the baselines, never an entry.
  await page.goto(`app/books/${BOOK.id}/planning`, { waitUntil: "domcontentloaded" });
  await expect(page.locator("[data-outline-entry='2']")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("checkbox", { name: "Select chapter 1", exact: true }).check();
  await page.getByRole("checkbox", { name: "Select chapter 2", exact: true }).check();
  const bar = page.getByRole("group", { name: "Selected entries", exact: true });
  await expect(bar).toContainText("2 entries selected");
  await bar.getByRole("button", { name: "Approve the selected entries", exact: true }).click();
  await page.getByRole("dialog", { name: "Approve 2 Synopsis entries?" }).getByRole("button", { name: "Approve 2 entries", exact: true }).click();
  await expect(page.locator("[data-consolidation-results]")).toContainText("consolidated", { timeout: 30_000 });
  await expect(page.locator("[data-outline-entry='1'] [data-unit-phase='consolidated']")).toBeVisible();
  await expect(page.locator("[data-outline-entry='2'] [data-unit-phase='consolidated']")).toBeVisible();
  expect((await ledger(page, "design")).map((record) => [record.ref, record.status])).toEqual([[`chapter:${CHAPTER_UID}`, "consolidated"], [`chapter:${handWritten[1].uid}`, "consolidated"]]);
  expect(await textsUnder(page, "outline/chapters/"), "consolidating writes no entry").toEqual(adoptedFiles);
  expect(ai.asked.length, "and asks no AI").toBe(asked);

  // 5. Scripting: the chapter's page says its entry is consolidated; «Generate scene scripts» asks the Ghostwriter once, from that entry and with the
  //    author's request; a proposal to compare, no Script written and no prose. Used (no AI): the scene's Script, with the scene's identity.
  await page.goto(`app/books/${BOOK.id}/scripting`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { level: 1, name: "Scripting" })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("link", { name: "Scripts of chapter 1", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/app/books/${BOOK.id}/scripting/${CHAPTER}$`), { timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1, name: "Chapter 1 — The Cellar" })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("[data-scripting-synopsis]")).toContainText("Consolidated in Design");
  await expect(page.locator(`[data-scripting-scene='${SCENE}']`)).toContainText("No Script yet.");
  const actions = page.getByRole("toolbar", { name: "Actions of the chapter's Scripts" });
  asked = ai.asked.length;
  await actions.getByRole("button", { name: "Generate scene scripts", exact: true }).click();
  const generate = page.getByRole("dialog", { name: "Generate scene scripts" });
  await generate.getByRole("radio", { name: /^Every scene/ }).check();
  await generate.getByLabel("What you ask (optional)").fill(SCRIPT_PROMPT);
  await generate.getByRole("button", { name: "Generate", exact: true }).click();
  const generated = page.locator("[data-script-compare]");
  await expect(generated.locator(`[data-compare-scene='${SCENE}']`)).toHaveAttribute("data-compare-status", "added", { timeout: 60_000 });
  await expect(generated).toContainText(`Asked: ${SCRIPT_PROMPT}`);
  expect(ai.asked.slice(asked), "one request to the Ghostwriter").toEqual(["script_scenes"]);
  expect(scriptAsks.at(-1), "the Scripts are made from the consolidated entry").toContain("consolidated by the author: it binds");
  expect(scriptAsks.at(-1)).toContain(ENTRY_AI);
  expect(scriptAsks.at(-1)).toContain(SCRIPT_PROMPT);
  expect(await textsUnder(page, "scripts/"), "no Script is written by a proposal").toEqual({});
  expect(await textsUnder(page, "chapters/"), "and no prose").toEqual(firstText);
  expect((await proposals(page, "script")).map((proposal) => proposal.origin)).toEqual(["ghostwriter"]);
  asked = ai.asked.length;
  await generated.locator("[data-version-action='use']").click();
  await expect(generated.getByText(/^The proposal is used/)).toBeVisible({ timeout: 30_000 });
  expect(ai.asked.length, "using it asks no AI").toBe(asked);
  const firstScripts = await textsUnder(page, "scripts/");
  expect(Object.keys(firstScripts)).toEqual([SCRIPT_PATH]);
  expect(firstScripts[SCRIPT_PATH]).toContain(GENERATED_EVENT);
  expect(firstScripts[SCRIPT_PATH]).toMatch(new RegExp(`^scene_uid: ${SCENE_UID}$`, "m"));
  expect(await textsUnder(page, "chapters/"), "the Scripting never writes prose").toEqual(firstText);
  await noAutopilot("Design and the Scripts of the Ghostwriter");

  // 6. A Scripting run of exactly two rounds, from the Studio's launcher, its result left to the author: the autopilot carries it out one phase a step.
  //    It ends with a proposal of its own; the Scripts, the prose and the Synopsis stay as they are.
  await page.goto(`app/books/${BOOK.id}/planning/studio`, { waitUntil: "domcontentloaded" });
  const runs = page.locator("[data-editorial-runs]");
  await expect(runs.getByRole("heading", { name: "Editorial runs" })).toBeVisible({ timeout: 30_000 });
  await expect(runs).toContainText("No editorial run yet.", { timeout: 30_000 });
  await page.locator("[data-editorial-new]").click();
  let launcher = page.getByRole("dialog", { name: "New editorial run" });
  await expect(launcher).toBeVisible({ timeout: 30_000 });
  await launcher.getByRole("radio", { name: "Scripts of a chapter", exact: true }).check();
  await launcher.getByLabel("Chapter", { exact: true }).selectOption("1");
  await launcher.getByLabel("Number of rounds", { exact: true }).selectOption("2");
  await launcher.getByRole("radio", { name: "Exactly this many", exact: true }).check();
  await launcher.getByRole("radio", { name: "Ask me", exact: true }).check();
  expect(await editorialRuns(page), "nothing is created before the confirmation").toEqual([]);
  asked = ai.asked.length;
  await launcher.locator("[data-editorial-start]").click();
  await expect(launcher, "the run started: the launcher closed").toBeHidden({ timeout: 30_000 });
  const scripting = await runEnded(page, new Set());
  expect(["completed_proposed", "approved"], JSON.stringify(scripting.stop)).toContain(scripting.status);
  expect([scripting.config.preset, scripting.config.scope.kind, scripting.config.scope.chapter, scripting.config.rounds.count, scripting.config.rounds.mode]).toEqual(["chapter-scripting", "chapter", 1, 2, "exact"]);
  expect(scripting.rounds.map((round) => round.round), "two rounds, exactly").toEqual([1, 2]);
  await waitForAutopilot(page, BOOK.repo, ["paused"], 60_000);
  expect(ai.asked.slice(asked)).toEqual(expect.arrayContaining(["editorial_version", "editorial_decision"]));
  expect(await textsUnder(page, "scripts/"), "a run overwrites no Script").toEqual(firstScripts);
  expect(await textsUnder(page, "chapters/"), "and writes no prose").toEqual(firstText);
  expect(await textsUnder(page, "outline/chapters/"), "nor the Synopsis").toEqual(adoptedFiles);
  const runProposal = (await proposals(page, "script")).find((proposal) => proposal.run === scripting.config.runId);
  expect(runProposal?.origin, "the run's version is a proposal beside the Script").toBe("editorial");
  // The autopilot only carried out the run the author launched: every step of its log is a phase of that run, and it has no plan of the book.
  const afterRun = await autopilotFacts(page, BOOK.repo);
  expect(afterRun?.steps.length, "the run was carried out by the autopilot, one phase a step").toBeGreaterThan(0);
  expect(afterRun?.steps.filter((step) => !step.startsWith("editorial:")), "it never planned, designed or wrote the book of its own").toEqual([]);
  const stateAfterRun = await autopilotState(page);
  expect([stateAfterRun?.editorial?.purpose, Boolean(stateAfterRun?.plan?.approved)]).toEqual(["run", false]);
  const autopilotSteps = afterRun?.steps.length ?? 0;

  // 7. The runs list opens the run's proposal in Scripting, compared with the Script (A). «Merge with a prompt»: the Director instructs (he reads A, B and
  //    the prompt), the Ghostwriter writes C, the Director validates it — three calls; C is a new proposal, A and B untouched.
  await page.reload({ waitUntil: "domcontentloaded" });
  // A run that ended is kept under «Ended runs», closed until the author opens it.
  const endedRuns = runs.locator("[data-editorial-history] > summary");
  await expect(endedRuns).toHaveText("Ended runs (1)", { timeout: 30_000 });
  await endedRuns.click();
  const runLink = runs.locator(`[data-editorial-run='${scripting.config.runId}'] [data-editorial-scripting]`);
  await expect(runLink).toHaveAttribute("href", `/app/books/${BOOK.id}/scripting/${CHAPTER}?run=${scripting.config.runId}`, { timeout: 30_000 });
  await expect(runLink).toBeVisible();
  await runLink.click();
  await expect(page).toHaveURL(new RegExp(`/app/books/${BOOK.id}/scripting/${CHAPTER}\\?run=${scripting.config.runId}$`), { timeout: 30_000 });
  const runCompare = page.locator(`[data-script-compare='${runProposal!.id}']`);
  await expect(runCompare.locator(`[data-compare-scene='${SCENE}']`)).toBeVisible({ timeout: 30_000 });
  await expect(runCompare).toContainText(RUN_EVENT);
  const runProposalFiles = await textsUnder(page, `editorial/candidates/script/${runProposal!.id}/`);
  asked = ai.asked.length;
  await runCompare.getByRole("button", { name: "Merge with a prompt" }).click();
  const mergeForm = runCompare.locator("[data-version-form='merge']");
  const mergePrompt = mergeForm.getByRole("textbox", { name: "What to keep of A and of B" });
  await expect(mergePrompt).toBeFocused();
  await mergePrompt.fill(MERGE_PROMPT);
  await mergeForm.getByRole("button", { name: "Merge", exact: true }).click();
  const mergedId = await mergedScripts(page);
  const mergedCompare = page.locator(`[data-script-compare='${mergedId}']`);
  await expect(mergedCompare.locator(`[data-compare-scene='${SCENE}']`)).toBeVisible({ timeout: 30_000 });
  await expect(mergedCompare).toContainText(MERGED_EVENT);
  await expect(page.locator(`[data-script-proposal='${mergedId}']`)).toContainText("A merge");
  expect(ai.asked.slice(asked), "the Director instructs, the Ghostwriter writes C, the Director validates it").toEqual(["merge_director_instructions", "merge_version", "merge_validation"]);
  expect(mergeAsks.at(-1), "the Director read A").toContain(GENERATED_EVENT);
  expect(mergeAsks.at(-1), "and B").toContain(RUN_EVENT);
  expect(mergeAsks.at(-1), "and the prompt").toContain(MERGE_PROMPT);
  expect(await textsUnder(page, "scripts/"), "A, the Script in the book, is untouched").toEqual(firstScripts);
  expect(await textsUnder(page, `editorial/candidates/script/${runProposal!.id}/`), "B, the run's proposal, is untouched").toEqual(runProposalFiles);
  const merges = await filesUnder(page, BOOK.repo, "editorial/merges/");
  expect(merges, "the merge is recorded in the book, every reply with it").toHaveLength(1);
  expect(JSON.parse(merges[0].text)).toMatchObject({ status: "completed", prompt: MERGE_PROMPT, steps: [{ step: "instruct" }, { step: "materialize" }, { step: "validate" }] });

  // C used (no AI): the Script is C, with the scene's identity; A is archived as it was; still no prose.
  asked = ai.asked.length;
  await mergedCompare.locator("[data-version-action='use']").click();
  await expect(mergedCompare.getByText(/^The proposal is used/)).toBeVisible({ timeout: 30_000 });
  expect(ai.asked.length, "using C asks no AI").toBe(asked);
  const chosenScripts = await textsUnder(page, "scripts/");
  expect(chosenScripts[SCRIPT_PATH]).toContain(MERGED_EVENT);
  expect(chosenScripts[SCRIPT_PATH]).not.toContain(RUN_EVENT);
  expect(chosenScripts[SCRIPT_PATH]).toMatch(new RegExp(`^scene_uid: ${SCENE_UID}$`, "m"));
  expect(Object.values(await textsUnder(page, `history/scripts/${CHAPTER}/${SCENE}/`)), "the previous Script is archived as it was").toContain(firstScripts[SCRIPT_PATH]);
  expect(await textsUnder(page, "chapters/"), "the Scripting never writes prose").toEqual(firstText);

  // 8. Writing by hand: the scene's working draft, written in its page and saved (Ctrl+S); no AI, the consolidated text as it was.
  await page.goto(`app/books/${BOOK.id}/chapters/${CHAPTER}/paragraphs/001/workspace/draft`, { waitUntil: "domcontentloaded" });
  const draftBox = page.getByRole("textbox", { name: `Paragraph draft ${SCENE}`, exact: true });
  await expect(draftBox).toBeVisible({ timeout: 30_000 });
  // The page reads the draft (there is none yet) once it is drawn: the text is typed again until that reading is over and it stays.
  await expect(async () => {
    await draftBox.fill(DRAFT);
    await page.waitForTimeout(300);
    await expect(draftBox).toHaveValue(DRAFT, { timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
  asked = ai.asked.length;
  await draftBox.press("Control+s");
  await expect.poll(async () => (await textsUnder(page, `drafts/${CHAPTER}/`))[DRAFT_PATH] ?? "", { timeout: 30_000, message: "the draft is saved in the book" }).toContain(DRAFT);
  const handDraft = await textsUnder(page, `drafts/${CHAPTER}/`);
  expect(Object.keys(handDraft)).toEqual([DRAFT_PATH]);
  expect(ai.asked.length, "a draft written by hand asks no AI").toBe(asked);
  expect(await textsUnder(page, "chapters/"), "the consolidated text does not change").toEqual(firstText);

  // 9. The Writing area: the scene with its draft, its consolidated text, its Script (a suggestion: not consolidated) and no proposal yet.
  await page.goto(`app/books/${BOOK.id}/writing`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { level: 1, name: "Writing" })).toBeVisible({ timeout: 30_000 });
  const row = page.locator("#writing-chapter-1");
  await expect(row).toContainText("1 with a draft", { timeout: 30_000 });
  await expect(row).toContainText("1 with consolidated text");
  await row.getByRole("link", { name: "Work on chapter 1 in Writing" }).click();
  await expect(page).toHaveURL(new RegExp(`/app/books/${BOOK.id}/writing/${CHAPTER}$`), { timeout: 30_000 });
  const scene = page.locator(`[data-writing-scene='${SCENE}']`);
  await expect(scene.locator("[data-writing-object='draft']")).toContainText(DRAFT, { timeout: 30_000 });
  await expect(scene.locator("[data-writing-object='final']")).toContainText(FIRST);
  await expect(scene.locator("[data-writing-object='proposals']")).toContainText("No proposal waiting.");
  await expect(scene.locator("[data-writing-script]")).toHaveAttribute("data-writing-script", "suggestion");

  // «Generate the consolidated from the draft»: the Ghostwriter alone (no Director, no reader, no autopilot), from the draft and the chosen Script, with
  // the author's prompt; a proposal beside the draft and the consolidated text, neither replaced.
  const proseBefore = (await proposals(page, "prose")).length;
  asked = ai.asked.length;
  await scene.locator("[data-writing-scene-action='from-draft']").click();
  const ghostwriter = page.locator("[data-ghostwriter-dialog]");
  await expect(ghostwriter).toHaveAttribute("data-ghostwriter-dialog", "form", { timeout: 30_000 });
  await ghostwriter.locator("[data-ghostwriter-prompt]").fill(GHOST_PROMPT);
  await ghostwriter.locator("[data-ghostwriter-generate]").click();
  await expect(ghostwriter.locator("[data-ghostwriter-outcome='proposed']")).toBeVisible({ timeout: 60_000 });
  expect(ai.asked.slice(asked), "the Ghostwriter alone: no Director, no reader").toEqual(["ghostwriter_scene"]);
  expect(ghostwriterAsks.at(-1), "it writes from the author's draft").toContain(DRAFT);
  expect(ghostwriterAsks.at(-1), "following the Script she chose").toContain(MERGED_EVENT);
  expect(ghostwriterAsks.at(-1)).toContain(GHOST_PROMPT);
  const compared = ghostwriter.locator(`[data-prose-scene='${SCENE}']`);
  await expect(compared.locator("[data-version='final'] [data-version-text]")).toContainText(FIRST);
  await expect(compared.locator("[data-version='draft'] [data-version-text]")).toContainText(PROSE);
  expect(await textsUnder(page, "chapters/"), "the consolidated text does not change").toEqual(firstText);
  expect(await textsUnder(page, `drafts/${CHAPTER}/`), "the working draft is the author's").toEqual(handDraft);
  const proseProposals = await proposals(page, "prose");
  expect(proseProposals).toHaveLength(proseBefore + 1);
  const ghostProposal = proseProposals.find((proposal) => proposal.origin === "ghostwriter");
  expect(ghostProposal?.text).toContain(`prompt: ${GHOST_PROMPT}`);
  expect((await autopilotFacts(page, BOOK.repo))?.steps.length, "the Writing started no autopilot step").toBe(autopilotSteps);
  await page.keyboard.press("Escape");
  await expect(ghostwriter).toBeHidden({ timeout: 30_000 });

  // The three objects side by side; compared, and the proposal used for the scene (no AI): the consolidated text is the proposal's, with every key of
  // the scene and its summary; the old text archived; the draft as the author wrote it.
  await expect(scene.locator("[data-writing-proposal-state='pending']")).toBeVisible({ timeout: 30_000 });
  await expect(scene.locator("[data-writing-object='draft']")).toContainText(DRAFT);
  await expect(scene.locator("[data-writing-object='final']")).toContainText(FIRST);
  await scene.locator(`[data-writing-compare='${SCENE}']`).click();
  const panel = scene.locator("[data-prose-drafts]");
  await expect(panel.locator("[data-prose-badge]")).toHaveAttribute("data-prose-badge", "pending", { timeout: 30_000 });
  expect((await textsUnder(page, FINAL_PATH))[FINAL_PATH], "nothing before the choice").toBe(SCENE_FILE);
  asked = ai.asked.length;
  await panel.locator("[data-prose-scene-action='use']").click();
  await expect(panel.locator("[data-prose-outcome='sceneUsed']")).toBeVisible({ timeout: 30_000 });
  expect(ai.asked.length, "using the proposal asks no AI").toBe(asked);
  const chosenProse = await textsUnder(page, "chapters/");
  const final = chosenProse[FINAL_PATH];
  expect(final).toContain(PROSE);
  expect(final).not.toContain(FIRST);
  expect(final).toMatch(new RegExp(`^uid: ${SCENE_UID}$`, "m"));
  expect(final).toMatch(new RegExp(`^summary: ${SUMMARY.replace(/[.,]/g, "\\$&")}$`, "m"));
  expect(Object.values(await textsUnder(page, `history/prose/${CHAPTER}/${SCENE}/`)), "the previous text is archived as it was").toEqual([SCENE_FILE]);
  expect(await textsUnder(page, `drafts/${CHAPTER}/`), "the working draft is still the author's").toEqual(handDraft);
  expect(await textsUnder(page, "scripts/"), "and the Script the one she chose").toEqual(chosenScripts);

  // 10. A review: an editorial run that only evaluates chapter 1 (one exact round, one simulated reader). The reader and the Director judge the text
  //     she chose; no version is asked, nothing of the book is rewritten.
  await page.goto(`app/books/${BOOK.id}/planning/studio`, { waitUntil: "domcontentloaded" });
  await expect(runs.getByRole("heading", { name: "Editorial runs" })).toBeVisible({ timeout: 30_000 });
  await page.locator("[data-editorial-new]").click();
  launcher = page.getByRole("dialog", { name: "New editorial run" });
  await expect(launcher).toBeVisible({ timeout: 30_000 });
  await launcher.getByRole("radio", { name: "Write a chapter", exact: true }).check();
  await launcher.getByLabel("How", { exact: true }).selectOption("evaluate");
  await launcher.getByLabel("Chapter", { exact: true }).selectOption("1");
  await expect(launcher.getByLabel("Chapter", { exact: true }).locator("option:checked")).toHaveText(/\(written\)$/);
  await launcher.getByLabel("Number of rounds", { exact: true }).selectOption("1");
  await launcher.getByRole("radio", { name: "Exactly this many", exact: true }).check();
  await launcher.getByRole("group", { name: "Simulated readers", exact: true }).getByRole("checkbox").first().check();
  asked = ai.asked.length;
  await launcher.locator("[data-editorial-start]").click();
  await expect(launcher, "the run started: the launcher closed").toBeHidden({ timeout: 30_000 });
  const review = await runEnded(page, new Set([scripting.config.runId]));
  expect(["completed_proposed", "approved"], JSON.stringify(review.stop)).toContain(review.status);
  expect([review.config.preset, review.config.mode, review.config.scope.chapter]).toEqual(["chapter-writing", "evaluate", 1]);
  expect(review.rounds, "one round, exactly").toHaveLength(1);
  expect(review.rounds[0].judgements.filter((judgement) => judgement.kind === "reading").length, "the reader read the chapter").toBeGreaterThan(0);
  expect(review.rounds[0].decision?.verdict, "and the Director judged it").toBeTruthy();
  await waitForAutopilot(page, BOOK.repo, ["paused"], 60_000);
  const reviewCalls = ai.asked.slice(asked);
  expect(reviewCalls).toEqual(expect.arrayContaining(["editorial_reading", "editorial_decision"]));
  expect(reviewCalls, "an evaluation asks for no new version").not.toContain("editorial_version");
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(runs.locator(`[data-editorial-run='${review.config.runId}']`)).toHaveAttribute("data-status", review.status, { timeout: 30_000 });
  expect(await textsUnder(page, "chapters/"), "the review rewrites no prose").toEqual(chosenProse);
  expect(await textsUnder(page, `drafts/${CHAPTER}/`)).toEqual(handDraft);
  expect(await textsUnder(page, "scripts/")).toEqual(chosenScripts);
  expect(await textsUnder(page, "outline/chapters/")).toEqual(adoptedFiles);
  expect((await proposals(page, "prose")).map((proposal) => proposal.id), "and proposes no prose").toEqual(proseProposals.map((proposal) => proposal.id));

  // The autopilot, at the end: it carried out the two runs the author launched, one phase a step, and nothing else.
  const facts = await autopilotFacts(page, BOOK.repo);
  expect(facts?.steps.filter((step) => !step.startsWith("editorial:")), "the autopilot never planned, designed or wrote the book of its own").toEqual([]);
  const state = await autopilotState(page);
  expect([state?.editorial?.purpose, Boolean(state?.plan?.approved)]).toEqual(["run", false]);
  expect((await editorialRuns(page)).map((run) => run.config.preset).sort(), "the only runs are the author's").toEqual(["chapter-scripting", "chapter-writing"]);
  expect(github, "no request went to GitHub").toEqual([]);
  expect(openAi).toEqual([]);
});
