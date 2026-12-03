import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { useEffect } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AutopilotActivity } from "narrarium-engine";

const mocks = vi.hoisted(() => ({ runtime: null as unknown as ReturnType<typeof import("./helpers/quickCommands").makeRuntime>, toast: vi.fn(), save: vi.fn(async () => true), structureLoads: [] as string[] }));

vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => mocks.runtime }));
vi.mock("@/drive/useSettings", () => ({ useSettings: () => ({ save: mocks.save }) }));
vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }), toast: mocks.toast }));
vi.mock("@/hooks/useBookStructure", () => ({ useBookStructure: (bookId: string) => { mocks.structureLoads.push(bookId); return {}; } }));

import i18n from "@/i18n";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { AutopilotDock } from "@/components/autopilot/AutopilotDock";
import { LastDone } from "@/components/autopilot/live/LastDone";
import { FollowAlong } from "@/components/autopilot/follow/FollowAlong";
import { FOLLOW_IDLE_MS, FOLLOW_LOOK_MS } from "@/autopilot/followPolicy";
import { useAutopilotStore } from "@/autopilot/store";
import { useBooksStore } from "@/store/booksStore";
import { useSaveStore } from "@/store/saveStore";
import { useSettingsStore } from "@/store/settingsStore";
import { useUiStore } from "@/store/uiStore";
import { DEFAULT_SETTINGS } from "@/types/settings";
import { activityOf, runningStep, seedRun } from "./helpers/autopilotBand";
import { makeRuntime, t } from "./helpers/quickCommands";

const BOOK = "book-1";
const CHAPTERS = [
  { slug: "001-the-glass-harbor", paragraphs: [{ number: "001" }, { number: "002" }] },
  { slug: "002-low-tide", paragraphs: [{ number: "001" }] },
];
const WRITING_1 = runningStep("write", "Writing scene 1 of chapter 1", { chapterNumber: 1, sceneNumber: 1 });
const WRITING_2 = runningStep("write", "Writing scene 1 of chapter 2", { id: "live-write-2", chapterNumber: 2, sceneNumber: 1 });
const SCENE_1 = `/app/books/${BOOK}/chapters/001-the-glass-harbor/paragraphs/001`;
const SCENE_2_1 = `/app/books/${BOOK}/chapters/002-low-tide/paragraphs/001`;

const finishedAt = (seconds: number) => new Date(Date.parse("2026-11-21T10:00:00.000Z") + seconds * 1000).toISOString();
const done = (id: string, patch: Partial<AutopilotActivity>) => activityOf("write", { id, title: id, startedAt: finishedAt(0), endedAt: finishedAt(10), ...patch });

function structure() {
  useBooksStore.setState({ structures: { [BOOK]: { chapters: CHAPTERS } as never } });
}

/** The step the autopilot does now. */
const running = (activity: AutopilotActivity | null) => act(() => { useAutopilotStore.setState((state) => ({ live: { ...state.live, [BOOK]: activity ? { activity, characters: 0, preview: "" } : null } })); });

beforeAll(async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  await loadAutopilotTranslations();
});

beforeEach(async () => {
  await i18n.changeLanguage("en");
  mocks.runtime = makeRuntime();
  mocks.structureLoads.length = 0;
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), onchange: null, dispatchEvent: vi.fn() })) as never;
});

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  document.body.innerHTML = "";
  useAutopilotStore.setState({ views: {}, summaries: {}, live: {}, feed: [], dockOpen: false, pageDockOpen: false, dockTab: "live", dockFocusBook: null, whereIntent: null, follow: null });
  useBooksStore.setState({ structures: {} });
  useSaveStore.setState({ current: null });
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  useUiStore.setState({ autopilotText: "full" });
  await i18n.changeLanguage("en");
});

