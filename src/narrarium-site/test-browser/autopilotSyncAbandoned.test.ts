import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryBookStore } from "narrarium-engine/testing";

const mocks = vi.hoisted(() => ({ server: null as unknown as { verified: (signal?: AbortSignal) => unknown }, local: null as unknown }));

vi.mock("@/autopilot/serverIdentity", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autopilot/serverIdentity")>()),
  // The connection hands its signal to the client, as the real one does: every request of the client ends when it aborts.
  verifiedServer: async (options?: { signal?: AbortSignal }) => mocks.server.verified(options?.signal),
}));
vi.mock("@/autopilot/browserStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autopilot/browserStore")>()),
  createBrowserBookStore: () => mocks.local,
}));

import i18n from "@/i18n";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { autopilotRuntime } from "@/autopilot/runtime";
import { emptyView, useAutopilotStore } from "@/autopilot/store";
import { useAuthStore } from "@/store/authStore";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";
import { FakeBookServer, PIN } from "./helpers/fakeBookServer";
import { dropSyncBaseDatabase } from "./helpers/rawSyncBase";

useAuthStore.setState({ user: { provider: "google", providerAccountId: "sub-writer", name: "Writer", email: "writer@example.com", picture: "" } });

// A sync that nobody asked for (after a step of the server) holds the book while it runs, and its requests may have been sent on a connection that the network dropped: they wait for
// the client's timeout, a minute, and the sync that the reconnection asks for finds the book busy and gives way. The loss of the connection gives the sync up, and it is made again when
// the connection is back.

const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", activeBranch: "main", addedAt: "2026-11-21T00:00:00.000Z", autopilotHost: "server" };

let server: FakeBookServer;
let local: MemoryBookStore;

const view = () => useAutopilotStore.getState().views[BOOK.id];
const runtime = autopilotRuntime as unknown as {
  syncInBackground(bookId: string): Promise<void>;
  abandonBackgroundSyncs(): void;
  afterReconnect(stream: unknown, heardBefore?: unknown[], books?: unknown[]): void;
};
const background = () => runtime.syncInBackground(BOOK.id);
const lose = () => runtime.abandonBackgroundSyncs();
const reconnect = () => runtime.afterReconnect({ shared: false, leader: false, id: "stream" });
const sync = () => autopilotRuntime.syncWithServer(BOOK.id);
// What is awaited is an event (the request reached the server): the wait is bounded by the test timeout, not by vitest's 1 s default, which a busy machine (the first sync also loads its modules) overruns.
const WAIT = { timeout: 10_000 };
const manifestAsked = (times: number) => vi.waitFor(() => expect(server.count("manifest")).toBe(times), WAIT);

beforeAll(async () => {
  await loadAutopilotTranslations();
  await i18n.changeLanguage("en");
});

beforeEach(async () => {
  await dropSyncBaseDatabase();
  localStorage.clear();
  server = new FakeBookServer();
  local = new MemoryBookStore();
  mocks.server = server;
  mocks.local = local;
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [BOOK], personalServer: { url: "http://127.0.0.1:24242", token: "nrs_token", fingerprint: PIN } } });
  useAutopilotStore.setState({ views: { [BOOK.id]: emptyView(BOOK.id) } });
});

afterEach(() => {
  vi.restoreAllMocks();
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  autopilotRuntime.ensureServerStream();
  useAutopilotStore.setState({ views: {}, server: { status: "disabled", info: null, message: null, books: [], updates: null, connection: null } });
});

