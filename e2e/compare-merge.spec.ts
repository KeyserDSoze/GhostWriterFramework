import { expect, test, type Page } from "@playwright/test";
import { engineModule, filesUnder, openApp, seed, settingsOf, startProvider, waitForAiSettings, type SeedBook, type StubProvider } from "./helpers/autopilot";

// B28 / A27 — «Merge with a prompt» in the Synopsis, on a book kept on this device, with a stub provider and GitHub out of reach. A draft (B) waits beside
// the entry of chapter 1 (A); the author asks to merge them, saying what to keep of each. The Director instructs, the Ghostwriter writes C, the Director
// validates it — three calls of the provider, each with its tool —; C appears as a new draft of the chapter, next to the entry and to B, saying where it
// comes from; nothing of the Synopsis changes until the author uses C, and then the entry takes C.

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

let ai: StubProvider;
const instructed: string[] = [];
test.beforeAll(async () => {
  ai = await startProvider({
    answers: {
      merge_director_instructions: (user) => {
        instructed.push(user);
        return { verdict: "merge", summary: "The night of B and the missing boats of A.", keep_from_a: ["the boats are gone"], keep_from_b: ["the night", "the wrong tide"], instructions: ["Set the arrival at night.", "Keep the boats gone."], constraints: ["The entry is a plan, not prose."], conflicts: [], rationale: "Together they raise the stakes." };
      },
      merge_version: () => ({ rationale: "As instructed.", kept_from_a: ["the boats"], kept_from_b: ["the night"], version: { title: "The Harbour at Night", text: C_BODY, design: { goal: "Reach the harbour unseen.", events: ["Mira arrives at night.", "The boats are gone."], ending: "She hides." } } }),
      merge_validation: () => ({ valid: true, problems: [], repair: [], fix_parts: [], rationale: "C follows the instructions and keeps both." }),
    },
  });
});
test.afterAll(async () => { await ai.close(); });

test("two versions of an entry are merged with a prompt: Director, Ghostwriter, Director; C appears beside A and B, and the entry takes it only when the author uses it", async ({ page }) => {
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
  const cards = drafts.locator("[data-drafts-group='1'] [data-draft-candidate]");
  const b = drafts.locator(`[data-draft-candidate='${DRAFT_ID}']`);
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
  await expect(b.locator("[data-draft-outcome='merged']")).toHaveText("C is ready: a new proposal, next to A and B. Nothing changed in the book.", { timeout: 60_000 });

  // Three calls, in order: the Director's instructions, the Ghostwriter's C, the Director's validation; the Director read A, B and the prompt.
  expect(ai.calls.slice(asked).map((call) => call.tool)).toEqual(["merge_director_instructions", "merge_version", "merge_validation"]);
  expect(instructed.at(-1)).toContain(ENTRY);
  expect(instructed.at(-1)).toContain(B_BODY);
  expect(instructed.at(-1)).toContain(PROMPT);

  // C is a new draft of chapter 1, beside the entry (A, on its left) and beside B, which is still there; nothing of the Synopsis changed.
  await expect(cards).toHaveCount(2);
  const c = drafts.locator("[data-drafts-group='1'] [data-draft-candidate][data-draft-shown='merge_proposed']");
  await expect(c).toHaveCount(1);
  await expect(c.locator("[data-version='active']")).toContainText(ENTRY);
  await expect(c.locator("[data-version='draft']")).toContainText(C_BODY);
  await expect(b.locator("[data-version='draft']")).toContainText(B_BODY);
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
