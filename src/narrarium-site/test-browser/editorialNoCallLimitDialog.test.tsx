import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { builtinReaderPersonas, builtinTeamProfiles, estimateEditorialCalls, estimateEditorialCost, resolveEditorialConfig, type EditorialRunRequest, type EditorialRunState, type OutlineChapterEntry, newEditorialRunState } from "narrarium-engine";
import i18n from "@/i18n";
import "@/i18n/editorial";
import { EditorialRunDialog, type EditorialRedoDialogProps, type EditorialRedoResult, type EditorialRunDialogProps } from "@/components/editorial/EditorialRunDialog";
import { EditorialRunView } from "@/components/editorial/EditorialRunView";
import { formatWhole } from "@/autopilot/format";
import { editorialEstimateModels, editorialEstimateSizes } from "@/editorial/moneyEstimate";
import { offeredReaders } from "@/editorial/form";
import type { LastLoop } from "@/editorial/redoLoop";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type AppSettings, type BookEntry } from "@/types/settings";
import { accessibilityProblems } from "./helpers/a11y";

// «No limit» for the calls of a run, in the launcher and in the detail of a run: the field accepts being empty (placeholder «No limit», the hint says so), what is out of range is
// still refused next to it, the estimate never warns of a limit that is not there, the run's own budget of money is compared only when there is one, and a run with no limits says,
// calmly, what stops it. The same in the quick loop, in the loops for several chapters and in the detail of a run.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", activeBranch: "main", addedAt: "2026-11-21T00:00:00.000Z" };
const entry = (number: number, title: string): OutlineChapterEntry => ({ number, path: `outline/chapters/${String(number).padStart(3, "0")}.md`, title, body: "What happens.", origin: "author", contentDigest: `d${number}`, intact: false, frontmatter: {} });
const ENTRIES = [entry(1, "The Gate"), entry(2, "The Harbour"), entry(3, "The Vault")];
const CHAPTERS = [{ number: 1, title: "The Gate", slug: "001-the-gate", scenes: [{ slug: "001-arrival", title: "Arrival" }] }];
const TEAM = builtinTeamProfiles("en");
const READERS = builtinReaderPersonas("en");
const NOW = "2026-12-01T10:00:00.000Z";
const PRICED: Partial<AppSettings> = { aiIntegrations: [{ id: "cloud", name: "Cloud", provider: "openai", endpoint: "https://api.example.test/v1", apiKey: "sk-secret", chatModels: [{ id: "m1", name: "writer-1", capabilities: ["default"], supportsToolCalls: true, maxInputTokens: 128_000, maxOutputTokens: 16_000, pricing: { inputPerMTok: 2, outputPerMTok: 8 } }] }], defaultWritingIntegrationId: "cloud", costCurrency: "USD" } as Partial<AppSettings>;

function settings(patch: Partial<AppSettings> = {}) {
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, ...PRICED, books: [BOOK], ...patch } as AppSettings });
}

function show(props: Partial<EditorialRunDialogProps> = {}) {
  const onStart = vi.fn<EditorialRunDialogProps["onStart"]>(async () => ({}));
  const onStartMany = vi.fn<(requests: EditorialRunRequest[]) => Promise<EditorialRedoResult>>(async () => ({}));
  render(
    <MemoryRouter>
      <EditorialRunDialog open onOpenChange={vi.fn()} book={BOOK} entries={ENTRIES} chapters={CHAPTERS} team={TEAM} readers={READERS} language="en" onStart={onStart} onStartMany={onStartMany} {...props} />
    </MemoryRouter>,
  );
  return { onStart, onStartMany, dialog: screen.getByRole("dialog", { name: t("editorialRuns.dialog.title") }) };
}

const presetRadio = (id: string) => screen.getByRole("radio", { name: t(`editorialRuns.preset.${id}.label`) }) as HTMLInputElement;
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (element: HTMLElement, value: string) => fireEvent.change(element, { target: { value } });
const callsField = () => field(t("editorialRuns.dialog.budget.maxCalls"));
const costField = () => field(t("editorialRuns.dialog.budget.maxCost", { currency: "USD" }));
const estimateBox = () => screen.getByRole("status", { name: t("editorialRuns.dialog.estimate.title") });
const startButton = (name = t("editorialRuns.dialog.start")) => screen.getByRole("button", { name }) as HTMLButtonElement;
const noLimitsNote = () => document.querySelector<HTMLElement>("[data-editorial-no-limits]");
const runBudget = () => estimateBox().querySelector("[data-editorial-run-budget]");
const overLimit = () => estimateBox().querySelector("[data-editorial-over-limit]");

