import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ book: null as unknown, runtime: null as unknown as ReturnType<typeof import("./helpers/quickCommands").makeRuntime>, toast: vi.fn() }));

vi.mock("@/hooks/useBookStructure", () => ({ useBookStructure: () => ({ book: mocks.book, structure: undefined, loading: false, error: undefined, reload: vi.fn() }) }));
vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: "main", ready: true, ensuring: false, error: null }) }));
vi.mock("@/github/remoteAvailability", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/github/remoteAvailability")>()), useGitHubRemoteAvailability: () => "local" }));
vi.mock("@/hooks/useContextualActions", () => ({ useContextualActions: () => ({ actions: [] }) }));
vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => mocks.runtime }));
vi.mock("@/drive/useSettings", () => ({ useSettings: () => ({ save: vi.fn(async () => true) }) }));
vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }), toast: mocks.toast }));

import i18n from "@/i18n";
import "@/i18n/shell";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { AutopilotDock } from "@/components/autopilot/AutopilotDock";
import { QuickCommands } from "@/components/autopilot/QuickCommands";
import { FloatingActions } from "@/components/layout/FloatingActions";
import { useAutopilotStore } from "@/autopilot/store";
import { useSettingsStore } from "@/store/settingsStore";
import { useUiStore } from "@/store/uiStore";
import { DEFAULT_SETTINGS } from "@/types/settings";
import { LOCAL_BOOK, makeRuntime, quickName, seedBar, t } from "./helpers/quickCommands";

// The way to the Studio, where the proposals of an editorial run wait: in the «More» of the bar of quick commands (the page and the live panel), and in the actions of
// the floating tools of a phone on the pages of the autopilot. It is always offered there: the Studio is a page of every book, and a link that appears and goes is
// harder to find than one that is always in the same place.

const STUDIO = "/app/books/book-1/planning/studio";

function bar(variant: "page" | "dock" | "hub", condensed = false) {
  return render(
    <MemoryRouter initialEntries={["/app/books/book-1/autopilot"]}>
      <Routes>
        <Route path={STUDIO} element={<p>The Studio page</p>} />
        <Route path="*" element={<QuickCommands bookId="book-1" variant={variant} condensed={condensed} />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeAll(async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  await loadAutopilotTranslations();
});
afterAll(() => vi.unstubAllGlobals());

beforeEach(async () => {
  await i18n.changeLanguage("en");
  mocks.runtime = makeRuntime();
  mocks.book = LOCAL_BOOK;
  mocks.toast.mockReset();
});

afterEach(async () => {
  cleanup();
  useAutopilotStore.setState({ views: {}, summaries: {}, live: {}, feed: [], dockOpen: false, pageDockOpen: false, server: { status: "disabled", info: null, message: null, books: [], updates: null, connection: null } });
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  useUiStore.setState({ actionsOpen: false });
  await i18n.changeLanguage("en");
});

describe("the «More» of the bar of quick commands", () => {
  it("has «Open the Studio» behind «More» of a narrow bar, as a link to the Studio of the book that the keyboard reaches", async () => {
    seedBar({ status: "paused" });
    bar("page", true);
    const label = quickName(t("autopilot.quick.studio"));
    expect(screen.queryByRole("link", { name: label })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: quickName(t("autopilot.quick.more")) }));
    const link = screen.getByRole("link", { name: label });
    expect(link).toHaveAttribute("href", STUDIO);
    expect(link).not.toHaveAttribute("tabindex", "-1");
    expect(link.className).toContain("[@media(pointer:coarse)]:h-11");
    link.focus();
    expect(link).toHaveFocus();
    fireEvent.click(link);
    expect(await screen.findByText("The Studio page")).toBeInTheDocument();
  });

  it("has it beside the other groups of a bar that is not narrow, and in the live panel, named after its bar", () => {
    seedBar({ status: "paused" });
    bar("page");
    expect(screen.getByRole("link", { name: quickName(t("autopilot.quick.studio")) })).toHaveAttribute("href", STUDIO);
    cleanup();

    seedBar({ status: "paused", dockOpen: true });
    render(<MemoryRouter initialEntries={["/app/books/book-1"]}><AutopilotDock /></MemoryRouter>);
    expect(screen.getByRole("link", { name: quickName(t("autopilot.quick.studio"), "dock") })).toHaveAttribute("href", STUDIO);
  });

  it("is there whatever the autopilot is doing: the Studio is not a command of the run", () => {
    seedBar({ status: "running", running: true });
    bar("page");
    expect(screen.getByRole("link", { name: quickName(t("autopilot.quick.studio")) })).toBeEnabled();
  });

  it("is not on the card of the book in the list of every book, which keeps only what runs", () => {
    seedBar({ status: "paused" });
    bar("hub");
    expect(screen.queryByRole("link", { name: /Studio/ })).not.toBeInTheDocument();
  });

  it("is named in Italian", async () => {
    await i18n.changeLanguage("it");
    seedBar({ status: "paused" });
    bar("page");
    expect(screen.getByRole("link", { name: `Apri lo Studio — ${LOCAL_BOOK.name}` })).toHaveAttribute("href", STUDIO);
  });
});

describe("the actions of the floating tools", () => {
  function tools(path: string) {
    return render(<MemoryRouter initialEntries={[path]}><FloatingActions /></MemoryRouter>);
  }

  it("has «Open the Studio» on the autopilot pages of a book, as a link that closes the menu when it is taken", () => {
    seedBar({ status: "paused" });
    useUiStore.setState({ actionsOpen: true });
    tools("/app/books/book-1/autopilot");
    const link = screen.getByRole("link", { name: t("shell.openStudio") });
    expect(link).toHaveAttribute("href", STUDIO);
    fireEvent.click(link);
    expect(useUiStore.getState().actionsOpen).toBe(false);
  });

  it("has it on the configuration of the autopilot too, and not on the pages that have nothing to do with it", () => {
    seedBar({ status: "paused" });
    useUiStore.setState({ actionsOpen: true });
    tools("/app/books/book-1/autopilot/settings");
    expect(screen.getByRole("link", { name: t("shell.openStudio") })).toBeInTheDocument();
    cleanup();
    tools("/app/books/book-1");
    expect(screen.queryByRole("link", { name: t("shell.openStudio") })).not.toBeInTheDocument();
    // The actions that were there stay.
    expect(within(document.body).getByRole("link", { name: t("ghostwriters.title") })).toBeInTheDocument();
  });

  it("is named in Italian", async () => {
    await i18n.changeLanguage("it");
    seedBar({ status: "paused" });
    useUiStore.setState({ actionsOpen: true });
    tools("/app/books/book-1/autopilot");
    expect(screen.getByRole("link", { name: "Apri lo Studio" })).toHaveAttribute("href", STUDIO);
  });
});
