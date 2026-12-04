import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { builtinReaderPersonas, builtinTeamProfiles, estimateEditorialCost, resolveEditorialConfig, type EditorialRunRequest, type OutlineChapterEntry } from "narrarium-engine";
import i18n from "@/i18n";
import "@/i18n/editorial";
import { EditorialRunDialog, type EditorialRunDialogProps } from "@/components/editorial/EditorialRunDialog";
import { formatMoney, roundMoneyRange } from "@/autopilot/runEstimateFormat";
import { editorialEstimateModels, editorialEstimateSizes } from "@/editorial/moneyEstimate";
import { classifyProblem } from "@/editorial/form";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type AppSettings, type BookEntry, type CostBudgets } from "@/types/settings";

// The launcher of an editorial run says what the run will COST before it starts (§20, A41): the money as an interval, priced with the models the AI settings
// route each voice's task to, against the run's own budget and the budgets of the book — over budget is said before the run starts —; and it takes the quality
// targets of the run (§3.1): the Director's vote and a target for each criterion of the rubric of the work's level.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", activeBranch: "main", addedAt: "2026-11-21T00:00:00.000Z" };
const entry = (number: number, title: string): OutlineChapterEntry => ({ number, path: `outline/chapters/${String(number).padStart(3, "0")}.md`, title, body: "What happens.", origin: "author", contentDigest: `d${number}`, intact: false, frontmatter: {} });
const ENTRIES = [entry(1, "The Gate"), entry(2, "The Harbour")];
const CHAPTERS = [{ number: 1, title: "The Gate", slug: "001-the-gate", scenes: [{ slug: "001-arrival", title: "Arrival" }, { slug: "002-the-bell", title: "The Bell" }] }];
const NOW = "2026-12-01T10:00:00.000Z";
const PRICED: Partial<AppSettings> = { aiIntegrations: [{ id: "cloud", name: "Cloud", provider: "openai", endpoint: "https://api.example.test/v1", apiKey: "sk-secret", chatModels: [{ id: "m1", name: "writer-1", capabilities: ["default"], supportsToolCalls: true, maxInputTokens: 128_000, maxOutputTokens: 16_000, pricing: { inputPerMTok: 2, outputPerMTok: 8 } }] }], defaultWritingIntegrationId: "cloud", costCurrency: "USD" } as Partial<AppSettings>;

function settings(patch: Partial<AppSettings> = {}) {
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, ...PRICED, books: [BOOK], ...patch } as AppSettings });
}

function show(props: Partial<EditorialRunDialogProps> = {}) {
  const onStart = vi.fn<EditorialRunDialogProps["onStart"]>(async () => ({}));
  render(
    <MemoryRouter>
      <EditorialRunDialog open onOpenChange={vi.fn()} book={BOOK} entries={ENTRIES} chapters={CHAPTERS} team={builtinTeamProfiles("en")} readers={builtinReaderPersonas("en")} language="en" onStart={onStart} {...props} />
    </MemoryRouter>,
  );
  return { onStart };
}

const presetRadio = (id: string) => screen.getByRole("radio", { name: t(`editorialRuns.preset.${id}.label`) }) as HTMLInputElement;
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (element: HTMLElement, value: string) => fireEvent.change(element, { target: { value } });
const estimateBox = () => screen.getByRole("status", { name: t("editorialRuns.dialog.estimate.title") });
const startButton = () => screen.getByRole("button", { name: t("editorialRuns.dialog.start") }) as HTMLButtonElement;

/** The review of the book as the launcher sends it by default: what the engine prices. */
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

function expectedCost(request: EditorialRunRequest) {
  const { config } = resolveEditorialConfig({ request, runId: "run-preview0", now: NOW, createdBy: "author" });
  const cost = estimateEditorialCost(config, { models: editorialEstimateModels(useSettingsStore.getState().settings), ...editorialEstimateSizes(config, { entries: ENTRIES, chapters: CHAPTERS }), currency: "USD" }).cost!;
  return { ...cost, shown: roundMoneyRange(cost) };
}

beforeEach(async () => {
  await i18n.changeLanguage("en");
  settings();
});

