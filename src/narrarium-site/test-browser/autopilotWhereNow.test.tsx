import { act, cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createAutopilotState, summarizeAutopilotState, type AutopilotState, type AutopilotStateSummary } from "narrarium-engine";

const mocks = vi.hoisted(() => ({ book: null as unknown, runtime: null as unknown as ReturnType<typeof import("./helpers/quickCommands").makeRuntime>, toast: vi.fn(), save: vi.fn(async () => true) }));

vi.mock("@/hooks/useBookStructure", () => ({ useBookStructure: () => ({ book: mocks.book, structure: undefined, loading: false, error: undefined, reload: vi.fn() }) }));
vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: "main", ready: true, ensuring: false, error: null }) }));
vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => mocks.runtime }));
vi.mock("@/drive/useSettings", () => ({ useSettings: () => ({ save: mocks.save }) }));
vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }), toast: mocks.toast }));

import i18n from "@/i18n";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { AutopilotDock } from "@/components/autopilot/AutopilotDock";
import { AutopilotPage } from "@/pages/AutopilotPage";
import { AutopilotHubPage } from "@/pages/AutopilotHubPage";
import { emptyView } from "@/autopilot/store";
import { useAutopilotStore } from "@/autopilot/store";
import { runsProgress, runsValueText, stepParts, whereNowText } from "@/autopilot/whereNow";
import { useSettingsStore } from "@/store/settingsStore";
import { useUiStore } from "@/store/uiStore";
import { DEFAULT_SETTINGS } from "@/types/settings";
import { longPlan } from "./helpers/autopilotFixtures";
import { freezeClock, runningStep, seedRun } from "./helpers/autopilotBand";
import { LOCAL_BOOK, T0, makeRuntime, t } from "./helpers/quickCommands";

const id = (n: number) => `run-${String(n).padStart(12, "0")}`;

/** A queue of 37 chapter-design runs: 26 over, the 27th in its third round, the Director deciding. */
function editorialQueue(): Partial<AutopilotState> {
  const queue = Array.from({ length: 37 }, (_, index) => ({ runId: id(index + 1), kind: "chapter" as const, chapter: index + 1, preset: "chapter-design", label: `Chapter ${index + 1}: T` }));
  return {
    editorial: {
      runs: queue.slice(26).map((unit) => unit.runId),
      done: queue.slice(0, 26).map((unit) => ({ runId: unit.runId, status: "approved" as const, at: T0, scope: unit.label, preset: "chapter-design", chapter: unit.chapter })),
      queue,
      current: { runId: id(27), phase: "decide", round: 3, rounds: 3 },
      purpose: "run",
      startedAt: T0,
      cursor: 0,
    },
  };
}

const summaryOf = (patch: Partial<AutopilotState>): AutopilotStateSummary => summarizeAutopilotState({ ...createAutopilotState(new Date(T0)), status: "running", phase: "write", ...patch }, {});

beforeAll(async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  await loadAutopilotTranslations();
});

beforeEach(async () => {
  await i18n.changeLanguage("en");
  mocks.runtime = makeRuntime();
  mocks.book = LOCAL_BOOK;
});

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  useAutopilotStore.setState({ views: {}, summaries: {}, live: {}, feed: [], dockOpen: false, pageDockOpen: false, dockTab: "live", whereIntent: null, server: { status: "disabled", info: null, message: null, books: [], updates: null, connection: null } });
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  useUiStore.setState({ autopilotText: "full" });
  await i18n.changeLanguage("en");
});

