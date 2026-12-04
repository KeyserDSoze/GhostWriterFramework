import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { builtinAuditors, builtinReaderPersonas, builtinTeamProfiles, estimateEditorialCalls, estimateEditorialCost, mergeAuditors, resolveEditorialConfig, type EditorialRunRequest, type OutlineChapterEntry } from "narrarium-engine";
import i18n from "@/i18n";
import "@/i18n/editorial";
import { EditorialRunDialog, type EditorialRedoResult, type EditorialRunDialogProps } from "@/components/editorial/EditorialRunDialog";
import { formatMoney, roundMoneyRange } from "@/autopilot/runEstimateFormat";
import { chapterBatchRequests } from "@/editorial/chapterBatch";
import { editorialEstimateModels, editorialEstimateSizes } from "@/editorial/moneyEstimate";
import { initialRunForm, type EditorialFormContext, type ScopeLabeler } from "@/editorial/form";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type AppSettings, type BookEntry } from "@/types/settings";
import { accessibilityProblems } from "./helpers/a11y";

// «One loop for each chapter»: a preset that works on a chapter can go over «this chapter», «some chapters» or «all the chapters», one run for each, all with the settings of the form.
// The launcher says what it will cost before it starts (one run, and all of them), says how many chapters on its button, and refuses nothing it did not refuse before; the loop of the
// whole Synopsis says it makes the structure of the book and leads to the design of every chapter.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", activeBranch: "main", addedAt: "2026-11-21T00:00:00.000Z" };
const entry = (number: number, title: string): OutlineChapterEntry => ({ number, path: `outline/chapters/${String(number).padStart(3, "0")}.md`, title, body: "What happens.", origin: "author", contentDigest: `d${number}`, intact: false, frontmatter: {} });
const ENTRIES = [entry(1, "The Gate"), entry(2, "The Harbour"), entry(3, "The Vault"), entry(4, "The Tower"), entry(5, "The Sea")];
// Chapters 1 and 2 are written; chapter 7 is written and the Synopsis has no entry for it.
const CHAPTERS = [
  { number: 1, title: "The Gate", slug: "001-the-gate", scenes: [{ slug: "001-arrival", title: "Arrival" }] },
  { number: 2, title: "The Harbour", slug: "002-the-harbour", scenes: [] },
  { number: 7, title: "The Lost Chapter", slug: "007-the-lost-chapter", scenes: [] },
];
const TEAM = builtinTeamProfiles("en");
const READERS = builtinReaderPersonas("en");
const AUDITORS = mergeAuditors({ builtins: builtinAuditors("en"), book: [] });
const CONTEXT: EditorialFormContext = { entries: ENTRIES, chapters: CHAPTERS, team: TEAM, readers: READERS, language: "en", auditors: AUDITORS };
const LABELS: ScopeLabeler = { saga: () => "The saga", book: () => "The book", chapter: (number, title) => `Chapter ${number}: ${title}`, scene: (number, title) => `Scene ${number}: ${title}` };
const NOW = "2026-12-01T10:00:00.000Z";
const PRICED: Partial<AppSettings> = { aiIntegrations: [{ id: "cloud", name: "Cloud", provider: "openai", endpoint: "https://api.example.test/v1", apiKey: "sk-secret", chatModels: [{ id: "m1", name: "writer-1", capabilities: ["default"], supportsToolCalls: true, maxInputTokens: 128_000, maxOutputTokens: 16_000, pricing: { inputPerMTok: 2, outputPerMTok: 8 } }] }], defaultWritingIntegrationId: "cloud", costCurrency: "USD" } as Partial<AppSettings>;

function settings(patch: Partial<AppSettings> = {}) {
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [BOOK], ...patch } as AppSettings });
}

type StartMany = (requests: EditorialRunRequest[]) => Promise<EditorialRedoResult>;
function show(props: Partial<EditorialRunDialogProps> = {}, extra: { open?: boolean } = {}) {
  const onStart = vi.fn<EditorialRunDialogProps["onStart"]>(async () => ({}));
  const onStartMany = vi.fn<StartMany>(async () => ({}));
  const onOpenChange = vi.fn();
  const properties = (open: boolean): EditorialRunDialogProps => ({ open, onOpenChange, book: BOOK, entries: ENTRIES, chapters: CHAPTERS, team: TEAM, readers: READERS, auditors: AUDITORS, language: "en", onStart, onStartMany, ...props });
  const view = render(<MemoryRouter><EditorialRunDialog {...properties(extra.open ?? true)} /></MemoryRouter>);
  return { onStart, onStartMany, onOpenChange, properties, view };
}

