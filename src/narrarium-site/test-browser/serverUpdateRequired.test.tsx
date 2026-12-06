import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MIN_SERVER_VERSION } from "narrarium-engine";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "narrarium-engine/testing";

const mocks = vi.hoisted(() => ({ server: null as unknown as { verified: () => unknown }, local: null as unknown, ai: null as unknown }));

vi.mock("@/autopilot/serverIdentity", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autopilot/serverIdentity")>()),
  verifiedServer: async () => mocks.server.verified(),
}));
vi.mock("@/autopilot/browserStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autopilot/browserStore")>()),
  createBrowserBookStore: () => mocks.local,
}));
vi.mock("@/autopilot/browserAi", () => ({ createBrowserAi: () => mocks.ai }));

import i18n from "@/i18n";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { BrowserAutopilotRuntime, describeAutopilotError } from "@/autopilot/runtime";
import { ServerUpdateRequiredError, serverUpdateText } from "@/autopilot/serverUpdate";
import { emptyView, useAutopilotStore, type ServerConnectionState } from "@/autopilot/store";
import { whereMove, type WhereMoveInput } from "@/autopilot/whereModel";
import { ServerUpdateNotice } from "@/components/autopilot/ServerUpdateNotice";
import { useAuthStore } from "@/store/authStore";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";
import { FakeBookServer, PIN, SERVER_INFO } from "./helpers/fakeBookServer";
import { FakeLockRegistry, installNavigatorLocks } from "./helpers/fakeWebLocks";
import { TEST_REVIEW_QUALITY } from "./helpers/planning";

// A personal server older than this release of Narrarium is not asked what it can do feature by feature: one notice says its version, the version
// Narrarium needs and the way to update it, and no run starts on it (the autopilot, the editorial runs, a book moved or passed there) until it is
// updated. The browser stays available, and a run already there can still be paused, stopped and brought back.

useAuthStore.setState({ user: { provider: "google", providerAccountId: "sub-writer", name: "Writer", email: "writer@example.com", picture: "" } });

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", activeBranch: "main", addedAt: "2026-11-21T00:00:00.000Z" };
const SERVER_BOOK: BookEntry = { ...BOOK, autopilotHost: "server" };
const CONNECTION = { url: "http://127.0.0.1:24242", token: "nrs_token", fingerprint: PIN };
const BRIEF = { idea: "A harbor built on glass hides a lie.", wordsPerScene: 300 };
const OPTIONS = { readers: false, readersOnPlan: false, specialists: false, review: { quality: TEST_REVIEW_QUALITY } };
const OLD = "0.1.48";

let runtime: BrowserAutopilotRuntime;
let server: FakeBookServer;

function useBook(book: BookEntry) {
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [book], aiIntegrations: [{ id: "ai-1" } as never], personalServer: CONNECTION } });
}

function online(serverVersion: string | undefined): ServerConnectionState {
  return { status: "online", info: { ...SERVER_INFO, serverVersion } as ServerConnectionState["info"], message: null, books: [], updates: null, connection: CONNECTION };
}

beforeAll(async () => {
  await loadAutopilotTranslations();
});

beforeEach(async () => {
  await act(async () => { await i18n.changeLanguage("en"); });
  localStorage.clear();
  server = new FakeBookServer();
  mocks.server = server;
  mocks.local = new MemoryBookStore(seedBookFiles({ chapters: 1 }));
  mocks.ai = createFakeAutopilotAi({ chapters: 1, scenes: 1, words: 120 });
  const locks = new FakeLockRegistry().forTab("this-tab") as never;
  installNavigatorLocks(locks);
  runtime = new BrowserAutopilotRuntime({ locks: () => locks, channel: () => null });
  useBook(SERVER_BOOK);
  useAutopilotStore.setState({ views: { [BOOK.id]: emptyView(BOOK.id) }, summaries: {}, live: {}, feed: [], server: online(MIN_SERVER_VERSION) });
});

