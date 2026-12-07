import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { builtinAuditors, builtinReaderPersonas, builtinTeamProfiles, estimateEditorialCalls, estimateEditorialCost, mergeAuditors, resolveEditorialConfig, type EditorialRunRequest, type OutlineChapterEntry } from "narrarium-engine";
import i18n from "@/i18n";
import "@/i18n/editorial";
import { EditorialRunDialog, type EditorialRedoDialogProps, type EditorialRedoResult } from "@/components/editorial/EditorialRunDialog";
import { formatDateTime } from "@/autopilot/format";
import { formatMoney, roundMoneyRange } from "@/autopilot/runEstimateFormat";
import { editorialEstimateModels, editorialEstimateSizes } from "@/editorial/moneyEstimate";
import type { EditorialFormContext, ScopeLabeler } from "@/editorial/form";
import { redoForm, redoRequests, type LastLoop, type RedoTarget } from "@/editorial/redoLoop";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type AppSettings, type BookEntry } from "@/types/settings";
import { accessibilityProblems } from "./helpers/a11y";
import { MemoryRouter } from "react-router-dom";

// «Redo the loop» in the Studio: the launcher of an editorial run opens in a «redo» mode on the drafts of the Synopsis. It starts from the settings of the loop that made the draft
// (shown at the top, and every one of them can be changed), with one round and the part of the book fixed by the targets; its start gives the requests to the host (`onStartRedo`),
// one for each target, and handles what the host answers as the launcher handles a start.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", activeBranch: "main", addedAt: "2026-11-21T00:00:00.000Z" };
const entry = (number: number, title: string): OutlineChapterEntry => ({ number, path: `outline/chapters/${String(number).padStart(3, "0")}.md`, title, body: "What happens.", origin: "author", contentDigest: `d${number}`, intact: false, frontmatter: {} });
const ENTRIES = [entry(1, "The Gate"), entry(2, "The Harbour"), entry(3, "The Vault")];
const CHAPTERS = [{ number: 1, title: "The Gate", slug: "001-the-gate", scenes: [{ slug: "001-arrival", title: "Arrival" }, { slug: "002-the-bell", title: "The Bell" }] }];
const TEAM = builtinTeamProfiles("en");
const READERS = builtinReaderPersonas("en");
const AUDITORS = mergeAuditors({ builtins: builtinAuditors("en"), book: [] });
const CONTEXT: EditorialFormContext = { entries: ENTRIES, chapters: CHAPTERS, team: TEAM, readers: READERS, language: "en", auditors: AUDITORS };
const LABELS: ScopeLabeler = { saga: () => "The saga", book: () => "The book", chapter: (number, title) => `Chapter ${number}: ${title}`, scene: (number, title) => `Scene ${number}: ${title}` };
const CREATED_AT = "2026-11-28T09:30:00.000Z";
const PRICED: Partial<AppSettings> = { aiIntegrations: [{ id: "cloud", name: "Cloud", provider: "openai", endpoint: "https://api.example.test/v1", apiKey: "sk-secret", chatModels: [{ id: "m1", name: "writer-1", capabilities: ["default"], supportsToolCalls: true, maxInputTokens: 128_000, maxOutputTokens: 16_000, pricing: { inputPerMTok: 2, outputPerMTok: 8 } }] }], defaultWritingIntegrationId: "cloud", costCurrency: "USD" } as Partial<AppSettings>;

/** The loop that made the draft: three rounds at most, two Provocateurs, one Guardian, two readers, an auditor, the Researcher, a vote of 9, a result to be decided by the Director. */
const LAST_REQUEST: EditorialRunRequest = {
  preset: "chapter-design",
  scope: { kind: "chapter", ref: "chapter:2", chapter: 2, label: "Chapter 2: The Harbour" },
  objective: "Make the harbour darker.",
  rounds: { count: 3, mode: "up-to", forceFinalDecision: true, readerRounds: 2 },
  participants: { provocateurs: ["subversive", "devils-advocate"], guardians: ["weaver"], guardianDialogue: true, readers: ["standard-general", "standard-plot"], readerIdeaReview: true, researcher: true, auditors: ["auditor:continuity-keeper"] },
  targets: { score: 9 },
  apply: "delegate",
  limits: { maxCalls: 150, maxCost: 2.5 },
  research: { enabled: true, maxRequests: 3, depth: "high" },
};

function lastLoop(patch: Partial<EditorialRunRequest> = {}): LastLoop {
  const { config, problems } = resolveEditorialConfig({ request: { ...LAST_REQUEST, ...patch }, runId: "run-aaaaaaaa", now: CREATED_AT, createdBy: "author" });
  expect(problems).toEqual([]);
  return { runId: "run-aaaaaaaa", config, createdAt: config.createdAt };
}