describe("a sync nobody asked for, when the connection it was sent on dies", () => {
  it("is given up at once when the connection is lost: it says nothing of itself, keeps what the author wrote, and frees the book", async () => {
    local.write("notes.md", "my edit");
    server.store.write("chapters/001/a.md", "written on the server");
    server.hang("manifest");
    const running = background();
    await manifestAsked(1);
    // While it waits for an answer nobody gives, the book is held: another background sync gives way.
    await background();
    expect(server.count("manifest")).toBe(1);

    lose();
    await running;
    expect(server.abandoned).toBe(1);
    // Not a failure of the book: nothing is recorded, and nothing was moved.
    expect(view().sync).toBeNull();
    expect(local.files.get("notes.md")).toBe("my edit");
    expect(local.files.has("chapters/001/a.md")).toBe(false);
    expect(server.store.files.has("notes.md")).toBe(false);

    // The book is free: what the author starts runs at once, and brings both sides together.
    expect(await sync()).toMatchObject({ ok: true, kind: "synced", uploaded: 1, downloaded: 1 });
    expect(server.store.files.get("notes.md")).toBe("my edit");
    expect(local.files.get("chapters/001/a.md")).toBe("written on the server");
  });

  it("is made again when the connection is back, and the files the server wrote arrive without anybody asking and without a minute's wait", async () => {
    server.store.write("chapters/001/a.md", "written while the phone slept");
    server.hang("manifest");
    const running = background();
    await manifestAsked(1);
    lose();
    await running;
    expect(local.files.has("chapters/001/a.md")).toBe(false);

    reconnect();
    await vi.waitFor(() => expect(local.files.get("chapters/001/a.md")).toBe("written while the phone slept"), { timeout: 5_000 });
    expect(server.count("manifest")).toBe(2);
    // The files are written before the view says so.
    await vi.waitFor(() => expect(view().sync).toMatchObject({ ok: true, kind: "synced", downloaded: 1 }), { timeout: 5_000 });
  });

  it("is made again only for the books whose sync was given up, once", async () => {
    server.store.write("a.md", "a");
    reconnect();
    await new Promise((resolve) => setTimeout(resolve, 1_800));
    expect(server.count("manifest")).toBe(0);

    server.hang("manifest");
    const running = background();
    await manifestAsked(1);
    lose();
    await running;
    reconnect();
    reconnect();
    await vi.waitFor(() => expect(local.files.get("a.md")).toBe("a"), { timeout: 5_000 });
    expect(server.count("manifest")).toBe(2);
  });

  it("still says it failed when it failed, and does not take that for a cancellation", async () => {
    server.failures.manifest = new Error("The server answered 500");
    await background();
    expect(view().sync).toMatchObject({ ok: false, kind: "error" });
    expect(view().sync?.message).toContain("500");
    server.failures.manifest = undefined;
    // Nothing was given up, so nothing is made again on a reconnection.
    reconnect();
    await new Promise((resolve) => setTimeout(resolve, 1_800));
    expect(server.count("manifest")).toBe(1);
  });

  it("does not give up the sync the author asked for: they are waiting for it, and it says how it ended", async () => {
    local.write("notes.md", "my edit");
    let release: () => void = () => undefined;
    server.gates.manifest = new Promise<void>((resolve) => { release = resolve; });
    const asked = sync();
    await manifestAsked(1);
    lose();
    release();
    expect(await asked).toMatchObject({ ok: true, kind: "synced", uploaded: 1 });
    expect(server.abandoned).toBe(0);
    expect(server.store.files.get("notes.md")).toBe("my edit");
  });

  it("leaves what it had already moved where it went, and the next sync completes it without a conflict", async () => {
    // A book of more files than a commit takes: the first chunk reaches the server, the second never gets an answer.
    for (let index = 0; index < 401; index += 1) local.write(`chapters/001/${String(index).padStart(3, "0")}.md`, `scene ${index}`);
    local.write("notes.md", "my edit");
    server.hang("commitFiles", 2);
    const running = background();
    await vi.waitFor(() => expect(server.count("commitFiles")).toBe(2), WAIT);
    lose();
    await running;
    expect(server.abandoned).toBe(1);
    const reached = [...server.store.files.keys()].length;
    expect(reached).toBeGreaterThan(0);
    expect(reached).toBeLessThan(402);
    expect(view().sync).toBeNull();
    expect(local.files.size).toBe(402);
    expect(local.files.get("notes.md")).toBe("my edit");

    const outcome = await sync();
    expect(outcome).toMatchObject({ ok: true, kind: "synced", conflicts: [] });
    expect(outcome.uploaded).toBe(402 - reached);
    expect(server.store.files.size).toBe(402);
    expect(server.store.files.get("notes.md")).toBe("my edit");
    expect(view().sync?.conflicts).toEqual([]);
  });

  it("keeps the conflicts the author has to settle: a file changed on both sides is still left alone by the sync that follows", async () => {
    local.write("plot.md", "plot v1");
    server.store.write("plot.md", "plot v1");
    await sync();
    local.write("plot.md", "plot, edited on this device");
    server.store.write("plot.md", "plot, edited by the autopilot");
    server.hang("manifest");
    const running = background();
    await manifestAsked(2);
    lose();
    await running;
    expect(local.files.get("plot.md")).toBe("plot, edited on this device");
    expect(server.store.files.get("plot.md")).toBe("plot, edited by the autopilot");

    const outcome = await sync();
    expect(outcome.ok).toBe(false);
    expect(outcome).toMatchObject({ kind: "conflicts" });
    expect(local.files.get("plot.md")).toBe("plot, edited on this device");
    expect(server.store.files.get("plot.md")).toBe("plot, edited by the autopilot");
  });
});
