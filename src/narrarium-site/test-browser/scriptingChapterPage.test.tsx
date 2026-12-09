import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { consolidateUnits, designUnits, loadConsolidationLedger, parseOutline, readConsolidationLedger, renderMarkdown, serializeOutlineChapter, writeSynopsisCandidate } from "narrarium-engine";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "narrarium-engine/testing";
import { openMenu, polyfillRadix } from "./helpers/radix";

// Mandate 2 §6 (B08, B10, B11, B15, B17, B18): the Scripting area of a chapter in the web app. The whole chapter on one page — the Synopsis entry, every
// scene in its own section with its Script and its state —; «Generate scene scripts» makes a proposal (no Script overwritten, no prose), compared scene by
// scene and block by block with the universal action bar; «Use the proposal» writes the Scripts with the script ledger; the chapter's Scripts are
// consolidated and reopened without touching the prose; the readers and the Director are asked from the page, and what they said stays with the run in the
// book; the blocks of a Script have their AI actions in their menu. The engine, the store and the runs are real: the AI is the engine's fake provider, the
// book a memory store, and the autopilot's runtime is replaced by the engine's driver carrying the run out in the test.

const mocks = vi.hoisted(() => ({
  store: null as unknown as InstanceType<typeof import("narrarium-engine/testing").MemoryBookStore>,
  ai: null as unknown as ReturnType<typeof import("narrarium-engine/testing").createFakeAutopilotAi>,
  book: null as unknown,
  structure: null as unknown,
  reload: vi.fn(),
}));

vi.mock("@/hooks/useBookStructure", () => ({ useBookStructure: () => ({ book: mocks.book, structure: mocks.structure, loading: false, error: undefined, reload: mocks.reload }) }));
vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: "main", ready: true, ensuring: false, error: null }) }));
vi.mock("@/outline/outlineSource", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/outline/outlineSource")>();
  return { ...original, browserOutlineSource: () => original.storeOutlineSource(mocks.store) };
});
vi.mock("@/autopilot/browserStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autopilot/browserStore")>()),
  createBrowserBookStore: () => mocks.store,
}));
vi.mock("@/autopilot/browserAi", () => ({ createBrowserAi: () => ({ complete: (request: Parameters<typeof mocks.ai.complete>[0]) => mocks.ai.complete(request) }) }));
vi.mock("@/autopilot/loader", () => ({
  loadAutopilotRuntime: async () => ({
    assertEditorialStartReady: async () => undefined,
    // The autopilot of the tab carries a run out with the engine's driver: here, the same driver, to the end of the run.
    start: async (_bookId: string, options?: { editorial?: { runs?: string[] } }) => {
      const { driveEditorialRun } = await import("narrarium-engine");
      for (const runId of options?.editorial?.runs ?? []) await driveEditorialRun({ store: mocks.store, ai: (call) => mocks.ai.complete(call), now: () => new Date() }, runId);
    },
    describeError: (error: unknown) => String(error),
  }),
}));

vi.mock("@/components/squads/SquadRoundDialog", () => ({
  default: ({ family, chapters, onStarted, onOpenChange }: { family: string; chapters: Array<{ number: number; hasContent?: boolean; upstreamApproved?: boolean }>; onStarted: (outcome: { status: "started" }) => void; onOpenChange: (open: boolean) => void }) => (
    <div role="dialog" aria-label="squad round" data-stub-squad-dialog={family} data-chapters={JSON.stringify(chapters)}>
      <button type="button" onClick={() => { onStarted({ status: "started" }); onOpenChange(false); }}>stub start</button>
    </div>
  ),
}));

import i18n from "@/i18n";
import "@/i18n/scripting";
import "@/i18n/environments";
import "@/i18n/versionActions";
import { ScriptingChapterPage } from "@/pages/ScriptingChapterPage";
import { ScriptingHubPage } from "@/pages/EnvironmentHubPage";
import type { BookEntry } from "@/types/settings";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const ROOT = "/app/books/book-1";
const SLUG = "001-arrival";
const UID = "ch-arrival00001";
const QUAY = `chapters/${SLUG}/001-quay.md`;
const LANTERN = `chapters/${SLUG}/002-lantern.md`;
const QUAY_SCRIPT = `scripts/${SLUG}/001-quay.md`;
const SCRIPT_BODY = "[action id=b-quay] Mira walks to the end of the quay.\n[gesture id=b-look] She looks at the empty moorings.\n";