afterEach(async () => {
  cleanup();
  await runtime.pause(BOOK.id, "now").catch(() => undefined);
  await vi.waitFor(() => expect(runtime.isRunningHere(BOOK.id)).toBe(false), { timeout: 20_000 }).catch(() => undefined);
  delete (navigator as { locks?: unknown }).locks;
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  useAutopilotStore.setState({ views: {}, summaries: {}, live: {}, feed: [], server: { status: "disabled", info: null, message: null, books: [], updates: null, connection: null } });
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe("a run on a personal server older than this release", () => {
  it.each(["en", "it"] as const)("is refused before anything is sent to the server: the autopilot and the editorial runs alike, with one sentence that says what to do (%s)", async (language) => {
    await act(async () => { await i18n.changeLanguage(language); });
    server.serverVersion = OLD;
    const expected = t("personalServer.updateRequired.text", { version: OLD, required: MIN_SERVER_VERSION });
    expect(expected).toContain(OLD);
    expect(expected).toContain(MIN_SERVER_VERSION);
    for (const options of [{ brief: BRIEF, options: OPTIONS }, { editorial: { runs: ["run-1"] } }]) {
      const refused = await runtime.start(BOOK.id, options).catch((error: unknown) => error);
      expect(refused).toBeInstanceOf(ServerUpdateRequiredError);
      expect((refused as Error).message).toBe(expected);
      expect(describeAutopilotError(refused)).toBe(expected);
    }
    expect(server.count("startAutopilot")).toBe(0);
    expect(serverUpdateText(undefined)).toBe(t("personalServer.updateRequired.textUnknown", { required: MIN_SERVER_VERSION }));
  });

  it("starts on a server of this release or later", async () => {
    server.serverVersion = MIN_SERVER_VERSION;
    await runtime.start(BOOK.id, { brief: BRIEF, options: OPTIONS });
    expect(server.count("startAutopilot")).toBe(1);
  });

  // The safety the per-feature checks gave before D9 (§30): an older server did not know the limits of a run, the locks or the frozen chapters, so a run
  // started there with a limit would go on spending. The gate refuses every start on it, a limited one first among them, before anything is sent.
  it("refuses a run limited to one step or one chapter as well, and with its money cap: nothing reaches the server that would not honour them", async () => {
    server.serverVersion = OLD;
    for (const start of [() => runtime.runOne(BOOK.id, "step"), () => runtime.runOne(BOOK.id, "chapter"), () => runtime.start(BOOK.id, { limits: { steps: 3 }, options: { ...OPTIONS, budgetLimit: 0.5 } })]) {
      await expect(start()).rejects.toBeInstanceOf(ServerUpdateRequiredError);
    }
    expect(server.count("startAutopilot")).toBe(0);
    expect(server.started).toEqual([]);
  });

  it("still lets the author stop a run that is already there, at once or after its step, and take the pause back: stopping is never gated", async () => {
    await runtime.start(BOOK.id, { brief: BRIEF, options: OPTIONS });
    expect(server.count("startAutopilot")).toBe(1);
    // The server is found older than this release while its run goes on (it was replaced by an older install, or this app was updated first).
    server.serverVersion = OLD;
    for (const mode of ["after-step", "cancel", "now"] as const) await runtime.pause(BOOK.id, mode);
    expect(server.paused).toEqual(["after-step", "cancel", "now"]);
  });

  it("does not move a book there, nor pass a running one: nothing is sent and nothing is paused; the browser stays available", async () => {
    useBook(BOOK);
    server.serverVersion = OLD;
    await expect(runtime.moveToServer(BOOK.id, { sendAiConfiguration: false, sendGitHubToken: false })).rejects.toBeInstanceOf(ServerUpdateRequiredError);
    expect(server.registered).toEqual([]);
    await expect(runtime.armHandover(BOOK.id, { to: "server" })).rejects.toBeInstanceOf(ServerUpdateRequiredError);
    expect(server.registered).toEqual([]);
    // The browser runs the book as always.
    await runtime.start(BOOK.id, { brief: BRIEF, options: OPTIONS });
    await vi.waitFor(() => expect(runtime.isRunningHere(BOOK.id)).toBe(false), { timeout: 20_000 });
    expect(server.count("startAutopilot")).toBe(0);
  });
});

describe("the way to the server in «Where it runs»", () => {
  const input = (patch: Partial<WhereMoveInput>): WhereMoveInput => ({ choice: "server", host: "browser", running: false, busy: false, plan: null, server: "ready", github: false, consentGithub: true, serverHasGithubToken: false, intent: null, ...patch });

  it("is closed while the server needs an update, and the way back to the browser is not", () => {
    expect(whereMove(input({ server: "outdated" })).blocker).toBe("outdated");
    expect(whereMove(input({ server: "outdated", running: true })).blocker).toBe("outdated");
    expect(whereMove(input({ server: "ready" })).blocker).toBeNull();
    expect(whereMove(input({ choice: "browser", host: "server", server: "outdated" })).blocker).toBeNull();
    expect(whereMove(input({ choice: "browser", host: "server", server: "outdated", running: true })).blocker).toBeNull();
  });
});

describe.each(["en", "it"] as const)("the notice of a personal server to update (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  const show = () => render(<MemoryRouter><ServerUpdateNotice /></MemoryRouter>);

  it("says the version of the server, the one Narrarium needs, and links to its updater", () => {
    useAutopilotStore.setState({ server: online(OLD) });
    show();
    const notice = screen.getByRole("note");
    expect(notice).toHaveTextContent(t("personalServer.updateRequired.text", { version: OLD, required: MIN_SERVER_VERSION }));
    expect(within(notice).getByRole("link", { name: t("personalServer.updateRequired.open") })).toHaveAttribute("href", "/app/settings/server");
  });

  it("requests the server's verified updater from the blocking notice, without leaving for Settings", async () => {
    useAutopilotStore.setState({ server: online(OLD) });
    let requested = false;
    const requestUpdate = vi.fn(async (version: string, installed: string) => {
      expect(version).toBe(MIN_SERVER_VERSION);
      expect(installed).toBe(OLD);
      requested = true;
      return { accepted: true };
    });
    mocks.server = {
      verified: () => ({
        info: { ...SERVER_INFO, serverVersion: requested ? MIN_SERVER_VERSION : OLD },
        client: {
          updates: async () => ({ installedVersion: OLD, latestVersion: MIN_SERVER_VERSION, canRequest: true, reason: "available" }),
          requestUpdate,
          info: async () => ({ ...SERVER_INFO, serverVersion: requested ? MIN_SERVER_VERSION : OLD }),
        },
      }),
    } as never;
    show();
    fireEvent.click(within(screen.getByRole("note")).getByRole("button", { name: t("personalServer.updateRequired.update") }));
    await vi.waitFor(() => expect(requestUpdate).toHaveBeenCalledTimes(1));
  });

  it("says it of a server that gives no version it can read", () => {
    useAutopilotStore.setState({ server: online("dev-build") });
    show();
    expect(screen.getByRole("note")).toHaveTextContent(t("personalServer.updateRequired.text", { version: "dev-build", required: MIN_SERVER_VERSION }));
  });

  it("is not there for a server of this release, nor when no server is online", () => {
    useAutopilotStore.setState({ server: online(MIN_SERVER_VERSION) });
    const view = show();
    expect(screen.queryByRole("note")).toBeNull();
    view.unmount();
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, personalServer: undefined } });
    useAutopilotStore.setState({ server: online(OLD) });
    show();
    expect(screen.queryByRole("note")).toBeNull();
  });
});