/** The review of the book as the launcher sends it by default, and the same with every simulated reader over ten rounds: more calls than the default limit lets a run make. */
const REVIEW: EditorialRunRequest = {
  preset: "book-review",
  mode: "evaluate",
  scope: { kind: "book", ref: "book:self", label: "The book" },
  rounds: { count: 1, mode: "exact", forceFinalDecision: false },
  participants: { provocateurs: ["devils-advocate", "cliche-hunter"], guardians: ["authors-advocate", "weaver"], readers: [], readerIdeaReview: false, researcher: false },
  apply: "never",
  limits: { maxCalls: 200 },
  research: { enabled: false },
};
const reviewEstimate = () => estimateEditorialCalls(resolveEditorialConfig({ request: REVIEW, runId: "run-preview0", now: NOW, createdBy: "author" }).config);
const costOf = () => {
  const { config } = resolveEditorialConfig({ request: REVIEW, runId: "run-preview0", now: NOW, createdBy: "author" });
  return estimateEditorialCost(config, { models: editorialEstimateModels(useSettingsStore.getState().settings), ...editorialEstimateSizes(config, { entries: ENTRIES, chapters: CHAPTERS }), currency: "USD" }).cost!;
};

beforeEach(async () => {
  await i18n.changeLanguage("en");
  settings();
});

