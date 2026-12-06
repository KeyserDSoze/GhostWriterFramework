import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MIN_SERVER_VERSION,
  candidatePayloadPath,
  newEditorialRunState,
  recordStep,
  renderPayload,
  resolveEditorialConfig,
  runStatePath,
  serializeCandidateFile,
  serializeEditorialRun,
  stepKey,
  stopRun,
  type EditorialIdea,
  type EditorialPhase,
  type EditorialRole,
  type EditorialRunRequest,
  type EditorialRunState,
  type EditorialStep,
  type EditorialStepOutcome,
  type EditorialUsage,
} from "narrarium-engine";

const mocks = vi.hoisted(() => ({
  runtime: null as unknown as { start: ReturnType<typeof vi.fn>; assertEditorialStartReady: ReturnType<typeof vi.fn>; describeError: ReturnType<typeof vi.fn>; refresh: ReturnType<typeof vi.fn> },
}));
vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => mocks.runtime }));

import i18n from "@/i18n";
import "@/i18n/editorial";
import EditorialRunsSection, { type EditorialRunsSectionProps } from "@/components/editorial/EditorialRunsSection";
import { EditorialRunsStudio } from "./helpers/editorialRuns";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { formatDate } from "@/autopilot/format";
import { useAutopilotStore } from "@/autopilot/store";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS } from "@/types/settings";
import { createLocalOnlyBook, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";

// The editorial runs of a book in the Studio: each run is a file of the book (`editorial/runs/<runId>/run.json`), listed with what it is, how far it
// went and what it cost; the launcher creates one in the working copy and asks the autopilot to carry it out; the detail shows every round.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const T0 = "2026-11-27T09:00:00.000Z";
const T1 = "2026-11-28T09:00:00.000Z";
const T2 = "2026-11-29T09:00:00.000Z";
const T3 = "2026-11-30T09:00:00.000Z";
const LATER = "2026-11-30T10:00:00.000Z";

const QUEUED = "run-aaaaaa111";
const PAUSED = "run-bbbbbb222";
const APPROVED = "run-cccccc333";
const CANCELLED = "run-dddddd444";
const BROKEN = "run-eeeeee555";
const APPLIED = "run-hhhhhh888";
const IDEA = `${stepKey(1, "review", "provocateur", "devils-advocate")}#1`;
const RESEARCH = "rq-a1b2c3d4e5";

function runState(runId: string, createdAt: string, request: EditorialRunRequest): EditorialRunState {
  const { config, problems } = resolveEditorialConfig({ request, runId, now: createdAt, createdBy: "author" });
  if (problems.length) throw new Error(problems.join("; "));
  return newEditorialRunState(config, createdAt);
}

const step = (round: number, phase: EditorialPhase, role: EditorialRole, participant: string): EditorialStep => ({ key: stepKey(round, phase, role, participant), round, phase, role, participant });
const usage = (patch: Partial<EditorialUsage> = {}): EditorialUsage => ({ calls: 1, inputTokens: 1000, cachedInputTokens: 0, outputTokens: 200, cost: 0.01, currency: "USD", ms: 1000, ...patch });
const idea = (patch: Partial<EditorialIdea> & Pick<EditorialIdea, "id" | "by" | "title" | "idea" | "kind">): EditorialIdea => ({ why: "", impact: "", refs: [], fingerprint: "f0f0f0f0", ...patch });

/** A design of chapter 1 that went through one whole round: a version, the room, the readers, an auditor, a skip, a failure, research, the Director. */
function approvedRun(): EditorialRunState {
  let state = runState(APPROVED, T3, {
    preset: "chapter-design",
    scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1: The Gate" },
    objective: "A darker gate.",
    rounds: { count: 2, mode: "up-to" },
    participants: { provocateurs: ["devils-advocate"], guardians: ["continuity-keeper", "ledger-keeper", "weaver"], readers: ["standard-general"], readerIdeaReview: true, auditors: ["auditor:continuity"], researcher: true },
    research: { enabled: true, maxRequests: 2 },
  });
  const record = (entry: EditorialStep, outcome: EditorialStepOutcome) => { state = recordStep(state, entry, outcome, T3); };
  record(step(1, "materialize", "brainstormer", "brainstormer:main"), { status: "done", usage: usage(), candidate: { id: "cand-r1", round: 1, origin: "round", path: candidatePayloadPath(APPROVED, "cand-r1"), hash: "h1", rationale: "The gate is older and the night darker." } });
  record(step(1, "review", "provocateur", "devils-advocate"), { status: "done", usage: usage(), ideas: [idea({ id: IDEA, by: { role: "provocateur", participant: "devils-advocate", name: "The Devil's Advocate" }, kind: "idea", title: "Kill the mentor", idea: "The mentor dies at the gate.", why: "It raises the stakes." })] });
  record(step(1, "review", "guardian", "continuity-keeper"), { status: "done", usage: usage(), ideas: [idea({ id: `${stepKey(1, "review", "guardian", "continuity-keeper")}#1`, by: { role: "guardian", participant: "continuity-keeper", name: "The Continuity Guardian" }, kind: "objection", title: "The bell rings twice", idea: "The bell rings at dawn and again at dawn.", severity: "major", evidence: "«the bell rang»" })] });
  record(step(1, "review", "guardian", "ledger-keeper"), { status: "skipped", reason: "The Ledger Keeper is turned off." });
  record(step(1, "review", "guardian", "weaver"), { status: "failed", reason: "The reply was not usable.", attempts: 2, usage: usage({ calls: 2 }) });
  record(step(1, "review", "reader", "standard-general"), { status: "done", usage: usage(), judgement: { reader: "standard-general", name: "General Reader", kind: "reading", score: 7, reaction: "I wanted to go on past the gate.", notes: ["emotion: dread"] } });
  record(step(1, "review", "auditor", "auditor:continuity"), { status: "done", usage: usage(), findings: [idea({ id: `${stepKey(1, "review", "auditor", "auditor:continuity")}#1`, by: { role: "auditor", participant: "auditor:continuity", name: "Continuity auditor" }, kind: "finding", title: "Wrong year", idea: "The year of the bell is 1600, the canon says 1610.", severity: "critical" })] });
  record(step(1, "reader-ideas", "reader-ideas", "standard-general"), { status: "done", usage: usage(), ideaVotes: { reader: "standard-general", name: "General Reader", kind: "ideas", score: null, reaction: "", notes: [], ideaVotes: [{ id: IDEA, vote: "against", why: "Too cruel for chapter one." }] } });
  record(step(1, "decide", "director", "director:main"), {
    status: "done",
    usage: usage(),
    decision: { round: 1, phase: "decide", verdict: "approve", score: 8.5, summary: "The gate works now.", decisions: [{ id: IDEA, verdict: "reject", reason: "It breaks the promise of chapter three." }], instructions: ["Keep the bell once."], preserve: ["The opening image of the gate."], bestCandidate: "cand-r1", research: [], questions: [], blocking: [] },
    research: [{ id: RESEARCH, round: 1, query: "Harbour bells in Venice in 1600", questions: [], context: "", reason: "The bell must be plausible.", depth: "medium", refs: ["chapter:1"], status: "requested" }],
  });
  record(step(1, "research", "researcher", RESEARCH), { status: "done", usage: { calls: 2, inputTokens: null, cachedInputTokens: null, outputTokens: null, cost: null, ms: 500 }, researchDone: { id: RESEARCH, round: 1, query: "Harbour bells in Venice in 1600", questions: [], context: "", reason: "The bell must be plausible.", depth: "medium", refs: ["chapter:1"], status: "done", report: "research/venetian-bells.md", sources: [{ title: "Bells of Venice", url: "https://example.org/bells" }], cost: null } });
  return stopRun(state, "approved", "approved", "The Director approved the version of round 1.", LATER);
}

const CANDIDATE = { kind: "chapter-design" as const, title: "The Gate", text: "Mira reaches the gate at night.", design: { goal: "Reach the gate unseen." } };

async function seed(book: LocalFirstBook, runs: EditorialRunState[], extra: Array<{ path: string; content: string }> = []) {
  const store = createBrowserBookStore(book.book, book.branch);
  await store.commit([
    ...runs.map((state) => ({ path: runStatePath(state.config.runId), content: serializeEditorialRun(state), expectedHash: null })),
    ...extra.map((file) => ({ ...file, expectedHash: null })),
  ], "Editorial: fixtures");
}

async function seedAll(book: LocalFirstBook) {
  const queued = runState(QUEUED, T1, { preset: "synopsis", scope: { kind: "book", ref: "book:self", label: "The book" } });
  const paused = stopRun(runState(PAUSED, T2, { preset: "chapter-design", scope: { kind: "chapter", ref: "chapter:2", chapter: 2, label: "Chapter 2: The Harbour" } }), "paused", "paused", "The run was paused.", T2);
  const cancelled = stopRun(runState(CANCELLED, T0, { preset: "book-review", scope: { kind: "book", ref: "book:self", label: "The book" } }), "cancelled", "cancelled", "The author cancelled the run.", T0);
  await seed(book, [queued, paused, approvedRun(), cancelled], [
    { path: candidatePayloadPath(APPROVED, "cand-r1"), content: serializeCandidateFile({ id: "cand-r1", run: APPROVED, round: 1, origin: "round", rationale: "The gate is older and the night darker.", changes: ["The gate is older."], payload: CANDIDATE }) },
  ]);
}

async function readRun(book: LocalFirstBook, runId: string): Promise<Record<string, unknown> | null> {
  const file = await createBrowserBookStore(book.book, book.branch).read(runStatePath(runId));
  return file ? JSON.parse(file.content) : null;
}

function show(book: LocalFirstBook, chapters: EditorialRunsSectionProps["chapters"] = []) {
  render(
    <MemoryRouter>
      <EditorialRunsStudio book={book.book} branch={book.branch} entries={[]} chapters={chapters} language="en" />
    </MemoryRouter>,
  );
}

const runItems = () => [...document.querySelectorAll<HTMLElement>("[data-editorial-run]")];
const history = () => document.querySelector<HTMLDetailsElement>("[data-editorial-history]")!;
/** Opens «Ended runs», as the author does. */
async function openHistory() {
  const details = await waitFor(() => {
    const found = history();
    if (!found) throw new Error("no ended run yet");
    return found;
  });
  fireEvent.click(details.querySelector("summary")!);
  if (!details.open) details.open = true;
  await waitFor(() => expect(details.open).toBe(true));
  return details;
}
const runItem = (runId: string) => document.querySelector<HTMLElement>(`[data-editorial-run="${runId}"]`)!;
const action = (runId: string, label: string) => within(runItem(runId)).getByRole("button", { name: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) });

