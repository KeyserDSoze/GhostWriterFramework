import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { builtinAuditors, builtinReaderPersonas, builtinTeamProfiles, mergeAuditors, resolveEditorialConfig, type EditorialRunRequest, type OutlineChapterEntry, type TeamProfile } from "narrarium-engine";
import i18n from "@/i18n";
import "@/i18n/editorial";
import { EditorialRunDialog, type EditorialRedoDialogProps, type EditorialRedoResult, type EditorialRunDialogProps } from "@/components/editorial/EditorialRunDialog";
import type { EditorialFormField } from "@/editorial/form";
import { PROBLEMS_LISTED, listProblems } from "@/editorial/problemList";
import type { LastLoop } from "@/editorial/redoLoop";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";
import { accessibilityProblems } from "./helpers/a11y";

// When the start is disabled the launcher says what is wrong, in words, under the lead sentence: each problem as «field: the problem» (the first five, then «and N more»), each one a button that
// moves the focus to its field. The same in the quick loop and in the loops for several chapters, where some problems exist only there («Choose at least one chapter»). A form without problems shows none.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", activeBranch: "main", addedAt: "2026-11-21T00:00:00.000Z" };
const entry = (number: number, title: string): OutlineChapterEntry => ({ number, path: `outline/chapters/${String(number).padStart(3, "0")}.md`, title, body: "What happens.", origin: "author", contentDigest: `d${number}`, intact: false, frontmatter: {} });
const ENTRIES = [entry(1, "The Gate"), entry(2, "The Harbour"), entry(3, "The Vault")];
const CHAPTERS = [{ number: 1, title: "The Gate", slug: "001-the-gate", scenes: [{ slug: "001-arrival", title: "Arrival" }] }];
const READERS = builtinReaderPersonas("en");
const AUDITORS = mergeAuditors({ builtins: builtinAuditors("en"), book: [] });
/** The built-in voices and fifteen more of the author's own Provocateurs: ticking them all is more than a run may name (16). */
const EXTRA = Array.from({ length: 15 }, (_unused, index): TeamProfile => ({ ...builtinTeamProfiles("en").find((profile) => profile.slug === "subversive")!, id: `provocateur:custom:extra-${index}`, slug: `extra-${index}`, name: `Extra voice ${index}`, builtin: false }));
const TEAM = [...builtinTeamProfiles("en"), ...EXTRA];

function show(props: Partial<EditorialRunDialogProps> = {}) {
  const onStart = vi.fn<EditorialRunDialogProps["onStart"]>(async () => ({}));
  const onStartMany = vi.fn<(requests: EditorialRunRequest[]) => Promise<EditorialRedoResult>>(async () => ({}));
  render(
    <MemoryRouter>
      <EditorialRunDialog open onOpenChange={vi.fn()} book={BOOK} entries={ENTRIES} chapters={CHAPTERS} team={TEAM} readers={READERS} auditors={AUDITORS} language="en" onStart={onStart} onStartMany={onStartMany} {...props} />
    </MemoryRouter>,
  );
  return { onStart, onStartMany, dialog: screen.getByRole("dialog", { name: t("editorialRuns.dialog.title") }) };
}

const presetRadio = (id: string) => screen.getByRole("radio", { name: t(`editorialRuns.preset.${id}.label`) }) as HTMLInputElement;
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (element: HTMLElement, value: string) => fireEvent.change(element, { target: { value } });
const startButton = (name = t("editorialRuns.dialog.start")) => screen.getByRole("button", { name }) as HTMLButtonElement;
const problemsBlock = () => document.querySelector<HTMLElement>("[data-editorial-problems]");
const listed = () => within(problemsBlock()!).queryAllByRole("listitem").map((item) => item.textContent?.trim() ?? "");
const link = (text: string | RegExp) => within(problemsBlock()!).getByRole("button", { name: text });
const feedbackItem = (number: number) => screen.getByRole("group", { name: t("editorialRuns.dialog.inputs.item", { number }) });

/** What the launcher says of each field, in each language (the names of the fields, as the lines of the list say them). */
const FIELD = {
  en: { scope: "On what", objective: "Objective", participants: "Participants", maxCalls: "Calls at most", maxCost: "Cost at most", feedback: "Feedback 1" },
  it: { scope: "Su quale parte", objective: "Obiettivo", participants: "Partecipanti", maxCalls: "Chiamate al massimo", maxCost: "Costo massimo", feedback: "Parere 1" },
} as const;