afterEach(async () => {
  cleanup();
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe("the words", () => {
  it.each([
    ["en", "No limit", "leave it empty for no limit", "or empty for no limit", "With no limits the run stops only when it finishes its rounds or the Director approves; the estimate above is what to go by.", "No call limit"],
    ["it", "Nessun limite", "lascia vuoto per nessun limite", "o vuoto per nessun limite", "Senza limiti il giro si ferma solo quando finisce i suoi turni o il Direttore approva; la stima qui sopra è il riferimento.", "Nessun limite di chiamate"],
  ] as const)("say it in %s: the placeholder, the hint, the problem, the note and the detail of a run", async (language, placeholder, hint, problem, note, view) => {
    await act(async () => { await i18n.changeLanguage(language); });
    expect(t("editorialRuns.dialog.budget.maxCallsPlaceholder")).toBe(placeholder);
    expect(t("editorialRuns.dialog.budget.maxCallsHint", { max: "5000" })).toContain(hint);
    expect(t("editorialRuns.dialog.budget.maxCallsHint", { max: "5000" })).toContain("5000");
    expect(t("editorialRuns.problems.maxCalls", { min: 1, max: 5000 })).toContain(problem);
    expect(t("editorialRuns.dialog.budget.noLimits")).toBe(note);
    expect(t("editorialRuns.view.noCallLimit")).toBe(view);
  });
});

describe.each(["en", "it"] as const)("the calls field of the launcher (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("starts at 200 and may be emptied for no limit: it says «No limit» in the field, and the hint says how", () => {
    show();
    fireEvent.click(presetRadio("book-review"));
    const calls = callsField();
    expect(calls).toHaveValue("200");
    expect(calls).toHaveAttribute("placeholder", t("editorialRuns.dialog.budget.maxCallsPlaceholder"));
    expect(calls).toHaveAccessibleDescription(t("editorialRuns.dialog.budget.maxCallsHint", { max: formatWhole(5000) }));
    // The cost field already worked like that, and still does.
    expect(costField()).toHaveValue("");
    expect(costField()).toHaveAttribute("placeholder", t("editorialRuns.dialog.budget.maxCostPlaceholder"));
    type(calls, "");
    expect(calls).toHaveValue("");
    expect(calls).not.toHaveAttribute("aria-invalid");
    expect(startButton()).toBeEnabled();
  });

  it("sends no limit as null, a number as the number, and both limits as the author set them", async () => {
    const { onStart } = show();
    fireEvent.click(presetRadio("book-review"));
    type(callsField(), "");
    fireEvent.click(startButton());
    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
    expect(onStart.mock.calls[0][0].limits).toEqual({ maxCalls: null });
    cleanup();
    const second = show();
    fireEvent.click(presetRadio("book-review"));
    type(callsField(), "321");
    fireEvent.click(startButton());
    await waitFor(() => expect(second.onStart).toHaveBeenCalledTimes(1));
    expect(second.onStart.mock.calls[0][0].limits).toEqual({ maxCalls: 321 });
    cleanup();
    const third = show();
    fireEvent.click(presetRadio("book-review"));
    type(callsField(), "");
    type(costField(), "2.5");
    fireEvent.click(startButton());
    await waitFor(() => expect(third.onStart).toHaveBeenCalledTimes(1));
    expect(third.onStart.mock.calls[0][0].limits).toEqual({ maxCalls: null, maxCost: 2.5 });
  });

  it.each(["0", "5001", "1.5", "abc"])("refuses «%s» next to the field, in words that say a number or nothing, and the run does not start", (typed) => {
    const { onStart } = show();
    fireEvent.click(presetRadio("book-review"));
    const calls = callsField();
    type(calls, typed);
    expect(calls).toHaveAttribute("aria-invalid", "true");
    expect(calls).toHaveAccessibleDescription(expect.stringContaining(t("editorialRuns.problems.maxCalls", { min: 1, max: 5000 })));
    expect(startButton()).toBeDisabled();
    fireEvent.click(startButton());
    expect(onStart).not.toHaveBeenCalled();
    type(calls, "");
    expect(calls).not.toHaveAttribute("aria-invalid");
    expect(startButton()).toBeEnabled();
  });

  it("the estimate never warns that the run is over a calls limit that is not there, and still says how many calls it makes", () => {
    show();
    fireEvent.click(presetRadio("book-review"));
    const estimate = reviewEstimate();
    expect(estimateBox()).toHaveTextContent(t("editorialRuns.dialog.estimate.range", { min: estimate.min, max: estimate.max }));
    type(callsField(), String(estimate.max - 1));
    expect(overLimit()).not.toBeNull();
    type(callsField(), "");
    expect(overLimit()).toBeNull();
    expect(estimateBox()).toHaveTextContent(t("editorialRuns.dialog.estimate.range", { min: estimate.min, max: estimate.max }));
    // Many more calls than the default limit: with no limit there is still nothing to warn of; with the default one there is.
    fireEvent.click(screen.getByRole("radio", { name: t("editorialRuns.dialog.rounds.exact") }));
    type(field(t("editorialRuns.dialog.rounds.count")), "10");
    const panel = screen.getByRole("group", { name: t("editorialRuns.dialog.participants.readers") });
    for (const reader of offeredReaders(READERS)) fireEvent.click(within(panel).getByRole("checkbox", { name: reader.name }));
    expect(overLimit()).toBeNull();
    type(callsField(), "200");
    expect(overLimit()).not.toBeNull();
    type(callsField(), "");
    expect(overLimit()).toBeNull();
    expect(startButton()).toBeEnabled();
  });

  it("compares the estimate with the run's budget of money only when there is one, whether the calls are limited or not", () => {
    show();
    fireEvent.click(presetRadio("book-review"));
    const cost = costOf();
    // No limit on either: nothing to compare against, so no claim about where the run stops.
    type(callsField(), "");
    expect(runBudget()).toBeNull();
    expect(overLimit()).toBeNull();
    expect(estimateBox().querySelector("[data-editorial-cost]")).not.toBeNull();
    // A calls limit alone says nothing of the money.
    type(callsField(), "40");
    expect(runBudget()).toBeNull();
    // A money limit with no calls limit is compared as always.
    type(callsField(), "");
    type(costField(), String(Math.ceil(cost.max * 2 * 100) / 100));
    expect(runBudget()).toHaveAttribute("data-editorial-run-budget", "fits");
    type(costField(), String(cost.min / 4));
    expect(runBudget()).toHaveAttribute("data-editorial-run-budget", "stops");
    expect(overLimit()).toBeNull();
    type(costField(), "");
    expect(runBudget()).toBeNull();
  });

  it("says, calmly, what stops a run with no limits at all, and only then", () => {
    show();
    fireEvent.click(presetRadio("book-review"));
    expect(noLimitsNote()).toBeNull();
    type(callsField(), "");
    const note = noLimitsNote()!;
    expect(note).toHaveTextContent(t("editorialRuns.dialog.budget.noLimits"));
    expect(note).not.toHaveAttribute("role", "alert");
    // It sits under the estimate it points to, and both fields are described by it.
    expect(estimateBox().compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(callsField()).toHaveAccessibleDescription(expect.stringContaining(t("editorialRuns.dialog.budget.noLimits")));
    expect(costField()).toHaveAccessibleDescription(expect.stringContaining(t("editorialRuns.dialog.budget.noLimits")));
    type(costField(), "3");
    expect(noLimitsNote()).toBeNull();
    expect(callsField()).not.toHaveAccessibleDescription(expect.stringContaining(t("editorialRuns.dialog.budget.noLimits")));
    type(costField(), "");
    type(callsField(), "200");
    expect(noLimitsNote()).toBeNull();
    type(callsField(), "");
    expect(noLimitsNote()).not.toBeNull();
    // Not while a number is wrong: the field says what is wrong instead of claiming there is no limit.
    type(callsField(), "abc");
    expect(noLimitsNote()).toBeNull();
  });

  it("is accessible with and without limits: every field is named, every description is there, no id is used twice", () => {
    const { dialog } = show();
    fireEvent.click(presetRadio("book-review"));
    expect(accessibilityProblems(dialog)).toEqual([]);
    type(callsField(), "");
    expect(noLimitsNote()).not.toBeNull();
    expect(accessibilityProblems(dialog)).toEqual([]);
    type(callsField(), "0");
    expect(accessibilityProblems(dialog)).toEqual([]);
  });
});