const LAST = lastLoop();
const ENTRY_2: RedoTarget[] = [{ kind: "entry", number: 2 }];
const ENTRIES_1_2_3: RedoTarget[] = [{ kind: "entry", number: 1 }, { kind: "entry", number: 2 }, { kind: "entry", number: 3 }];

function settings(patch: Partial<AppSettings> = {}) {
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [BOOK], ...patch } as AppSettings });
}

interface Harness {
  onStartRedo: ReturnType<typeof vi.fn<(requests: EditorialRunRequest[]) => Promise<EditorialRedoResult>>>;
  onStart: ReturnType<typeof vi.fn>;
  onOpenChange: ReturnType<typeof vi.fn>;
  props: (open: boolean) => EditorialRedoDialogProps;
  view: ReturnType<typeof render>;
}

function show(patch: Partial<EditorialRedoDialogProps> = {}, extra: { open?: boolean } = {}): Harness {
  const onStartRedo = vi.fn<(requests: EditorialRunRequest[]) => Promise<EditorialRedoResult>>(async () => ({}));
  const onStart = vi.fn(async (_request: EditorialRunRequest) => ({}));
  const onOpenChange = vi.fn();
  const props = (open: boolean): EditorialRedoDialogProps => ({
    open,
    onOpenChange,
    book: BOOK,
    entries: ENTRIES,
    chapters: CHAPTERS,
    team: TEAM,
    readers: READERS,
    auditors: AUDITORS,
    language: "en",
    redo: { targets: ENTRY_2, last: LAST },
    onStartRedo,
    onStart,
    ...patch,
  });
  const view = render(<MemoryRouter><EditorialRunDialog {...props(extra.open ?? true)} /></MemoryRouter>);
  return { onStartRedo, onStart, onOpenChange, props, view };
}

const dialog = () => screen.getByRole("dialog", { name: t("editorialRuns.redo.title") });
const startButton = (count = 1, context?: string) => screen.getByRole("button", { name: count > 1 ? t("editorialRuns.redo.startMany", { count, ...(context ? { context } : {}) }) : t("editorialRuns.redo.start") }) as HTMLButtonElement;
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (element: HTMLElement, value: string) => fireEvent.change(element, { target: { value } });
const targetsBlock = () => screen.getByRole("group", { name: t("editorialRuns.redo.for.title") });
const lastBlock = () => screen.getByRole("group", { name: t("editorialRuns.redo.last.title") });
const fact = (label: string) => within(lastBlock()).getByText(label, { selector: "dt" }).parentElement!.querySelector("dd")!;
const estimateBox = () => screen.getByRole("status", { name: t("editorialRuns.dialog.estimate.title") });
const auditorsGroup = () => screen.getByRole("group", { name: t("editorialRuns.dialog.auditors.legend") });
const flat = (text: string) => text.replace(/\s+/g, " ");

beforeEach(async () => {
  await i18n.changeLanguage("en");
  settings();
});

afterEach(async () => {
  cleanup();
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe("the launcher in redo mode: the words", () => {
  it.each([
    ["en", "Redo the loop", "What it is redone for", "Last loop", "The description of the book"],
    ["it", "Rifai il giro", "Su che cosa si rifà il giro", "Ultimo giro", "La descrizione del libro"],
  ] as const)("says what it does in %s: the title, the targets, the last loop and the button", async (language, title, forWhat, last, book) => {
    await act(async () => { await i18n.changeLanguage(language); });
    show({ redo: { targets: [{ kind: "entry", number: 2 }, { kind: "book" }], last: LAST } });
    expect(screen.getByRole("dialog", { name: title })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: forWhat })).toHaveTextContent(book);
    expect(screen.getByRole("group", { name: last })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: language === "en" ? "Redo the loop for 2 drafts" : "Rifai il giro per 2 bozze" })).toBeInTheDocument();
    cleanup();
    show();
    expect(screen.getByRole("button", { name: title })).toBeInTheDocument();
  });
});