const STRUCTURE = {
  title: "The Glass Harbor",
  language: "en",
  ghostwriter: "default",
  ghostwriters: [],
  readerPersonas: [],
  loadedBranch: "main",
  characters: [], locations: [], items: [], factions: [], secrets: [], timelines: [],
  chapters: [{
    slug: SLUG,
    path: `chapters/${SLUG}`,
    title: "Arrival",
    paragraphs: [
      { number: "001", title: "Quay", path: QUAY, scriptPath: QUAY_SCRIPT },
      { number: "002", title: "Lantern", path: LANTERN },
    ],
    hasResume: false,
    hasEvaluation: false,
  }],
};

async function book(): Promise<MemoryBookStore> {
  const store = new MemoryBookStore({
    ...seedBookFiles(),
    "outline/chapters/001.md": serializeOutlineChapter({ number: 1, title: "Arrival", body: "Mira reaches the harbour and finds the moorings empty.", frontmatter: { uid: UID, design: { goal: "Mira finds the moorings empty." } } }),
    "outline/chapters/002.md": serializeOutlineChapter({ number: 2, title: "The Storm", body: "The sea wall breaks.", frontmatter: { design: { goal: "The wall breaks.", scene_plan: [{ title: "The wall", goal: "The sea wall breaks." }] } } }),
    [`chapters/${SLUG}/chapter.md`]: renderMarkdown({ type: "chapter", id: `chapter:${SLUG}`, number: 1, title: "Arrival", uid: UID }, "# Arrival"),
    [QUAY]: renderMarkdown({ type: "paragraph", id: `paragraph:${SLUG}:001-quay`, chapter: `chapter:${SLUG}`, number: 1, title: "Quay", uid: "sc-quay00000001" }, "Mira stood on the quay."),
    [LANTERN]: renderMarkdown({ type: "paragraph", id: `paragraph:${SLUG}:002-lantern`, chapter: `chapter:${SLUG}`, number: 2, title: "Lantern", uid: "sc-lantern00001" }, "The lantern swung."),
    [QUAY_SCRIPT]: renderMarkdown({ type: "script", id: `script:${SLUG}:001-quay`, chapter: `chapter:${SLUG}`, paragraph: `paragraph:${SLUG}:001-quay`, number: 1, title: "Quay", scene_uid: "sc-quay00000001" }, SCRIPT_BODY),
  });
  // The author consolidated chapter 1 in Design: its Scripts are generated from the approved entry.
  const outline = await parseOutline(await store.readMany([...store.files.keys()].filter((path) => path.startsWith("outline/"))));
  await consolidateUnits(store, { level: "design", units: designUnits(outline).filter((unit) => unit.chapter === 1), now: new Date("2026-12-02T10:00:00.000Z") });
  return store;
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/app/books/:bookId/scripting" element={<ScriptingHubPage />} />
        <Route path="/app/books/:bookId/scripting/:chapterId" element={<ScriptingChapterPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function openChapter(chapter: string | number = SLUG, title = "Arrival", number = 1) {
  renderAt(`${ROOT}/scripting/${chapter}`);
  await screen.findByRole("heading", { level: 1, name: t("scripting.page.title", { number, title }) }, { timeout: 5000 });
}

const scene = (slot: string) => document.querySelector<HTMLElement>(`[data-scripting-scene='${slot}']`)!;
/** An element of the page once it is there. */
const present = (find: () => HTMLElement | null, timeout = 5000) => waitFor(() => {
  const found = find();
  expect(found).not.toBeNull();
  return found!;
}, { timeout });
const chapterActions = () => within(screen.getByRole("toolbar", { name: t("scripting.actions.label") }));
/** An action of the chapter kept in its «More» menu. */
const chapterMore = (name: string) => {
  const menu = openMenu(chapterActions().getByRole("button", { name: t("scripting.actions.more") }));
  fireEvent.click(within(menu).getByRole("menuitem", { name }));
};
const prose = () => [QUAY, LANTERN].map((path) => mocks.store.files.get(path));

async function generate(mode: "missing" | "all" = "all") {
  fireEvent.click(chapterActions().getByRole("button", { name: t("scripting.actions.generate") }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByRole("radio", { name: t(`scripting.generate.${mode}`) }));
  fireEvent.change(within(dialog).getByLabelText(t("scripting.generate.prompt")), { target: { value: "Colder, and slower." } });
  await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: t("scripting.generate.start") })); });
  return waitFor(() => {
    const compare = document.querySelector<HTMLElement>("[data-script-compare]");
    expect(compare).not.toBeNull();
    expect(compare!.querySelector("[data-compare-scene]")).not.toBeNull();
    return compare!;
  }, { timeout: 5000 });
}