beforeEach(async () => {
  await resetLocalWorkspace();
  await i18n.changeLanguage("en");
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  mocks.runtime = {
    start: vi.fn(async () => undefined),
    assertEditorialStartReady: vi.fn(async () => undefined),
    describeError: vi.fn((error: unknown) => (error instanceof Error ? error.message : String(error))),
    refresh: vi.fn(async () => null),
  };
});

afterEach(async () => {
  cleanup();
  useAutopilotStore.setState({ views: {}, server: { status: "disabled", info: null, message: null, books: [], updates: null, connection: null } });
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe.each(["en", "it"] as const)("the editorial runs of the Studio (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("explains what an editorial run is when the book has none", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor");
    show(book);
    expect(await screen.findByText(t("editorialRuns.section.empty"))).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: t("editorialRuns.section.title") })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: t("editorialRuns.section.new") })).toBeEnabled();
    expect(document.querySelector("[data-editorial-history]")).toBeNull();
  });

  it("keeps the list short: one line that counts the runs and where they stand, the runs that ask for attention, the ended ones closed under «Ended runs», and how it works on request", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor");
    await seedAll(book);
    show(book);
    await waitFor(() => expect(runItems()).toHaveLength(4));
    const section = screen.getByRole("region", { name: t("editorialRuns.section.title") });
    expect(section.querySelector("[data-editorial-summary]")).toHaveTextContent([t("editorialRuns.section.count", { count: 4 }), t("editorialRuns.section.counts.queued", { count: 1 }), t("editorialRuns.section.counts.paused", { count: 1 })].join(" · "));
    // The paused one and the one waiting to start ask for attention; the approved and the cancelled ones ended.
    const attention = within(section).getByRole("list", { name: t("editorialRuns.section.attention") });
    expect([...attention.querySelectorAll<HTMLElement>("[data-editorial-run]")].map((item) => item.dataset.editorialRun)).toEqual([PAUSED, QUEUED]);
    expect(history().open).toBe(false);
    expect(history().querySelector("summary")).toHaveTextContent(t("editorialRuns.section.history", { count: 2 }));
    expect([...history().querySelectorAll<HTMLElement>("[data-editorial-run]")].map((item) => item.dataset.editorialRun)).toEqual([APPROVED, CANCELLED]);
    // Nothing to refresh by hand: the list follows the autopilot and the book.
    expect(within(section).queryByRole("button", { name: /refresh|aggiorna/i })).toBeNull();
    // The new run is started from the Studio's one button, never from a second one here.
    expect(section.querySelector("[data-editorial-new]")).toBeNull();
    const help = section.querySelector<HTMLDetailsElement>("[data-editorial-help]")!;
    expect(help.open).toBe(false);
    expect(help.querySelector("summary")).toHaveTextContent(t("editorialRuns.section.help"));
    expect(help).toHaveTextContent(t("editorialRuns.section.helpBody"));
  });

  it("says that nothing waits once every run ended", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor");
    await seed(book, [approvedRun()]);
    show(book);
    expect(await screen.findByText(t("editorialRuns.section.nothingWaits"))).toBeInTheDocument();
    expect(history().querySelector("summary")).toHaveTextContent(t("editorialRuns.section.history", { count: 1 }));
  });

  it("lists the runs that ask for attention, then the ended ones, each newest first, each with what it is, its status in words, its rounds, calls, cost and date", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor");
    await seedAll(book);
    show(book);
    await waitFor(() => expect(runItems()).toHaveLength(4));
    await openHistory();
    expect(runItems().map((item) => item.dataset.editorialRun)).toEqual([PAUSED, QUEUED, APPROVED, CANCELLED]);

    const approved = runItem(APPROVED);
    expect(approved).toHaveTextContent(t("editorialRuns.preset.chapter-design.label"));
    expect(approved).toHaveTextContent("Chapter 1: The Gate");
    expect(within(approved).getByText(t("editorialRuns.status.approved"))).toBeInTheDocument();
    expect(approved).toHaveTextContent(t("editorialRuns.run.rounds", { done: 1, total: 2 }));
    expect(approved).toHaveTextContent(t("editorialRuns.run.calls", { count: 11 }));
    // A research of unknown price makes the cost of the run unknown: never a made-up zero.
    expect(approved).toHaveTextContent(t("editorialRuns.run.costUnknown"));
    expect(approved).toHaveTextContent(t("editorialRuns.run.created", { date: formatDate(T3) }));
    expect(within(runItem(PAUSED)).getByText(t("editorialRuns.status.paused"))).toBeInTheDocument();
    expect(within(runItem(QUEUED)).getByText(t("editorialRuns.status.queued"))).toBeInTheDocument();
    expect(within(runItem(CANCELLED)).getByText(t("editorialRuns.status.cancelled"))).toBeInTheDocument();

    // What can be done with each: an ended run has nothing to continue or cancel; a paused one is resumed; one waiting is continued.
    expect(within(approved).queryByRole("button", { name: new RegExp(t("editorialRuns.run.continue")) })).toBeNull();
    expect(within(approved).queryByRole("button", { name: new RegExp(t("editorialRuns.run.cancel")) })).toBeNull();
    expect(action(PAUSED, t("editorialRuns.run.resume"))).toBeEnabled();
    expect(within(runItem(PAUSED)).queryByRole("button", { name: new RegExp(`^${t("editorialRuns.run.continue")}`) })).toBeNull();
    expect(action(QUEUED, t("editorialRuns.run.continue"))).toBeEnabled();
    expect(action(QUEUED, t("editorialRuns.run.cancel"))).toBeEnabled();
  });

  it("starts a run: it is written in the book, the autopilot is asked to carry it out, and the list shows it", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor");
    show(book);
    await screen.findByText(t("editorialRuns.section.empty"));
    fireEvent.click(screen.getByRole("button", { name: t("editorialRuns.section.new") }));
    const dialog = await screen.findByRole("dialog", { name: t("editorialRuns.dialog.title") });
    fireEvent.click(within(dialog).getByRole("radio", { name: t("editorialRuns.preset.book-overview.label") }));
    fireEvent.change(within(dialog).getByLabelText(t("editorialRuns.dialog.objective.label")), { target: { value: "A quiet harbour story." } });
    fireEvent.click(within(dialog).getByRole("button", { name: t("editorialRuns.dialog.start") }));

    await waitFor(() => expect(mocks.runtime.start).toHaveBeenCalledTimes(1));
    const [bookId, options] = mocks.runtime.start.mock.calls[0] as [string, { editorial: { runs: string[] } }];
    expect(bookId).toBe(book.book.id);
    expect(options).toEqual({ editorial: { runs: [expect.stringMatching(/^run-[0-9a-z]+$/)] } });
    const runId = options.editorial.runs[0];
    const saved = await readRun(book, runId);
    expect(saved).toMatchObject({ type: "editorial-run", status: "queued", config: { runId, preset: "book-overview", objective: "A quiet harbour story.", createdBy: "author", scope: { kind: "book", ref: "book:self" } } });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: t("editorialRuns.dialog.title") })).toBeNull());
    await waitFor(() => expect(runItem(runId)).not.toBeNull());
    expect(await screen.findByText(t("editorialRuns.outcome.started"))).toBeInTheDocument();
  });

  it("links the runs that ended with drafts to their comparison, and never calls a proposal applied", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor");
    const applied = stopRun(runState(APPLIED, T0, { preset: "chapter-design", scope: { kind: "chapter", ref: "chapter:3", chapter: 3, label: "Chapter 3: The Tower" }, apply: "replace" }), "applied", "applied", "The final version replaced the active one.", T0);
    const paused = stopRun(runState(PAUSED, T2, { preset: "chapter-design", scope: { kind: "chapter", ref: "chapter:2", chapter: 2, label: "Chapter 2: The Harbour" } }), "paused", "paused", "The run was paused.", T2);
    await seed(book, [approvedRun(), paused, applied]);
    show(book);
    await waitFor(() => expect(runItems()).toHaveLength(3));
    await openHistory();

    // Approved by the Director, with its drafts waiting: a proposal, linked to the comparison of the Studio.
    const approved = runItem(APPROVED);
    expect(within(approved).getByText(t("editorialRuns.status.approved"))).toBeInTheDocument();
    expect(approved).toHaveTextContent(t("editorialRuns.run.notApplied"));
    expect(within(approved).getByRole("link", { name: new RegExp(`^${t("editorialRuns.run.compareDrafts")}`) })).toHaveAttribute("href", "#studio-drafts");
    // Applied to the book: said so, and nothing left to compare.
    const done = runItem(APPLIED);
    expect(within(done).getByText(t("editorialRuns.status.applied"))).toBeInTheDocument();
    expect(done).not.toHaveTextContent(t("editorialRuns.run.notApplied"));
    expect(within(done).queryByRole("link", { name: new RegExp(t("editorialRuns.run.compareDrafts")) })).toBeNull();
    // A run that has not ended has no drafts yet.
    expect(within(runItem(PAUSED)).queryByRole("link", { name: new RegExp(t("editorialRuns.run.compareDrafts")) })).toBeNull();
    expect(runItem(PAUSED)).not.toHaveTextContent(t("editorialRuns.run.notApplied"));
  });

  it("links the proposal of a Scripting run to its chapter's page in Scripting, where it is compared; a run that only judged the Scripts has none", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor");
    const SCRIPTS = "run-iiiiii999";
    const PLANNED = "run-jjjjjj000";
    const JUDGED = "run-kkkkkk111";
    const proposed = (runId: string, chapter: number, label: string) => ({ ...stopRun(runState(runId, T1, { preset: "chapter-scripting", scope: { kind: "chapter", ref: `chapter:${chapter}`, chapter, label } }), "completed_proposed", "completed", "The run proposes a version.", T1), proposed: "cand-r1" });
    const judged = stopRun(runState(JUDGED, T0, { preset: "scene-scripting", mode: "evaluate", scope: { kind: "scene", ref: "scene:001-the-gate#001-arrival", chapter: 1, label: "Chapter 1, scene «Arrival»" }, participants: { readers: ["standard-general"] } }), "completed_proposed", "completed", "The readers judged the Script.", T0);
    await seed(book, [proposed(SCRIPTS, 1, "Chapter 1: The Gate"), proposed(PLANNED, 2, "Chapter 2: The Harbour"), judged]);
    show(book, [{ number: 1, title: "The Gate", slug: "001-the-gate", scenes: [{ slug: "001-arrival", title: "Arrival" }] }]);
    await waitFor(() => expect(runItems()).toHaveLength(3));
    await openHistory();
    const compare = (runId: string) => within(runItem(runId)).queryByRole("link", { name: new RegExp(`^${t("editorialRuns.run.compareScripts")}`) });
    // A written chapter by its folder, one planned in the Synopsis by its number: the page opens the comparison of the run's proposal.
    expect(compare(SCRIPTS)).toHaveAttribute("href", `/app/books/${encodeURIComponent(book.book.id)}/scripting/001-the-gate?run=${SCRIPTS}`);
    expect(compare(PLANNED)).toHaveAttribute("href", `/app/books/${encodeURIComponent(book.book.id)}/scripting/2?run=${PLANNED}`);
    expect(runItem(SCRIPTS)).toHaveTextContent(t("editorialRuns.run.notApplied"));
    expect(within(runItem(SCRIPTS)).queryByRole("link", { name: new RegExp(t("editorialRuns.run.compareDrafts")) }), "never the Studio's drafts").toBeNull();
    expect(compare(JUDGED)).toBeNull();
  });

  it("offers the book's own auditors in the launcher, next to the built-in ones", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor");
    await seed(book, [], [{ path: "auditors/sea-terms.md", content: "---\nname: Sea terms\ndescription: Checks the nautical terms.\ncategories: [terminology]\nscopes: [chapter, scene]\ncontent_types: [prose]\n---\n\nCheck the nautical terms.\n" }]);
    show(book, [{ number: 1, title: "The Gate", slug: "001-the-gate", scenes: [{ slug: "001-arrival", title: "Arrival" }] }]);
    await screen.findByText(t("editorialRuns.section.empty"));
    fireEvent.click(screen.getByRole("button", { name: t("editorialRuns.section.new") }));
    const dialog = await screen.findByRole("dialog", { name: t("editorialRuns.dialog.title") });
    fireEvent.click(within(dialog).getByRole("radio", { name: t("editorialRuns.preset.chapter-writing.label") }));
    const auditors = within(dialog).getByRole("group", { name: t("editorialRuns.dialog.auditors.legend") });
    expect(within(auditors).getByRole("checkbox", { name: "Sea terms" })).toHaveAccessibleDescription(expect.stringContaining("Checks the nautical terms."));
    expect(within(auditors).getByRole("checkbox", { name: "Continuity keeper" })).toBeInTheDocument();
  });
});