afterEach(async () => {
  cleanup();
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe.each(["en", "it"] as const)("the money of an editorial run before it starts (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("says what each kind of participant reads: the tokens of a call, the participants and the rounds, and the input in all", () => {
    show();
    fireEvent.click(presetRadio("book-review"));
    const box = estimateBox();
    const lines = [...box.querySelectorAll("[data-editorial-reads-role]")] as HTMLElement[];
    const provocateurs = lines.find((line) => line.dataset.editorialReadsRole === "provocateurs")!;
    expect(provocateurs.dataset.editorialReadsTier).toBe("extended");
    expect(provocateurs).toHaveTextContent(t("editorialRuns.dialog.estimate.readsRole.provocateurs"));
    expect(provocateurs).toHaveTextContent(t("editorialRuns.dialog.estimate.participants", { count: 2 }));
    expect(provocateurs).toHaveTextContent(t("editorialRuns.dialog.estimate.rounds", { count: 1 }));
    expect(provocateurs.textContent).toMatch(/\d+(?:[.,]\d)?k/);
    expect(lines.some((line) => line.dataset.editorialReadsRole === "director")).toBe(true);
    expect(box.querySelector("[data-editorial-reads]")).toHaveTextContent(t("editorialRuns.dialog.estimate.readsTitle"));
    expect(box.querySelector("[data-editorial-reads]")?.textContent).toMatch(/token/i);
  });

  it("says that a small window starts a role at a smaller prompt", () => {
    settings({ aiIntegrations: [{ ...(PRICED.aiIntegrations as never[])[0] as object, chatModels: [{ id: "m1", name: "tiny-1", capabilities: ["default"], supportsToolCalls: true, maxInputTokens: 12_000, maxOutputTokens: 2_000, pricing: { inputPerMTok: 2, outputPerMTok: 8 } }] } as never] });
    show();
    fireEvent.click(presetRadio("book-review"));
    const line = estimateBox().querySelector("[data-editorial-reads-role='provocateurs']") as HTMLElement;
    expect(line.dataset.editorialReadsTier).not.toBe("extended");
    expect(line).toHaveTextContent(t(`editorialRuns.dialog.estimate.tiers.${line.dataset.editorialReadsTier}`));
  });

  it("says the cost as an interval priced with the AI settings, and whether the run's own budget covers it — said before it starts", () => {
    show();
    fireEvent.click(presetRadio("book-review"));
    const cost = expectedCost(REVIEW);
    const locale = i18n.resolvedLanguage || language;
    expect(cost.min).toBeGreaterThan(0);
    // (The element's text is compared with its spaces normalised: a currency may come with a no-break space.)
    expect(estimateBox().querySelector("[data-editorial-cost]")).toHaveTextContent(t("editorialRuns.dialog.estimate.cost", { min: formatMoney(cost.shown.min, "USD", locale), max: formatMoney(cost.shown.max, "USD", locale) }).replace(/\s+/g, " "));
    expect(estimateBox()).toHaveTextContent(t("editorialRuns.dialog.estimate.basis"));
    expect(estimateBox().querySelector("[data-editorial-run-budget]"), "no money budget for the run: nothing to say of it").toBeNull();

    const maxCost = field(t("editorialRuns.dialog.budget.maxCost", { currency: "USD" }));
    type(maxCost, String(Math.ceil(cost.max * 2 * 100) / 100));
    expect(estimateBox().querySelector("[data-editorial-run-budget]")).toHaveAttribute("data-editorial-run-budget", "fits");
    type(maxCost, String((cost.min + cost.max) / 2));
    expect(estimateBox().querySelector("[data-editorial-run-budget]")).toHaveAttribute("data-editorial-run-budget", "may-stop");
    type(maxCost, String(cost.min / 4));
    const stops = estimateBox().querySelector("[data-editorial-run-budget]")!;
    expect(stops).toHaveAttribute("data-editorial-run-budget", "stops");
    expect(stops.textContent).toBe(t("editorialRuns.dialog.estimate.runBudget.stops", { limit: formatMoney(cost.min / 4, "USD", locale) }));
    // The budget stops the run where it must: the author is told, and may still start it.
    expect(startButton()).toBeEnabled();
  });

  it("a model without a price leaves the cost unknown and names the voices it is missing for — never a made-up zero", () => {
    settings({ aiIntegrations: [{ id: "cloud", name: "Cloud", provider: "openai", endpoint: "https://api.example.test/v1", apiKey: "sk-secret", chatModels: [{ id: "m1", name: "writer-1", capabilities: ["default"], supportsToolCalls: true }] }] } as Partial<AppSettings>);
    show();
    fireEvent.click(presetRadio("book-review"));
    const unknown = estimateBox().querySelector("[data-editorial-cost]")!;
    expect(unknown).toHaveAttribute("data-editorial-cost", "unknown");
    expect(unknown).toHaveTextContent(t("editorialRuns.dialog.estimate.task.director"));
    expect(unknown).toHaveTextContent(t("editorialRuns.dialog.estimate.task.provocateurs"));
    type(field(t("editorialRuns.dialog.budget.maxCost", { currency: "USD" })), "3");
    expect(estimateBox().querySelector("[data-editorial-run-budget]")).toHaveAttribute("data-editorial-run-budget", "unknown");
  });
});

describe("against the budgets of the book", () => {
  it("the book's budget that leaves least is said against the same estimate, and a run over it is said before it starts", async () => {
    const budgets: CostBudgets = { books: { "book-1": { USD: { month: 0.000001 } } } };
    settings({ costBudgets: budgets });
    show();
    fireEvent.click(presetRadio("book-review"));
    await waitFor(() => expect(document.querySelector("[data-budget-outlook]")).not.toBeNull());
    expect(document.querySelector("[data-budget-outlook]")).toHaveAttribute("data-budget-outlook", "stops");
    cleanup();
    settings({ costBudgets: { books: { "book-1": { USD: { month: 10_000 } } } } });
    show();
    fireEvent.click(presetRadio("book-review"));
    await waitFor(() => expect(document.querySelector("[data-budget-outlook]")).toHaveAttribute("data-budget-outlook", "fits"));
  });
});

