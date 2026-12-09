import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ServerInfo } from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";

const mocks = vi.hoisted(() => ({
  book: null as unknown,
  structure: undefined as unknown,
  runtime: null as unknown as Record<string, ReturnType<typeof vi.fn>>,
  local: null as unknown,
  toast: vi.fn(),
  save: vi.fn(async () => true),
}));

vi.mock("@/hooks/useBookStructure", () => ({ useBookStructure: () => ({ book: mocks.book, structure: mocks.structure, loading: false, error: undefined, reload: vi.fn() }) }));
vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: "main", ready: true, ensuring: false, error: null }) }));
vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => mocks.runtime }));
vi.mock("@/drive/useSettings", () => ({ useSettings: () => ({ save: mocks.save }) }));
vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }), toast: mocks.toast }));
vi.mock("@/autopilot/browserStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autopilot/browserStore")>()),
  createBrowserBookStore: () => mocks.local,
}));
vi.mock("@/outline/outlineSource", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/outline/outlineSource")>();
  return { ...original, browserOutlineSource: () => original.storeOutlineSource(mocks.local as never) };
});

import i18n from "@/i18n";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { AutopilotSettingsPage } from "@/pages/AutopilotSettingsPage";
import { useAutopilotStore } from "@/autopilot/store";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";
import { seedRun } from "./helpers/autopilotBand";
import { renderWithScaletta, scalettaFiles } from "./helpers/scaletta";
import { LOCAL_BOOK, makeRuntime, t } from "./helpers/quickCommands";

// A book that a personal server runs is configured, saved and started from its Scaletta as any book: the server is current, so the configuration asks nothing of what it
// announces, shows no alert about it, and never disables Start, Resume or Save for it.

const SETTINGS = "/app/books/book-1/autopilot/settings";
const SERVER_BOOK: BookEntry = { ...LOCAL_BOOK, autopilotHost: "server" };
/** A personal server that announces no feature at all: it is the current one, and nothing depends on what it announces. */
const SERVER_INFO = { name: "narrarium-server", apiVersion: 1, serverVersion: "0.2.0", engineVersion: "0.2.0", serverId: "server-1", label: "Home server", git: true, features: [] } as ServerInfo;

function Page() {
  return (
    <MemoryRouter initialEntries={[SETTINGS]}>
      <Routes>
        <Route path="/app/books/:bookId/autopilot/settings" element={<AutopilotSettingsPage />} />
        <Route path="/app/books/:bookId/autopilot" element={<p>The live page</p>} />
      </Routes>
    </MemoryRouter>
  );
}

const noResume = () => screen.queryByRole("button", { name: t("autopilot.actions.resume") });
const saveButton = () => screen.getByRole("button", { name: t("autopilot.setup.save") });

/** A book that the personal server runs, paused. */
function onServer() {
  mocks.book = SERVER_BOOK;
  seedRun({ book: SERVER_BOOK, status: "paused", server: "online", serverInfo: SERVER_INFO });
}

beforeAll(async () => {
  await loadAutopilotTranslations();
});

beforeEach(async () => {
  await i18n.changeLanguage("en");
  mocks.runtime = { ...makeRuntime(), configure: vi.fn(async () => undefined), reset: vi.fn(async () => undefined) };
  mocks.book = LOCAL_BOOK;
  mocks.structure = { title: "The Glass Harbor", language: "en", owner: "local", repo: "book-1", defaultBranch: "main", loadedBranch: "main", rootFiles: [{ path: "book.md" }], firstClassFiles: [], chapters: [{ slug: "001-one", title: "One", paragraphs: [{}] }], ghostwriters: [], readerPersonas: [] };
  mocks.local = new MemoryBookStore({ ...scalettaFiles(), "director.md": "---\nname: Ada\n---\nThe vision.\n" });
  mocks.toast.mockReset();
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  useAutopilotStore.setState({ views: {}, summaries: {}, live: {}, feed: [], dockOpen: false, pageDockOpen: false, dockTab: "live", whereIntent: null, server: { status: "disabled", info: null, message: null, books: [], updates: null, connection: undefined } as never });
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  await i18n.changeLanguage("en");
});

describe("the configuration of a book that a personal server runs", () => {
  it("shows no alert about the server, and offers Save and no start, in English and in Italian", async () => {
    onServer();
    const view = await renderWithScaletta(<Page />);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(noResume()).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: t("autopilot.config.tabs.review") }));
    fireEvent.click(screen.getByRole("switch", { name: t("autopilot.setup.readers") }));
    expect(saveButton()).toBeEnabled();
    fireEvent.click(saveButton());
    await waitFor(() => expect(mocks.runtime.configure).toHaveBeenCalledTimes(1));
    view.unmount();
    await i18n.changeLanguage("it");
    onServer();
    await renderWithScaletta(<Page />);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(noResume()).toBeNull();
  });

  it("offers no Start for a book that has not started yet: its first configuration is saved with the bar", async () => {
    mocks.book = SERVER_BOOK;
    seedRun({ book: SERVER_BOOK, noState: true, server: "online", serverInfo: SERVER_INFO });
    await renderWithScaletta(<Page />);
    expect(screen.queryByRole("button", { name: t("autopilot.actions.start") })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: t("autopilot.config.tabs.review") }));
    fireEvent.click(screen.getByRole("switch", { name: t("autopilot.setup.readers") }));
    fireEvent.click(saveButton());
    await waitFor(() => expect(mocks.runtime.configure).toHaveBeenCalledTimes(1));
    expect(mocks.runtime.start).not.toHaveBeenCalled();
  });
});
