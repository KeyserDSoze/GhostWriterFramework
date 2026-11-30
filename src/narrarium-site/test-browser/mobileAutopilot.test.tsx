import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, RouterProvider, createMemoryRouter, useLocation } from "react-router-dom";
import { useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ runtime: null as unknown as ReturnType<typeof import("./helpers/quickCommands").makeRuntime>, toast: vi.fn(), save: vi.fn(async () => true), book: null as unknown }));

vi.mock("@/hooks/useBookStructure", () => ({ useBookStructure: () => ({ book: mocks.book, structure: undefined, loading: false, error: undefined, reload: vi.fn() }) }));
vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: "main", ready: true, ensuring: false, error: null }) }));
vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => mocks.runtime }));
vi.mock("@/drive/useSettings", () => ({ useSettings: () => ({ save: mocks.save }) }));
vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }), toast: mocks.toast }));

import i18n from "@/i18n";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { AssistantLauncher } from "@/components/assistant/AssistantLauncher";
import { AutopilotDock } from "@/components/autopilot/AutopilotDock";
import { AutopilotLauncher } from "@/components/autopilot/AutopilotLauncher";
import { useFloatingTools } from "@/components/layout/FloatingTools";
import { FloatingLayers } from "@/components/layout/FloatingLayers";
import { useBackGestureClose } from "@/components/layout/historyStep";
import { useAssistantStore } from "@/assistant/store";
import { useAutopilotStore } from "@/autopilot/store";
import { useDirtyNavigationGuard } from "@/hooks/useDirtyNavigationGuard";
import { useSaveStore } from "@/store/saveStore";
import { useSettingsStore } from "@/store/settingsStore";
import { useUiStore } from "@/store/uiStore";
import { DEFAULT_SETTINGS } from "@/types/settings";
import { AutopilotPage } from "@/pages/AutopilotPage";
import { longPlan, planOf, waitingPlanningOf } from "./helpers/autopilotFixtures";
import { runningStep, seedRun, stubWidth } from "./helpers/autopilotBand";
import { LOCAL_BOOK, makeRuntime, t } from "./helpers/quickCommands";

// Phase 2 of the mobile work. On the Live page of a phone the floating buttons stood over the tabs and the text, right above the bar of actions: they
// go into that bar. The mini-player covered most of a short phone: there it is a bottom sheet, with the focus kept in it, closed by Escape and by
// the back gesture. A sheet over the whole screen closes with the back gesture too, instead of leaving the page.

/** The screen: a phone (narrow, short, touch) or a computer. The layout asks with `matchMedia`. */
function screenOf(kind: "phone" | "computer") {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: kind === "phone" && /max-width|max-height|pointer:\s*coarse/.test(query),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }));
}

const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

// Changed on purpose (0.110.0): the name of the launcher says which autopilots run and how many wait ("Show what the autopilot is doing: 1 autopilot running (…)"): it is found by the words it starts with.
const launcherName = () => new RegExp(`^${t("autopilot.openDock")}`);

beforeAll(async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  await loadAutopilotTranslations();
});

beforeEach(async () => {
  await i18n.changeLanguage("en");
  mocks.runtime = makeRuntime();
  useUiStore.setState({ floatingHidden: false });
  useSaveStore.setState({ current: null });
  useAssistantStore.setState({ open: false });
});

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.restoreAllMocks();
  useAutopilotStore.setState({ views: {}, summaries: {}, live: {}, feed: [], dockOpen: false, pageDockOpen: false, dockTab: "live", dockFocusBook: null, whereIntent: null, server: { status: "disabled", info: null, message: null, books: [], updates: null, connection: null } });
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  useSaveStore.setState({ current: null });
  await i18n.changeLanguage("en");
});