describe("the quality targets of the run", () => {
  it("offers a target for each criterion of the rubric of the work's level, and sends only those the author set", async () => {
    const { onStart } = show();
    fireEvent.click(presetRadio("chapter-writing"));
    type(screen.getByLabelText(t("editorialRuns.dialog.scope.chapter")), "1");
    const group = screen.getByRole("group", { name: t("editorialRuns.dialog.targets.criteria") });
    for (const criterion of ["engagement", "voice", "clarity", "rhythm", "dialogue", "show_dont_tell", "emotion", "consistency", "constitution"]) {
      expect(within(group).getByLabelText(t(`editorialRuns.criterion.${criterion}`))).toBeInTheDocument();
    }
    // The targets are chosen from a list from 1 to 10 in steps of half a mark (the Director scores with halves), the first entry being «none» (the default for the score).
    const marks = ["1", "1.5", "2", "2.5", "3", "3.5", "4", "4.5", "5", "5.5", "6", "6.5", "7", "7.5", "8", "8.5", "9", "9.5", "10"];
    const score = field(t("editorialRuns.dialog.targets.score")) as unknown as HTMLSelectElement;
    const voice = within(group).getByLabelText(t("editorialRuns.criterion.voice")) as HTMLSelectElement;
    expect(score.tagName).toBe("SELECT");
    expect([...score.options].map((option) => option.value)).toEqual(["", ...marks]);
    expect([...voice.options].map((option) => option.textContent)).toEqual([t("editorialRuns.dialog.targets.none"), ...marks]);
    expect(voice).toHaveValue("");
    type(score, "9");
    type(voice, "7.5");
    type(within(group).getByLabelText(t("editorialRuns.criterion.show_dont_tell")), "6");
    expect(startButton()).toBeEnabled();
    fireEvent.click(startButton());
    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
    expect(onStart.mock.calls[0][0].targets).toEqual({ score: 9, criteria: { voice: 7.5, show_dont_tell: 6 } });

    // A design's rubric is another; a review of the whole book reads summaries with no rubric: only the vote.
    fireEvent.click(presetRadio("chapter-design"));
    expect(within(screen.getByRole("group", { name: t("editorialRuns.dialog.targets.criteria") })).getByLabelText(t("editorialRuns.criterion.stakes"))).toBeInTheDocument();
    fireEvent.click(presetRadio("book-review"));
    expect(screen.queryByRole("group", { name: t("editorialRuns.dialog.targets.criteria") })).toBeNull();
    expect(screen.getByText(t("editorialRuns.dialog.targets.noRubric"))).toBeInTheDocument();
  });

  it("shows the half marks with the decimal sign of the language but keeps the value a number the engine reads; the rounds stay whole numbers", async () => {
    await act(async () => { await i18n.changeLanguage("it"); });
    const { onStart } = show();
    fireEvent.click(presetRadio("chapter-writing"));
    type(screen.getByLabelText(t("editorialRuns.dialog.scope.chapter")), "1");
    const score = field(t("editorialRuns.dialog.targets.score")) as unknown as HTMLSelectElement;
    expect([...score.options].map((option) => option.textContent).slice(0, 4)).toEqual([t("editorialRuns.dialog.targets.scorePlaceholder", { score: 8 }), "1", "1,5", "2"]);
    expect([...score.options].map((option) => option.value).slice(0, 4)).toEqual(["", "1", "1.5", "2"]);
    type(score, "7.5");
    expect(score).toHaveValue("7.5");
    expect([...(field(t("editorialRuns.dialog.rounds.count")) as unknown as HTMLSelectElement).options].map((option) => option.value)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]);
    expect(startButton()).toBeEnabled();
    fireEvent.click(startButton());
    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
    expect(onStart.mock.calls[0][0].targets).toEqual({ score: 7.5 });
  });

  it("says in words why the engine refused a run whose Brainstormer profile cannot be read", async () => {
    const detail = "brainstormer.md: the frontmatter is not valid YAML (bad indentation)";
    const problem = classifyProblem(`the Brainstormer profile cannot be read as it is written: ${detail}`);
    expect(problem).toEqual({ field: "general", key: "brainstormerUnreadable", values: { detail } });
    const refuse = vi.fn<EditorialRunDialogProps["onStart"]>(async () => ({ problems: [`the Brainstormer profile cannot be read as it is written: ${detail}`] }));
    show({ onStart: refuse });
    fireEvent.click(presetRadio("book-review"));
    fireEvent.click(startButton());
    const refused = await waitFor(() => {
      const outcome = document.querySelector("[data-editorial-outcome=refused]");
      expect(outcome).not.toBeNull();
      return outcome!;
    });
    expect(refused).toHaveTextContent(t("editorialRuns.problems.brainstormerUnreadable", { detail }));
    expect(refuse).toHaveBeenCalledTimes(1);
  });
});