describe("«Follow» on a step that is over", () => {
  const rows = () => within(document.querySelector("[data-last-done]") as HTMLElement);

  it("is a link to the page the step concerned, on each row of «Last done», named after where it leads", () => {
    structure();
    seedRun({ activities: [
      done("scene", { chapterNumber: 1, sceneNumber: 2, title: "Scene 2 of chapter 1" }),
      done("review", { task: "director-review", chapterNumber: 2, title: "The director reviews chapter 2" }),
      done("plan", { task: "plan", title: "The plan" }),
    ], live: null });
    render(<MemoryRouter><LastDone bookId={BOOK} /></MemoryRouter>);

    const follow = rows().getAllByRole("link", { name: /^Follow «.*»: open / });
    expect(follow.map((link) => link.getAttribute("href"))).toEqual([`/app/books/${BOOK}/planning`, `/app/books/${BOOK}/chapters/002-low-tide`, `/app/books/${BOOK}/chapters/001-the-glass-harbor/paragraphs/002`]);
    expect(follow.map((link) => link.getAttribute("aria-label"))).toEqual(["Follow «The plan»: open the Synopsis", "Follow «The director reviews chapter 2»: open chapter 2", "Follow «Scene 2 of chapter 1»: open scene 2 of chapter 1"]);
    // The step itself still leads to the Autopilot page.
    expect(rows().getAllByRole("link", { name: /The director reviews chapter 2/ })[0].getAttribute("href")).toContain("/autopilot#task-");
  });

  it("is in the language of the author, with the same links", async () => {
    await i18n.changeLanguage("it");
    structure();
    seedRun({ activities: [done("scene", { chapterNumber: 1, sceneNumber: 2, title: "Scena 2" })], live: null });
    render(<MemoryRouter><LastDone bookId={BOOK} /></MemoryRouter>);
    expect(rows().getByRole("link", { name: "Segui «Scena 2»: apri la scena 2 del capitolo 1" }).getAttribute("href")).toBe(`/app/books/${BOOK}/chapters/001-the-glass-harbor/paragraphs/002`);
  });

  it("falls back to the entry of the chapter in the Synopsis while the book does not have the chapter", () => {
    seedRun({ activities: [done("scene", { chapterNumber: 3, sceneNumber: 1 })], live: null });
    render(<MemoryRouter><LastDone bookId={BOOK} /></MemoryRouter>);
    expect(rows().getByRole("link", { name: /^Follow «.*»: open / }).getAttribute("href")).toBe(`/app/books/${BOOK}/planning#outline-chapter-3`);
  });
});

describe("«Follow» and «Follow along» on the card of the live panel", () => {
  const dock = () => within(screen.getByRole("region", { name: t("autopilot.dockTitle") }));

  it("open the page of the step that runs now, and turn the mode on and off, the toggle saying which it is", () => {
    structure();
    seedRun({ status: "running", running: true, live: { activity: WRITING_1 } });
    useAutopilotStore.setState({ dockOpen: true, dockTab: "book" });
    render(<MemoryRouter initialEntries={[`/app/books/${BOOK}/chapters/001-the-glass-harbor`]}><AutopilotDock /></MemoryRouter>);

    const link = dock().getByRole("link", { name: /^Follow: scene 1 of chapter 1$/ });
    expect(link.getAttribute("href")).toBe(SCENE_1);
    const toggle = dock().getByRole("button", { name: "Follow along" });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(toggle.getAttribute("aria-describedby")).toBeTruthy();
    expect(document.getElementById(toggle.getAttribute("aria-describedby")!)?.textContent).toBe(t("autopilot.follow.alongHint"));

    fireEvent.click(toggle);
    expect(useAutopilotStore.getState().follow).toEqual({ bookId: BOOK });
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(toggle);
    expect(useAutopilotStore.getState().follow).toBeNull();
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
  });

  it("show «Follow» for the last step of a book that is not at work, and no mode to turn on", () => {
    structure();
    seedRun({ status: "completed", live: null, activities: [done("scene", { chapterNumber: 2, sceneNumber: 1 })] });
    useAutopilotStore.setState({ dockOpen: true, dockTab: "book" });
    render(<MemoryRouter><AutopilotDock /></MemoryRouter>);
    expect(dock().getByRole("link", { name: /^Follow: scene 1 of chapter 2$/ }).getAttribute("href")).toBe(SCENE_2_1);
    expect(dock().queryByRole("button", { name: "Follow along" })).toBeNull();
  });

  it("show nothing for a book that has not done a step", () => {
    seedRun({ status: "idle", live: null, activities: [] });
    useAutopilotStore.setState({ dockOpen: true, dockTab: "book" });
    render(<MemoryRouter><AutopilotDock /></MemoryRouter>);
    expect(document.querySelector("[data-follow-actions]")).toBeNull();
  });
});

/** The address, and how the page got there (a step of the history, or the place of one). */
function Where({ log }: { log: Array<{ path: string; type: string }> }) {
  const location = useLocation();
  const type = useNavigationType();
  const navigate = useNavigate();
  useEffect(() => { log.push({ path: `${location.pathname}${location.search}`, type }); }, [location, type, log]);
  return (
    <>
      <button type="button" onClick={() => navigate(`/app/books/${BOOK}/director`)}>Go elsewhere</button>
      <button type="button" onClick={() => navigate(SCENE_1)}>Go to the page of the step</button>
    </>
  );
}