const dialog = () => screen.getByRole("dialog", { name: t("editorialRuns.dialog.title") });
const presetRadio = (id: string) => screen.getByRole("radio", { name: t(`editorialRuns.preset.${id}.label`) }) as HTMLInputElement;
const modeRadio = (mode: "one" | "some" | "all") => screen.getByRole("radio", { name: t(`editorialRuns.dialog.chapters.mode.${mode}.label`) }) as HTMLInputElement;
const modeGroup = () => screen.queryByRole("group", { name: t("editorialRuns.dialog.chapters.legend") });
const chapterList = () => screen.getByRole("group", { name: t("editorialRuns.dialog.chapters.list.legend" ) });
const chapterLabel = (number: number, title: string) => t("editorialRuns.scopeLabel.chapter", { number, title });
const chapterBox = (number: number, title: string) => within(chapterList()).getByRole("checkbox", { name: chapterLabel(number, title) }) as HTMLInputElement;
const TITLES: Record<number, string> = { 1: "The Gate", 2: "The Harbour", 3: "The Vault", 4: "The Tower", 5: "The Sea", 7: "The Lost Chapter" };
const tick = (...numbers: number[]) => { for (const number of numbers) fireEvent.click(chapterBox(number, TITLES[number])); };
const startButton = (count = 1) => screen.getByRole("button", { name: count > 1 ? t("editorialRuns.dialog.startMany", { count }) : t("editorialRuns.dialog.start") }) as HTMLButtonElement;
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (element: HTMLElement, value: string) => fireEvent.change(element, { target: { value } });
const estimateBox = () => screen.getByRole("status", { name: t("editorialRuns.dialog.estimate.title") });
const flat = (text: string) => text.replace(/\s+/g, " ");
const countStatus = () => within(chapterList()).getByRole("status");
const settingsOf = ({ scope: _scope, ...rest }: EditorialRunRequest) => rest;

beforeEach(async () => {
  await i18n.changeLanguage("en");
  settings(PRICED);
});

afterEach(async () => {
  cleanup();
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe.each(["en", "it"] as const)("the choice of the chapters (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("is offered for the presets that work on a chapter, next to the chapter selector, with «this chapter» as it was and each choice said in a line", () => {
    show();
    expect(dialog()).toBeInTheDocument();
    expect(modeGroup()).toBeInTheDocument();
    expect(within(modeGroup()!).getAllByRole("radio")).toHaveLength(3);
    expect(modeRadio("one")).toBeChecked();
    expect(modeRadio("one")).toHaveAccessibleDescription(t("editorialRuns.dialog.chapters.mode.one.hint"));
    expect(modeRadio("some")).toHaveAccessibleDescription(t("editorialRuns.dialog.chapters.mode.some.hint"));
    expect(modeRadio("all")).toHaveAccessibleDescription(t("editorialRuns.dialog.chapters.mode.all.hintEntries"));
    expect(screen.getByLabelText(t("editorialRuns.dialog.scope.chapter"))).toBeInTheDocument();
    // For prose the chapters are those of the book, planned or written.
    fireEvent.click(presetRadio("chapter-writing"));
    expect(modeRadio("all")).toHaveAccessibleDescription(t("editorialRuns.dialog.chapters.mode.all.hintChapters"));
  });

  it.each(["chapter-design", "scene-design", "chapter-writing", "chapter-scripting"])("%s goes over several chapters", (id) => {
    show();
    fireEvent.click(presetRadio(id));
    expect(modeGroup()).toBeInTheDocument();
  });

  it.each(["synopsis", "book-overview", "book-review", "brainstorm", "scene-writing", "scene-scripting", "finding-resolution", "version-comparison"])("%s does not: it works on the book, on a scene, or on something else", (id) => {
    show();
    fireEvent.click(presetRadio(id));
    expect(modeGroup()).toBeNull();
    expect(screen.queryByRole("button", { name: t("editorialRuns.dialog.chapters.list.selectAll") })).toBeNull();
  });

  it("is not offered when the host cannot start several runs, nor when the book has fewer than two chapters to go over, nor in the quick loop", () => {
    show({ onStartMany: undefined });
    expect(modeGroup()).toBeNull();
    expect(screen.getByLabelText(t("editorialRuns.dialog.scope.chapter"))).toBeInTheDocument();
    cleanup();
    show({ entries: [entry(1, "The Gate")], chapters: [] });
    expect(modeGroup()).toBeNull();
    cleanup();
    // A book with no Synopsis has no entry whose design could be made: the design of a chapter is offered for one chapter only.
    show({ entries: [], chapters: CHAPTERS });
    expect(modeGroup()).toBeNull();
  });

  it("«all the chapters» says which they are, and the single selector gives way to it", () => {
    show();
    fireEvent.click(modeRadio("all"));
    expect(modeRadio("all")).toBeChecked();
    expect(screen.queryByLabelText(t("editorialRuns.dialog.scope.chapter"))).toBeNull();
    expect(dialog().querySelector("[data-editorial-chapters-all]")).toHaveTextContent(t("editorialRuns.dialog.chapters.all.summary", { count: 5, list: "1–5" }));
    expect(startButton(5)).toBeEnabled();
    // Back to one chapter: the selector is there again, and the start is the single one (which waits for a chapter, as it always did).
    fireEvent.click(modeRadio("one"));
    expect(screen.getByLabelText(t("editorialRuns.dialog.scope.chapter"))).toBeInTheDocument();
    expect(startButton()).toBeDisabled();
    type(screen.getByLabelText(t("editorialRuns.dialog.scope.chapter")), "2");
    expect(startButton()).toBeEnabled();
  });

  it("never invents an entry: a design goes over the entries of the Synopsis, and says which written chapter it leaves out and why", () => {
    show();
    fireEvent.click(modeRadio("all"));
    const note = t("editorialRuns.dialog.chapters.leftOut", { count: 1, list: "7" });
    expect(dialog().querySelector("[data-editorial-chapters-all]")).toHaveTextContent(note);
    fireEvent.click(modeRadio("some"));
    expect(dialog().querySelector("[data-editorial-chapter-list] [data-editorial-chapters-left-out]")).toHaveTextContent(note);
    expect(within(chapterList()).queryByRole("checkbox", { name: chapterLabel(7, "The Lost Chapter") })).toBeNull();
    // Prose and Scripts are of every chapter of the book: nothing is left out.
    fireEvent.click(presetRadio("chapter-writing"));
    expect(within(chapterList()).getAllByRole("checkbox")).toHaveLength(6);
    expect(within(chapterList()).getByRole("checkbox", { name: chapterLabel(7, "The Lost Chapter") })).toBeInTheDocument();
    expect(dialog().querySelector("[data-editorial-chapters-left-out]")).toBeNull();
  });
});