describe("the floating buttons on a phone: one button that opens them", () => {
  function Body({ withBar = false }: { withBar?: boolean }) {
    return (
      <>
        <main><p>The page</p>{withBar && <div data-autopilot-bottom-bar><button type="button">Pause after this step</button></div>}</main>
        <FloatingLayers><AssistantLauncher /></FloatingLayers>
      </>
    );
  }
  const Page = ({ withBar }: { withBar?: boolean }) => <MemoryRouter initialEntries={["/app/books/book-1/autopilot"]}><Body withBar={withBar} /></MemoryRouter>;
  const toggle = () => screen.getByRole("button", { name: new RegExp(`^${t("shell.tools")}`) });

  beforeEach(() => { useFloatingTools.setState({ open: false }); });

  it("is ONE button, closed, with a name that says what it opens: the Copilot and the others are inside the group it controls", () => {
    screenOf("phone");
    render(<Page />);
    expect(toggle()).toHaveAttribute("aria-expanded", "false");
    expect(toggle()).toHaveAttribute("aria-controls", "floating-tools");
    const group = document.getElementById("floating-tools") as HTMLElement;
    expect(group).not.toBeNull();
    expect(within(group).getByRole("button", { name: t("assistant.floatingButton") }), "the Copilot is in the group, in the page, so that the order of the Tab key and what the launchers follow are kept").toBeInTheDocument();
    expect(group).not.toHaveAttribute("data-tools-open");
  });

  it("opens the group on a press and closes it with the same button", () => {
    screenOf("phone");
    render(<Page />);
    fireEvent.click(toggle());
    expect(toggle()).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById("floating-tools")).toHaveAttribute("data-tools-open");
    fireEvent.click(toggle());
    expect(toggle()).toHaveAttribute("aria-expanded", "false");
  });

  it("closes with Escape, giving the focus back to its button, and with a tap outside the group, but not with a tap inside it", () => {
    screenOf("phone");
    render(<Page />);
    fireEvent.click(toggle());
    fireEvent.pointerDown(screen.getByRole("button", { name: t("assistant.floatingButton") }));
    expect(toggle()).toHaveAttribute("aria-expanded", "true");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(toggle()).toHaveAttribute("aria-expanded", "false");
    expect(toggle()).toHaveFocus();
    fireEvent.click(toggle());
    fireEvent.pointerDown(screen.getByText("The page"));
    expect(toggle()).toHaveAttribute("aria-expanded", "false");
  });

  it("closes when the page changes: the stack never stays over the next page", async () => {
    screenOf("phone");
    const router = createMemoryRouter([{ path: "*", element: <Body /> }], { initialEntries: ["/app/books/book-1"] });
    render(<RouterProvider router={router} />);
    fireEvent.click(toggle());
    await act(async () => { await router.navigate("/app/books/book-1/autopilot"); });
    expect(toggle()).toHaveAttribute("aria-expanded", "false");
  });

  it("opens the Copilot from inside the group", () => {
    screenOf("phone");
    render(<Page />);
    fireEvent.click(toggle());
    fireEvent.click(screen.getByRole("button", { name: t("assistant.floatingButton") }));
    expect(useAssistantStore.getState().open).toBe(true);
  });

  it("is a target a thumb can hit, and stands above the bar of actions a page keeps at the bottom, never over it", () => {
    screenOf("phone");
    render(<Page withBar />);
    expect(toggle()).toHaveClass("h-11", "w-11");
    const group = document.getElementById("floating-tools") as HTMLElement;
    expect(group.className).toContain("max-lg:bottom-[calc(1rem+var(--bottom-reserve,0px)");
    expect(group.closest("[data-autopilot-bottom-bar]")).toBeNull();
  });

  it("is not drawn when the author hid the floating buttons: neither the button that opens them nor what it opens", () => {
    screenOf("phone");
    useUiStore.setState({ floatingHidden: true });
    render(<Page />);
    expect(screen.queryByRole("button", { name: t("assistant.floatingButton") })).toBeNull();
    expect(screen.queryByRole("button", { name: new RegExp(`^${t("shell.tools")}`) })).toBeNull();
  });

  it("says in words, in its name, that an autopilot runs, and not with a colour alone", () => {
    screenOf("phone");
    seedRun({ status: "running", running: true });
    render(<Page />);
    expect(screen.getByRole("button", { name: new RegExp(`^${t("shell.tools")}: 1 autopilot running`) })).toBeInTheDocument();
  });

  it("is in Italian", async () => {
    await i18n.changeLanguage("it");
    screenOf("phone");
    render(<Page />);
    expect(screen.getByRole("button", { name: /^Strumenti: azioni del libro, autopilot, Copilot/ })).toBeInTheDocument();
  });
});

describe("the mini-player on a phone", () => {
  const LIVE = runningStep("write", "Writing scene 2 of chapter 5 «Scene 2»", { chapterNumber: 5, sceneNumber: 2 });
  const RUNNING = { status: "running", running: true, dockOpen: true, live: { activity: LIVE, characters: 10, preview: "The keeper climbed." } } as const;
  function app() {
    function Probe() {
      const location = useLocation();
      useDirtyNavigationGuard(t("common.unsavedNavigationConfirm"));
      return <p data-testid="where">{location.pathname}</p>;
    }
    const router = createMemoryRouter([{ path: "*", element: <><Probe /><AutopilotLauncher /><AutopilotDock /></> }], { initialEntries: ["/app/books", "/app/books/book-1"], initialIndex: 1 });
    render(<RouterProvider router={router} />);
    return router;
  }
  const sheet = () => screen.queryByRole("dialog", { name: t("autopilot.dockTitle") });

  it("is a bottom sheet: a dialog named as the panel, with the focus in it and a close button a thumb can hit", async () => {
    screenOf("phone");
    seedRun(RUNNING);
    app();
    await flush();
    expect(sheet()).not.toBeNull();
    expect(sheet()?.contains(document.activeElement)).toBe(true);
    expect(sheet()).toHaveClass("bottom-0", "inset-x-0");
    expect(within(sheet() as HTMLElement).getByRole("button", { name: t("autopilot.close") })).toHaveClass("h-11", "w-11");
    expect(screen.queryByRole("region", { name: t("autopilot.dockTitle") })).toBeNull();
  });

  it("closes with Escape, and the focus goes back to the button that opened it", async () => {
    screenOf("phone");
    seedRun({ ...RUNNING, dockOpen: false });
    app();
    const launcher = screen.getByRole("button", { name: launcherName() });
    launcher.focus();
    fireEvent.click(launcher);
    await flush();
    expect(sheet()).not.toBeNull();
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Escape" });
    await flush();
    expect(sheet()).toBeNull();
    expect(useAutopilotStore.getState().dockOpen).toBe(false);
    expect(document.activeElement).toBe(launcher);
  });

  it("closes with the back gesture, and the page stays where it was", async () => {
    screenOf("phone");
    seedRun({ ...RUNNING, dockOpen: false });
    const router = app();
    fireEvent.click(screen.getByRole("button", { name: launcherName() }));
    await flush();
    expect(sheet()).not.toBeNull();
    await act(async () => { await router.navigate(-1); });
    await flush();
    expect(sheet()).toBeNull();
    expect(useAutopilotStore.getState().dockOpen).toBe(false);
    expect(screen.getByTestId("where")).toHaveTextContent("/app/books/book-1");
    await act(async () => { await router.navigate(-1); });
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/app\/books$/);
  });

  it("stays a floating panel beside the page on a computer", async () => {
    screenOf("computer");
    seedRun(RUNNING);
    app();
    await flush();
    expect(sheet()).toBeNull();
    expect(screen.getByRole("region", { name: t("autopilot.dockTitle") })).toBeInTheDocument();
  });
});