describe.each(["en", "it"] as const)("the launcher in redo mode (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("opens in redo mode with the form of the last loop: one round exactly, the voices, the readers, the vote and the objective it had, and the result never applied", () => {
    show();
    expect(dialog()).toHaveAccessibleDescription(t("editorialRuns.redo.intro"));
    expect(startButton()).toBeEnabled();
    expect(field(t("editorialRuns.dialog.rounds.count"))).toHaveValue("1");
    expect(screen.getByRole("radio", { name: t("editorialRuns.dialog.rounds.exact") })).toBeChecked();
    expect(screen.getByRole("radio", { name: t("editorialRuns.dialog.rounds.upTo") })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: t("editorialRuns.dialog.rounds.final") })).toBeChecked();
    expect(field(t("editorialRuns.dialog.rounds.readerRounds"))).toHaveValue("");
    for (const name of ["The Subversive", "The Devil's Advocate", "The Plot Weaver", "General Reader", "Plot Reader"]) expect(screen.getByRole("checkbox", { name }), name).toBeChecked();
    for (const name of ["The Cliché Hunter", "The Author's Advocate", "Emotional Reader"]) expect(screen.getByRole("checkbox", { name }), name).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: t("editorialRuns.dialog.participants.guardianDialogue") })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: t("editorialRuns.dialog.participants.ideaReview") })).toBeChecked();
    expect(within(auditorsGroup()).getByRole("checkbox", { name: "Continuity keeper" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: t("editorialRuns.dialog.participants.researcher") })).toBeChecked();
    expect(field(t("editorialRuns.dialog.participants.researchMax"))).toHaveValue("3");
    expect(screen.getByLabelText(t("editorialRuns.dialog.participants.depth"))).toHaveValue("high");
    expect(field(t("editorialRuns.dialog.targets.score"))).toHaveValue("9");
    expect(field(t("editorialRuns.dialog.objective.label"))).toHaveValue("Make the harbour darker.");
    expect(screen.getByRole("radio", { name: t("editorialRuns.apply.never.label") })).toBeChecked();
    expect(field(t("editorialRuns.dialog.budget.maxCalls"))).toHaveValue("150");
    expect(field(t("editorialRuns.dialog.budget.maxCost", { currency: "USD" }))).toHaveValue("2.5");
    expect(screen.getByLabelText(t("editorialRuns.dialog.mode.label"))).toHaveValue("create");
  });

  it("opens with the standard settings of the preset, with one round, when no loop made the draft, and says so", async () => {
    const { onStartRedo } = show({ redo: { targets: [{ kind: "book" }], last: null } });
    expect(lastBlock()).toHaveTextContent(t("editorialRuns.redo.last.none"));
    expect(lastBlock().querySelector("dl")).toBeNull();
    expect(lastBlock()).not.toHaveTextContent(t("editorialRuns.redo.last.settings"));
    expect(field(t("editorialRuns.dialog.rounds.count"))).toHaveValue("1");
    expect(screen.getByRole("radio", { name: t("editorialRuns.dialog.rounds.exact") })).toBeChecked();
    expect(screen.getByRole("radio", { name: t("editorialRuns.apply.never.label") })).toBeChecked();
    expect(field(t("editorialRuns.dialog.objective.label"))).toHaveValue("");
    expect(targetsBlock()).toHaveTextContent(t("editorialRuns.redo.for.book"));
    fireEvent.click(startButton());
    await waitFor(() => expect(onStartRedo).toHaveBeenCalledTimes(1));
    const [requests] = onStartRedo.mock.calls[0];
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ preset: "book-overview", scope: { kind: "book", ref: "book:self" }, rounds: { count: 1, mode: "exact" }, apply: "never" });
  });

  it("hides the preset, the scope and the versions sections, which the targets fix, and shows what it is redone for and the last loop before the other sections", () => {
    show();
    expect(screen.queryByRole("group", { name: t("editorialRuns.dialog.preset.legend") })).toBeNull();
    expect(screen.queryByRole("radio", { name: t("editorialRuns.preset.chapter-design.label") })).toBeNull();
    expect(screen.queryByRole("group", { name: t("editorialRuns.dialog.scope.legend") })).toBeNull();
    expect(screen.queryByLabelText(t("editorialRuns.dialog.scope.chapter"))).toBeNull();
    expect(screen.queryByRole("group", { name: t("editorialRuns.dialog.versions.legend") })).toBeNull();
    const first = targetsBlock();
    const second = lastBlock();
    expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const later of [screen.getByLabelText(t("editorialRuns.dialog.mode.label")), screen.getByRole("group", { name: t("editorialRuns.dialog.rounds.legend") }), screen.getByRole("group", { name: t("editorialRuns.dialog.apply.legend") })]) {
      expect(second.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    // The section of what happens to the result stays, and can be changed.
    expect(within(screen.getByRole("group", { name: t("editorialRuns.dialog.apply.legend") })).getAllByRole("radio")).toHaveLength(4);
  });

  it("names the targets: a chapter by its number and the title of its entry in the Synopsis, the book by its description", () => {
    show({ redo: { targets: [{ kind: "entry", number: 2 }, { kind: "entry", number: 9 }, { kind: "book" }], last: LAST } });
    const items = within(targetsBlock()).getAllByRole("listitem").map((item) => item.textContent);
    expect(items).toEqual([t("editorialRuns.redo.for.entry", { number: 2, title: "The Harbour" }), t("editorialRuns.redo.for.entryUntitled", { number: 9 }), t("editorialRuns.redo.for.book")]);
  });

  it("says the facts of the last loop in words: the kind of loop, the rounds, when the readers read, who took part, the vote, what happened to the result, the objective and the date", () => {
    show();
    expect(fact(t("editorialRuns.redo.last.preset"))).toHaveTextContent(t("editorialRuns.preset.chapter-design.label"));
    expect(fact(t("editorialRuns.dialog.rounds.legend"))).toHaveTextContent(t("editorialRuns.redo.last.roundsUpTo", { count: 3 }));
    expect(fact(t("editorialRuns.redo.last.readerRounds"))).toHaveTextContent(t("editorialRuns.redo.last.readersFirst", { count: 2 }));
    expect(fact(t("editorialRuns.dialog.participants.provocateurs"))).toHaveTextContent("2");
    expect(fact(t("editorialRuns.dialog.participants.guardians"))).toHaveTextContent("1");
    expect(fact(t("editorialRuns.dialog.participants.readers"))).toHaveTextContent("2");
    expect(fact(t("editorialRuns.dialog.auditors.legend"))).toHaveTextContent("1");
    expect(fact(t("editorialRuns.dialog.participants.researcher"))).toHaveTextContent(t("editorialRuns.redo.last.yes"));
    expect(fact(t("editorialRuns.redo.last.score"))).toHaveTextContent("9/10");
    expect(fact(t("editorialRuns.dialog.apply.legend"))).toHaveTextContent(t("editorialRuns.apply.delegate.label"));
    expect(fact(t("editorialRuns.dialog.objective.label"))).toHaveTextContent("Make the harbour darker.");
    expect(fact(t("editorialRuns.redo.last.date"))).toHaveTextContent(flat(formatDateTime(CREATED_AT)));
    expect(lastBlock()).toHaveTextContent(t("editorialRuns.redo.last.settings"));
  });

  it("says «exactly» and «every round» for a loop of exact rounds whose readers read every one, and leaves out what it had none of: readers' rounds, the objective, the Researcher", () => {
    show({
      redo: {
        targets: ENTRY_2,
        last: lastLoop({ rounds: { count: 2, mode: "exact", forceFinalDecision: false }, objective: "", participants: { provocateurs: ["subversive"], guardians: [], readers: ["standard-general"], readerIdeaReview: false, researcher: false }, research: { enabled: false }, apply: "never" }),
      },
    });
    expect(fact(t("editorialRuns.dialog.rounds.legend"))).toHaveTextContent(t("editorialRuns.redo.last.roundsExact", { count: 2 }));
    expect(fact(t("editorialRuns.redo.last.readerRounds"))).toHaveTextContent(t("editorialRuns.redo.last.readersEvery"));
    expect(fact(t("editorialRuns.dialog.participants.researcher"))).toHaveTextContent(t("editorialRuns.redo.last.no"));
    expect(fact(t("editorialRuns.dialog.participants.guardians"))).toHaveTextContent("0");
    expect(within(lastBlock()).queryByText(t("editorialRuns.dialog.objective.label"), { selector: "dt" })).toBeNull();
    cleanup();
    show({ redo: { targets: ENTRY_2, last: lastLoop({ participants: { provocateurs: ["subversive"], guardians: ["weaver"], readers: [], readerIdeaReview: false, researcher: false } }) } });
    expect(within(lastBlock()).queryByText(t("editorialRuns.redo.last.readerRounds"), { selector: "dt" })).toBeNull();
  });

  it("starts with what the last loop asked, with one round: the request of the target, and nothing applied", async () => {
    const { onStartRedo, onStart, onOpenChange } = show();
    fireEvent.click(startButton());
    await waitFor(() => expect(onStartRedo).toHaveBeenCalledTimes(1));
    expect(onStartRedo.mock.calls[0][0]).toEqual([
      {
        preset: "chapter-design",
        mode: "create",
        scope: { kind: "chapter", ref: "chapter:2", chapter: 2, label: "Chapter 2: The Harbour" },
        objective: "Make the harbour darker.",
        rounds: { count: 1, mode: "exact", forceFinalDecision: true },
        participants: { provocateurs: ["subversive", "devils-advocate"], guardians: ["weaver"], guardianDialogue: true, readers: ["standard-general", "standard-plot"], readerIdeaReview: true, researcher: true, auditors: ["auditor:continuity-keeper"] },
        apply: "never",
        targets: { score: 9 },
        limits: { maxCalls: 150, maxCost: 2.5 },
        research: { enabled: true, maxRequests: 3, depth: "high" },
        language: "en",
      },
    ]);
    expect(onStart).not.toHaveBeenCalled();
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("sends what the author changed: the rounds, what happens to the result, a Provocateur taken out", async () => {
    const { onStartRedo } = show();
    type(field(t("editorialRuns.dialog.rounds.count")), "2");
    fireEvent.click(screen.getByRole("radio", { name: t("editorialRuns.apply.ask.label") }));
    fireEvent.click(screen.getByRole("checkbox", { name: "The Subversive" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "The Cliché Hunter" }));
    type(field(t("editorialRuns.dialog.targets.score")), "7.5");
    fireEvent.click(screen.getByRole("radio", { name: t("editorialRuns.dialog.rounds.upTo") }));
    fireEvent.click(startButton());
    await waitFor(() => expect(onStartRedo).toHaveBeenCalledTimes(1));
    const [request] = onStartRedo.mock.calls[0][0];
    expect(request).toMatchObject({
      rounds: { count: 2, mode: "up-to", forceFinalDecision: true },
      apply: "ask",
      targets: { score: 7.5 },
      participants: { provocateurs: ["devils-advocate", "cliche-hunter"], guardians: ["weaver"], readers: ["standard-general", "standard-plot"] },
    });
    expect(request.scope).toEqual({ kind: "chapter", ref: "chapter:2", chapter: 2, label: "Chapter 2: The Harbour" });
  });

  it("starts one request for each target, with the same settings in all and the part of the book of each: the chapters by number", async () => {
    const { onStartRedo, onOpenChange } = show({ redo: { targets: ENTRIES_1_2_3, last: LAST } });
    type(field(t("editorialRuns.dialog.objective.label")), "Sharper stakes.");
    fireEvent.click(startButton(3));
    await waitFor(() => expect(onStartRedo).toHaveBeenCalledTimes(1));
    const requests = onStartRedo.mock.calls[0][0];
    expect(requests.map((request) => request.scope.ref)).toEqual(["chapter:1", "chapter:2", "chapter:3"]);
    expect(requests.map((request) => request.scope.label)).toEqual(["Chapter 1: The Gate", "Chapter 2: The Harbour", "Chapter 3: The Vault"]);
    expect(requests.map((request) => request.preset)).toEqual(["chapter-design", "chapter-design", "chapter-design"]);
    const settingsOf = ({ scope, ...rest }: EditorialRunRequest) => rest;
    expect(requests.map(settingsOf)).toEqual([settingsOf(requests[0]), settingsOf(requests[0]), settingsOf(requests[0])]);
    expect(requests[0]).toMatchObject({ objective: "Sharper stakes.", rounds: { count: 1, mode: "exact" }, apply: "never" });
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("says «chapters» for the drafts of chapters, and «drafts» when the description of the book is among them", () => {
    show({ redo: { targets: ENTRIES_1_2_3, last: LAST } });
    expect(startButton(3)).toHaveTextContent(t("editorialRuns.redo.startMany", { count: 3 }));
    expect(startButton(3)).toHaveTextContent(language === "en" ? "Redo the loop for 3 chapters" : "Rifai il giro per 3 capitoli");
    cleanup();
    show({ redo: { targets: [{ kind: "entry", number: 1 }, { kind: "book" }], last: LAST } });
    expect(startButton(2, "mixed")).toHaveTextContent(language === "en" ? "Redo the loop for 2 drafts" : "Rifai il giro per 2 bozze");
  });

  it("opens again each time with the form of the last loop: what was changed before is not kept", () => {
    const { props, view, onOpenChange } = show();
    type(field(t("editorialRuns.dialog.rounds.count")), "5");
    fireEvent.click(screen.getByRole("radio", { name: t("editorialRuns.apply.replace.label") }));
    expect(field(t("editorialRuns.dialog.rounds.count"))).toHaveValue("5");
    view.rerender(<MemoryRouter><EditorialRunDialog {...props(false)} /></MemoryRouter>);
    view.rerender(<MemoryRouter><EditorialRunDialog {...props(true)} /></MemoryRouter>);
    expect(field(t("editorialRuns.dialog.rounds.count"))).toHaveValue("1");
    expect(screen.getByRole("radio", { name: t("editorialRuns.apply.never.label") })).toBeChecked();
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});

describe.each(["en", "it"] as const)("the estimate of the quick loop (%s)", (language) => {
  beforeEach(async () => {
    settings(PRICED);
    await act(async () => { await i18n.changeLanguage(language); });
  });

  /** What the launcher estimates for the first target: the calls, and the money priced with the AI settings. */
  function estimateOf(targets: RedoTarget[]) {
    const request = redoRequests(redoForm(LAST, CONTEXT, targets[0]), targets, CONTEXT, LABELS)[0];
    const { config } = resolveEditorialConfig({ request, runId: "run-preview0", now: CREATED_AT, createdBy: "author", defaultLanguage: "en" });
    const sizes = editorialEstimateSizes(config, { entries: ENTRIES, chapters: CHAPTERS });
    const calls = estimateEditorialCalls(config, { auditWindows: sizes.auditWindows });
    const cost = estimateEditorialCost(config, { models: editorialEstimateModels(useSettingsStore.getState().settings), ...sizes, currency: "USD" });
    return { calls, cost };
  }

  it("is the estimate of one run, with no line for several when there is one target", () => {
    show();
    const { calls, cost } = estimateOf(ENTRY_2);
    expect(estimateBox()).toHaveTextContent(calls.min === calls.max ? t("editorialRuns.dialog.estimate.exact", { count: calls.max }) : t("editorialRuns.dialog.estimate.range", { min: calls.min, max: calls.max }));
    expect(cost.cost).not.toBeNull();
    expect(estimateBox().querySelector("[data-editorial-cost]")).not.toBeNull();
    expect(estimateBox().querySelector("[data-editorial-redo-total]")).toBeNull();
  });

  it("adds a line for the several runs: the calls and the money of one run, multiplied by the number of targets", () => {
    show({ redo: { targets: ENTRIES_1_2_3, last: LAST } });
    const { calls, cost } = estimateOf(ENTRIES_1_2_3);
    const locale = i18n.resolvedLanguage || language;
    const money = roundMoneyRange({ min: cost.cost!.min * 3, max: cost.cost!.max * 3 });
    const callsText = calls.min === calls.max ? t("editorialRuns.redo.many.callsExact", { count: calls.max * 3 }) : t("editorialRuns.redo.many.callsRange", { min: calls.min * 3, max: calls.max * 3 });
    const costText = money.min === money.max ? t("editorialRuns.redo.many.costAbout", { amount: formatMoney(money.max, "USD", locale) }) : t("editorialRuns.redo.many.costRange", { min: formatMoney(money.min, "USD", locale), max: formatMoney(money.max, "USD", locale) });
    const total = estimateBox().querySelector("[data-editorial-redo-total]")!;
    expect(total).not.toBeNull();
    expect(flat(total.textContent ?? "")).toBe(flat(t("editorialRuns.redo.many.line", { count: 3, calls: callsText, cost: costText })));
    // The lines above stay those of one run.
    expect(estimateBox()).toHaveTextContent(calls.min === calls.max ? t("editorialRuns.dialog.estimate.exact", { count: calls.max }) : t("editorialRuns.dialog.estimate.range", { min: calls.min, max: calls.max }));
    expect(estimateBox()).toHaveTextContent(t("editorialRuns.redo.many.perRun"));
  });

  it("follows the settings: more rounds, more calls in the line for the several", () => {
    show({ redo: { targets: ENTRIES_1_2_3.slice(0, 2), last: LAST } });
    const before = estimateBox().querySelector("[data-editorial-redo-total]")!.textContent;
    type(field(t("editorialRuns.dialog.rounds.count")), "4");
    expect(estimateBox().querySelector("[data-editorial-redo-total]")!.textContent).not.toBe(before);
  });

  it("says the money is not known, as the box does, when the AI settings give no price", () => {
    settings({ aiIntegrations: [{ id: "cloud", name: "Cloud", provider: "openai", endpoint: "https://api.example.test/v1", apiKey: "sk-secret", chatModels: [{ id: "m1", name: "writer-1", capabilities: ["default"], supportsToolCalls: true }] }] } as Partial<AppSettings>);
    show({ redo: { targets: ENTRIES_1_2_3, last: LAST } });
    expect(estimateBox().querySelector("[data-editorial-cost]")).toHaveAttribute("data-editorial-cost", "unknown");
    expect(estimateBox().querySelector("[data-editorial-redo-total]")).toHaveTextContent(t("editorialRuns.redo.many.costUnknown"));
  });

  it("keeps the checks of the budget per run: a limit of calls below the most one run may make is said, and the run may still start", () => {
    show();
    const { calls } = estimateOf(ENTRY_2);
    type(field(t("editorialRuns.dialog.budget.maxCalls")), String(calls.max - 1));
    expect(estimateBox()).toHaveTextContent(t("editorialRuns.dialog.estimate.overLimit", { max: calls.max, limit: calls.max - 1 }));
    expect(startButton()).toBeEnabled();
  });
});

describe.each(["en", "it"] as const)("what the host answers to the start of the quick loop (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("says in words what the engine refused, keeps the launcher open and lets it be started again", async () => {
    const { onStartRedo, onOpenChange } = show();
    onStartRedo.mockResolvedValueOnce({ problems: ["rounds.count must be a whole number from 1 to 10"] });
    fireEvent.click(startButton());
    expect(await screen.findByRole("alert")).toHaveTextContent(t("editorialRuns.dialog.refused", { problems: t("editorialRuns.problems.rounds", { min: 1, max: 10 }) }));
    expect(startButton()).toBeEnabled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("says that nothing was started when the engine refused the requests of several runs", async () => {
    const { onStartRedo } = show({ redo: { targets: ENTRIES_1_2_3, last: LAST } });
    onStartRedo.mockResolvedValueOnce({ runIds: [], problems: ["rounds.count must be a whole number from 1 to 10"] });
    fireEvent.click(startButton(3));
    expect(await screen.findByRole("alert")).toHaveTextContent(t("editorialRuns.redo.refused", { problems: t("editorialRuns.problems.rounds", { min: 1, max: 10 }) }));
  });

  it("says that a refused start kept the run, offers to continue it later, and never creates it twice", async () => {
    const { onStartRedo, onOpenChange } = show();
    onStartRedo.mockResolvedValueOnce({ error: "The autopilot is busy in another tab.", runIds: ["run-a1b2c3d4e5"] });
    fireEvent.click(startButton());
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(t("editorialRuns.dialog.createdNotStarted", { error: "The autopilot is busy in another tab." }));
    expect(alert).toHaveTextContent(t("editorialRuns.dialog.continueLater"));
    expect(screen.queryByRole("button", { name: t("editorialRuns.redo.start") })).toBeNull();
    expect(onOpenChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole("button", { name: t("editorialRuns.dialog.close") }).find((button) => button.hasAttribute("data-editorial-close"))!);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onStartRedo).toHaveBeenCalledTimes(1);
  });

  it("says that all the runs are saved but none was started, in the plural, when several were created", async () => {
    const { onStartRedo } = show({ redo: { targets: ENTRIES_1_2_3, last: LAST } });
    onStartRedo.mockResolvedValueOnce({ error: "The autopilot is busy in another tab.", runIds: ["run-a1", "run-a2", "run-a3"] });
    fireEvent.click(startButton(3));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(t("editorialRuns.redo.createdNotStarted", { count: 3, error: "The autopilot is busy in another tab." }));
    expect(alert).toHaveTextContent(t("editorialRuns.redo.continueLater"));
    expect(alert).not.toHaveTextContent(t("editorialRuns.dialog.createdNotStarted", { error: "The autopilot is busy in another tab." }));
    expect(screen.queryByRole("button", { name: t("editorialRuns.redo.startMany", { count: 3 }) })).toBeNull();
  });

  it("says how many of the runs were saved when only some were created, so that the others are not thought saved", async () => {
    const { onStartRedo } = show({ redo: { targets: ENTRIES_1_2_3, last: LAST } });
    onStartRedo.mockResolvedValueOnce({ error: "The disk is full.", runIds: ["run-a1"] });
    fireEvent.click(startButton(3));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(t("editorialRuns.redo.createdPartial", { saved: 1, total: 3, error: "The disk is full." }));
    expect(alert).toHaveTextContent(t("editorialRuns.redo.continueLaterPartial"));
  });

  it("says that the run could not be created, in the singular for one target and in the plural for several", async () => {
    const one = show();
    one.onStartRedo.mockResolvedValueOnce({ error: "The book is locked." });
    fireEvent.click(startButton());
    expect(await screen.findByRole("alert")).toHaveTextContent(t("editorialRuns.dialog.notCreated", { error: "The book is locked." }));
    expect(startButton()).toBeEnabled();
    cleanup();
    const many = show({ redo: { targets: ENTRIES_1_2_3, last: LAST } });
    many.onStartRedo.mockResolvedValueOnce({ error: "The book is locked.", runIds: [] });
    fireEvent.click(startButton(3));
    expect(await screen.findByRole("alert")).toHaveTextContent(t("editorialRuns.redo.notCreated", { count: 3, error: "The book is locked." }));
  });

  it("says that the run could not be created when the host fails, and keeps the launcher open", async () => {
    const { onStartRedo, onOpenChange } = show();
    onStartRedo.mockRejectedValueOnce(new Error("Network down."));
    fireEvent.click(startButton());
    expect(await screen.findByRole("alert")).toHaveTextContent(t("editorialRuns.dialog.notCreated", { error: "Network down." }));
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("starts only once while it is starting, and does not close then", async () => {
    let finish: (result: EditorialRedoResult) => void = () => undefined;
    const { onStartRedo, onOpenChange } = show();
    onStartRedo.mockImplementationOnce(() => new Promise<EditorialRedoResult>((resolve) => { finish = resolve; }));
    fireEvent.click(startButton());
    await waitFor(() => expect(screen.getByRole("button", { name: t("editorialRuns.dialog.starting") })).toBeDisabled());
    fireEvent.click(screen.getByRole("button", { name: t("editorialRuns.dialog.starting") }));
    fireEvent.keyDown(dialog(), { key: "Escape" });
    expect(onStartRedo).toHaveBeenCalledTimes(1);
    expect(onOpenChange).not.toHaveBeenCalled();
    await act(async () => { finish({}); });
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });
});

describe("the problems of the form of the quick loop", () => {
  it("are said next to their fields, from the engine, and keep the quick loop from starting", () => {
    const { onStartRedo } = show();
    const calls = field(t("editorialRuns.dialog.budget.maxCalls"));
    type(calls, "0");
    expect(calls).toHaveAccessibleDescription(expect.stringContaining(t("editorialRuns.problems.maxCalls", { min: 1, max: 5000 })));
    expect(startButton()).toBeDisabled();
    fireEvent.click(startButton());
    expect(onStartRedo).not.toHaveBeenCalled();
    type(calls, "100");
    expect(startButton()).toBeEnabled();
    const objective = field(t("editorialRuns.dialog.objective.label"));
    type(objective, "x".repeat(4001));
    expect(objective).toHaveAccessibleDescription(expect.stringContaining(t("editorialRuns.problems.objective", { max: 4000 })));
    expect(startButton()).toBeDisabled();
  });

  it("say what is wrong with a part of the book the targets name that the book does not have, since its field is not shown", () => {
    show({ redo: { targets: [{ kind: "entry", number: 9 }], last: LAST } });
    expect(startButton()).toBeDisabled();
    expect(document.getElementById(startButton().getAttribute("aria-describedby") ?? "")).toHaveTextContent(t("editorialRuns.problems.scope"));
  });
});

describe("the launcher without redo", () => {
  it("is as it was: the preset, the scope and the versions of the work are asked, and the start is the launcher's own", async () => {
    const onStart = vi.fn(async (_request: EditorialRunRequest) => ({}));
    render(<MemoryRouter><EditorialRunDialog open onOpenChange={vi.fn()} book={BOOK} entries={ENTRIES} chapters={CHAPTERS} team={TEAM} readers={READERS} language="en" onStart={onStart} /></MemoryRouter>);
    expect(screen.getByRole("dialog", { name: t("editorialRuns.dialog.title") })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: t("editorialRuns.dialog.preset.legend") })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: t("editorialRuns.dialog.scope.legend") })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: t("editorialRuns.redo.for.title") })).toBeNull();
    expect(screen.queryByRole("group", { name: t("editorialRuns.redo.last.title") })).toBeNull();
    expect(screen.queryByRole("button", { name: t("editorialRuns.redo.start") })).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: t("editorialRuns.preset.book-review.label") }));
    fireEvent.click(screen.getByRole("button", { name: t("editorialRuns.dialog.start") }));
    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
    expect(onStart.mock.calls[0][0]).toMatchObject({ preset: "book-review", scope: { kind: "book", ref: "book:self" } });
  });
});