describe.each(["en", "it"] as const)("«some chapters» (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
    settings({});
  });

  it("lists the chapters of the Synopsis as checkboxes, each with its title and whether it is written, none chosen and the start refused until one is", () => {
    show();
    fireEvent.click(modeRadio("some"));
    const boxes = within(chapterList()).getAllByRole("checkbox");
    expect(boxes.map((box) => box.getAttribute("aria-labelledby")).length).toBe(5);
    expect(boxes.map((box) => (box as HTMLInputElement).checked)).toEqual([false, false, false, false, false]);
    expect(chapterBox(1, "The Gate")).toHaveAccessibleDescription(t("editorialRuns.dialog.chapters.list.written"));
    expect(chapterBox(3, "The Vault")).toHaveAccessibleDescription(t("editorialRuns.dialog.chapters.list.planned"));
    expect(countStatus()).toHaveTextContent(t("editorialRuns.dialog.chapters.list.none"));
    expect(startButton()).toBeDisabled();
    expect(document.getElementById(startButton().getAttribute("aria-describedby") ?? "")).toBeInTheDocument();
    expect(dialog()).toHaveTextContent(t("editorialRuns.dialog.chapters.noneChosen"));
    expect(estimateBox()).toHaveTextContent(t("editorialRuns.dialog.estimate.pending"));
  });

  it("ticks and unticks, says how many are chosen out of how many and which, and counts them on the button", () => {
    show();
    fireEvent.click(modeRadio("some"));
    tick(2, 4);
    expect(chapterBox(2, "The Harbour")).toBeChecked();
    expect(countStatus()).toHaveTextContent(t("editorialRuns.dialog.chapters.list.chosen", { count: 2, total: 5, list: "2, 4" }));
    expect(startButton(2)).toBeEnabled();
    tick(3);
    expect(countStatus()).toHaveTextContent(t("editorialRuns.dialog.chapters.list.chosen", { count: 3, total: 5, list: "2–4" }));
    expect(startButton(3)).toBeEnabled();
    tick(2, 3, 4);
    expect(countStatus()).toHaveTextContent(t("editorialRuns.dialog.chapters.list.none"));
    expect(startButton()).toBeDisabled();
  });

  it("«select all» ticks every chapter and «clear» none", () => {
    show();
    fireEvent.click(modeRadio("some"));
    fireEvent.click(screen.getByRole("button", { name: t("editorialRuns.dialog.chapters.list.selectAll") }));
    expect(within(chapterList()).getAllByRole("checkbox").every((box) => (box as HTMLInputElement).checked)).toBe(true);
    expect(countStatus()).toHaveTextContent(t("editorialRuns.dialog.chapters.list.chosen", { count: 5, total: 5, list: "1–5" }));
    expect(startButton(5)).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: t("editorialRuns.dialog.chapters.list.clear") }));
    expect(within(chapterList()).getAllByRole("checkbox").some((box) => (box as HTMLInputElement).checked)).toBe(false);
    expect(startButton()).toBeDisabled();
  });

  it("adds a range of chapters to the choice, from either end, and keeps those already ticked", () => {
    show();
    fireEvent.click(modeRadio("some"));
    const apply = screen.getByRole("button", { name: t("editorialRuns.dialog.chapters.list.rangeApply") });
    expect(apply).toBeDisabled();
    tick(1);
    type(screen.getByLabelText(t("editorialRuns.dialog.chapters.list.rangeFrom")), "4");
    expect(apply).toBeDisabled();
    type(screen.getByLabelText(t("editorialRuns.dialog.chapters.list.rangeTo")), "3");
    expect(apply).toBeEnabled();
    fireEvent.click(apply);
    expect(countStatus()).toHaveTextContent(t("editorialRuns.dialog.chapters.list.chosen", { count: 3, total: 5, list: "1, 3–4" }));
    expect(startButton(3)).toBeEnabled();
  });

  it("starts one request for each chapter ticked, in order, with the same settings, and not one for a chapter that is not", async () => {
    const { onStartMany, onStart, onOpenChange } = show();
    fireEvent.click(modeRadio("some"));
    tick(4, 2, 5);
    type(field(t("editorialRuns.dialog.objective.label")), "Every chapter ends on a question.");
    type(field(t("editorialRuns.dialog.rounds.count")), "3");
    fireEvent.click(screen.getByRole("radio", { name: t("editorialRuns.apply.ask.label") }));
    fireEvent.click(startButton(3));
    await waitFor(() => expect(onStartMany).toHaveBeenCalledTimes(1));
    const requests = onStartMany.mock.calls[0][0];
    expect(requests.map((request) => request.scope.ref)).toEqual(["chapter:2", "chapter:4", "chapter:5"]);
    // The scope is named in the language of the book, whatever the language of the screen.
    expect(requests.map((request) => request.scope.label)).toEqual(["Chapter 2: The Harbour", "Chapter 4: The Tower", "Chapter 5: The Sea"]);
    expect(requests.map(settingsOf)).toEqual([settingsOf(requests[0]), settingsOf(requests[0]), settingsOf(requests[0])]);
    expect(requests[0]).toMatchObject({ preset: "chapter-design", objective: "Every chapter ends on a question.", rounds: { count: 3 }, apply: "ask", language: "en" });
    expect(onStart).not.toHaveBeenCalled();
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("with only one chapter ticked it is the single start: the same request and the same button as one chapter, and the launcher closes as it does", async () => {
    const { onStartMany, onStart, onOpenChange } = show();
    fireEvent.click(modeRadio("some"));
    tick(3);
    expect(startButton()).toBeEnabled();
    fireEvent.click(startButton());
    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
    expect(onStart.mock.calls[0][0]).toMatchObject({ preset: "chapter-design", scope: { kind: "chapter", ref: "chapter:3", chapter: 3 } });
    expect(onStartMany).not.toHaveBeenCalled();
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("keeps the choice when the preset changes to another that goes over chapters, and leaves out the chapters the new one does not go over", () => {
    show();
    fireEvent.click(modeRadio("some"));
    tick(1, 3);
    fireEvent.click(presetRadio("chapter-scripting"));
    expect(modeRadio("some")).toBeChecked();
    expect(chapterBox(1, "The Gate")).toBeChecked();
    expect(startButton(2)).toBeEnabled();
    // Leaving for a preset that works on the whole book, and coming back, finds the choice.
    fireEvent.click(presetRadio("book-review"));
    expect(modeGroup()).toBeNull();
    expect(startButton()).toBeEnabled();
    fireEvent.click(presetRadio("scene-design"));
    expect(chapterBox(3, "The Vault")).toBeChecked();
  });

  it("reads the open notes of each chapter that is written, and says so, instead of «this chapter»", () => {
    show();
    expect(screen.getByRole("checkbox", { name: t("editorialRuns.dialog.inputs.annotations") })).toBeInTheDocument();
    fireEvent.click(modeRadio("some"));
    const notes = screen.getByRole("checkbox", { name: t("editorialRuns.dialog.inputs.annotationsMany") });
    expect(notes).toBeEnabled();
    expect(notes).toHaveAccessibleDescription(t("editorialRuns.dialog.inputs.annotationsManyHint"));
  });

  it("sends the notes for the chapters that are written only, since a planned chapter has none", async () => {
    const { onStartMany } = show();
    fireEvent.click(modeRadio("all"));
    fireEvent.click(screen.getByRole("checkbox", { name: t("editorialRuns.dialog.inputs.annotationsMany") }));
    fireEvent.click(startButton(5));
    await waitFor(() => expect(onStartMany).toHaveBeenCalledTimes(1));
    const requests = onStartMany.mock.calls[0][0];
    expect(requests.map((request) => request.inputs?.annotations === true)).toEqual([true, true, false, false, false]);
  });
});

describe.each(["en", "it"] as const)("the start for all the chapters (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("starts one request for each chapter of the Synopsis: the same settings, the chapter by number, nothing for a chapter the Synopsis does not have", async () => {
    const { onStartMany, onStart, onOpenChange } = show();
    fireEvent.click(modeRadio("all"));
    fireEvent.click(startButton(5));
    await waitFor(() => expect(onStartMany).toHaveBeenCalledTimes(1));
    const requests = onStartMany.mock.calls[0][0];
    expect(requests.map((request) => request.scope.ref)).toEqual(["chapter:1", "chapter:2", "chapter:3", "chapter:4", "chapter:5"]);
    expect(requests.map((request) => request.preset)).toEqual(Array(5).fill("chapter-design"));
    for (const request of requests) {
      expect(settingsOf(request)).toEqual(settingsOf(requests[0]));
      expect(resolveEditorialConfig({ request, runId: "run-preview0", now: NOW, createdBy: "author", defaultLanguage: "en" }).problems).toEqual([]);
    }
    expect(requests).toEqual(chapterBatchRequests({ ...initialRunForm(CONTEXT, "chapter-design"), scopeKind: "chapter" }, [1, 2, 3, 4, 5], CONTEXT, { ...LABELS, chapter: (number, title) => t("editorialRuns.scopeLabel.chapter", { number, title, lng: "en" }) }));
    expect(onStart).not.toHaveBeenCalled();
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("goes over the chapters of the book, planned or written, for prose", async () => {
    const { onStartMany } = show();
    fireEvent.click(presetRadio("chapter-writing"));
    fireEvent.click(modeRadio("all"));
    expect(startButton(6)).toBeEnabled();
    fireEvent.click(startButton(6));
    await waitFor(() => expect(onStartMany).toHaveBeenCalledTimes(1));
    expect(onStartMany.mock.calls[0][0].map((request) => request.scope.ref)).toEqual(["chapter:1", "chapter:2", "chapter:3", "chapter:4", "chapter:5", "chapter:7"]);
    expect(onStartMany.mock.calls[0][0].every((request) => request.preset === "chapter-writing")).toBe(true);
  });

  it("is refused with a problem of the form like any start: nothing starts, and the problem is said next to its field", () => {
    const { onStartMany } = show();
    fireEvent.click(modeRadio("all"));
    const calls = field(t("editorialRuns.dialog.budget.maxCalls"));
    type(calls, "0");
    expect(calls).toHaveAccessibleDescription(expect.stringContaining(t("editorialRuns.problems.maxCalls", { min: 1, max: 5000 })));
    expect(startButton(5)).toBeDisabled();
    fireEvent.click(startButton(5));
    expect(onStartMany).not.toHaveBeenCalled();
  });
});

describe.each(["en", "it"] as const)("the estimate before the start of several chapters (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  /** What the launcher estimates for one run of the first chapter: the calls, and the money priced with the AI settings. */
  function estimateOf(number: number) {
    const [request] = chapterBatchRequests({ ...initialRunForm(CONTEXT, "chapter-design"), scopeKind: "chapter" }, [number], CONTEXT, LABELS);
    const { config } = resolveEditorialConfig({ request, runId: "run-preview0", now: NOW, createdBy: "author", defaultLanguage: "en" });
    const sizes = editorialEstimateSizes(config, { entries: ENTRIES, chapters: CHAPTERS });
    return { calls: estimateEditorialCalls(config, { auditWindows: sizes.auditWindows }), cost: estimateEditorialCost(config, { models: editorialEstimateModels(useSettingsStore.getState().settings), ...sizes, currency: "USD" }) };
  }

  it("is of one run for one chapter, with no line for several", () => {
    show();
    type(screen.getByLabelText(t("editorialRuns.dialog.scope.chapter")), "1");
    const { calls } = estimateOf(1);
    expect(estimateBox()).toHaveTextContent(calls.min === calls.max ? t("editorialRuns.dialog.estimate.exact", { count: calls.max }) : t("editorialRuns.dialog.estimate.range", { min: calls.min, max: calls.max }));
    expect(estimateBox().querySelector("[data-editorial-many-total]")).toBeNull();
    expect(estimateBox()).not.toHaveTextContent(t("editorialRuns.dialog.chapters.limitsEach"));
  });

  it("says the calls and the cost of one run, and again for all the chapters: multiplied by how many, before the start", () => {
    show();
    fireEvent.click(modeRadio("all"));
    const { calls, cost } = estimateOf(1);
    const locale = i18n.resolvedLanguage || language;
    const money = roundMoneyRange({ min: cost.cost!.min * 5, max: cost.cost!.max * 5 });
    const callsText = calls.min === calls.max ? t("editorialRuns.redo.many.callsExact", { count: calls.max * 5 }) : t("editorialRuns.redo.many.callsRange", { min: calls.min * 5, max: calls.max * 5 });
    const costText = money.min === money.max ? t("editorialRuns.redo.many.costAbout", { amount: formatMoney(money.max, "USD", locale) }) : t("editorialRuns.redo.many.costRange", { min: formatMoney(money.min, "USD", locale), max: formatMoney(money.max, "USD", locale) });
    const total = estimateBox().querySelector("[data-editorial-many-total]")!;
    expect(flat(total.textContent ?? "")).toBe(flat(t("editorialRuns.redo.many.line", { count: 5, calls: callsText, cost: costText })));
    expect(estimateBox()).toHaveTextContent(calls.min === calls.max ? t("editorialRuns.dialog.estimate.exact", { count: calls.max }) : t("editorialRuns.dialog.estimate.range", { min: calls.min, max: calls.max }));
    expect(estimateBox()).toHaveTextContent(t("editorialRuns.redo.many.perRun"));
    // The limits of the budget are those of each run: the author is told, since the estimate is of all of them.
    expect(estimateBox()).toHaveTextContent(t("editorialRuns.dialog.chapters.limitsEach"));
  });

  it("follows the number of chapters ticked and the settings: more chapters or more rounds, more calls", () => {
    show();
    fireEvent.click(modeRadio("some"));
    tick(1, 2);
    const two = estimateBox().querySelector("[data-editorial-many-total]")!.textContent;
    tick(3);
    const three = estimateBox().querySelector("[data-editorial-many-total]")!.textContent;
    expect(three).not.toBe(two);
    type(field(t("editorialRuns.dialog.rounds.count")), "4");
    expect(estimateBox().querySelector("[data-editorial-many-total]")!.textContent).not.toBe(three);
  });

  it("says the money is not known, as the box does, when the AI settings give no price", () => {
    settings({ aiIntegrations: [{ id: "cloud", name: "Cloud", provider: "openai", endpoint: "https://api.example.test/v1", apiKey: "sk-secret", chatModels: [{ id: "m1", name: "writer-1", capabilities: ["default"], supportsToolCalls: true }] }] } as Partial<AppSettings>);
    show();
    fireEvent.click(modeRadio("all"));
    expect(estimateBox().querySelector("[data-editorial-cost]")).toHaveAttribute("data-editorial-cost", "unknown");
    expect(estimateBox().querySelector("[data-editorial-many-total]")).toHaveTextContent(t("editorialRuns.redo.many.costUnknown"));
  });

  it("compares the budgets of the book with what all the chapters cost, not with one: what fits one run may not fit them all", async () => {
    const { cost } = estimateOf(1);
    settings({ ...PRICED, costBudgets: { books: { "book-1": { USD: { month: cost.cost!.max * 1.2 } } } } } as Partial<AppSettings>);
    show();
    type(screen.getByLabelText(t("editorialRuns.dialog.scope.chapter")), "1");
    await waitFor(() => expect(document.querySelector("[data-budget-outlook]")).toHaveAttribute("data-budget-outlook", "fits"));
    fireEvent.click(modeRadio("all"));
    await waitFor(() => expect(document.querySelector("[data-budget-outlook]")).not.toHaveAttribute("data-budget-outlook", "fits"));
    expect(["may-stop", "stops"]).toContain(document.querySelector("[data-budget-outlook]")?.getAttribute("data-budget-outlook"));
  });
});