describe("«Follow along»", () => {
  const log: Array<{ path: string; type: string }> = [];
  const at = () => log[log.length - 1]?.path;
  const strip = () => screen.getByRole("region", { name: "Follow along" });
  /** What the strip says, as the eye reads it (the polite voice for a screen reader says the same again, hidden). */
  const said = () => strip().querySelector("p")?.textContent ?? "";
  const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(FOLLOW_LOOK_MS + 10); });

  async function follow(start = `/app/books/${BOOK}/planning`, step: AutopilotActivity | null = WRITING_1) {
    vi.useFakeTimers();
    structure();
    seedRun({ status: "running", running: true, live: step ? { activity: step } : null });
    useAutopilotStore.setState({ follow: { bookId: BOOK } });
    log.length = 0;
    render(<MemoryRouter initialEntries={[start]}><Where log={log} /><FollowAlong bookId={BOOK} /></MemoryRouter>);
    await settle();
  }

  it("goes to the page of the step the autopilot does, as one step of the history, and the next ones take its place", async () => {
    await follow();
    expect(at()).toBe(SCENE_1);
    expect(log.map((entry) => entry.type)).toEqual(["POP", "PUSH"]);

    await running(WRITING_2);
    await settle();
    expect(at()).toBe(SCENE_2_1);
    expect(log[log.length - 1].type).toBe("REPLACE");
    expect(said()).toBe("Following the autopilot: scene 1 of chapter 2");
    expect(within(strip()).getByRole("status").textContent).toBe("Following the autopilot: now on scene 1 of chapter 2.");
  });

  it("loads the chapters of the book it follows, wherever the author is", async () => {
    await follow();
    expect(mocks.structureLoads).toContain(BOOK);
  });

  it("stays on a page that is already the one the step leads to, whatever its place in the page", async () => {
    await follow(SCENE_1);
    expect(log.map((entry) => entry.path)).toEqual([SCENE_1]);
    await follow(`/app/books/${BOOK}/planning`, runningStep("plan", "Planning", { id: "live-plan" }));
    cleanup();
    await follow(`/app/books/${BOOK}/planning`, runningStep("summarize-imported", "Summarizing the chapter", { id: "live-entry", chapterNumber: 1 }));
    expect(log.map((entry) => entry.path)).toEqual([`/app/books/${BOOK}/planning`]);
  });

  it("never moves a page that has changes that were not saved: it says so and offers to go, which the author does when they choose", async () => {
    useSaveStore.setState({ current: { dirty: true, save: () => true } });
    await follow();
    expect(at()).toBe(`/app/books/${BOOK}/planning`);
    expect(within(strip()).getByText("You have unsaved changes here, so the page stays.")).toBeTruthy();
    const go = within(strip()).getByRole("button", { name: "Go to scene 1 of chapter 1" });

    // Time does not make it move; the author's tap does, and it is not taken for the author leaving.
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(at()).toBe(`/app/books/${BOOK}/planning`);
    fireEvent.click(go);
    await settle();
    expect(at()).toBe(SCENE_1);
    expect(useAutopilotStore.getState().follow).toEqual({ bookId: BOOK });
    expect(within(strip()).queryByRole("button", { name: /^Go to/ })).toBeNull();
  });

  it("goes when the changes were saved", async () => {
    useSaveStore.setState({ current: { dirty: true, save: () => true } });
    await follow();
    useSaveStore.setState({ current: { dirty: false, save: () => true } });
    await settle();
    expect(at()).toBe(SCENE_1);
  });

  it("does not move the page while the author types, and goes when they stop", async () => {
    document.body.insertAdjacentHTML("beforeend", "<textarea id='note'></textarea>");
    const field = document.getElementById("note") as HTMLTextAreaElement;
    field.focus();
    await follow();
    expect(at()).toBe(`/app/books/${BOOK}/planning`);
    expect(within(strip()).getByText("You are typing, so the page stays.")).toBeTruthy();
    expect(document.activeElement).toBe(field);

    field.blur();
    await settle();
    expect(at()).toBe(SCENE_1);
  });

  it("does not move the page under a window that is open, and goes when it closes", async () => {
    document.body.insertAdjacentHTML("beforeend", "<div role='dialog' id='window'></div>");
    await follow();
    expect(at()).toBe(`/app/books/${BOOK}/planning`);
    expect(within(strip()).getByText("A window is open, so the page stays.")).toBeTruthy();
    document.getElementById("window")?.remove();
    await settle();
    expect(at()).toBe(SCENE_1);
  });

  it("leaves the page alone for a moment after the author touched it (a key, a pointer, a wheel, a finger), and does not say it is held", async () => {
    await follow(`/app/books/${BOOK}/planning`, null);
    fireEvent.keyDown(document.body, { key: "a" });
    await running(WRITING_1);
    await act(async () => { await vi.advanceTimersByTimeAsync(FOLLOW_IDLE_MS - 600); });
    expect(at()).toBe(`/app/books/${BOOK}/planning`);
    expect(within(strip()).queryByRole("button", { name: /^Go to/ })).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(1_200); });
    expect(at()).toBe(SCENE_1);
  });

  it("never takes the focus: it stays where it was, and the move is said politely", async () => {
    document.body.insertAdjacentHTML("beforeend", "<button id='mine'>Mine</button>");
    const mine = document.getElementById("mine") as HTMLButtonElement;
    mine.focus();
    await follow();
    expect(at()).toBe(SCENE_1);
    expect(document.activeElement).toBe(mine);
    expect(within(strip()).getByRole("status").textContent).toContain("now on scene 1 of chapter 1");
  });

  it("stops with one tap, and the page stays where it is when the autopilot goes on", async () => {
    await follow();
    const stop = within(strip()).getByRole("button", { name: "Stop following" });
    fireEvent.click(stop);
    expect(useAutopilotStore.getState().follow).toEqual({ bookId: BOOK, stopped: "stopped" });
    expect(said()).toBe("Stopped following the autopilot.");
    // The same button, now to close what says it.
    expect(within(strip()).getByRole("button", { name: "Close" })).toBe(stop);

    await running(WRITING_2);
    await settle();
    expect(at()).toBe(SCENE_1);

    fireEvent.click(stop);
    expect(useAutopilotStore.getState().follow).toBeNull();
  });

  it("stops by itself, and says so, when the author goes somewhere else: it would only pull them back", async () => {
    await follow();
    fireEvent.click(screen.getByRole("button", { name: "Go elsewhere" }));
    await settle();
    expect(at()).toBe(`/app/books/${BOOK}/director`);
    expect(useAutopilotStore.getState().follow).toEqual({ bookId: BOOK, stopped: "moved-away" });
    expect(said()).toBe("You went to another page: stopped following the autopilot.");

    await running(WRITING_2);
    await settle();
    expect(at()).toBe(`/app/books/${BOOK}/director`);
  });

  it("goes on when the author takes the link «Follow» of the panel to the page the autopilot works on: that is not going elsewhere", async () => {
    await follow(`/app/books/${BOOK}/planning`, null);
    // The author has just touched the page, so it waits for them; they take the link of the panel to where the step leads.
    fireEvent.keyDown(document.body, { key: "a" });
    await running(WRITING_1);
    fireEvent.click(screen.getByRole("button", { name: "Go to the page of the step" }));
    await settle();
    expect(at()).toBe(SCENE_1);
    expect(useAutopilotStore.getState().follow).toEqual({ bookId: BOOK });
    // It is still following: when the author has left the page alone for a moment, the next step takes the page along.
    await running(WRITING_2);
    await act(async () => { await vi.advanceTimersByTimeAsync(FOLLOW_IDLE_MS + FOLLOW_LOOK_MS); });
    expect(at()).toBe(SCENE_2_1);
  });

  it("goes on when the link «Follow» lands on the page of a step the run has just left: the run moved on while the page was changing", async () => {
    await follow(`/app/books/${BOOK}/planning`, null);
    fireEvent.keyDown(document.body, { key: "a" });
    await running(WRITING_1);
    await running(WRITING_2);
    fireEvent.click(screen.getByRole("button", { name: "Go to the page of the step" }));
    await settle();
    expect(at()).toBe(SCENE_1);
    expect(useAutopilotStore.getState().follow).toEqual({ bookId: BOOK });
  });

  it("stops by itself when the run is over, and what says it goes by itself after a while", async () => {
    await follow();
    act(() => { useAutopilotStore.setState((state) => ({ summaries: { ...state.summaries, [BOOK]: { ...state.summaries[BOOK], status: "completed" } } })); });
    expect(useAutopilotStore.getState().follow).toEqual({ bookId: BOOK, stopped: "ended" });
    expect(said()).toBe("The autopilot is done: stopped following.");
    await act(async () => { await vi.advanceTimersByTimeAsync(10_100); });
    expect(useAutopilotStore.getState().follow).toBeNull();
  });

  it("keeps what says why it stopped for as long as the author is in it", async () => {
    await follow();
    fireEvent.click(within(strip()).getByRole("button", { name: "Stop following" }));
    within(strip()).getByRole("button", { name: "Close" }).focus();
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(useAutopilotStore.getState().follow).toEqual({ bookId: BOOK, stopped: "stopped" });
  });

  it("says that it waits for the first step of a book that has not begun one", async () => {
    await follow(`/app/books/${BOOK}/planning`, null);
    seedRun({ status: "running", live: null, activities: [] });
    expect(said()).toBe("Following the autopilot: it has not started a step yet.");
    expect(at()).toBe(`/app/books/${BOOK}/planning`);
  });

  it("is named, in both languages, as the strip that follows the autopilot and as the way to stop it", async () => {
    await follow();
    expect(strip().getAttribute("data-follow-along")).toBe("on");
    cleanup();
    await i18n.changeLanguage("it");
    await follow();
    expect(within(screen.getByRole("region", { name: "Segui in diretta" })).getByRole("button", { name: "Smetti di seguire" })).toBeTruthy();
  });
});