beforeEach(async () => {
  await i18n.changeLanguage("en");
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [BOOK] } });
});

afterEach(async () => {
  cleanup();
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe("the order and the length of the list", () => {
  const line = (field: EditorialFormField, text: string) => ({ field, text });

  it("puts what has no field first, then the fields as the form has them, drops a sentence said twice, and lists five at most", () => {
    expect(PROBLEMS_LISTED).toBe(5);
    const everything = [line("maxCost", "m"), line("feedback", "f"), line("participants", "p"), line("objective", "o"), line("scope", "s"), line("general", "g"), line("maxCalls", "c"), line("objective", "o"), line("targets", "t")];
    const { shown, more } = listProblems(everything);
    expect(shown.map((entry) => entry.text)).toEqual(["g", "s", "o", "t", "p"]);
    expect(more).toBe(3);
    expect(listProblems(everything.slice(0, 3))).toEqual({ shown: [line("participants", "p"), line("feedback", "f"), line("maxCost", "m")], more: 0 });
    expect(listProblems([])).toEqual({ shown: [], more: 0 });
    // The same words for two fields are two lines; the same words for the same field are one.
    expect(listProblems([line("rounds", "x"), line("readerRounds", "x"), line("rounds", "x")]).shown).toHaveLength(2);
  });

  it("tells apart problems of the same field that are about different things (two items of feedback, two criteria), though they say the same", () => {
    const same = [{ field: "feedback" as const, text: "x", id: "0:text" }, { field: "feedback" as const, text: "x", id: "1:text" }, { field: "feedback" as const, text: "x", id: "1:text" }];
    expect(listProblems(same).shown.map((entry) => entry.id)).toEqual(["0:text", "1:text"]);
  });

  it("keeps the order of the engine for what is in the same field", () => {
    expect(listProblems([line("participants", "b"), line("participants", "a")]).shown.map((entry) => entry.text)).toEqual(["b", "a"]);
  });
});

describe.each(["en", "it"] as const)("what is wrong, said under the lead sentence (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  /** Six things wrong at once: nothing chosen to work on, an objective that is too long, too many Provocateurs, an empty feedback, no calls ("0") and a negative cost. */
  function sixProblems() {
    const view = show();
    type(field(t("editorialRuns.dialog.objective.label")), "x".repeat(4001));
    const provocateurs = within(document.querySelector<HTMLElement>('[data-editorial-family="provocateur"]')!);
    for (const voice of EXTRA) fireEvent.click(provocateurs.getByRole("checkbox", { name: voice.name }));
    const asked = provocateurs.getAllByRole("checkbox").filter((box) => (box as HTMLInputElement).checked).length;
    fireEvent.click(screen.getByRole("button", { name: t("editorialRuns.dialog.inputs.add") }));
    type(field(t("editorialRuns.dialog.budget.maxCalls")), "0");
    type(field(t("editorialRuns.dialog.budget.maxCost", { currency: "USD" })), "-3");
    return { ...view, asked };
  }

  it("lists the first five in the words of the language, each as «field: the problem», and says how many more there are", () => {
    const { asked } = sixProblems();
    expect(asked, "more Provocateurs than a run may name").toBeGreaterThan(16);
    expect(startButton()).toBeDisabled();
    const block = problemsBlock()!;
    expect(block).toHaveTextContent(t("editorialRuns.dialog.problems"));
    const names = FIELD[language];
    expect(listed()).toEqual([
      `${names.scope}: ${t("editorialRuns.problems.scope")}`,
      `${names.objective}: ${t("editorialRuns.problems.objective", { max: 4000 })}`,
      `${names.participants}: ${t("editorialRuns.problems.tooMany", { kind: t("editorialRuns.problems.kinds.provocateurs"), count: asked, max: 16 })}`,
      `${names.feedback}: ${t("editorialRuns.problems.feedbackText")}`,
      `${names.maxCalls}: ${t("editorialRuns.problems.maxCalls", { min: 1, max: 5000 })}`,
      t("editorialRuns.dialog.problemsMore", { count: 1 }),
    ]);
    // The start button is described by the whole of it.
    expect(document.getElementById(startButton().getAttribute("aria-describedby") ?? "")).toBe(block);
  });

  it("lists every item of feedback that is wrong, each leading to its own text", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: t("editorialRuns.dialog.inputs.add") }));
    fireEvent.click(screen.getByRole("button", { name: t("editorialRuns.dialog.inputs.add") }));
    fireEvent.click(presetRadio("book-review"));
    const names = [t("editorialRuns.dialog.inputs.item", { number: 1 }), t("editorialRuns.dialog.inputs.item", { number: 2 })];
    expect(listed()).toEqual(names.map((name) => `${name}: ${t("editorialRuns.problems.feedbackText")}`));
    fireEvent.click(link(new RegExp(`^${names[1]}:`)));
    expect(document.activeElement).toBe(within(feedbackItem(2)).getByLabelText(t("editorialRuns.dialog.inputs.text")));
    type(document.activeElement as HTMLElement, "Keep the harbour.");
    expect(listed()).toEqual([`${names[0]}: ${t("editorialRuns.problems.feedbackText")}`]);
  });

  it("each problem is a button that moves the focus to its field", () => {
    sixProblems();
    const names = FIELD[language];
    fireEvent.click(link(new RegExp(`^${names.scope}:`)));
    expect(document.activeElement).toBe(screen.getByLabelText(t("editorialRuns.dialog.scope.chapter")));
    fireEvent.click(link(new RegExp(`^${names.objective}:`)));
    expect(document.activeElement).toBe(field(t("editorialRuns.dialog.objective.label")));
    fireEvent.click(link(new RegExp(`^${names.participants}:`)));
    const active = document.activeElement as HTMLInputElement;
    expect(active.type).toBe("checkbox");
    expect(active.checked).toBe(true);
    expect(active.closest('[data-editorial-family="provocateur"]')).not.toBeNull();
    fireEvent.click(link(new RegExp(`^${names.feedback}:`)));
    expect(document.activeElement).toBe(within(feedbackItem(1)).getByLabelText(t("editorialRuns.dialog.inputs.text")));
    fireEvent.click(link(new RegExp(`^${names.maxCalls}:`)));
    expect(document.activeElement).toBe(field(t("editorialRuns.dialog.budget.maxCalls")));
  });

  it("shows the others as the first ones are fixed, and nothing at all when nothing is wrong", () => {
    sixProblems();
    type(field(t("editorialRuns.dialog.budget.maxCalls")), "");
    expect(listed()).toHaveLength(5);
    expect(listed()[listed().length - 1]).toBe(`${FIELD[language].maxCost}: ${t("editorialRuns.problems.maxCost")}`);
    fireEvent.click(link(new RegExp(`^${FIELD[language].maxCost}:`)));
    expect(document.activeElement).toBe(field(t("editorialRuns.dialog.budget.maxCost", { currency: "USD" })));
    type(field(t("editorialRuns.dialog.budget.maxCost", { currency: "USD" })), "");
    type(field(t("editorialRuns.dialog.objective.label")), "Darker.");
    type(screen.getByLabelText(t("editorialRuns.dialog.scope.chapter")), "2");
    fireEvent.click(within(feedbackItem(1)).getByRole("button", { name: t("editorialRuns.dialog.inputs.remove", { number: 1 }) }));
    const provocateurs = within(document.querySelector<HTMLElement>('[data-editorial-family="provocateur"]')!);
    for (const voice of EXTRA.slice(0, 2)) fireEvent.click(provocateurs.getByRole("checkbox", { name: voice.name }));
    expect(startButton()).toBeEnabled();
    expect(problemsBlock()).toBeNull();
    expect(screen.queryByText(t("editorialRuns.dialog.problems"))).toBeNull();
  });

  it("says the problems of the budget where the author can reach them, and the buttons are as big as a finger", () => {
    show();
    fireEvent.click(presetRadio("book-review"));
    expect(problemsBlock()).toBeNull();
    type(field(t("editorialRuns.dialog.budget.maxCalls")), "5001");
    type(field(t("editorialRuns.dialog.budget.maxCost", { currency: "USD" })), "abc");
    const names = FIELD[language];
    expect(listed()).toEqual([
      `${names.maxCalls}: ${t("editorialRuns.problems.maxCalls", { min: 1, max: 5000 })}`,
      `${names.maxCost}: ${t("editorialRuns.problems.maxCost")}`,
    ]);
    for (const button of within(problemsBlock()!).getAllByRole("button")) {
      expect(button.className).toMatch(/min-h-11/);
      expect(button.className).not.toMatch(/text-\[|text-xs/);
    }
    fireEvent.click(link(new RegExp(`^${names.maxCost}:`)));
    expect(document.activeElement).toBe(field(t("editorialRuns.dialog.budget.maxCost", { currency: "USD" })));
  });

  it("is accessible: every button has its name, the list is a list and no id is used twice", () => {
    const { dialog } = sixProblems();
    expect(within(problemsBlock()!).getByRole("list")).toBeInTheDocument();
    expect(accessibilityProblems(dialog)).toEqual([]);
  });
});

