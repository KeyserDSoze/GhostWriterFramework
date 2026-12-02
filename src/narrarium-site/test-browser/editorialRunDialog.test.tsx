import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { builtinReaderPersonas, builtinWildcards, estimateEditorialCalls, resolveEditorialConfig, type EditorialRunRequest, type OutlineChapterEntry } from "narrarium-engine";
import i18n from "@/i18n";
import "@/i18n/editorial";
import { EditorialRunDialog, type EditorialRunDialogProps } from "@/components/editorial/EditorialRunDialog";
import { writtenChaptersOf } from "@/editorial/chapters";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";

// The launcher of an editorial run: the preset, the mode, the part of the book, the objective, the rounds, who takes part, what happens to the
// result and the budget. The engine checks the configuration as it is typed: what is wrong is said next to its field and the run does not start.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", activeBranch: "main", addedAt: "2026-11-21T00:00:00.000Z" };
const entry = (number: number, title: string): OutlineChapterEntry => ({ number, path: `outline/chapters/${String(number).padStart(3, "0")}.md`, title, body: "What happens.", origin: "author", contentDigest: `d${number}`, intact: false, frontmatter: {} });
const ENTRIES = [entry(1, "The Gate"), entry(2, "The Harbour")];
const CHAPTERS = [{ number: 1, title: "The Gate", slug: "001-the-gate", scenes: [{ slug: "001-arrival", title: "Arrival" }, { slug: "002-the-bell", title: "The Bell" }] }];

function show(props: Partial<EditorialRunDialogProps> = {}) {
  const onStart = vi.fn<EditorialRunDialogProps["onStart"]>(async () => ({}));
  const onOpenChange = vi.fn();
  render(
    <EditorialRunDialog
      open
      onOpenChange={onOpenChange}
      book={BOOK}
      entries={ENTRIES}
      chapters={CHAPTERS}
      wildcards={builtinWildcards("en")}
      readers={builtinReaderPersonas("en")}
      language="en"
      onStart={onStart}
      {...props}
    />,
  );
  return { onStart, onOpenChange, dialog: screen.getByRole("dialog", { name: t("editorialRuns.dialog.title") }) };
}

const presetRadio = (id: string) => screen.getByRole("radio", { name: t(`editorialRuns.preset.${id}.label`) }) as HTMLInputElement;
const modeSelect = () => screen.getByLabelText(t("editorialRuns.dialog.mode.label")) as HTMLSelectElement;
const startButton = () => screen.getByRole("button", { name: t("editorialRuns.dialog.start") }) as HTMLButtonElement;
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (element: HTMLElement, value: string) => fireEvent.change(element, { target: { value } });
const optionValues = (select: HTMLSelectElement) => [...select.options].map((option) => option.value).filter(Boolean);
const NOW = "2026-12-01T10:00:00.000Z";

beforeEach(async () => {
  await i18n.changeLanguage("en");
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
});