describe.each(["en", "it"] as const)("what the host answers to the start of several chapters (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  const startAll = () => {
    const harness = show();
    fireEvent.click(modeRadio("all"));
    fireEvent.click(startButton(5));
    return harness;
  };

  it("says in words what the engine refused: nothing was started, the launcher stays open and may start again", async () => {
    const { onStartMany, onOpenChange } = show();
    fireEvent.click(modeRadio("all"));
    onStartMany.mockResolvedValueOnce({ problems: ["rounds.count must be a whole number from 1 to 10"], runIds: [] });
    fireEvent.click(startButton(5));
    expect(await screen.findByRole("alert")).toHaveTextContent(t("editorialRuns.redo.refused", { problems: t("editorialRuns.problems.rounds", { min: 1, max: 10 }) }));
    expect(startButton(5)).toBeEnabled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("says that all the runs are saved but none was started when the autopilot refused, offers to continue them later, and never creates them twice", async () => {
    const { onStartMany, onOpenChange } = show();
    fireEvent.click(modeRadio("all"));
    onStartMany.mockResolvedValueOnce({ error: "The autopilot is busy in another tab.", runIds: ["run-a1", "run-a2", "run-a3", "run-a4", "run-a5"] });
    fireEvent.click(startButton(5));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(t("editorialRuns.redo.createdNotStarted", { count: 5, error: "The autopilot is busy in another tab." }));
    expect(alert).toHaveTextContent(t("editorialRuns.redo.continueLater"));
    expect(screen.queryByRole("button", { name: t("editorialRuns.dialog.startMany", { count: 5 }) })).toBeNull();
    expect(onOpenChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole("button", { name: t("editorialRuns.dialog.close") }).find((button) => button.hasAttribute("data-editorial-close"))!);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onStartMany).toHaveBeenCalledTimes(1);
  });

  it("says how many of the runs were saved when only some were created, so that the others are not thought saved", async () => {
    const { onStartMany } = show();
    fireEvent.click(modeRadio("all"));
    onStartMany.mockResolvedValueOnce({ error: "The disk is full.", runIds: ["run-a1", "run-a2"] });
    fireEvent.click(startButton(5));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(t("editorialRuns.redo.createdPartial", { saved: 2, total: 5, error: "The disk is full." }));
    expect(alert).toHaveTextContent(t("editorialRuns.redo.continueLaterPartial"));
  });

  it("says that the runs could not be created, in the plural, and that they could not when the host fails", async () => {
    const { onStartMany, onOpenChange } = show();
    fireEvent.click(modeRadio("all"));
    onStartMany.mockResolvedValueOnce({ error: "The book is locked.", runIds: [] });
    fireEvent.click(startButton(5));
    expect(await screen.findByRole("alert")).toHaveTextContent(t("editorialRuns.redo.notCreated", { count: 5, error: "The book is locked." }));
    onStartMany.mockRejectedValueOnce(new Error("Network down."));
    fireEvent.click(startButton(5));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(t("editorialRuns.redo.notCreated", { count: 5, error: "Network down." })));
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("starts only once while it is starting, and does not close then", async () => {
    let finish: (result: EditorialRedoResult) => void = () => undefined;
    const { onStartMany, onOpenChange } = show();
    fireEvent.click(modeRadio("all"));
    onStartMany.mockImplementationOnce(() => new Promise<EditorialRedoResult>((resolve) => { finish = resolve; }));
    fireEvent.click(startButton(5));
    await waitFor(() => expect(screen.getByRole("button", { name: t("editorialRuns.dialog.starting") })).toBeDisabled());
    fireEvent.click(screen.getByRole("button", { name: t("editorialRuns.dialog.starting") }));
    fireEvent.keyDown(dialog(), { key: "Escape" });
    expect(onStartMany).toHaveBeenCalledTimes(1);
    expect(onOpenChange).not.toHaveBeenCalled();
    await act(async () => { finish({}); });
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("closes when all the runs started", async () => {
    const { onOpenChange, onStartMany } = startAll();
    await waitFor(() => expect(onStartMany).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });
});

describe.each(["en", "it"] as const)("the Synopsis loop says what it is (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  const note = () => screen.queryByRole("group", { name: t("editorialRuns.dialog.synopsisNote.title") });
  const designAll = () => screen.getByRole("button", { name: t("editorialRuns.dialog.synopsisNote.designAll") });

  it("says that it makes the structure of the book, and where the full design of a chapter is made, only for the loop of the Synopsis", () => {
    show();
    expect(note()).toBeNull();
    fireEvent.click(presetRadio("synopsis"));
    expect(note()).toBeInTheDocument();
    expect(note()).toHaveTextContent(t("editorialRuns.dialog.synopsisNote.body", { preset: t("editorialRuns.preset.chapter-design.label") }));
    expect(designAll()).toBeEnabled();
    fireEvent.click(presetRadio("book-overview"));
    expect(note()).toBeNull();
  });

  it("switches to the design of a chapter for all the chapters, keeping what the author already set, and puts the focus on the choice", async () => {
    const { onStartMany } = show();
    fireEvent.click(presetRadio("synopsis"));
    type(field(t("editorialRuns.dialog.rounds.count")), "4");
    fireEvent.click(screen.getByRole("radio", { name: t("editorialRuns.dialog.rounds.exact") }));
    type(field(t("editorialRuns.dialog.objective.label")), "A tighter middle.");
    fireEvent.click(screen.getByRole("radio", { name: t("editorialRuns.apply.ask.label") }));
    fireEvent.click(screen.getByRole("checkbox", { name: "General Reader" }));
    fireEvent.click(designAll());
    expect(presetRadio("chapter-design")).toBeChecked();
    expect(presetRadio("synopsis")).not.toBeChecked();
    expect(note()).toBeNull();
    expect(modeRadio("all")).toBeChecked();
    await waitFor(() => expect(modeRadio("all")).toHaveFocus());
    expect(dialog()).toHaveTextContent(t("editorialRuns.dialog.synopsisNote.switched", { preset: t("editorialRuns.preset.chapter-design.label") }));
    expect(field(t("editorialRuns.dialog.rounds.count"))).toHaveValue("4");
    expect(screen.getByRole("radio", { name: t("editorialRuns.dialog.rounds.exact") })).toBeChecked();
    expect(field(t("editorialRuns.dialog.objective.label"))).toHaveValue("A tighter middle.");
    expect(screen.getByRole("radio", { name: t("editorialRuns.apply.ask.label") })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "General Reader" })).toBeChecked();
    expect(startButton(5)).toBeEnabled();
    fireEvent.click(startButton(5));
    await waitFor(() => expect(onStartMany).toHaveBeenCalledTimes(1));
    const requests = onStartMany.mock.calls[0][0];
    expect(requests.map((request) => request.scope.ref)).toEqual(["chapter:1", "chapter:2", "chapter:3", "chapter:4", "chapter:5"]);
    expect(requests[0]).toMatchObject({ preset: "chapter-design", objective: "A tighter middle.", rounds: { count: 4, mode: "exact" }, apply: "ask" });
    expect(requests[0].participants?.readers).toEqual(["standard-general"]);
  });

  it("offers no switch when the book cannot go over chapters (the host starts one run, or the Synopsis has fewer than two entries), and still says what the loop is", () => {
    show({ onStartMany: undefined });
    fireEvent.click(presetRadio("synopsis"));
    expect(note()).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: t("editorialRuns.dialog.synopsisNote.designAll") })).toBeNull();
    cleanup();
    show({ entries: [entry(1, "The Gate")], chapters: [] });
    fireEvent.click(presetRadio("synopsis"));
    expect(note()).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: t("editorialRuns.dialog.synopsisNote.designAll") })).toBeNull();
  });

  it("does not change the loop of the Synopsis: the request is still the whole book, with the Synopsis' preset", async () => {
    const { onStart } = show();
    fireEvent.click(presetRadio("synopsis"));
    fireEvent.click(startButton());
    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
    expect(onStart.mock.calls[0][0]).toMatchObject({ preset: "synopsis", scope: { kind: "book", ref: "book:self" } });
  });
});