describe("a sheet that covers the screen, and the back gesture", () => {
  function Sheet() {
    const [open, setOpen] = useState(false);
    const location = useLocation();
    useDirtyNavigationGuard(t("common.unsavedNavigationConfirm"));
    useBackGestureClose(open, () => setOpen(false), "test-sheet");
    return (
      <>
        <p data-testid="where">{`${location.pathname}${location.hash}`}</p>
        <button type="button" onClick={() => setOpen(true)}>Open the sheet</button>
        {open && <div role="dialog" aria-label="The sheet"><button type="button" onClick={() => setOpen(false)}>Close</button></div>}
      </>
    );
  }
  function app() {
    const router = createMemoryRouter([{ path: "*", element: <Sheet /> }], { initialEntries: ["/app/books", { pathname: "/app/books/book-1/autopilot", hash: "#autopilot-map" }], initialIndex: 1 });
    render(<RouterProvider router={router} />);
    return router;
  }
  const dialog = () => screen.queryByRole("dialog", { name: "The sheet" });

  it("closes the sheet instead of leaving the page", async () => {
    const router = app();
    fireEvent.click(screen.getByRole("button", { name: "Open the sheet" }));
    await flush();
    await act(async () => { await router.navigate(-1); });
    await flush();
    expect(dialog()).toBeNull();
    expect(screen.getByTestId("where")).toHaveTextContent("/app/books/book-1/autopilot#autopilot-map");
  });

  it("gives its step back when the sheet is closed by its own button: the next back leaves the page", async () => {
    const router = app();
    fireEvent.click(screen.getByRole("button", { name: "Open the sheet" }));
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await flush();
    await flush();
    expect(screen.getByTestId("where")).toHaveTextContent("/app/books/book-1/autopilot#autopilot-map");
    await act(async () => { await router.navigate(-1); });
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/app\/books$/);
  });

  it("asks nothing about unsaved changes to open or to close", async () => {
    const confirm = vi.fn(() => true);
    vi.stubGlobal("confirm", confirm);
    useSaveStore.setState({ current: { dirty: true, save: () => true } });
    const router = app();
    fireEvent.click(screen.getByRole("button", { name: "Open the sheet" }));
    await flush();
    await act(async () => { await router.navigate(-1); });
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Open the sheet" }));
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await flush();
    expect(confirm).not.toHaveBeenCalled();
  });
});

describe("the tab chosen on the Live page of a phone", () => {
  it("belongs to its book: the next book, whose plan waits for the author, opens on the approval of its plan", async () => {
    stubWidth(390);
    const other = { ...LOCAL_BOOK, id: "book-2", name: "The Salt Road" };
    mocks.book = LOCAL_BOOK;
    seedRun({ status: "paused" });
    const router = createMemoryRouter([{ path: "/app/books/:bookId/autopilot", element: <AutopilotPage /> }], { initialEntries: ["/app/books/book-1/autopilot"] });
    render(<RouterProvider router={router} />);
    await flush();
    fireEvent.mouseDown(screen.getByRole("tab", { name: t("autopilot.tabs.rules") }));
    fireEvent.click(screen.getByRole("tab", { name: t("autopilot.tabs.rules") }));
    await flush();
    expect(screen.getByRole("tab", { name: t("autopilot.tabs.rules") })).toHaveAttribute("aria-selected", "true");
    mocks.book = other;
    seedRun({ book: other, status: "paused", statePatch: { plan: planOf(longPlan(6, 0)), planning: waitingPlanningOf() } });
    await act(async () => { await router.navigate("/app/books/book-2/autopilot"); });
    await flush();
    expect(screen.getByRole("tab", { name: t("autopilot.tabs.plan") })).toHaveAttribute("aria-selected", "true");
  });
});