afterEach(async () => {
  cleanup();
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe.each(["en", "it"] as const)("the launcher of an editorial run (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("offers the thirteen presets, each with its explanation, and only the modes of the one chosen", () => {
    show();
    const presets = within(screen.getByRole("group", { name: t("editorialRuns.dialog.preset.legend") })).getAllByRole("radio");
    expect(presets).toHaveLength(13);
    expect(presetRadio("chapter-design")).toHaveAccessibleDescription(t("editorialRuns.preset.chapter-design.hint"));
    expect(presetRadio("book-review")).toHaveAccessibleDescription(t("editorialRuns.preset.book-review.hint"));
    // Without a saga, the presets of a saga are there but cannot be chosen, and say why.
    expect(presetRadio("saga-overview")).toBeDisabled();
    expect(presetRadio("saga-overview")).toHaveAccessibleDescription(t("editorialRuns.dialog.preset.sagaOnly"));

    fireEvent.click(presetRadio("book-review"));
    expect(optionValues(modeSelect())).toEqual(["evaluate", "review"]);
    expect([...modeSelect().options].map((option) => option.textContent)).toEqual([t("editorialRuns.mode.evaluate.label"), t("editorialRuns.mode.review.label")]);
    expect(screen.getByText(t("editorialRuns.dialog.mode.none"))).toBeInTheDocument();

    fireEvent.click(presetRadio("chapter-design"));
    expect(optionValues(modeSelect())).toEqual(["create", "complete", "review", "refine", "rewrite", "evaluate"]);
    expect(screen.getByText(t("editorialRuns.dialog.mode.brainstormer"))).toBeInTheDocument();
  });

  it("refuses what is out of range next to its field, and starts only when nothing is wrong", () => {
    const { onStart } = show();
    fireEvent.click(presetRadio("book-review"));
    expect(startButton()).toBeEnabled();

    const rounds = field(t("editorialRuns.dialog.rounds.count"));
    type(rounds, "11");
    expect(rounds).toHaveAttribute("aria-invalid", "true");
    expect(rounds).toHaveAccessibleDescription(expect.stringContaining(t("editorialRuns.problems.rounds", { min: 1, max: 10 })));
    expect(startButton()).toBeDisabled();
    expect(screen.getByText(t("editorialRuns.dialog.problems"))).toBeInTheDocument();
    type(rounds, "2");
    expect(rounds).not.toHaveAttribute("aria-invalid");
    expect(startButton()).toBeEnabled();

    const objective = field(t("editorialRuns.dialog.objective.label"));
    type(objective, "x".repeat(4001));
    expect(objective).toHaveAccessibleDescription(expect.stringContaining(t("editorialRuns.problems.objective", { max: 4000 })));
    expect(startButton()).toBeDisabled();
    type(objective, "Sharper and darker.");
    expect(startButton()).toBeEnabled();

    const calls = field(t("editorialRuns.dialog.budget.maxCalls"));
    for (const value of ["0", "abc", "6000", ""]) {
      type(calls, value);
      expect(calls).toHaveAccessibleDescription(expect.stringContaining(t("editorialRuns.problems.maxCalls", { min: 1, max: 5000 })));
      expect(startButton()).toBeDisabled();
    }
    type(calls, "50");
    const cost = field(t("editorialRuns.dialog.budget.maxCost", { currency: "USD" }));
    type(cost, "-3");
    expect(cost).toHaveAccessibleDescription(expect.stringContaining(t("editorialRuns.problems.maxCost")));
    expect(startButton()).toBeDisabled();
    type(cost, "");
    expect(startButton()).toBeEnabled();
    fireEvent.click(startButton());
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it("asks which chapter a chapter's preset works on before it starts", () => {
    show();
    fireEvent.click(presetRadio("chapter-design"));
    const chapter = screen.getByLabelText(t("editorialRuns.dialog.scope.chapter")) as HTMLSelectElement;
    expect(optionValues(chapter)).toEqual(["1", "2"]);
    expect(chapter).toHaveAccessibleDescription(expect.stringContaining(t("editorialRuns.problems.scope")));
    expect(startButton()).toBeDisabled();
    type(chapter, "2");
    expect(startButton()).toBeEnabled();
  });

  it("says between how many calls the run will make, and warns when the most exceed its limit", () => {
    show();
    fireEvent.click(presetRadio("book-review"));
    const request: EditorialRunRequest = {
      preset: "book-review",
      mode: "evaluate",
      scope: { kind: "book", ref: "book:self", label: "The book" },
      rounds: { count: 1, mode: "exact", forceFinalDecision: false },
      participants: { provocateurs: ["devils-advocate", "cliche-hunter"], sentinels: ["continuity-keeper"], weaver: true, readers: [], readerIdeaReview: false, researcher: false },
      apply: "never",
      limits: { maxCalls: 200 },
      research: { enabled: false },
    };
    const estimate = estimateEditorialCalls(resolveEditorialConfig({ request, runId: "run-preview0", now: NOW, createdBy: "author" }).config);
    const shown = screen.getByRole("status", { name: t("editorialRuns.dialog.estimate.title") });
    expect(shown).toHaveTextContent(t("editorialRuns.dialog.estimate.range", { min: estimate.min, max: estimate.max }));
    expect(shown).not.toHaveTextContent(t("editorialRuns.dialog.estimate.overLimit", { max: estimate.max, limit: 200 }));

    type(field(t("editorialRuns.dialog.budget.maxCalls")), String(estimate.max - 1));
    expect(shown).toHaveTextContent(t("editorialRuns.dialog.estimate.overLimit", { max: estimate.max, limit: estimate.max - 1 }));
    // The run may still start: the budget stops it, and the estimate said so.
    expect(startButton()).toBeEnabled();
  });
});

describe("what the launcher sends", () => {
  it("sends the preset, the mode, the chapter, the objective, the rounds, the room, the result and the budget the author chose", async () => {
    const { onStart, onOpenChange } = show();
    fireEvent.click(presetRadio("chapter-design"));
    type(screen.getByLabelText(t("editorialRuns.dialog.scope.chapter")), "2");
    type(field(t("editorialRuns.dialog.objective.label")), "Make the harbour darker.");
    type(field(t("editorialRuns.dialog.rounds.count")), "3");
    fireEvent.click(screen.getByRole("radio", { name: t("editorialRuns.dialog.rounds.exact") }));
    fireEvent.click(screen.getByRole("checkbox", { name: t("editorialRuns.dialog.rounds.final") }));
    expect(screen.getByRole("checkbox", { name: t("editorialRuns.dialog.rounds.final") })).toHaveAccessibleDescription(t("editorialRuns.dialog.rounds.finalHint"));
    fireEvent.click(screen.getByRole("checkbox", { name: "The Subversive" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "General Reader" }));
    fireEvent.click(screen.getByRole("checkbox", { name: t("editorialRuns.dialog.participants.ideaReview") }));
    type(field(t("editorialRuns.dialog.rounds.readerRounds")), "2");
    fireEvent.click(screen.getByRole("checkbox", { name: t("editorialRuns.dialog.participants.researcher") }));
    type(field(t("editorialRuns.dialog.participants.researchMax")), "3");
    type(screen.getByLabelText(t("editorialRuns.dialog.participants.depth")), "high");
    const delegate = screen.getByRole("radio", { name: t("editorialRuns.apply.delegate.label") });
    expect(delegate).toHaveAccessibleDescription(t("editorialRuns.apply.delegate.hint"));
    fireEvent.click(delegate);
    type(field(t("editorialRuns.dialog.budget.maxCalls")), "120");
    type(field(t("editorialRuns.dialog.budget.maxCost", { currency: "USD" })), "2.5");

    fireEvent.click(startButton());
    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
    expect(onStart.mock.calls[0][0]).toEqual({
      preset: "chapter-design",
      mode: "create",
      scope: { kind: "chapter", ref: "chapter:2", chapter: 2, label: "Chapter 2: The Harbour" },
      objective: "Make the harbour darker.",
      rounds: { count: 3, mode: "exact", forceFinalDecision: true, readerRounds: 2 },
      participants: { provocateurs: ["subversive", "devils-advocate", "cliche-hunter"], sentinels: ["continuity-keeper"], weaver: true, readers: ["standard-general"], readerIdeaReview: true, researcher: true },
      apply: "delegate",
      limits: { maxCalls: 120, maxCost: 2.5 },
      research: { enabled: true, maxRequests: 3, depth: "high" },
      language: "en",
    });
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("names a scene by its chapter and its file, among the written chapters", async () => {
    const { onStart } = show();
    fireEvent.click(presetRadio("scene-writing"));
    const scene = screen.getByLabelText(t("editorialRuns.dialog.scope.scene")) as HTMLSelectElement;
    expect(optionValues(scene)).toEqual(["001-the-gate#001-arrival", "001-the-gate#002-the-bell"]);
    type(scene, "001-the-gate#002-the-bell");
    fireEvent.click(startButton());
    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
    expect(onStart.mock.calls[0][0].scope).toEqual({ kind: "scene", ref: "scene:001-the-gate#002-the-bell", chapter: 1, label: "Chapter 1, scene «The Bell»" });
    expect(onStart.mock.calls[0][0].preset).toBe("scene-writing");
  });

  it("takes the written chapters and their scenes from the structure of the book, by number", () => {
    const structure = {
      chapters: [
        { slug: "002-the-harbour", path: "chapters/002-the-harbour/", title: "The Harbour", paragraphs: [{ number: "001", title: "Night", path: "chapters/002-the-harbour/001-night.md" }], hasResume: false, hasEvaluation: false },
        { slug: "001-the-gate", path: "chapters/001-the-gate/", title: "The Gate", paragraphs: [{ number: "001", title: "Arrival", path: "chapters/001-the-gate/001-arrival.md" }, { number: "002", title: "The Bell", path: "chapters/001-the-gate/002-the-bell.md" }], hasResume: false, hasEvaluation: false },
        { slug: "notes", path: "chapters/notes/", title: "Notes", paragraphs: [], hasResume: false, hasEvaluation: false },
      ],
    };
    expect(writtenChaptersOf(structure)).toEqual([
      { number: 1, title: "The Gate", slug: "001-the-gate", scenes: [{ slug: "001-arrival", title: "Arrival" }, { slug: "002-the-bell", title: "The Bell" }] },
      { number: 2, title: "The Harbour", slug: "002-the-harbour", scenes: [{ slug: "001-night", title: "Night" }] },
    ]);
    expect(writtenChaptersOf(undefined)).toEqual([]);
  });

  it("works on the saga the book belongs to with a saga's preset", async () => {
    const { onStart } = show({ saga: "saga:sg-a1b2c3d4e5f6" });
    expect(presetRadio("saga-review")).toBeEnabled();
    fireEvent.click(presetRadio("saga-review"));
    fireEvent.click(startButton());
    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
    expect(onStart.mock.calls[0][0].scope).toEqual({ kind: "saga", ref: "saga:sg-a1b2c3d4e5f6", label: "The saga" });
  });

  it("says that a refused start kept the run, offers to continue it later, and never creates it twice", async () => {
    const { onStart, onOpenChange } = show();
    onStart.mockResolvedValueOnce({ error: "The autopilot is busy in another tab.", runId: "run-a1b2c3d4e5" });
    fireEvent.click(presetRadio("book-review"));
    fireEvent.click(startButton());
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(t("editorialRuns.dialog.createdNotStarted", { error: "The autopilot is busy in another tab." }));
    expect(alert).toHaveTextContent(t("editorialRuns.dialog.continueLater"));
    expect(screen.queryByRole("button", { name: t("editorialRuns.dialog.start") })).toBeNull();
    expect(onOpenChange).not.toHaveBeenCalled();
    // The footer's own button (the corner of the dialog has a close button of its own).
    fireEvent.click(screen.getAllByRole("button", { name: t("editorialRuns.dialog.close") }).find((button) => button.hasAttribute("data-editorial-close"))!);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it("says in words what the engine refused when the run was created", async () => {
    const { onStart } = show();
    onStart.mockResolvedValueOnce({ problems: ["rounds.count must be a whole number from 1 to 10"] });
    fireEvent.click(presetRadio("book-review"));
    fireEvent.click(startButton());
    expect(await screen.findByRole("alert")).toHaveTextContent(t("editorialRuns.dialog.refused", { problems: t("editorialRuns.problems.rounds", { min: 1, max: 10 }) }));
    expect(startButton()).toBeEnabled();
  });
});