describe.each(["en", "it"] as const)("in the loops for several chapters (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("says «choose at least one chapter» where the chapters are chosen, and the button goes there", () => {
    show();
    fireEvent.click(screen.getByRole("radio", { name: t("editorialRuns.dialog.chapters.mode.some.label") }));
    expect(startButton(t("editorialRuns.dialog.start"))).toBeDisabled();
    expect(listed()).toEqual([`${FIELD[language].scope}: ${t("editorialRuns.dialog.chapters.noneChosen")}`]);
    fireEvent.click(link(new RegExp(`^${FIELD[language].scope}:`)));
    const first = within(screen.getByRole("group", { name: t("editorialRuns.dialog.chapters.list.legend") })).getAllByRole("checkbox")[0];
    expect(document.activeElement).toBe(first);
    fireEvent.click(first);
    expect(problemsBlock()).toBeNull();
    // The problems of the form are said there too, with what the chapters share.
    type(field(t("editorialRuns.dialog.budget.maxCalls")), "0");
    expect(listed()).toEqual([`${FIELD[language].maxCalls}: ${t("editorialRuns.problems.maxCalls", { min: 1, max: 5000 })}`]);
    fireEvent.click(link(new RegExp(`^${FIELD[language].maxCalls}:`)));
    expect(document.activeElement).toBe(field(t("editorialRuns.dialog.budget.maxCalls")));
  });
});

