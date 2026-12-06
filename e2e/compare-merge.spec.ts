import { expect, test, type Page } from "@playwright/test";
import { engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, type SeedBook, type StubProvider } from "./helpers/autopilot";

// B28 / A27 — «Merge with a prompt» in the Synopsis, on a book kept on this device, with a stub provider and GitHub out of reach. A draft (B) waits beside
// the entry of chapter 1 (A); the author asks to merge them, saying what to keep of each. The Director instructs, the Ghostwriter writes C, the Director
// validates it — three calls of the provider, each with its tool —; C appears as a new draft of the chapter, next to the entry and to B, saying where it
// comes from; nothing of the Synopsis changes until the author uses C, and then the entry takes C. The same for the two alternatives of a Brainstorming
// run, in the detail of the run in the Studio: C is a proposal of the run's own, with its parents; the author adopts it, and its proposals become accepted
// ideas of the book's memory — nothing of the Synopsis changes.

test.use({ serviceWorkers: "block" });
test.setTimeout(180_000);

const BOOK = { id: "book-compare-merge", repo: "e2e-local-compare-merge", name: "The Glass Harbor" };
const ENTRY = "Mira reaches the harbour at dawn and finds the boats gone.";
const B_BODY = "Mira reaches the harbour at night: the lamp is out and the tide is wrong.";
const C_BODY = "Mira reaches the harbour at night and finds the boats gone, while the tide runs wrong.";
const PROMPT = "Keep the night of B and the missing boats of A.";
const DRAFT_ID = "cand-e2emergeb0001";

/** The book, made in Node by the engine: two entries of the author's, and a draft of the first one (B) made on it. */
async function mergeBook(): Promise<SeedBook> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore({
    ...seedBookFiles({ title: BOOK.name }),
    [engine.OUTLINE_BOOK_FILE]: engine.serializeOutlineBook({ body: "A harbour town built on glass hides a lie that the tide will tell.", origin: "author" }),
    [engine.outlineChapterPath(1)]: engine.serializeOutlineChapter({ number: 1, title: "The Harbour", body: ENTRY, origin: "author", frontmatter: { uid: "ch-harbour00001" }, design: { goal: "Reach the harbour." } }),
    [engine.outlineChapterPath(2)]: engine.serializeOutlineChapter({ number: 2, title: "The Key", body: "Mira finds the key.", origin: "author" }),
  });
  const file = await store.read(engine.outlineChapterPath(1));
  const { entry } = await engine.readOutlineChapter(file.path, 1, file.content, file.hash);
  const change = engine.writeSynopsisCandidate({ id: DRAFT_ID, target: { kind: "entry", number: 1 }, op: "update", active: { hash: entry.hash, contentDigest: entry.contentDigest }, origin: "editorial", run: "run-e2emerge01", round: 1, now: new Date("2026-12-01T09:00:00.000Z"), title: "The Harbour at Night", body: B_BODY, note: "Night raises the stakes." });
  await store.commit([change], "a draft of the Synopsis");
  return { ...BOOK, files: store.toObject() };
}

