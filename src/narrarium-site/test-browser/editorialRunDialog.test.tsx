import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { builtinAuditors, builtinReaderPersonas, builtinTeamProfiles, estimateEditorialCalls, mergeAuditors, parseAuditor, resolveEditorialConfig, type EditorialRunRequest, type OutlineChapterEntry } from "narrarium-engine";
import i18n from "@/i18n";
import "@/i18n/editorial";
import { EditorialRunDialog, type EditorialRunDialogProps } from "@/components/editorial/EditorialRunDialog";
import { writtenChaptersOf } from "@/editorial/chapters";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";
import { MemoryRouter } from "react-router-dom";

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
    <MemoryRouter>
    <EditorialRunDialog
      open
      onOpenChange={onOpenChange}
      book={BOOK}
      entries={ENTRIES}
      chapters={CHAPTERS}
      team={builtinTeamProfiles("en")}
      readers={builtinReaderPersonas("en")}
      language="en"
      onStart={onStart}
      {...props}
    />
    </MemoryRouter>,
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
// The book's auditors: the built-in ones (the Custodians among them), with one the book turned off.
const AUDITORS = mergeAuditors({ builtins: builtinAuditors("en"), book: [parseAuditor("---\nenabled: false\n---\n", { path: "auditors/grammar-syntax.md", source: "book" })] });
const auditorsGroup = () => screen.getByRole("group", { name: t("editorialRuns.dialog.auditors.legend") });
const unavailableAuditor = (id: string) => document.querySelector<HTMLElement>(`[data-auditor-unavailable="${id}"]`);
const feedbackItem = (number: number) => screen.getByRole("group", { name: t("editorialRuns.dialog.inputs.item", { number }) });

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

  it("offers the fifteen presets, each with its explanation, and only the modes of the one chosen", () => {
    show();
    const presets = within(screen.getByRole("group", { name: t("editorialRuns.dialog.preset.legend") })).getAllByRole("radio");
    expect(presets).toHaveLength(15);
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

    // The numbers of a run are chosen from a list, so a number out of range cannot be typed; a saved one that is out of range is kept in the list and refused.
    const rounds = field(t("editorialRuns.dialog.rounds.count")) as unknown as HTMLSelectElement;
    expect(optionValues(rounds)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]);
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
    for (const value of ["0", "abc", "6000", "1.5"]) {
      type(calls, value);
      expect(calls).toHaveAccessibleDescription(expect.stringContaining(t("editorialRuns.problems.maxCalls", { min: 1, max: 5000 })));
      expect(startButton()).toBeDisabled();
    }
    // An empty field is no limit on the calls, not a problem (editorialNoCallLimitDialog.test.tsx).
    type(calls, "");
    expect(calls).not.toHaveAttribute("aria-invalid");
    expect(startButton()).toBeEnabled();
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
      participants: { provocateurs: ["devils-advocate", "cliche-hunter"], guardians: ["authors-advocate", "weaver"], readers: [], readerIdeaReview: false, researcher: false },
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
      participants: { provocateurs: ["subversive", "devils-advocate", "cliche-hunter"], guardians: ["authors-advocate", "weaver"], readers: ["standard-general"], readerIdeaReview: true, researcher: true },
      apply: "delegate",
      limits: { maxCalls: 120, maxCost: 2.5 },
      research: { enabled: true, maxRequests: 3, depth: "high" },
      language: "en",
    });
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("offers the Scripting presets among the chapters' ones: the Scripts of a chapter (a planned one too) or of a written scene, their modes, and the voices that take part in Scripting", async () => {
    // The Poet takes part only in Scripting, the Devil's Advocate only in Design.
    const team = builtinTeamProfiles("en").map((profile) => (profile.slug === "poet" ? { ...profile, workflows: ["scripting" as const] } : profile.slug === "devils-advocate" ? { ...profile, workflows: ["design" as const] } : profile));
    const { onStart } = show({ team });
    const chapters = within(screen.getByRole("group", { name: t("editorialRuns.dialog.preset.legend") })).getAllByRole("radio").map((radio) => (radio.getAttribute("aria-labelledby") ?? "").replace(/^.*-preset-/, "").replace(/-label$/, ""));
    expect(chapters.slice(chapters.indexOf("chapter-design"), chapters.indexOf("chapter-design") + 6)).toEqual(["chapter-design", "scene-design", "chapter-scripting", "scene-scripting", "chapter-writing", "scene-writing"]);
    expect(presetRadio("chapter-scripting")).toHaveAccessibleDescription(t("editorialRuns.preset.chapter-scripting.hint"));

    fireEvent.click(presetRadio("chapter-scripting"));
    expect(optionValues(modeSelect())).toEqual(["create", "complete", "review", "refine", "rewrite", "evaluate"]);
    expect(optionValues(screen.getByLabelText(t("editorialRuns.dialog.scope.chapter")) as HTMLSelectElement)).toEqual(["1", "2"]);
    expect(screen.queryByLabelText(t("editorialRuns.dialog.scope.scene"))).toBeNull();
    expect(screen.getByRole("checkbox", { name: "The Poet" })).toBeEnabled();
    const devil = screen.getByRole("checkbox", { name: "The Devil's Advocate" });
    expect(devil).toBeDisabled();
    expect(devil).toHaveAccessibleDescription(expect.stringContaining(t("editorialRuns.dialog.participants.unavailable.workflow", { list: t("editorialRuns.dialog.participants.workflow.design") })));
    type(screen.getByLabelText(t("editorialRuns.dialog.scope.chapter")), "2");
    fireEvent.click(startButton());
    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
    expect(onStart.mock.calls[0][0]).toMatchObject({ preset: "chapter-scripting", mode: "create", scope: { kind: "chapter", ref: "chapter:2", chapter: 2, label: "Chapter 2: The Harbour" } });
    expect(onStart.mock.calls[0][0].participants?.provocateurs).not.toContain("devils-advocate");

    fireEvent.click(presetRadio("scene-scripting"));
    expect(optionValues(modeSelect())).toEqual(["create", "complete", "review", "refine", "rewrite", "evaluate"]);
    expect(screen.queryByLabelText(t("editorialRuns.dialog.scope.chapter"))).toBeNull();
    const scene = screen.getByLabelText(t("editorialRuns.dialog.scope.scene")) as HTMLSelectElement;
    expect(optionValues(scene)).toEqual(["001-the-gate#001-arrival", "001-the-gate#002-the-bell"]);
    type(scene, "001-the-gate#002-the-bell");
    type(modeSelect(), "evaluate");
    fireEvent.click(startButton());
    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(2));
    expect(onStart.mock.calls[1][0]).toMatchObject({ preset: "scene-scripting", mode: "evaluate", scope: { kind: "scene", ref: "scene:001-the-gate#002-the-bell", chapter: 1, label: "Chapter 1, scene «The Bell»" } });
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

describe.each(["en", "it"] as const)("the auditors of a run (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("offers the auditors that apply to the work and to the part chosen, with what each checks, and says why the others are not offered", () => {
    show({ auditors: AUDITORS });
    fireEvent.click(presetRadio("chapter-design"));
    const continuity = within(auditorsGroup()).getByRole("checkbox", { name: "Continuity keeper" });
    expect(continuity).toHaveAccessibleDescription(expect.stringContaining(AUDITORS.find((profile) => profile.id === "auditor:continuity-keeper")!.description));
    expect(continuity).not.toBeChecked();
    // A check of prose does not apply to the design of a chapter, and the book turned one auditor off: each is listed with why.
    expect(within(auditorsGroup()).queryByRole("checkbox", { name: "Show, don't tell" })).toBeNull();
    expect(unavailableAuditor("auditor:show-dont-tell")).toHaveTextContent("Show, don't tell");
    expect(unavailableAuditor("auditor:show-dont-tell")).toHaveTextContent(t("editorialRuns.auditorSkip.not_applicable"));
    expect(unavailableAuditor("auditor:grammar-syntax")).toHaveTextContent(t("editorialRuns.auditorSkip.disabled"));
    // An auditor that runs in the loops only when it is asked by name is offered, and says so.
    expect(within(auditorsGroup()).getByRole("checkbox", { name: "Originality and clichés" })).toHaveAccessibleDescription(expect.stringContaining(t("editorialRuns.dialog.auditors.notInLoop")));

    // On the prose of a chapter, the check of prose applies.
    fireEvent.click(presetRadio("chapter-writing"));
    expect(within(auditorsGroup()).getByRole("checkbox", { name: "Show, don't tell" })).toBeInTheDocument();
    expect(unavailableAuditor("auditor:show-dont-tell")).toBeNull();
  });

  it("lists every Provocateur and Guardian: one turned off or not of this work says why and cannot be chosen; the Guardians may answer the Provocateurs (A42)", async () => {
    const team = builtinTeamProfiles("en").map((profile) => (profile.slug === "secrets-guardian" ? { ...profile, enabled: false } : profile.slug === "poet" ? { ...profile, workflows: ["scripting" as const] } : profile));
    const { onStart } = show({ team });
    fireEvent.click(presetRadio("chapter-design"));
    type(screen.getByLabelText(t("editorialRuns.dialog.scope.chapter")), "2");
    const secrets = screen.getByRole("checkbox", { name: "The Secrets Guardian" });
    expect(secrets).toBeDisabled();
    expect(secrets).toHaveAccessibleDescription(expect.stringContaining(t("editorialRuns.dialog.participants.unavailable.disabled", { page: t("editorialRuns.dialog.participants.guardians") })));
    const poet = screen.getByRole("checkbox", { name: "The Poet" });
    expect(poet).toBeDisabled();
    expect(poet).toHaveAccessibleDescription(expect.stringContaining(t("editorialRuns.dialog.participants.unavailable.workflow", { list: t("editorialRuns.dialog.participants.workflow.scripting") })));
    expect(screen.getByRole("checkbox", { name: "The Devil's Advocate" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "The Plot Weaver" })).toBeChecked();
    fireEvent.click(screen.getByRole("checkbox", { name: t("editorialRuns.dialog.participants.guardianDialogue") }));
    fireEvent.click(startButton());
    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
    expect(onStart.mock.calls[0][0].participants).toMatchObject({ provocateurs: ["devils-advocate", "cliche-hunter"], guardians: ["authors-advocate", "weaver"], guardianDialogue: true });
  });

  it("counts a chosen auditor's call in every round and sends it, never in place of a Guardian (B37)", async () => {
    const { onStart } = show({ auditors: AUDITORS });
    fireEvent.click(presetRadio("chapter-design"));
    type(screen.getByLabelText(t("editorialRuns.dialog.scope.chapter")), "2");
    fireEvent.click(screen.getByRole("checkbox", { name: "The Continuity Guardian" }));
    const shown = screen.getByRole("status", { name: t("editorialRuns.dialog.estimate.title") });
    const before = shown.textContent;
    fireEvent.click(within(auditorsGroup()).getByRole("checkbox", { name: "Continuity keeper" }));
    expect(shown.textContent).not.toBe(before);
    const after = shown.textContent ?? "";

    fireEvent.click(startButton());
    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
    const request = onStart.mock.calls[0][0];
    expect(request.participants?.auditors).toEqual(["auditor:continuity-keeper"]);
    // The Guardian of the continuity and the Custodian take part together: the Guardian argues, the auditor checks.
    expect(request.participants?.guardians).toEqual(["authors-advocate", "weaver", "continuity-keeper"]);
    const estimate = estimateEditorialCalls(resolveEditorialConfig({ request, runId: "run-preview0", now: NOW, createdBy: "author" }).config);
    expect(estimate.perRound.auditors).toBe(1);
    expect(after).toContain(t("editorialRuns.dialog.estimate.range", { min: estimate.min, max: estimate.max }));
  });
});