beforeAll(async () => {
  polyfillRadix();
  await i18n.changeLanguage("en");
});

beforeEach(async () => {
  mocks.book = { ...BOOK };
  mocks.structure = STRUCTURE;
  mocks.store = await book();
  mocks.ai = createFakeAutopilotAi();
});

afterEach(async () => {
  cleanup();
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe("the Scripting page of a chapter", () => {
  it("B08: shows the whole chapter — its Synopsis entry, every scene in order in its own section with its Script and its state — and its quick navigation", async () => {
    await openChapter();
    expect(screen.getByRole("region", { name: t("scripting.synopsis.title") })).toHaveTextContent(t("scripting.synopsis.consolidated"));
    const sections = [...document.querySelectorAll<HTMLElement>("[data-scripting-scene]")];
    expect(sections.map((section) => section.dataset.scriptingScene)).toEqual(["001-quay", "002-lantern"]);
    expect(sections.map((section) => within(section).getByRole("heading", { level: 3 }).textContent)).toEqual([t("scripting.scene.heading", { number: 1, title: "Quay" }), t("scripting.scene.heading", { number: 2, title: "Lantern" })]);
    expect(within(scene("002-lantern")).getByText(t("scripting.scene.noScript"))).not.toBeVisible();
    expect(within(scene("001-quay")).getByText(t("scripting.scene.prose.written"))).toBeInTheDocument();
    // Every Script can be read on the page, without opening a page per scene.
    fireEvent.click(screen.getByRole("button", { name: t("scripting.page.expandAll") }));
    expect(scene("001-quay").querySelector("[data-scene-script]")).toHaveTextContent("Mira walks to the end of the quay.");
    expect(within(scene("002-lantern")).getByText(t("scripting.scene.noScript"))).toBeVisible();
    const nav = screen.getByRole("navigation", { name: t("scripting.nav.label") });
    expect(within(nav).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(["#scripting-scene-001-quay", "#scripting-scene-002-lantern"]);
    // The actions of the chapter are one toolbar: the arrows move among them.
    const [first, second] = within(screen.getByRole("toolbar", { name: t("scripting.actions.label") })).getAllByRole("button");
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowRight" });
    expect(document.activeElement).toBe(second);
    expect(mocks.ai.calls, "opening the page asks no AI").toHaveLength(0);
  });

  it("B08: a chapter planned in the Synopsis and not written yet has its page, with the scenes its entry plans and the folder of its Scripts", async () => {
    await openChapter(2, "The Storm", 2);
    expect(screen.getByText(t("scripting.page.planned", { folder: "scripts/002-the-storm/" }))).toBeInTheDocument();
    expect(within(scene("001-the-wall")).getByText(t("scripting.scene.plannedGoal", { goal: "The sea wall breaks." }))).toBeInTheDocument();
    expect(screen.getByRole("region", { name: t("scripting.synopsis.title") })).toHaveTextContent(t("scripting.synopsis.notConsolidated"));
  });

  it("approves the chapter's Synopsis entry right there, in Design (not its Scripts), says what happened and where it stands", async () => {
    await openChapter(2, "The Storm", 2);
    const synopsis = screen.getByRole("region", { name: t("scripting.synopsis.title") });
    expect(synopsis.querySelector("[data-scripting-entry-state]")).toHaveAttribute("data-scripting-entry-state", "open");
    expect(synopsis).toHaveTextContent(t("scripting.synopsis.approveHint"));
    const approve = within(synopsis).getByRole("button", { name: t("scripting.synopsis.approve") });
    // The two approvals are told apart: the entry of the Synopsis here, the chapter's Scripts in the toolbar.
    expect(t("scripting.synopsis.approve")).not.toBe(t("scripting.actions.approve"));
    const before = new Map(mocks.store.files);
    await act(async () => { fireEvent.click(approve); });
    await waitFor(() => expect(readConsolidationLedger(mocks.store.files.get("editorial/consolidation/design.yml"), "design").value.records.map((record) => [record.ref, record.status])).toEqual([["chapter:ch-arrival00001", "consolidated"], ["chapter:2", "consolidated"]]));
    const outcome = await present(() => synopsis.querySelector<HTMLElement>("[data-consolidation-results]"));
    expect(outcome).toHaveTextContent(`${t("environments.hub.chapter", { number: 2 })} — The Storm: ${t("environments.consolidation.outcome.consolidated")}`);
    await waitFor(() => expect(document.activeElement, "the focus goes to what happened").toBe(outcome));
    await waitFor(() => expect(synopsis.querySelector("[data-scripting-entry-state]")).toHaveAttribute("data-scripting-entry-state", "consolidated"));
    expect(within(synopsis).queryByRole("button", { name: t("scripting.synopsis.approve") })).toBeNull();
    expect(JSON.stringify((await loadConsolidationLedger(mocks.store, "scripting")).ledger.records), "no Script is approved by approving the entry").toBe("[]");
    const changed = [...mocks.store.files.keys()].filter((path) => mocks.store.files.get(path) !== before.get(path)).sort();
    expect(changed).toEqual(["editorial/consolidation/baselines/design/chapter_2.md", "editorial/consolidation/design.yml"]);
    expect(mocks.ai.calls, "no AI call").toHaveLength(0);
  });

  it("holds the approval of the entry while a draft of it waits for a choice, and says where to decide it", async () => {
    const outline = await parseOutline(await mocks.store.readMany([...mocks.store.files.keys()].filter((path) => path.startsWith("outline/"))));
    const entry = outline.chapters.find((candidate) => candidate.number === 2)!;
    await mocks.store.commit([writeSynopsisCandidate({ target: { kind: "entry", number: 2 }, op: "update", active: { hash: entry.hash, contentDigest: entry.contentDigest }, origin: "editorial", now: new Date("2026-12-03T10:00:00.000Z"), title: "The Storm", body: "The sea wall breaks at night." })], "a draft of the Synopsis");
    await openChapter(2, "The Storm", 2);
    const synopsis = screen.getByRole("region", { name: t("scripting.synopsis.title") });
    await waitFor(() => expect(synopsis.querySelector("[data-scripting-approve-entry]")).toHaveAttribute("data-scripting-approve-entry", "drafts"));
    expect(synopsis).toHaveTextContent(t("scripting.synopsis.blockedDrafts", { count: 1 }));
    expect(within(synopsis).getByRole("link", { name: t("scripting.synopsis.openDrafts", { number: 2 }) })).toHaveAttribute("href", `${ROOT}/planning/studio?studioChapter=2#synopsis-drafts`);
    expect(within(synopsis).queryByRole("button", { name: t("scripting.synopsis.approve") })).toBeNull();
  });

  it("B11 + B18: «Generate scene scripts» makes a proposal — no Script overwritten, no prose — compared scene by scene, two columns on a wide screen and one under the other on a phone; «Use the proposal» writes the Scripts with the ledger", async () => {
    await openChapter();
    const before = mocks.store.files.get(QUAY_SCRIPT);
    const proseAtStart = prose();
    const compare = await generate("all");
    const request = mocks.ai.calls.find((call) => call.json?.name === "script_scenes");
    expect(request?.capability).toBe("script");
    expect(request?.user).toMatch(/Colder, and slower\./);
    expect(mocks.store.files.get(QUAY_SCRIPT), "the Script stays until the proposal is used").toBe(before);
    expect(prose()).toEqual(proseAtStart);
    expect([...mocks.store.files.keys()].some((path) => /^editorial\/candidates\/script\/[^/]+\/candidate\.md$/.test(path))).toBe(true);
    // The scene with a Script is paired with its proposal; the scene without one is a scene the proposal adds.
    expect([...compare.querySelectorAll<HTMLElement>("[data-compare-scene]")].map((section) => [section.dataset.compareScene, section.dataset.compareStatus])).toEqual([["001-quay", "changed"], ["002-lantern", "added"]]);
    const rows = [...compare.querySelectorAll<HTMLElement>("[data-compare-block]")];
    expect(rows.length).toBeGreaterThan(1);
    for (const row of rows) expect(row.className).toMatch(/\bgrid\b.*\bmd:grid-cols-2\b/);
    expect(within(compare).getAllByText(t("scripting.compare.added")).length).toBeGreaterThan(0);

    await act(async () => { fireEvent.click(compare.querySelector<HTMLElement>("[data-version-action='use']")!); });
    await waitFor(() => expect(screen.getByText(t("scripting.compare.used"))).toBeInTheDocument());
    expect(mocks.store.files.get(QUAY_SCRIPT)).toMatch(/Mira reaches the harbour/);
    expect(mocks.store.files.get(QUAY_SCRIPT)).toMatch(/scene_uid: sc-quay00000001/);
    expect(mocks.store.files.get(`scripts/${SLUG}/002-lantern.md`)).toMatch(/She stops at the empty moorings/);
    expect([...mocks.store.files.keys()].some((path) => path.startsWith(`history/scripts/${SLUG}/001-quay/`)), "the previous Script is archived").toBe(true);
    expect(mocks.store.files.get("state/script-ledger.md")).toMatch(/script_count: 2/);
    expect(prose(), "no prose is written").toEqual(proseAtStart);
  });

  it("opens the proposal of a Scripting run the address names (the link of the Studio's runs), and says when the run left none", async () => {
    // A Scripting run of chapter 1, carried out by the engine: its version is a proposal of the chapter's Scripts, made by the run.
    const { createEditorialRun, driveEditorialRun } = await import("narrarium-engine");
    const created = await createEditorialRun({ store: mocks.store, now: () => new Date() }, { preset: "chapter-scripting", scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1: Arrival" }, rounds: { count: 1, mode: "exact" }, participants: { provocateurs: [], guardians: [], readers: [], auditors: [] } }, { createdBy: "author" });
    const runId = created.state!.config.runId;
    await driveEditorialRun({ store: mocks.store, ai: (call) => mocks.ai.complete(call), now: () => new Date() }, runId);
    const manifest = [...mocks.store.files].find(([path, content]) => /^editorial\/candidates\/script\/[^/]+\/candidate\.md$/.test(path) && content.includes(`run: ${runId}`));
    expect(manifest, "the run left a proposal of the Scripts").toBeDefined();
    const candidateId = manifest![0].split("/")[3];
    renderAt(`${ROOT}/scripting/${SLUG}?run=${runId}`);
    await screen.findByRole("heading", { level: 1, name: t("scripting.page.title", { number: 1, title: "Arrival" }) }, { timeout: 5000 });
    const compare = await present(() => document.querySelector<HTMLElement>("[data-script-compare]"));
    expect(compare.dataset.scriptCompare).toBe(candidateId);
    expect(document.getElementById(`script-proposal-${candidateId}`)).toContainElement(compare);
    cleanup();

    renderAt(`${ROOT}/scripting/${SLUG}?run=run-nothing00`);
    expect(await screen.findByText(t("scripting.proposals.noneOfRun", { run: "run-nothing00" }), {}, { timeout: 5000 })).toBeInTheDocument();
    expect(document.querySelector("[data-script-compare]")).toBeNull();
  });

  it("«Start a Scripting run» asks the preset's voices of the team that take part in Scripting: one that takes part only in Design is not asked", async () => {
    await mocks.store.commit([{ path: "provocateurs/devils-advocate.md", content: "---\nworkflows: [design]\n---\n", expectedHash: null }], "a voice only for Design");
    await openChapter();
    chapterMore(t("scripting.actions.run"));
    await waitFor(() => expect(screen.getByText(t("scripting.outcome.runStarted"))).toBeInTheDocument(), { timeout: 15000 });
    const run = [...mocks.store.files].find(([path]) => /^editorial\/runs\/[^/]+\/run\.json$/.test(path));
    const { config } = JSON.parse(run![1]);
    expect(config.preset).toBe("chapter-scripting");
    expect(config.participants.provocateurs).not.toContain("devils-advocate");
    expect(config.participants.provocateurs.length).toBeGreaterThan(0);
    expect(mocks.ai.calls.some((call) => call.label === "editorial:provocateur:devils-advocate")).toBe(false);
  });

  it("B11: a planned chapter gets its Scripts from its entry, in the folder of its Scripts, and no prose", async () => {
    await openChapter(2, "The Storm", 2);
    fireEvent.click(chapterActions().getByRole("button", { name: t("scripting.actions.generate") }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(t("scripting.generate.notConsolidated"))).toBeInTheDocument();
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: t("scripting.generate.start") })); });
    const compare = await present(() => document.querySelector<HTMLElement>("[data-script-compare] [data-version-action='use']")?.closest<HTMLElement>("[data-script-compare]") ?? null);
    await act(async () => { fireEvent.click(compare.querySelector<HTMLElement>("[data-version-action='use']")!); });
    await waitFor(() => expect(mocks.store.files.get("scripts/002-the-storm/001-the-wall.md")).toMatch(/Mira reaches the harbour/));
    expect([...mocks.store.files.keys()].some((path) => path.startsWith("chapters/002-")), "no chapter of prose is made").toBe(false);
  });

  it("B10: a block's menu regenerates it with a prompt (shown first, one step of the history, saved only with the Script) and explains it", async () => {
    await openChapter();
    fireEvent.click(within(scene("001-quay")).getByRole("button", { name: t("scripting.scene.editHere") }));
    const editor = await waitFor(() => {
      const found = document.querySelector<HTMLElement>("[data-scene-editor='001-quay']");
      expect(found && within(found).queryAllByRole("group", { name: "Action" }).length).toBeTruthy();
      return found!;
    });
    const saved = mocks.store.files.get(QUAY_SCRIPT);
    let menu = openMenu(within(editor).getByRole("button", { name: "Actions of the block: Action" }));
    fireEvent.click(within(menu).getByRole("menuitem", { name: t("scripting.block.regenerate") }));
    const dialog = await screen.findByRole("dialog", { name: t("scripting.block.regenerateTitle") });
    fireEvent.change(within(dialog).getByLabelText(t("scripting.block.prompt")), { target: { value: "Make it colder." } });
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: t("scripting.block.ask") })); });
    await waitFor(() => expect(dialog.querySelector("[data-block-proposed]")).toHaveTextContent("[event id=b-quay] The tide rises over the empty moorings."));
    const call = mocks.ai.calls.find((entry) => entry.json?.name === "script_block");
    expect(call?.capability).toBe("script");
    expect(call?.user).toMatch(/Make it colder\./);
    fireEvent.click(within(dialog).getByRole("button", { name: t("scripting.block.use") }));
    await waitFor(() => expect(within(editor).getAllByRole("group", { name: "Event" }).length).toBe(1));
    expect(within(editor).getByRole("group", { name: "Gesture" })).toBeInTheDocument();
    expect(mocks.store.files.get(QUAY_SCRIPT), "nothing is saved before the author saves").toBe(saved);

    menu = openMenu(within(editor).getByRole("button", { name: "Actions of the block: Gesture" }));
    await act(async () => { fireEvent.click(within(menu).getByRole("menuitem", { name: t("scripting.block.explain") })); });
    const explained = await screen.findByRole("dialog", { name: t("scripting.block.explainTitle") });
    await waitFor(() => expect(explained.querySelector("[data-block-explanation]")).toHaveTextContent(/moorings/));
    fireEvent.keyDown(explained, { key: "Escape" });

    await act(async () => { fireEvent.click(within(editor).getByRole("button", { name: t("scripting.scene.save") })); });
    await waitFor(() => expect(mocks.store.files.get(QUAY_SCRIPT)).toMatch(/\[event id=b-quay\] The tide rises over the empty moorings\./));
    expect(mocks.store.files.get(QUAY_SCRIPT)).toMatch(/^---\ntype: script\n/);
    expect(mocks.store.files.get(QUAY_SCRIPT)).toMatch(/\[gesture id=b-look\] She looks at the empty moorings\./);
  });

  it("B17: the chapter's Scripts are approved (consolidated) and reopened; the prose and the drafts stay as they are", async () => {
    await openChapter();
    const proseBefore = prose();
    await act(async () => { fireEvent.click(chapterActions().getByRole("button", { name: t("scripting.actions.approve") })); });
    await waitFor(() => expect(screen.getByText(t("scripting.outcome.consolidated"))).toBeInTheDocument());
    expect(JSON.stringify((await loadConsolidationLedger(mocks.store, "scripting")).ledger)).toMatch(/"consolidated"/);
    await waitFor(() => expect(chapterActions().getByRole("button", { name: t("scripting.actions.reopen") })).toBeInTheDocument());
    await act(async () => { fireEvent.click(chapterActions().getByRole("button", { name: t("scripting.actions.reopen") })); });
    await waitFor(() => expect(screen.getByText(t("scripting.outcome.reopened"))).toBeInTheDocument());
    expect(JSON.stringify((await loadConsolidationLedger(mocks.store, "scripting")).ledger)).toMatch(/reopened/);
    expect(prose(), "reopening never touches the prose").toEqual(proseBefore);
  });

  it("B15: the readers and the Director are asked from the page; what they said (the Script's criteria, the verdict) is shown and kept with the run, and nothing is rewritten", async () => {
    await openChapter();
    const before = new Map([...mocks.store.files].filter(([path]) => path.startsWith("scripts/") || path.startsWith("chapters/")));
    // The row of the chapter: the squad first, the quick Ghostwriter alone, asking the readers (visible), approving; the Director's opinion and a Scripting run are in «More».
    expect(chapterActions().getAllByRole("button").map((button) => button.textContent)).toEqual([t("scripting.actions.writeWithSquad"), t("scripting.actions.generate"), t("scripting.actions.askReaders"), t("scripting.actions.approve"), t("scripting.actions.moreLabel")]);
    expect(chapterActions().getByRole("link", { name: t("scripting.page.writing") })).toBeInTheDocument();
    fireEvent.click(chapterActions().getByRole("button", { name: t("scripting.actions.askReaders") }));
    const evaluation = await present(() => document.querySelector<HTMLElement>("[data-script-evaluation] [data-script-reader]")?.closest<HTMLElement>("[data-script-evaluation]") ?? null, 8000);
    expect(within(evaluation).getAllByText(t("scripting.evaluations.criteria.staging")).length).toBeGreaterThan(0);
    expect(mocks.ai.calls.some((call) => call.json?.name === "editorial_script_reading")).toBe(true);
    const runs = [...mocks.store.files.keys()].filter((path) => /^editorial\/runs\/[^/]+\/run\.json$/.test(path));
    expect(runs).toHaveLength(1);
    expect(JSON.parse(mocks.store.files.get(runs[0])!).config).toMatchObject({ preset: "chapter-scripting", mode: "evaluate" });

    chapterMore(t("scripting.actions.askDirector"));
    await waitFor(() => expect(document.querySelectorAll("[data-script-evaluation]")).toHaveLength(2), { timeout: 8000 });
    await waitFor(() => expect(document.querySelector("[data-script-director]")).not.toBeNull());
    for (const [path, content] of before) expect(mocks.store.files.get(path), path).toBe(content);
    expect([...mocks.store.files.keys()].some((path) => path.startsWith("editorial/candidates/script/")), "asking makes no proposal").toBe(false);
  });
});