function watchGitHub(page: Page): string[] {
  const requests: string[] = [];
  page.on("request", (request) => { if (/^https:\/\/(?:api\.)?github\.com\//.test(request.url())) requests.push(`${request.method()} ${request.url()}`); });
  void page.route(/^https:\/\/(?:api\.)?github\.com\//, (route) => route.abort("internetdisconnected"));
  return requests;
}

const textOf = async (page: Page, path: string) => (await filesUnder(page, BOOK.repo, path)).find((entry) => entry.path === path)?.text ?? null;
const bodyOf = (text: string | null) => (text ?? "").replace(/^---[\s\S]*?\n---\n/, "").trim();

// The alternatives of a Brainstorming run, one a round, and what merging them makes.
const BRAINSTORM_BOOK = { id: "book-compare-brainstorm", repo: "e2e-local-compare-brainstorm", name: "The Glass Harbor" };
const ONE = { title: "The keeper's lie", summary: "The keeper lies about the boats.", proposals: [{ target: "chapter 1", change: "The keeper says the boats sank in the storm.", why: "A lie to uncover." }] };
const TWO = { title: "The tide speaks", summary: "The tide tells what happened.", proposals: [{ target: "chapter 2", change: "The tide brings back an oar with the keeper's mark.", why: "A clue." }] };
const MERGED = { title: "The oar and the lie", summary: "The oar the tide brings back proves the keeper lied.", proposals: [{ target: "chapter 2", change: "The marked oar proves the keeper lied about the storm.", why: "Both ideas at once." }] };
const BRAINSTORM_PROMPT = "Keep the lie of A and the oar of B.";

/** A book with a Brainstorming run of two rounds, made in Node by the engine (its own fake for the run), each round with its own alternative. */
async function brainstormBook(): Promise<{ book: SeedBook; runId: string }> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore({
    ...seedBookFiles({ title: BRAINSTORM_BOOK.name }),
    [engine.OUTLINE_BOOK_FILE]: engine.serializeOutlineBook({ body: "A harbour town built on glass hides a lie that the tide will tell.", origin: "author" }),
    [engine.outlineChapterPath(1)]: engine.serializeOutlineChapter({ number: 1, title: "The Harbour", body: ENTRY, origin: "author" }),
  });
  const now = () => new Date("2026-12-01T09:00:00.000Z");
  const created = await engine.createEditorialRun({ store, now }, { preset: "brainstorm", mode: "create", scope: { kind: "book", ref: "book:self", label: "The book" }, rounds: { count: 2, mode: "exact" }, participants: { provocateurs: [], guardians: [], readers: [], auditors: [] } }, { createdBy: "author" });
  let round = 0;
  const fake = createFakeAutopilotAi({ reviewVerdict: () => "revise", answer: (request: { json?: { name?: string } }) => (request.json?.name === "editorial_version" ? { unchanged: false, rationale: "A round.", version: (round += 1) === 1 ? ONE : TWO } : undefined) });
  const state = await engine.driveEditorialRun({ store, ai: (request: unknown) => fake.complete(request), now }, created.state.config.runId);
  return { book: { ...BRAINSTORM_BOOK, files: store.toObject() }, runId: state.config.runId };
}

let ai: StubProvider;
const instructed: string[] = [];
/** Which merge the provider answers: an entry of the Synopsis, or two alternatives of a Brainstorming run (the specs run one after the other). */
let merging: "synopsis" | "brainstorm" = "synopsis";
test.beforeAll(async () => {
  ai = await startProvider({
    answers: {
      merge_director_instructions: (user) => {
        instructed.push(user);
        return merging === "brainstorm"
          ? { verdict: "merge", summary: "The lie of A, proved by the oar of B.", keep_from_a: ["the lie"], keep_from_b: ["the oar"], instructions: ["Let the oar prove the lie."], constraints: [], conflicts: [], rationale: "Both ideas at once." }
          : { verdict: "merge", summary: "The night of B and the missing boats of A.", keep_from_a: ["the boats are gone"], keep_from_b: ["the night", "the wrong tide"], instructions: ["Set the arrival at night.", "Keep the boats gone."], constraints: ["The entry is a plan, not prose."], conflicts: [], rationale: "Together they raise the stakes." };
      },
      merge_version: () => (merging === "brainstorm"
        ? { rationale: "As instructed.", version: MERGED }
        : { rationale: "As instructed.", kept_from_a: ["the boats"], kept_from_b: ["the night"], version: { title: "The Harbour at Night", text: C_BODY, design: { goal: "Reach the harbour unseen.", events: ["Mira arrives at night.", "The boats are gone."], ending: "She hides." } } }),
      merge_validation: () => ({ valid: true, problems: [], repair: [], fix_parts: [], rationale: "C follows the instructions and keeps both." }),
    },
  });
});
test.afterAll(async () => { await ai.close(); });

test("two versions of an entry are merged with a prompt: Director, Ghostwriter, Director; C appears beside A and B, and the entry takes it only when the author uses it", async ({ page }) => {
  merging = "synopsis";
  const github = watchGitHub(page);
  const book = await mergeBook();
  await seed(page, settingsOf(ai.url, [book]), [book]);
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  const entryBefore = await textOf(page, "outline/chapters/001.md");
  const draftBefore = await textOf(page, `editorial/candidates/synopsis/${DRAFT_ID}.md`);
  expect(bodyOf(entryBefore)).toBe(ENTRY);

  await page.goto(`app/books/${BOOK.id}/planning/studio`, { waitUntil: "domcontentloaded" });
  const drafts = page.locator("[data-synopsis-drafts]");
  // What waits is shown first: the view «To decide» is the one chosen.
  const pendingView = drafts.locator("[data-drafts-view='pending']");
  await expect(pendingView).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
  await expect(pendingView).toContainText("1");
  const cards = drafts.locator("[data-drafts-group='1'] [data-draft-candidate]");
  let b = drafts.locator(`li[data-draft-candidate='${DRAFT_ID}']`);
  await expect(b).toBeVisible({ timeout: 30_000 });
  await expect(cards).toHaveCount(1);
  const bar = b.getByRole("toolbar");
  await expect(bar.getByRole("button", { name: "Merge with a prompt" })).toBeEnabled();

  // The author says what to keep of A (the entry) and of B (the draft).
  const asked = ai.calls.length;
  await bar.getByRole("button", { name: "Merge with a prompt" }).click();
  const form = b.locator("[data-version-form='merge']");
  const prompt = form.getByRole("textbox", { name: "What to keep of A and of B" });
  await expect(prompt).toBeFocused();
  await prompt.fill(PROMPT);
  await form.getByRole("button", { name: "Merge", exact: true }).click();
  await expect(cards).toHaveCount(2, { timeout: 60_000 });

  // Three calls, in order: the Director's instructions, the Ghostwriter's C, the Director's validation; the Director read A, B and the prompt.
  expect(ai.calls.slice(asked).map((call) => call.tool)).toEqual(["merge_director_instructions", "merge_version", "merge_validation"]);
  expect(instructed.at(-1)).toContain(ENTRY);
  expect(instructed.at(-1)).toContain(B_BODY);
  expect(instructed.at(-1)).toContain(PROMPT);

  // C is the selected draft of chapter 1. The dropdown still selects B, which remains beside C; nothing of the Synopsis changed.
  const made = (await filesUnder(page, BOOK.repo, "editorial/candidates/synopsis/")).find((file) => file.path !== `editorial/candidates/synopsis/${DRAFT_ID}.md`)!;
  const cId = /([^/]+)\.md$/.exec(made.path)![1];
  const select = drafts.locator("[data-draft-select='1']");
  await expect(select).toBeVisible();
  await select.selectOption(DRAFT_ID);
  b = drafts.locator(`li[data-draft-candidate='${DRAFT_ID}']`);
  await expect(b.locator("[data-version='draft']")).toContainText(B_BODY);
  await select.selectOption(cId);
  const c = drafts.locator(`li[data-draft-candidate='${cId}']`);
  await expect(c).toHaveAttribute("data-draft-shown", "merge_proposed");
  await expect(c.locator("[data-version='active']")).toContainText(ENTRY);
  await expect(c.locator("[data-version='draft']")).toContainText(C_BODY);
  const provenance = c.locator("[data-version-provenance='merge']");
  await expect(provenance.locator("[data-provenance-prompt]")).toContainText(PROMPT);
  await expect(provenance.locator("[data-provenance-parents]")).toContainText(DRAFT_ID);
  await expect(provenance.locator("[data-provenance-validation='valid']")).toContainText("Validated by the Director");
  expect(await textOf(page, "outline/chapters/001.md"), "A is untouched").toBe(entryBefore);
  expect(await textOf(page, `editorial/candidates/synopsis/${DRAFT_ID}.md`), "B is untouched").toBe(draftBefore);
  const merges = await filesUnder(page, BOOK.repo, "editorial/merges/");
  expect(merges, "the merge is recorded in the book, every reply with it").toHaveLength(1);
  expect(JSON.parse(merges[0].text)).toMatchObject({ status: "completed", prompt: PROMPT, steps: [{ step: "instruct" }, { step: "materialize" }, { step: "validate" }] });

  // The author uses C: one click, no AI; the entry takes C.
  const before = ai.calls.length;
  await c.getByRole("button", { name: "Use draft" }).click();
  await expect(drafts.locator(`[data-draft-candidate][data-draft-state='applied']`)).toHaveCount(1, { timeout: 30_000 });
  expect(bodyOf(await textOf(page, "outline/chapters/001.md"))).toBe(C_BODY);
  expect(ai.calls.length, "using C asks no AI").toBe(before);
  expect(github, "nothing went to GitHub").toEqual([]);
});

test("two alternatives of a Brainstorming run are merged with a prompt in the detail of the run: C is a proposal of the run's own, and adopting it fills the memory, not the Synopsis", async ({ page }) => {
  merging = "brainstorm";
  const github = watchGitHub(page);
  const { book, runId } = await brainstormBook();
  await seed(page, settingsOf(ai.url, [book]), [book]);
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  const files = async (prefix: string) => filesUnder(page, BRAINSTORM_BOOK.repo, prefix);
  const runBefore = await files(`editorial/runs/${runId}/`);
  const synopsisBefore = await files("outline/");

  // The Studio lists the run — ended, under «Ended runs», closed until the author opens it —; its detail compares its alternatives: round 1 (A) and round 2 (B), side by side.
  await page.goto(`app/books/${BRAINSTORM_BOOK.id}/planning/studio`, { waitUntil: "domcontentloaded" });
  const endedRuns = page.locator("[data-editorial-runs] [data-editorial-history]");
  await expect(endedRuns.locator("summary")).toHaveText("Ended runs (1)", { timeout: 30_000 });
  await endedRuns.locator("summary").click();
  const run = page.locator(`[data-editorial-run='${runId}']`);
  await expect(run).toBeVisible({ timeout: 30_000 });
  await run.getByRole("button", { name: /^Details/ }).click();
  const compare = run.locator(`[data-brainstorm-compare='${runId}']`);
  await expect(compare).toBeVisible({ timeout: 30_000 });
  await expect(compare.locator("[data-brainstorm-pick='a']")).toHaveValue(`run:${runId}/cand-r1`);
  await expect(compare.locator("[data-brainstorm-pick='b']")).toHaveValue(`run:${runId}/cand-r2`);
  await expect(compare.locator("[data-version='a']")).toContainText(ONE.proposals[0].change);
  await expect(compare.locator("[data-version='b']")).toContainText(TWO.proposals[0].change);

  // Merged with a prompt: three calls, in order; the Director read both alternatives and the prompt.
  const asked = ai.calls.length;
  const bar = compare.getByRole("toolbar");
  await bar.getByRole("button", { name: "Merge with a prompt" }).click();
  const prompt = compare.locator("[data-version-form='merge']").getByRole("textbox", { name: "What to keep of A and of B" });
  await expect(prompt).toBeFocused();
  await prompt.fill(BRAINSTORM_PROMPT);
  await compare.locator("[data-version-form='merge']").getByRole("button", { name: "Merge", exact: true }).click();
  await expect(compare.locator("[data-brainstorm-outcome='merged']")).toHaveText("C is ready: a new proposal, next to A and B. Nothing changed in the book.", { timeout: 60_000 });
  expect(ai.calls.slice(asked).map((call) => call.tool)).toEqual(["merge_director_instructions", "merge_version", "merge_validation"]);
  expect(instructed.at(-1)).toContain(ONE.proposals[0].change);
  expect(instructed.at(-1)).toContain(TWO.proposals[0].change);
  expect(instructed.at(-1)).toContain(BRAINSTORM_PROMPT);

  // C is now B, next to A, saying where it comes from; it is a proposal of the run's own, the run untouched.
  const made = await files("editorial/candidates/brainstorm/");
  expect(made).toHaveLength(1);
  const cId = /([^/]+)\.md$/.exec(made[0].path)![1];
  await expect(compare.locator("[data-brainstorm-pick='b']")).toHaveValue(`candidate:${cId}`);
  await expect(compare.locator("[data-version='b']")).toContainText(MERGED.proposals[0].change);
  await expect(compare.locator("[data-version-provenance='merge'] [data-provenance-prompt]")).toContainText(BRAINSTORM_PROMPT);
  expect(made[0].text).toMatch(/^origin: merge$/m);
  expect(made[0].text).toContain(`${runId}/cand-r1`);
  expect(made[0].text).toContain(`${runId}/cand-r2`);
  expect(await files(`editorial/runs/${runId}/`)).toEqual(runBefore);

  // Adopted: one click, no AI; its proposal is an accepted idea of the book's memory, and the Synopsis is as it was.
  const before = ai.calls.length;
  await bar.getByRole("button", { name: "Adopt B" }).click();
  await expect(compare.locator("[data-brainstorm-outcome='adopted']")).toHaveText("Adopted: accepted ideas added to the book's memory: 1. Nothing else changed.", { timeout: 30_000 });
  const [memory] = await files("bible/ideas.yml");
  expect(memory.text).toContain(MERGED.proposals[0].change);
  expect(memory.text).toMatch(/accepted/);
  expect(await files("outline/")).toEqual(synopsisBefore);
  expect(ai.calls.length, "adopting asks no AI").toBe(before);
  expect(github, "nothing went to GitHub").toEqual([]);
});