describe.each([
  ["en", "Now: chapter 27 · round 3 of 3 · the Director decides", "Runs on chapters: 26 of 37", "Runs done"],
  ["it", "Ora: capitolo 27 · giro 3 di 3 · il Direttore decide", "Giri su capitoli: 26 di 37", "Giri finiti"],
] as const)("where the autopilot is (%s)", (language, line, valueText, label) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("says the chapter, the round and the phase, and counts the runs that are over", () => {
    const summary = summaryOf(editorialQueue());
    expect(whereNowText(t, summary)).toBe(line);
    const runs = runsProgress(summary)!;
    expect(runs).toMatchObject({ done: 26, total: 37, approved: 26, about: "chapter" });
    expect(runsValueText(t, runs)).toBe(valueText);
  });

  it("the classic loop says its chapter and scene with the step", () => {
    const summary = summarizeAutopilotState({ ...createAutopilotState(new Date(T0)), status: "running", phase: "write", plan: { approved: true, rounds: 0, revisionNotes: [], readerReactions: [], readersDone: true, chapters: longPlan(12, 11) } }, { activity: { task: "write", chapterNumber: 12, sceneNumber: 3, status: "running" } });
    expect(whereNowText(t, summary)).toBe(language === "en" ? "Now: chapter 12, scene 3 · writing" : "Ora: capitolo 12, scena 3 · scrittura");
    expect(runsProgress(summary)).toBeNull();
  });

  it("says the whole book for a run of the book, and nothing when the summary does not say", () => {
    const book = summaryOf({ editorial: { runs: [id(1)], done: [], queue: [{ runId: id(1), kind: "book", preset: "synopsis" }], purpose: "run", startedAt: T0, cursor: 0 } });
    expect(whereNowText(t, book)).toBe(language === "en" ? "Now: the whole book" : "Ora: tutto il libro");
    expect(whereNowText(t, { current: undefined })).toBeNull();
    expect(stepParts(t, { kind: "chapter", chapter: 1, task: "unknown-task" as never })).toEqual([]);
  });

  it("the mini-player: a bar with what it counts, and where it is, instead of the chapters approved", () => {
    freezeClock();
    seedRun({ status: "running", running: true, dockOpen: true, chapters: longPlan(37, 0), statePatch: editorialQueue(), live: { activity: runningStep("editorial", "The editorial room works on chapter 27", { chapterNumber: 27 }) } });
    useAutopilotStore.setState({ dockTab: "book" });
    render(<MemoryRouter initialEntries={["/app/books/book-1"]}><AutopilotDock /></MemoryRouter>);
    const panel = screen.getByRole("region", { name: t("autopilot.dockTitle") });
    expect(within(panel).getByText(line)).toBeInTheDocument();
    const bar = within(panel).getByRole("progressbar", { name: t("autopilot.band.named", { label: label, context: t("autopilot.dockTitle") }) });
    expect(bar).toHaveAttribute("aria-valuenow", "26");
    expect(bar).toHaveAttribute("aria-valuemax", "37");
    expect(bar).toHaveAttribute("aria-valuetext", valueText);
    expect(within(panel).queryByRole("progressbar", { name: new RegExp(t("autopilot.progress.chapters")) })).not.toBeInTheDocument();
  });

  it("the band of the page: the same line and the same bar", () => {
    seedRun({ status: "running", running: true, chapters: longPlan(37, 0), statePatch: editorialQueue(), live: { activity: runningStep("editorial", "The editorial room works on chapter 27", { chapterNumber: 27 }) } });
    render(<MemoryRouter initialEntries={["/app/books/book-1/autopilot"]}><Routes><Route path="/app/books/:bookId/autopilot" element={<AutopilotPage />} /></Routes></MemoryRouter>);
    const band = document.querySelector<HTMLElement>("[data-autopilot-band]") as HTMLElement;
    expect(within(band).getByText(line)).toBeInTheDocument();
    expect(within(band).getByRole("progressbar", { name: label })).toHaveAttribute("aria-valuetext", valueText);
    expect(within(band).queryByRole("progressbar", { name: t("autopilot.progress.chapters") })).not.toBeInTheDocument();
  });
});

describe.each([
  ["en", "Now: chapter 27 · round 3 of 3 · the Director decides", "26 of 37 runs done"],
  ["it", "Ora: capitolo 27 · giro 3 di 3 · il Direttore decide", "26 di 37 giri finiti"],
] as const)("the card of the hub (%s)", (language, line, counted) => {
  it("counts the runs of the queue, not the chapters approved, and says where it is", async () => {
    await act(async () => { await i18n.changeLanguage(language); });
    const book = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only" as const, addedAt: T0 };
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [book], aiIntegrations: [{ id: "ai-1" } as never] } });
    const state = { ...createAutopilotState(new Date(T0)), status: "running" as const, phase: "write" as const, updatedAt: T0, plan: { approved: true, rounds: 0, revisionNotes: [], readerReactions: [], readersDone: true, chapters: longPlan(37, 0) }, ...editorialQueue() } as AutopilotState;
    const summary = summarizeAutopilotState(state);
    useAutopilotStore.setState({ views: { "book-1": { ...emptyView("book-1"), snapshot: { bookId: "book-1", state, summary, activities: [], live: null, running: true, host: null } } }, summaries: { "book-1": summary }, live: {}, feed: [] });
    render(<MemoryRouter initialEntries={["/app/autopilot"]}><AutopilotHubPage /></MemoryRouter>);
    const card = screen.getByRole("article", { name: "The Glass Harbor" });
    expect(within(card).getByText(counted)).toBeInTheDocument();
    expect(within(card).getByText(line)).toBeInTheDocument();
  });
});

describe("the classic loop keeps its bar of chapters approved", () => {
  it("shows the chapters approved and, beside it, where it is now", () => {
    freezeClock();
    seedRun({ status: "running", running: true, dockOpen: true, live: { activity: runningStep("write", "Writing scene 2 of chapter 5", { chapterNumber: 5, sceneNumber: 2 }) } });
    useAutopilotStore.setState({ dockTab: "book" });
    render(<MemoryRouter initialEntries={["/app/books/book-1"]}><AutopilotDock /></MemoryRouter>);
    const panel = screen.getByRole("region", { name: t("autopilot.dockTitle") });
    expect(within(panel).getByRole("progressbar", { name: t("autopilot.band.named", { label: t("autopilot.progress.chapters"), context: t("autopilot.dockTitle") }) })).toHaveAttribute("aria-valuenow", "4");
    expect(within(panel).getByText("Now: chapter 5")).toBeInTheDocument();
  });
});