describe.each(["en", "it"] as const)("keyboard and screen reader in redo mode (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("names every field and every button, with no id twice and no dangling reference, and puts the focus inside", async () => {
    show({ redo: { targets: ENTRIES_1_2_3, last: LAST } });
    await waitFor(() => expect(within(dialog()).getByRole("button", { name: t("editorialRuns.dialog.cancel") })).toBeInTheDocument());
    expect(accessibilityProblems(dialog())).toEqual([]);
    expect(dialog().contains(document.activeElement)).toBe(true);
    // The two blocks are named groups, and the targets are a list.
    expect(targetsBlock()).toHaveAccessibleName(t("editorialRuns.redo.for.title"));
    expect(within(targetsBlock()).getByRole("list")).toBeInTheDocument();
    expect(within(lastBlock()).getByText(t("editorialRuns.redo.last.preset"), { selector: "dt" })).toBeInTheDocument();
  });

  it("closes with Escape, the Cancel button and the Close button, and starts from the keyboard with the button of the redo", async () => {
    const { onStartRedo, onOpenChange } = show();
    fireEvent.keyDown(dialog(), { key: "Escape" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
    onOpenChange.mockClear();
    fireEvent.click(screen.getByRole("button", { name: t("editorialRuns.dialog.cancel") }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    const start = startButton();
    start.focus();
    expect(start).toHaveFocus();
    fireEvent.click(start);
    await waitFor(() => expect(onStartRedo).toHaveBeenCalledTimes(1));
  });

  it("keeps the targets and the last loop as plain text: no control to reach inside them, and no text under 12 px", () => {
    show();
    for (const block of [targetsBlock(), lastBlock()]) {
      expect(block.querySelectorAll("button, input, select, textarea, a")).toHaveLength(0);
      for (const element of Array.from(block.querySelectorAll<HTMLElement>("[class]"))) expect(element.className, element.outerHTML).not.toMatch(/text-\[(?:[0-9]|1[01])px\]|text-(?:2xs|3xs)/);
    }
  });
});