describe("what the author does with a run", () => {
  it("opens the launcher for each request of the Studio's button once, also a request made before the section was there, and says while the room is read", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor");
    const busy = vi.fn();
    const view = (request: number) => (
      <MemoryRouter>
        <EditorialRunsSection book={book.book} branch={book.branch} entries={[]} chapters={[]} language="en" launchRequest={request} onLauncherBusy={busy} />
      </MemoryRouter>
    );
    const rendered = render(view(1));
    const dialog = await screen.findByRole("dialog", { name: t("editorialRuns.dialog.title") });
    expect(busy).toHaveBeenCalledWith(true);
    await waitFor(() => expect(busy).toHaveBeenLastCalledWith(false));
    fireEvent.click(within(dialog).getByRole("button", { name: t("editorialRuns.dialog.cancel") }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // The same request read again (the page drawn again) opens nothing; a new one does.
    rendered.rerender(view(1));
    expect(screen.queryByRole("dialog")).toBeNull();
    rendered.rerender(view(2));
    expect(await screen.findByRole("dialog", { name: t("editorialRuns.dialog.title") })).toBeInTheDocument();
  });

  it("says once, above the runs of a book hosted on a personal server older than this release, that the server must be updated: the server is checked before a run is written", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor");
    const hosted = { ...book, book: { ...book.book, autopilotHost: "server" as const } };
    const connection = { url: "http://127.0.0.1:24242", token: "nrs_token", fingerprint: "f".repeat(64) };
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [hosted.book], personalServer: connection } });
    useAutopilotStore.setState({ server: { status: "online", info: { name: "narrarium-server", apiVersion: 1, serverVersion: "0.1.48", engineVersion: "0.1.48", serverId: "s", label: "Home", git: true, features: [] }, message: null, books: [], updates: null, connection } });
    const said = t("personalServer.updateRequired.text", { version: "0.1.48", required: MIN_SERVER_VERSION });
    show(hosted);
    await screen.findByText(t("editorialRuns.section.empty"));
    const notice = document.querySelector("[data-server-update-required]") as HTMLElement;
    expect(notice).toHaveTextContent(said);
    expect(within(notice).getByRole("link", { name: t("personalServer.updateRequired.open") })).toHaveAttribute("href", "/app/settings/server");
    fireEvent.click(screen.getByRole("button", { name: t("editorialRuns.section.new") }));
    const dialog = await screen.findByRole("dialog", { name: t("editorialRuns.dialog.title") });
    fireEvent.click(within(dialog).getByRole("radio", { name: t("editorialRuns.preset.book-review.label") }));
    const start = within(dialog).getByRole("button", { name: t("editorialRuns.dialog.start") });
    expect(start).toBeDisabled();
    expect(mocks.runtime.assertEditorialStartReady).not.toHaveBeenCalled();
    expect(mocks.runtime.start).not.toHaveBeenCalled();
    // A book that runs in this browser is told nothing of the server (no run was written).
    cleanup();
    show(book);
    await waitFor(() => expect(runItems()).toHaveLength(0));
    expect(document.querySelector("[data-server-update-required]")).toBeNull();
  });

  it("says that a refused start kept the run, which the list offers to continue later", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor");
    mocks.runtime.start.mockRejectedValueOnce(new Error("The autopilot is busy in another tab."));
    show(book);
    await screen.findByText(t("editorialRuns.section.empty"));
    fireEvent.click(screen.getByRole("button", { name: t("editorialRuns.section.new") }));
    const dialog = await screen.findByRole("dialog", { name: t("editorialRuns.dialog.title") });
    fireEvent.click(within(dialog).getByRole("radio", { name: t("editorialRuns.preset.book-review.label") }));
    fireEvent.click(within(dialog).getByRole("button", { name: t("editorialRuns.dialog.start") }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent(t("editorialRuns.dialog.createdNotStarted", { error: "The autopilot is busy in another tab." }));
    expect(alert).toHaveTextContent(t("editorialRuns.dialog.continueLater"));
    const runId = (mocks.runtime.start.mock.calls[0][1] as { editorial: { runs: string[] } }).editorial.runs[0];
    expect(await readRun(book, runId)).toMatchObject({ status: "queued", config: { preset: "book-review" } });
    fireEvent.click(within(dialog).getAllByRole("button", { name: t("editorialRuns.dialog.close") }).find((button) => button.hasAttribute("data-editorial-close"))!);
    await waitFor(() => expect(runItem(runId)).not.toBeNull());

    fireEvent.click(action(runId, t("editorialRuns.run.continue")));
    await waitFor(() => expect(mocks.runtime.start).toHaveBeenCalledTimes(2));
    expect(mocks.runtime.start).toHaveBeenLastCalledWith(book.book.id, { editorial: { runs: [runId] } }, { signal: expect.any(AbortSignal) });
    expect(await screen.findByText(t("editorialRuns.outcome.continued"))).toBeInTheDocument();
  });

  it("cancels a run only once the author confirms, and writes it cancelled in the book", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor");
    await seedAll(book);
    show(book);
    await waitFor(() => expect(runItems()).toHaveLength(4));
    fireEvent.click(action(QUEUED, t("editorialRuns.run.cancel")));
    const ask = within(runItem(QUEUED)).getByRole("group", { name: t("editorialRuns.run.cancelAsk") });
    fireEvent.click(within(ask).getByRole("button", { name: t("editorialRuns.run.cancelKeep") }));
    expect(await readRun(book, QUEUED)).toMatchObject({ status: "queued" });

    fireEvent.click(action(QUEUED, t("editorialRuns.run.cancel")));
    fireEvent.click(within(within(runItem(QUEUED)).getByRole("group", { name: t("editorialRuns.run.cancelAsk") })).getByRole("button", { name: t("editorialRuns.run.cancelConfirm") }));
    expect(await screen.findByText(t("editorialRuns.outcome.cancelled"))).toBeInTheDocument();
    expect(await readRun(book, QUEUED)).toMatchObject({ status: "cancelled", stop: { code: "cancelled" } });
    await waitFor(() => expect(within(runItem(QUEUED)).getByText(t("editorialRuns.status.cancelled"))).toBeInTheDocument());
    expect(mocks.runtime.start).not.toHaveBeenCalled();
  });

  it("resumes a paused run in the book, then asks the autopilot to go on with it", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor");
    await seedAll(book);
    show(book);
    await waitFor(() => expect(runItems()).toHaveLength(4));
    fireEvent.click(action(PAUSED, t("editorialRuns.run.resume")));
    await waitFor(() => expect(mocks.runtime.start).toHaveBeenCalledWith(book.book.id, { editorial: { runs: [PAUSED] } }, { signal: expect.any(AbortSignal) }));
    expect(await readRun(book, PAUSED)).toMatchObject({ status: "queued" });
    expect(await screen.findByText(t("editorialRuns.outcome.resumed"))).toBeInTheDocument();
  });

  it("lists a run whose file cannot be read with its problem, never hiding it", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor");
    await seed(book, [], [{ path: runStatePath(BROKEN), content: "{ not json" }]);
    show(book);
    await waitFor(() => expect(runItem(BROKEN)).not.toBeNull());
    expect(runItem(BROKEN)).toHaveTextContent(/cannot be read/);
  });

  it("shows the detail of a run: the version, the room by role and author, the readers apart, the decisions, the skips and failures, the research and the end", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor");
    await seedAll(book);
    show(book);
    await waitFor(() => expect(runItems()).toHaveLength(4));
    await openHistory();
    fireEvent.click(action(APPROVED, t("editorialRuns.run.details")));
    const detail = await within(runItem(APPROVED)).findByRole("region", { name: t("editorialRuns.view.label") });

    expect(detail).toHaveTextContent("A darker gate.");
    expect(detail).toHaveTextContent("The gate is older and the night darker.");
    // The ideas by role and author, with their ids.
    expect(detail).toHaveTextContent(t("editorialRuns.view.by", { name: "The Devil's Advocate", role: t("editorialRuns.role.provocateur") }));
    expect(detail).toHaveTextContent(IDEA);
    expect(detail).toHaveTextContent("Kill the mentor");
    // The voices of the team by family.
    expect(detail).toHaveTextContent(t("editorialRuns.view.family.guardian", { list: "The Continuity Guardian, ledger-keeper, weaver" }));
    expect(detail).toHaveTextContent(t("editorialRuns.view.by", { name: "The Continuity Guardian", role: t("editorialRuns.role.guardian") }));
    // The readers' reading and their votes on the ideas, each apart and said to be simulated.
    const readers = within(detail).getByRole("region", { name: t("editorialRuns.view.readers") });
    expect(readers).toHaveTextContent(t("editorialRuns.view.readersNote"));
    expect(readers).toHaveTextContent("I wanted to go on past the gate.");
    expect(readers).not.toHaveTextContent("Too cruel for chapter one.");
    const votes = within(detail).getByRole("region", { name: t("editorialRuns.view.votes") });
    expect(votes).toHaveTextContent("Too cruel for chapter one.");
    expect(votes).toHaveTextContent(t("editorialRuns.vote.against"));
    // The auditors' findings.
    expect(within(detail).getByRole("region", { name: t("editorialRuns.view.auditors") })).toHaveTextContent("Wrong year");
    // The Director: verdict, vote, the decision of each idea with its reason, the instructions and what to preserve.
    const director = within(detail).getByRole("region", { name: t("editorialRuns.view.directorDecision") });
    expect(director).toHaveTextContent(t("editorialRuns.view.verdict", { verdict: t("editorialRuns.verdict.approve") }));
    expect(director).toHaveTextContent("8.5/10");
    expect(director).toHaveTextContent(t("editorialRuns.decision.reject"));
    expect(director).toHaveTextContent("It breaks the promise of chapter three.");
    expect(director).toHaveTextContent("Keep the bell once.");
    expect(director).toHaveTextContent("The opening image of the gate.");
    // What was skipped and what failed, with the reasons.
    const steps = within(detail).getByRole("region", { name: t("editorialRuns.view.steps") });
    expect(steps).toHaveTextContent("The Ledger Keeper is turned off.");
    expect(steps).toHaveTextContent(t("editorialRuns.view.stepFailed", { count: 2 }));
    expect(steps).toHaveTextContent("The reply was not usable.");
    // The research, with its report in Deep Research.
    const research = within(detail).getByRole("region", { name: t("editorialRuns.view.research") });
    expect(research).toHaveTextContent("Harbour bells in Venice in 1600");
    expect(research).toHaveTextContent(t("editorialRuns.researchStatus.done"));
    expect(within(research).getByRole("link", { name: t("editorialRuns.view.researchReport") })).toHaveAttribute("href", `/app/books/${book.book.id}/research/venetian-bells`);
    // How it ended, and what it used.
    expect(detail).toHaveTextContent("The Director approved the version of round 1.");
    expect(detail).toHaveTextContent(t("editorialRuns.view.costUnknown"));

    // The version itself, on request.
    const toggle = within(detail).getAllByRole("button", { name: t("editorialRuns.view.showVersion") })[0];
    fireEvent.click(toggle);
    await waitFor(() => expect(detail).toHaveTextContent("Mira reaches the gate at night."));
    expect(detail.querySelector("pre")?.textContent).toBe(renderPayload(CANDIDATE));
    expect(toggle).toHaveAttribute("aria-expanded", "true");
  });
});