describe("opening again", () => {
  it("starts from one chapter each time: the choice of the chapters and what was ticked are not kept", () => {
    const { properties, view } = show();
    fireEvent.click(modeRadio("some"));
    tick(1, 2);
    view.rerender(<MemoryRouter><EditorialRunDialog {...properties(false)} /></MemoryRouter>);
    view.rerender(<MemoryRouter><EditorialRunDialog {...properties(true)} /></MemoryRouter>);
    expect(modeRadio("one")).toBeChecked();
    fireEvent.click(modeRadio("some"));
    expect(within(chapterList()).getAllByRole("checkbox").some((box) => (box as HTMLInputElement).checked)).toBe(false);
    expect(startButton()).toBeDisabled();
  });

  it("opens on one chapter when a link names one, and a link's chapter is the one the single selector shows", () => {
    show({ prefill: { preset: "chapter-design", chapter: 3 } });
    expect(modeRadio("one")).toBeChecked();
    expect(screen.getByLabelText(t("editorialRuns.dialog.scope.chapter"))).toHaveValue("3");
  });
});

describe.each(["en", "it"] as const)("keyboard and screen reader (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it.each(["one", "some", "all"] as const)("names every field and every button, with no id twice and no dangling reference, in the choice «%s»", (mode) => {
    show();
    fireEvent.click(modeRadio(mode));
    expect(accessibilityProblems(dialog())).toEqual([]);
  });

  it("names the Synopsis note and its button, with the same checks", () => {
    show();
    fireEvent.click(presetRadio("synopsis"));
    expect(accessibilityProblems(dialog())).toEqual([]);
    expect(screen.getByRole("group", { name: t("editorialRuns.dialog.synopsisNote.title") })).toContainElement(screen.getByRole("button", { name: t("editorialRuns.dialog.synopsisNote.designAll") }));
  });

  it("is reached and answered from the keyboard: the radios, the checkboxes and the buttons are controls of the page, in the order of reading", () => {
    show();
    const radios = within(modeGroup()!).getAllByRole("radio");
    radios[1].focus();
    expect(radios[1]).toHaveFocus();
    fireEvent.click(radios[1]);
    expect(modeRadio("some")).toBeChecked();
    const first = chapterBox(1, "The Gate");
    first.focus();
    fireEvent.click(first);
    expect(first).toBeChecked();
    const order = [...dialog().querySelectorAll<HTMLElement>("input, select, textarea, button")];
    expect(order.indexOf(modeRadio("some"))).toBeLessThan(order.indexOf(first));
    expect(order.indexOf(screen.getByRole("button", { name: t("editorialRuns.dialog.chapters.list.selectAll") }))).toBeLessThan(order.indexOf(first));
    expect(order.indexOf(first)).toBeLessThan(order.indexOf(field(t("editorialRuns.dialog.objective.label"))));
  });

  it("announces how many chapters are chosen as they are ticked (a polite status), and the problem of none next to the list", () => {
    show();
    fireEvent.click(modeRadio("some"));
    expect(countStatus()).toBeInTheDocument();
    expect(chapterList()).toHaveAccessibleDescription(expect.stringContaining(t("editorialRuns.dialog.chapters.list.none")));
    expect(chapterList()).toHaveAccessibleDescription(expect.stringContaining(t("editorialRuns.dialog.chapters.noneChosen")));
  });

  it("makes every row and button of the choice at least 44 px on a touch screen, and no text smaller than 12 px", () => {
    show();
    fireEvent.click(modeRadio("some"));
    const block = chapterList();
    for (const row of Array.from(block.querySelectorAll<HTMLElement>("li label"))) expect(row.className, row.outerHTML).toMatch(/\bmin-h-11\b/);
    for (const control of Array.from(block.querySelectorAll<HTMLElement>("button, select"))) expect(control.className, control.outerHTML).toMatch(/\bh-11\b/);
    for (const element of Array.from(dialog().querySelectorAll<HTMLElement>("[class]"))) expect(element.getAttribute("class"), element.outerHTML).not.toMatch(/text-\[(?:[0-9]|1[01])px\]|text-(?:2xs|3xs)/);
    fireEvent.click(presetRadio("synopsis"));
    expect(screen.getByRole("button", { name: t("editorialRuns.dialog.synopsisNote.designAll") }).className).toMatch(/\bh-11\b/);
  });
});