describe("the hub of Scripting", () => {
  it("B11: generates scene scripts for every consolidated chapter, one proposal each, and opens every chapter — a planned one too — in Scripting", async () => {
    const proseAtStart = prose();
    renderAt(`${ROOT}/scripting`);
    await screen.findByRole("heading", { level: 1, name: t("environments.hub.scriptingTitle") });
    const planned = await present(() => document.getElementById("environment-chapter-2"));
    expect(within(planned).getByRole("link", { name: t("environments.hub.open.scripting", { number: 2 }) })).toHaveAttribute("href", `${ROOT}/scripting/2`);
    // Before any click it says for how many chapters it works.
    const generateButton = await present(() => document.querySelector<HTMLElement>("[data-scripting-generate-consolidated]"));
    expect(generateButton).toHaveAccessibleDescription(t("scripting.hub.generateHint", { count: 1, total: 2 }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: t("scripting.hub.generateConsolidated") })); });
    const dialog = await screen.findByRole("dialog");
    const chosen = within(dialog).getAllByRole("checkbox");
    expect(chosen.map((box) => [(box as HTMLInputElement).checked, box.closest("label")?.textContent])).toEqual([[true, t("scripting.generate.chapter", { number: 1, title: "Arrival" })]]);
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: t("scripting.generate.start") })); });
    const result = await present(() => document.querySelector<HTMLElement>("[data-generated-chapter='1']"));
    expect(result.dataset.generatedStatus).toBe("proposed");
    expect(within(result).getByRole("link")).toHaveAttribute("href", `${ROOT}/scripting/${SLUG}`);
    expect(screen.getByText(t("scripting.hub.result", { proposed: 1, failed: 0, skipped: 0 }))).toBeInTheDocument();
    expect(prose()).toEqual(proseAtStart);
  });

  it("WP6: the hub writes the Scripts of every chapter with the squad (first of its actions), offering the approved chapters, and the quick generation stays beside it", async () => {
    renderAt(`${ROOT}/scripting`);
    const squad = await present(() => document.querySelector<HTMLElement>("[data-scripting-hub-squad]"));
    expect(squad).toHaveTextContent(t("scripting.hub.squad"));
    expect(squad).toHaveAccessibleDescription(t("scripting.hub.squadHint"));
    expect(document.querySelector("[data-scripting-generate-consolidated]")).toBeInTheDocument();
    await act(async () => { fireEvent.click(squad); });
    const dialog = await screen.findByRole("dialog", { name: "squad round" });
    const offered = JSON.parse(dialog.dataset.chapters!) as Array<{ number: number; upstreamApproved: boolean; hasContent: boolean }>;
    expect(offered.map((chapter) => [chapter.number, chapter.upstreamApproved])).toEqual([[1, true], [2, false]]);
    expect(offered[0].hasContent).toBe(true);
  });

  it("WP6: the squad is the primary action of the chapter, the Ghostwriter alone is the quick one beside it (with its note), and a start from the squad says so and points to the Autopilot", async () => {
    await openChapter();
    const buttons = chapterActions().getAllByRole("button");
    expect(buttons[0]).toHaveTextContent(t("scripting.actions.writeWithSquad"));
    expect(buttons[0].className).toMatch(/bg-primary/);
    expect(buttons[1].className).not.toMatch(/bg-primary/);
    expect(chapterActions().getByRole("button", { name: t("scripting.actions.generate") })).toHaveAccessibleDescription(t("scripting.actions.generateNote"));
    fireEvent.click(buttons[0]);
    const dialog = await screen.findByRole("dialog", { name: "squad round" });
    expect(JSON.parse(dialog.dataset.chapters!)).toEqual([{ number: 1, title: "Arrival", hasContent: true, upstreamApproved: true }]);
    fireEvent.click(within(dialog).getByRole("button", { name: "stub start" }));
    const started = await present(() => document.querySelector<HTMLElement>("[data-scripting-squad-started]"));
    expect(started).toHaveTextContent(t("squadRound.started"));
    expect(within(started).getByRole("link", { name: t("squadRound.openAutopilot") })).toHaveAttribute("href", `${ROOT}/autopilot`);
  });

  it("WP6: the chapter says there is no vote on Scripts nobody voted, and the readers' vote shows under the evaluation once they were asked", async () => {
    await openChapter();
    expect(document.querySelector("[data-script-score='none']")).toHaveTextContent(t("scriptScore.noneHand"));
    fireEvent.click(chapterActions().getByRole("button", { name: t("scripting.actions.askReaders") }));
    const badge = await present(() => document.querySelector<HTMLElement>("[data-script-evaluation] [data-script-score='vote']"), 8000);
    expect(badge.getAttribute("aria-label")).toContain(t("scriptScore.label"));
  });

  it("WP6: a proposal of the Ghostwriter alone says it has no vote", async () => {
    await openChapter();
    await generate("all");
    const proposal = await present(() => document.querySelector<HTMLElement>("[data-script-proposal]"));
    expect(within(proposal).getAllByText(t("scriptScore.noneAlone")).length).toBeGreaterThan(0);
  });
});