describe.each(["en", "it"] as const)("several chapters with no limits (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
    settings({ costBudgets: undefined });
  });

  const all = () => fireEvent.click(screen.getByRole("radio", { name: t("editorialRuns.dialog.chapters.mode.all.label") }));

  it("sends one run for each chapter, each with no calls limit, and says what stops them", async () => {
    const { onStartMany } = show();
    all();
    type(callsField(), "");
    expect(noLimitsNote()).not.toBeNull();
    expect(overLimit()).toBeNull();
    expect(runBudget()).toBeNull();
    fireEvent.click(startButton(t("editorialRuns.dialog.startMany", { count: 3 })));
    await waitFor(() => expect(onStartMany).toHaveBeenCalledTimes(1));
    const requests = onStartMany.mock.calls[0][0];
    expect(requests).toHaveLength(3);
    for (const request of requests) expect(request.limits).toEqual({ maxCalls: null });
  });

  it("leaves the budgets of the book as they are: they are compared with what all the runs cost, whatever the limits of each run", async () => {
    settings({ costBudgets: { books: { "book-1": { USD: { month: 0.000001 } } } } });
    show();
    all();
    type(callsField(), "");
    await waitFor(() => expect(document.querySelector("[data-budget-outlook]")).toHaveAttribute("data-budget-outlook", "stops"));
    expect(runBudget()).toBeNull();
    cleanup();
    settings({ costBudgets: { books: { "book-1": { USD: { month: 10_000 } } } } });
    show();
    all();
    type(callsField(), "");
    await waitFor(() => expect(document.querySelector("[data-budget-outlook]")).toHaveAttribute("data-budget-outlook", "fits"));
    expect(overLimit()).toBeNull();
    expect(runBudget()).toBeNull();
  });
});

// ─── The quick loop ──────────────────────────────────────────────────────────

function lastLoopWith(limits: EditorialRunRequest["limits"]): LastLoop {
  const { config, problems } = resolveEditorialConfig({
    request: { preset: "chapter-design", scope: { kind: "chapter", ref: "chapter:2", chapter: 2, label: "Chapter 2: The Harbour" }, rounds: { count: 3, mode: "up-to" }, participants: { provocateurs: ["subversive"], guardians: [], readers: ["standard-general"] }, limits },
    runId: "run-aaaaaaaa",
    now: "2026-11-28T09:30:00.000Z",
    createdBy: "author",
  });
  expect(problems).toEqual([]);
  return { runId: "run-aaaaaaaa", config, createdAt: config.createdAt };
}