describe.each(["en", "it"] as const)("the author's notes and the feedback of real readers (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("offers the open notes only when the run works on a chapter, and only on a written one", () => {
    show();
    fireEvent.click(presetRadio("book-review"));
    expect(screen.queryByRole("checkbox", { name: t("editorialRuns.dialog.inputs.annotations") })).toBeNull();
    fireEvent.click(presetRadio("chapter-design"));
    const chapter = screen.getByLabelText(t("editorialRuns.dialog.scope.chapter"));
    type(chapter, "2");
    const notes = screen.getByRole("checkbox", { name: t("editorialRuns.dialog.inputs.annotations") });
    expect(notes).toBeDisabled();
    expect(notes).toHaveAccessibleDescription(t("editorialRuns.dialog.inputs.annotationsUnwritten"));
    type(chapter, "1");
    expect(notes).toBeEnabled();
    expect(notes).toHaveAccessibleDescription(t("editorialRuns.dialog.inputs.annotationsHint"));
  });

  it("takes the feedback as it is written, protects a passage only with its exact quote, says what is missing next to it, and sends it", async () => {
    const { onStart } = show();
    fireEvent.click(presetRadio("chapter-writing"));
    type(screen.getByLabelText(t("editorialRuns.dialog.scope.chapter")), "1");
    fireEvent.click(screen.getByRole("checkbox", { name: t("editorialRuns.dialog.inputs.annotations") }));
    expect(screen.getByText(t("editorialRuns.dialog.inputs.empty"))).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: t("editorialRuns.dialog.inputs.add") }));

    const text = within(feedbackItem(1)).getByLabelText(t("editorialRuns.dialog.inputs.text"));
    expect(text).toHaveAccessibleDescription(expect.stringContaining(t("editorialRuns.problems.feedbackText")));
    expect(startButton()).toBeDisabled();
    type(within(feedbackItem(1)).getByLabelText(t("editorialRuns.dialog.inputs.source")), "real-reader");
    type(within(feedbackItem(1)).getByLabelText(t("editorialRuns.dialog.inputs.name")), "Anna, beta reader");
    type(text, "The bell scene drags.");
    expect(startButton()).toBeEnabled();

    fireEvent.click(within(feedbackItem(1)).getByRole("checkbox", { name: t("editorialRuns.dialog.inputs.protect") }));
    const quote = within(feedbackItem(1)).getByLabelText(t("editorialRuns.dialog.inputs.quote"));
    expect(quote).toHaveAttribute("aria-invalid", "true");
    expect(quote).toHaveAccessibleDescription(expect.stringContaining(t("editorialRuns.problems.feedbackProtect")));
    expect(startButton()).toBeDisabled();
    type(quote, "the bell rang");
    expect(quote).not.toHaveAttribute("aria-invalid");
    expect(startButton()).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: t("editorialRuns.dialog.inputs.add") }));
    type(within(feedbackItem(2)).getByLabelText(t("editorialRuns.dialog.inputs.text")), "Keep Mira's silence.");
    fireEvent.click(screen.getByRole("button", { name: t("editorialRuns.dialog.inputs.add") }));
    expect(startButton()).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: t("editorialRuns.dialog.inputs.remove", { number: 3 }) }));
    expect(screen.queryByRole("group", { name: t("editorialRuns.dialog.inputs.item", { number: 3 }) })).toBeNull();
    expect(startButton()).toBeEnabled();

    fireEvent.click(startButton());
    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
    expect(onStart.mock.calls[0][0].inputs).toEqual({
      annotations: true,
      feedback: [
        { source: "real-reader", name: "Anna, beta reader", text: "The bell scene drags.", quote: "the bell rang", protect: true },
        { source: "author", text: "Keep Mira's silence." },
      ],
    });
  });
});