// ─── The quick loop ──────────────────────────────────────────────────────────

function lastLoop(): LastLoop {
  const { config, problems } = resolveEditorialConfig({
    request: { preset: "chapter-design", scope: { kind: "chapter", ref: "chapter:2", chapter: 2, label: "Chapter 2: The Harbour" }, rounds: { count: 3, mode: "up-to" }, participants: { provocateurs: ["subversive"], guardians: [], readers: ["standard-general"] } },
    runId: "run-aaaaaaaa",
    now: "2026-11-28T09:30:00.000Z",
    createdBy: "author",
  });
  expect(problems).toEqual([]);
  return { runId: "run-aaaaaaaa", config, createdAt: config.createdAt };
}

describe.each(["en", "it"] as const)("in the quick loop (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("lists what is wrong with the settings, and the buttons go to them", () => {
    const props: EditorialRedoDialogProps = { open: true, onOpenChange: vi.fn(), book: BOOK, entries: ENTRIES, chapters: CHAPTERS, team: TEAM, readers: READERS, auditors: AUDITORS, language: "en", redo: { targets: [{ kind: "entry", number: 2 }], last: lastLoop() }, onStartRedo: vi.fn(async () => ({})) };
    render(<MemoryRouter><EditorialRunDialog {...props} /></MemoryRouter>);
    expect(problemsBlock()).toBeNull();
    type(field(t("editorialRuns.dialog.budget.maxCalls")), "0");
    type(field(t("editorialRuns.dialog.objective.label")), "x".repeat(4001));
    const names = FIELD[language];
    expect(listed()).toEqual([
      `${names.objective}: ${t("editorialRuns.problems.objective", { max: 4000 })}`,
      `${names.maxCalls}: ${t("editorialRuns.problems.maxCalls", { min: 1, max: 5000 })}`,
    ]);
    fireEvent.click(link(new RegExp(`^${names.maxCalls}:`)));
    expect(document.activeElement).toBe(field(t("editorialRuns.dialog.budget.maxCalls")));
    fireEvent.click(link(new RegExp(`^${names.objective}:`)));
    expect(document.activeElement).toBe(field(t("editorialRuns.dialog.objective.label")));
    expect(accessibilityProblems(screen.getByRole("dialog", { name: t("editorialRuns.redo.title") }))).toEqual([]);
  });
});