describe.each(["en", "it"] as const)("the quick loop with no calls limit (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  const redoDialog = (last: LastLoop | null) => {
    const onStartRedo = vi.fn<(requests: EditorialRunRequest[]) => Promise<EditorialRedoResult>>(async () => ({}));
    const props: EditorialRedoDialogProps = { open: true, onOpenChange: vi.fn(), book: BOOK, entries: ENTRIES, chapters: CHAPTERS, team: TEAM, readers: READERS, language: "en", redo: { targets: [{ kind: "entry", number: 2 }], last }, onStartRedo };
    render(<MemoryRouter><EditorialRunDialog {...props} /></MemoryRouter>);
    return { onStartRedo };
  };
  const lastBlock = () => screen.getByRole("group", { name: t("editorialRuns.redo.last.title") });
  const fact = (label: string) => within(lastBlock()).getByText(label, { selector: "dt" }).parentElement!.querySelector("dd")!;

  it("opens with an empty calls field, says that the last loop had no limit, and starts with no limit unless the author sets one", async () => {
    const { onStartRedo } = redoDialog(lastLoopWith({ maxCalls: null }));
    expect(callsField()).toHaveValue("");
    expect(fact(t("editorialRuns.dialog.budget.maxCalls"))).toHaveTextContent(t("editorialRuns.redo.last.noLimit"));
    expect(noLimitsNote()).not.toBeNull();
    fireEvent.click(startButton(t("editorialRuns.redo.start")));
    await waitFor(() => expect(onStartRedo).toHaveBeenCalledTimes(1));
    expect(onStartRedo.mock.calls[0][0].map((request) => request.limits)).toEqual([{ maxCalls: null }]);
  });

  it("says the number of calls the last loop had, and starts with it", async () => {
    const { onStartRedo } = redoDialog(lastLoopWith({ maxCalls: 150, maxCost: 2.5 }));
    expect(callsField()).toHaveValue("150");
    expect(fact(t("editorialRuns.dialog.budget.maxCalls"))).toHaveTextContent(formatWhole(150));
    expect(noLimitsNote()).toBeNull();
    fireEvent.click(startButton(t("editorialRuns.redo.start")));
    await waitFor(() => expect(onStartRedo).toHaveBeenCalledTimes(1));
    expect(onStartRedo.mock.calls[0][0].map((request) => request.limits)).toEqual([{ maxCalls: 150, maxCost: 2.5 }]);
  });

  it("is accessible with the fact and the note", () => {
    redoDialog(lastLoopWith({ maxCalls: null }));
    expect(accessibilityProblems(screen.getByRole("dialog", { name: t("editorialRuns.redo.title") }))).toEqual([]);
  });
});

// ─── The detail of a run ─────────────────────────────────────────────────────

function runWith(limits: EditorialRunRequest["limits"], override?: Record<string, unknown>): EditorialRunState {
  const { config, problems } = resolveEditorialConfig({ request: { preset: "book-review", mode: "evaluate", scope: { kind: "book", ref: "book:self", label: "The book" }, rounds: { count: 1, mode: "exact" }, limits }, runId: "run-nolimit0001", now: NOW, createdBy: "author" });
  expect(problems).toEqual([]);
  const state = newEditorialRunState(config, NOW);
  return override ? { ...state, config: { ...state.config, limits: override as never } } : state;
}

function viewOf(state: EditorialRunState) {
  render(<MemoryRouter><EditorialRunView book={BOOK} branch="main" state={state} /></MemoryRouter>);
  const region = screen.getByRole("region", { name: t("editorialRuns.view.label") });
  return within(region).getByText(t("editorialRuns.view.budget"), { selector: "dt" }).nextElementSibling as HTMLElement;
}

describe.each(["en", "it"] as const)("the detail of a run (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("says «no call limit» for a run that has none, with the money limit beside it when there is one", () => {
    expect(viewOf(runWith({ maxCalls: null }))).toHaveTextContent(t("editorialRuns.view.noCallLimit"));
    cleanup();
    const budget = viewOf(runWith({ maxCalls: null, maxCost: 3 }));
    expect(budget).toHaveTextContent(t("editorialRuns.view.noCallLimit"));
    expect(budget).toHaveTextContent(/3/);
    expect(budget).not.toHaveTextContent(/undefined|NaN|null/);
  });

  it("says the number for a run that has a limit, and «no call limit» for a run saved without one (read softly)", () => {
    expect(viewOf(runWith({ maxCalls: 150 }))).toHaveTextContent(t("editorialRuns.view.maxCalls", { count: 150 }));
    expect(screen.queryByText(t("editorialRuns.view.noCallLimit"))).toBeNull();
    cleanup();
    expect(viewOf(runWith(undefined))).toHaveTextContent(t("editorialRuns.view.maxCalls", { count: 200 }));
    cleanup();
    const saved = viewOf(runWith(undefined, { maxRetries: 1, concurrency: 3 }));
    expect(saved).toHaveTextContent(t("editorialRuns.view.noCallLimit"));
    expect(saved).not.toHaveTextContent(t("editorialRuns.view.maxCalls", { count: 0 }));
  });
});
