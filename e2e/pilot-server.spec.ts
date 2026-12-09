import { expect, test } from "@playwright/test";
import { engineModule, openApp, seed, settingsOf, startProvider, waitForAiSettings, type StubProvider } from "./helpers/autopilot";
import { startPersonalServer, type TestPersonalServer } from "./helpers/personal-server";
import { continuePilot, editPlan, entriesBook, shot } from "./helpers/pilot";

// Scenario 9 of docs-internal/autopilot-squads-spec.md §11: the same pilot on the personal server (a real one, in this process, with the engine's fake AI). A plan started there stops at the end of its first stage;
// the page paired with the server shows what the server's summary says is next, the plan edited in the page's dialog reaches the server through `PATCH …/autopilot/pilot`, and the squad changed while it was stopped
// is the one that the server's next unit uses after the page resumes it.

test.use({ serviceWorkers: "block" });
test.setTimeout(240_000);

const BOOK = { id: "book-pilot-srv", repo: "e2e-local-pilot-srv", name: "The Glass Harbor" };
let server: TestPersonalServer;
let ai: StubProvider;

test.beforeAll(async () => { ai = await startProvider({ chapters: 2 }); });
test.afterAll(async () => { await ai.close(); });
test.beforeEach(async () => {
  const { createFakeAutopilotAi } = await engineModule("testing/index.js");
  server = await startPersonalServer({ ai: createFakeAutopilotAi({ chapters: 2, scenes: 1, editorialDecision: () => ({ verdict: "approve", score: 9.5, summary: "It holds.", decisions: [], instructions: [], preserve: [] }) }) });
});
test.afterEach(async () => { await server.close(); });

async function waitServer(predicate: (snapshot: Awaited<ReturnType<TestPersonalServer["autopilot"]>>) => boolean, timeout = 120_000) {
  const started = Date.now();
  let last: Awaited<ReturnType<TestPersonalServer["autopilot"]>> | null = null;
  while (Date.now() - started < timeout) {
    last = await server.autopilot(BOOK.id);
    if (predicate(last)) return last;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`The server's pilot did not get there: ${JSON.stringify(last?.state && { status: (last.state as { status?: string }).status, pilot: last.summary?.pilot?.next })}`);
}

test("9. the pilot on the personal server: the plan edit reaches the server, the summary's next action is shown, and a squad changed while stopped is used after the resume", async ({ page }) => {
  const seeded = await entriesBook(BOOK, 2);
  const engine = await engineModule("index.js");
  const testing = await engineModule("testing/index.js");
  const client = new engine.NarrariumServerClient({ baseUrl: server.url, token: server.pairing.token });
  await client.registerBook(BOOK.id, { title: BOOK.name, storage: { kind: "local" } });
  await client.commitFiles(BOOK.id, Object.entries(seeded.files).map(([path, content]) => ({ path, content })), "seed");
  const plan = engine.pilotPreset("auto-design", { roster: testing.pilotFixtureRoster("en"), gating: "skip" });
  for (const stage of engine.PILOT_STAGES) plan.stages[stage].squad = `builtin-${engine.splitStage(stage).family}-minimal`;
  Object.assign(plan, { directorMayApprove: true, stopAfter: "design-create" });
  const store = new testing.MemoryBookStore(seeded.files);
  const prepared = await engine.preparePilotRuns(store, plan, { now: new Date() });
  await client.startAutopilot(BOOK.id, { options: prepared.options, editorial: { runs: prepared.runs, purpose: "campaign", selection: prepared.selection } });
  const stopped = await waitServer((snapshot) => !snapshot.running && (snapshot.state as { editorial?: { selection?: { hold?: { stage: string } } } } | null)?.editorial?.selection?.hold?.stage === "design-create");
  expect(stopped.summary?.pilot, "the server's summary carries the pilot").toBeTruthy();

  const settings = settingsOf(ai.url, [seeded]);
  settings.personalServer = server.pairing;
  settings.books = settings.books.map((book: Record<string, unknown>) => ({ ...book, autopilotHost: "server" }));
  await seed(page, settings, [seeded]);
  await page.route("https://www.googleapis.com/upload/drive/v3/files/**", (route) => route.fulfill({ json: { id: "e2e-settings" } }));
  await openApp(page);
  await page.goto("app/books", { waitUntil: "domcontentloaded" });
  await waitForAiSettings(page, ai.url);
  await page.goto(`app/books/${BOOK.id}/autopilot`, { waitUntil: "domcontentloaded" });
  const card = page.locator("[data-next-action]");
  await expect(card.locator("[data-pilot-action]").first()).toBeVisible({ timeout: 60_000 });
  const label = ((await card.locator("[data-pilot-action]").first().textContent()) ?? "").trim();
  const next = (stopped.summary?.pilot as { next?: { primary?: { label?: { en?: string } } } }).next;
  expect(label, "the page shows the label the server's summary says").toBe(next?.primary?.label?.en);
  await expect(page.locator("body")).not.toContainText("Resume the autopilot");
  await expect(page.locator("[data-stage-chip='design-create'] [data-stage-counter]")).toHaveText(/^3\/3$|^2\/2$|^\d+\/\d+$/);
  await shot(page, "pilot-server-stopped");

  await editPlan(page, { squads: { "design-validate": "builtin-design-light" }, stopAfter: "design-validate" });
  const edited = await waitServer((snapshot) => (snapshot.state?.options.pilot as { stages?: Record<string, { squad: string }> } | undefined)?.stages?.["design-validate"]?.squad === "builtin-design-light");
  expect((edited.state?.options.pilot as { stopAfter: string }).stopAfter).toBe("design-validate");
  expect((edited.summary?.pilot as { plan?: { stopAfter?: string } }).plan?.stopAfter, "the summary the server computes follows the edit").toBe("design-validate");

  await continuePilot(page);
  const resumed = await waitServer((snapshot) => !snapshot.running && (snapshot.state as { editorial?: { selection?: { units?: Array<{ stage: string; squad?: string }> } } } | null)?.editorial?.selection?.units?.some((unit) => unit.stage === "design-validate") === true);
  const units = (resumed.state as unknown as { editorial: { selection: { units: Array<{ stage: string; squad?: string }> } } }).editorial.selection.units;
  expect(units.filter((unit) => unit.stage === "design-validate").map((unit) => unit.squad)).toEqual(["builtin-design-light"]);
  expect(units.filter((unit) => unit.stage === "design-create").every((unit) => unit.squad === "builtin-design-minimal")).toBe(true);
});
