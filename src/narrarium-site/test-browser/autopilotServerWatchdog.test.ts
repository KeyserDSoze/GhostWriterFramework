import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ServerRequestError, type AutopilotActivity, type ServerBookSummary } from "narrarium-engine";
import { FakeStreamServer } from "./helpers/fakeStreamServer";

const mocks = vi.hoisted(() => ({ connect: null as null | ((options: unknown) => Promise<unknown>) }));

vi.mock("@/autopilot/serverIdentity", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autopilot/serverIdentity")>()),
  verifiedServer: (options: unknown) => mocks.connect!(options),
}));

import i18n from "@/i18n";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { autopilotRuntime } from "@/autopilot/runtime";
import { emptyView, useAutopilotStore, type ServerConnectionState } from "@/autopilot/store";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";

const T0 = Date.parse("2026-11-21T10:00:00.000Z");
const PIN = "f".repeat(64);
const IDLE: ServerConnectionState = { status: "disabled", info: null, message: null, books: [], updates: null, connection: null };
const SERVER_BOOK: BookEntry = { id: "book-server", owner: "local", repo: "book-server", name: "On the server", tokenIndex: null, storageMode: "local-only", activeBranch: "main", addedAt: "2026-11-21T00:00:00.000Z", autopilotHost: "server" };
const LOCAL_BOOK: BookEntry = { ...SERVER_BOOK, id: "book-local", repo: "book-local", name: "In this browser", autopilotHost: undefined };

let server: FakeStreamServer;

const status = () => useAutopilotStore.getState().server.status;
const settle = async () => { for (let turn = 0; turn < 10; turn += 1) await vi.advanceTimersByTimeAsync(0); };
const task = { id: "activity-1", runId: "run-1", task: "write", phase: "write", title: "Writing a scene", reason: "", next: "", status: "running", startedAt: new Date(T0).toISOString() } as AutopilotActivity;
const preview = { activity: task, characters: 120, preview: "The tide was out." };

function connect() {
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [SERVER_BOOK, LOCAL_BOOK], personalServer: { url: "http://127.0.0.1:24242", token: "nrs_token", fingerprint: PIN } } });
  autopilotRuntime.ensureServerStream();
}

beforeAll(async () => {
  await loadAutopilotTranslations();
  await i18n.changeLanguage("en");
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(T0));
  server = new FakeStreamServer();
  server.books = [{ bookId: SERVER_BOOK.id, title: SERVER_BOOK.name } as ServerBookSummary];
  mocks.connect = async () => ({ client: server.client("solo"), info: { serverId: "server-1", label: "Home server" }, fingerprint: PIN });
  useAutopilotStore.setState({ server: { ...IDLE }, views: { [SERVER_BOOK.id]: emptyView(SERVER_BOOK.id), [LOCAL_BOOK.id]: emptyView(LOCAL_BOOK.id) }, live: {}, summaries: {}, feed: [] });
});

afterEach(() => {
  Reflect.deleteProperty(document, "visibilityState");
  Reflect.deleteProperty(document, "hidden");
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  autopilotRuntime.ensureServerStream();
  useAutopilotStore.setState({ server: { ...IDLE }, views: {}, live: {}, summaries: {}, feed: [] });
  vi.useRealTimers();
});

describe("a live connection that went quiet", () => {
  it("stays connected for as long as the server's heartbeats arrive", async () => {
    server.startHeartbeats(15_000);
    connect();
    await vi.advanceTimersByTimeAsync(10 * 60_000);

    expect(status()).toBe("online");
    expect(server.streams).toHaveLength(1);
    expect(server.streams[0].state).toBe("open");
  });

  it("is given up after 45 seconds without any message, and opened again", async () => {
    connect();
    await settle();
    expect(status()).toBe("online");
    expect(server.streams).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(44_000);
    expect(server.streams).toHaveLength(1);
    expect(server.streams[0].state).toBe("open");

    await vi.advanceTimersByTimeAsync(1_500);
    await settle();
    expect(server.streams[0].state).toBe("ended");
    expect(server.streams).toHaveLength(2);
    expect(server.streams[1].state).toBe("open");
    expect(status()).toBe("online");
  });

  it("says it is reconnecting while the server cannot be reached again, not that it is offline", async () => {
    connect();
    await settle();
    let answer: (value: unknown) => void = () => undefined;
    const normal = mocks.connect!;
    // Only the connection that is being reopened waits: whoever asks next gets the server at once.
    mocks.connect = () => {
      mocks.connect = normal;
      return new Promise((resolve) => { answer = resolve; });
    };

    await vi.advanceTimersByTimeAsync(46_000);
    await settle();
    expect(status()).toBe("reconnecting");
    expect(useAutopilotStore.getState().server.message).toBeNull();

    answer({ client: server.client("solo"), info: { serverId: "server-1", label: "Home server" }, fingerprint: PIN });
    await settle();
    expect(status()).toBe("online");
  });

  it("is kept alive by any message, not only by heartbeats", async () => {
    connect();
    await settle();
    await vi.advanceTimersByTimeAsync(40_000);
    server.push({ event: "book", data: { bookId: SERVER_BOOK.id, title: "On the server" } as ServerBookSummary });
    await vi.advanceTimersByTimeAsync(40_000);
    expect(server.streams).toHaveLength(1);
    expect(server.streams[0].state).toBe("open");

    await vi.advanceTimersByTimeAsync(6_000);
    await settle();
    expect(server.streams).toHaveLength(2);
  });

  it("is noticed at once when the tab comes back after the timers were frozen in the background", async () => {
    connect();
    await settle();
    vi.setSystemTime(Date.now() + 5 * 60_000);
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(server.streams[0].state).toBe("ended");
    expect(server.streams).toHaveLength(2);
  });

  it("is not opened again behind the author's back once the connection was switched off", async () => {
    connect();
    await settle();
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [SERVER_BOOK, LOCAL_BOOK] } });
    autopilotRuntime.ensureServerStream();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(server.streams).toHaveLength(1);
    expect(status()).toBe("disabled");
  });
});

/** The screen of the phone locks and unlocks: the browser says the page is hidden, and then shown again. */
function show(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  Object.defineProperty(document, "hidden", { configurable: true, get: () => state === "hidden" });
  document.dispatchEvent(new Event("visibilitychange"));
}

/** What the status of the connection went through, in order. */
function recordStatuses(): { seen: string[]; stop: () => void } {
  const seen: string[] = [];
  const stop = useAutopilotStore.subscribe((state) => {
    if (seen[seen.length - 1] !== state.server.status) seen.push(state.server.status);
  });
  return { seen, stop };
}

const unreachable = () => new ServerRequestError("The personal server is not reachable at http://127.0.0.1:24242.", 0, "unreachable");
const reachable = () => async () => ({ client: server.client("solo"), info: { serverId: "server-1", label: "Home server" }, fingerprint: PIN });
/** A connection attempt that waits for a network that is away, until it is cancelled. */
const hanging = (calls: { count: number }) => (options: unknown) => {
  calls.count += 1;
  const { signal } = options as { signal: AbortSignal };
  return new Promise<never>((_resolve, reject) => signal.addEventListener("abort", () => reject(unreachable()), { once: true }));
};

describe("a page that comes back after being away", () => {
  it("opens the connection again the moment the phone wakes, and says it is reconnecting meanwhile", async () => {
    connect();
    await settle();
    const { seen, stop } = recordStatuses();
    show("hidden");
    // The screen is locked: nothing runs, nothing arrives, and the network drops the connection without a word.
    vi.setSystemTime(Date.now() + 40_000);
    show("visible");
    await settle();
    stop();

    expect(seen).toEqual(["reconnecting", "online"]);
    expect(server.streams[0].state).toBe("ended");
    expect(server.streams).toHaveLength(2);
    expect(server.snapshotRequests).toEqual([SERVER_BOOK.id]);
  });

  it("does not wait for the heartbeat limit even when the phone slept for a few seconds only", async () => {
    connect();
    await settle();
    show("hidden");
    vi.setSystemTime(Date.now() + 12_000);
    show("visible");
    await settle();
    expect(server.streams).toHaveLength(2);
  });

  it("keeps a connection that the server went on talking to while the page was hidden", async () => {
    server.startHeartbeats(15_000);
    connect();
    await settle();
    show("hidden");
    await vi.advanceTimersByTimeAsync(60_000);
    show("visible");
    await settle();
    expect(server.streams).toHaveLength(1);
    expect(server.snapshotRequests).toEqual([]);
  });

  it("keeps the connection when the page was hidden for a moment", async () => {
    connect();
    await settle();
    show("hidden");
    await vi.advanceTimersByTimeAsync(3_000);
    show("visible");
    await settle();
    window.dispatchEvent(new Event("focus"));
    await settle();
    expect(server.streams).toHaveLength(1);
  });

  it("finds a hidden page whose connection went quiet when it is shown, without waiting for the limit", async () => {
    connect();
    await settle();
    show("hidden");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(server.streams).toHaveLength(1);
    show("visible");
    await settle();
    expect(server.streams).toHaveLength(2);
  });

  it("notices that a shown page was suspended (a laptop closed) from its own timers, without any event of the page", async () => {
    connect();
    await settle();
    vi.setSystemTime(Date.now() + 30_000);
    await vi.advanceTimersByTimeAsync(5_000);
    await settle();
    expect(server.streams[0].state).toBe("ended");
    expect(server.streams).toHaveLength(2);
  });

  it("does not take a page that is hidden and slowed down for one that was suspended", async () => {
    connect();
    await settle();
    show("hidden");
    // A browser lets a hidden page's timers run once a minute, and the network goes on delivering.
    vi.setSystemTime(Date.now() + 60_000);
    server.push({ event: "heartbeat", data: { at: new Date().toISOString() } });
    await vi.advanceTimersByTimeAsync(5_000);
    await settle();
    expect(server.streams).toHaveLength(1);
  });

  it("opens the connection again when the network comes back", async () => {
    connect();
    await settle();
    window.dispatchEvent(new Event("online"));
    await settle();
    expect(server.streams[0].state).toBe("ended");
    expect(server.streams).toHaveLength(2);
  });

  it("opens it again when the page is restored from the back/forward cache, and when it is resumed after a freeze, but not at an ordinary pageshow", async () => {
    connect();
    await settle();
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false }));
    await settle();
    expect(server.streams).toHaveLength(1);

    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    await settle();
    expect(server.streams).toHaveLength(2);

    document.dispatchEvent(new Event("resume"));
    await settle();
    expect(server.streams).toHaveLength(3);
  });

  it("looks again at a connection that was silent for longer than a heartbeat when the window gets the focus", async () => {
    connect();
    await settle();
    await vi.advanceTimersByTimeAsync(10_000);
    window.dispatchEvent(new Event("focus"));
    await settle();
    expect(server.streams).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(15_000);
    window.dispatchEvent(new Event("focus"));
    await settle();
    expect(server.streams[0].state).toBe("ended");
    expect(server.streams).toHaveLength(2);
  });

  it("says offline when the network goes away, and connects again at once when it is back, whatever the pause had grown to", async () => {
    connect();
    await settle();
    mocks.connect = async () => { throw unreachable(); };
    window.dispatchEvent(new Event("offline"));
    await vi.advanceTimersByTimeAsync(2_100);
    await settle();
    expect(status()).toBe("offline");
    expect(useAutopilotStore.getState().server.message).not.toBeNull();
    await vi.advanceTimersByTimeAsync(4_100 + 8_100);
    expect(status()).toBe("offline");

    mocks.connect = reachable();
    window.dispatchEvent(new Event("online"));
    await settle();
    expect(status()).toBe("online");
    expect(server.streams).toHaveLength(2);
  });

  it("ends the pause between two attempts when the page is shown again after being away", async () => {
    mocks.connect = async () => { throw unreachable(); };
    connect();
    await vi.advanceTimersByTimeAsync(2_100 + 4_100);
    expect(status()).toBe("offline");
    mocks.connect = reachable();
    show("hidden");
    await vi.advanceTimersByTimeAsync(6_000);
    expect(status()).toBe("offline");
    show("visible");
    await settle();
    expect(status()).toBe("online");
  });

  it("cancels an attempt that waits on a network that is away when the network comes back, and makes it again at once", async () => {
    connect();
    await settle();
    const calls = { count: 0 };
    mocks.connect = hanging(calls);
    window.dispatchEvent(new Event("online"));
    await settle();
    expect(calls.count).toBe(1);
    expect(status()).toBe("reconnecting");

    mocks.connect = reachable();
    window.dispatchEvent(new Event("online"));
    await settle();
    expect(status()).toBe("online");
    expect(server.streams).toHaveLength(2);
  });

  it("makes an attempt again at once, with more time, when it stalls on a dead connection, and says offline only after three", async () => {
    connect();
    await settle();
    const calls = { count: 0 };
    mocks.connect = hanging(calls);
    window.dispatchEvent(new Event("online"));
    await settle();
    expect(calls.count).toBe(1);

    await vi.advanceTimersByTimeAsync(4_000);
    expect(calls.count).toBe(2);
    expect(status()).toBe("reconnecting");
    await vi.advanceTimersByTimeAsync(7_900);
    expect(calls.count).toBe(2);
    await vi.advanceTimersByTimeAsync(100);
    expect(calls.count).toBe(3);
    expect(status()).toBe("reconnecting");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(status()).toBe("offline");

    mocks.connect = reachable();
    await vi.advanceTimersByTimeAsync(2_100);
    await settle();
    expect(status()).toBe("online");
  });

  it("gives up a new connection that delivers nothing at all, not even the server's greeting, after twenty seconds", async () => {
    server.sendsHello = false;
    connect();
    await settle();
    await vi.advanceTimersByTimeAsync(19_000);
    expect(server.streams).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_500);
    await settle();
    expect(server.streams).toHaveLength(2);
  });

  it("opens again at once a connection that was alive and was reset under the read, and says reconnecting, not offline", async () => {
    connect();
    await settle();
    await vi.advanceTimersByTimeAsync(20_000);
    const { seen, stop } = recordStatuses();
    server.open[0].fail(new TypeError("network error"));
    await settle();
    stop();

    expect(seen).toEqual(["reconnecting", "online"]);
    expect(useAutopilotStore.getState().server.message).toBeNull();
    expect(server.streams).toHaveLength(2);
  });

  it("keeps the pause for a connection that breaks as soon as it is made", async () => {
    connect();
    await settle();
    await vi.advanceTimersByTimeAsync(1_000);
    server.open[0].fail(new TypeError("network error"));
    await settle();
    expect(status()).toBe("offline");
    expect(server.streams).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2_100);
    await settle();
    expect(server.streams).toHaveLength(2);
  });

  it("stops listening to the page once the connection is switched off", async () => {
    connect();
    await settle();
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [SERVER_BOOK, LOCAL_BOOK] } });
    autopilotRuntime.ensureServerStream();
    await settle();
    window.dispatchEvent(new Event("online"));
    document.dispatchEvent(new Event("resume"));
    vi.setSystemTime(Date.now() + 60_000);
    await vi.advanceTimersByTimeAsync(10_000);
    await settle();
    expect(server.streams).toHaveLength(1);
    expect(status()).toBe("disabled");
  });
});

describe("after the connection came back", () => {
  it("downloads the books hosted on the server once, and clears the previews that may have ended meanwhile", async () => {
    connect();
    await settle();
    expect(server.snapshotRequests).toEqual([]);
    useAutopilotStore.setState({ live: { [SERVER_BOOK.id]: preview, [LOCAL_BOOK.id]: preview } });

    await vi.advanceTimersByTimeAsync(46_000);
    await settle();
    expect(server.streams).toHaveLength(2);
    expect(server.snapshotRequests).toEqual([SERVER_BOOK.id]);
    const live = useAutopilotStore.getState().live;
    expect(live[SERVER_BOOK.id]).toBeNull();
    // A step running in this very browser is not the server's to clear.
    expect(live[LOCAL_BOOK.id]).toEqual(preview);
  });

  describe("the files of a book that the server changed while the connection was away", () => {
    const summary = (revision: string) => ({ bookId: SERVER_BOOK.id, title: SERVER_BOOK.name, revision }) as ServerBookSummary;
    const syncs = () => vi.spyOn(autopilotRuntime as unknown as { syncInBackground: (bookId: string) => Promise<void> }, "syncInBackground").mockResolvedValue();
    afterEach(() => vi.restoreAllMocks());

    it("are brought to this browser a moment after the reconnection, once", async () => {
      const sync = syncs();
      server.books = [summary("r1")];
      connect();
      await settle();
      server.books = [summary("r2")];
      await vi.advanceTimersByTimeAsync(46_000);
      await settle();
      expect(server.streams).toHaveLength(2);
      expect(sync).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1_600);
      expect(sync.mock.calls).toEqual([[SERVER_BOOK.id]]);
    });

    it("are left alone when the book is as it was, and at the first connection", async () => {
      const sync = syncs();
      server.books = [summary("r1")];
      connect();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(sync).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(40_000);
      await settle();
      expect(server.streams).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(sync).not.toHaveBeenCalled();
    });

    it("count the changes that were heard before the connection went away: a book event already carried the new revision", async () => {
      const sync = syncs();
      server.books = [summary("r1")];
      connect();
      await settle();
      server.push({ event: "book", data: summary("r2") });
      server.books = [summary("r2")];
      await vi.advanceTimersByTimeAsync(46_000);
      await settle();
      await vi.advanceTimersByTimeAsync(5_000);
      expect(sync).not.toHaveBeenCalled();
    });

    it("are not a tab's to bring when another tab holds the connection: it is told of the reconnection, and passes no books", async () => {
      const sync = syncs();
      connect();
      await settle();
      (autopilotRuntime as unknown as { afterReconnect: (stream: unknown) => void }).afterReconnect({ shared: true, leader: false, id: "other" });
      await vi.advanceTimersByTimeAsync(5_000);
      expect(sync).not.toHaveBeenCalled();
      expect(server.snapshotRequests).toEqual([SERVER_BOOK.id]);
    });
  });

  describe("a download that was in flight when the connection died", () => {
    /** The connection hands its signal to the client, as the real one does: every request of the client ends when it aborts. */
    const withSignals = () => {
      mocks.connect = async (options) => ({ client: server.client("solo", (options as { signal?: AbortSignal }).signal), info: { serverId: "server-1", label: "Home server" }, fingerprint: PIN });
    };
    const view = () => useAutopilotStore.getState().views[SERVER_BOOK.id];
    // The downloads are kept in order by the runtime for the whole run of the tests: one that nobody answers must not hold the next test's up.
    afterEach(() => (autopilotRuntime as unknown as { abandonServerDownloads?: () => void }).abandonServerDownloads?.());

    it("is given up when the connection is opened again, and the download that replaces it is made at once: it does not wait behind it for the minute its own timeout takes", async () => {
      withSignals();
      connect();
      await settle();
      // A step ended and its download was sent; the connection died with the request on it, and nothing answers.
      server.holdSnapshots = true;
      void autopilotRuntime.refresh(SERVER_BOOK.id);
      await settle();
      expect(server.snapshotRequests).toEqual([SERVER_BOOK.id]);
      expect(view().loading).toBe(true);

      // The phone sleeps and wakes up: the connection is opened again, and the book is downloaded again.
      server.holdSnapshots = false;
      show("hidden");
      vi.setSystemTime(Date.now() + 40_000);
      show("visible");
      await settle();
      expect(server.abandonedSnapshots).toBe(1);
      expect(server.snapshotRequests).toEqual([SERVER_BOOK.id, SERVER_BOOK.id]);
      expect(view().snapshot).not.toBeNull();
      expect(view().loading).toBe(false);
      // What was given up is not an error of the book: the download that took its place says what the view shows.
      expect(view().error).toBeNull();
    });

    it("is left alone while the connection is alive", async () => {
      withSignals();
      server.startHeartbeats(15_000);
      connect();
      await settle();
      server.holdSnapshots = true;
      void autopilotRuntime.refresh(SERVER_BOOK.id);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(server.abandonedSnapshots).toBe(0);
      expect(server.snapshotRequests).toEqual([SERVER_BOOK.id]);
      expect(server.streams).toHaveLength(1);
    });
  });

  it("downloads once even when events pour in right after the reconnection", async () => {
    connect();
    await settle();
    await vi.advanceTimersByTimeAsync(46_000);
    await settle();
    for (let seq = 1; seq <= 5; seq += 1) {
      server.push({ event: "autopilot", data: { bookId: SERVER_BOOK.id, at: new Date().toISOString(), seq, type: "run-started", runId: "run-1", host: "server" } });
    }
    await vi.advanceTimersByTimeAsync(10_000);
    expect(server.snapshotRequests.length).toBeLessThanOrEqual(3);
    const requestsAfterReconnect = server.snapshotRequests.length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(server.snapshotRequests).toHaveLength(requestsAfterReconnect);
  });

  it("does the same when the server closes the stream", async () => {
    connect();
    await settle();
    useAutopilotStore.setState({ live: { [SERVER_BOOK.id]: preview } });
    server.open[0].end();
    await vi.advanceTimersByTimeAsync(3_000);
    await settle();

    expect(server.streams).toHaveLength(2);
    expect(useAutopilotStore.getState().live[SERVER_BOOK.id]).toBeNull();
    expect(server.snapshotRequests).toEqual([SERVER_BOOK.id]);
  });

  describe("the step that streams while the connection was away", () => {
    const concept = { ...task, id: "activity-concept", task: "concept", phase: "concept", title: "Designing the concept of the book" } as AutopilotActivity;
    const JSON_SO_FAR = "{\"logline\":\"A glassmaker's daughter must expose";
    const live = () => useAutopilotStore.getState().live[SERVER_BOOK.id];
    let seq = 0;
    const push = (body: Record<string, unknown>) => server.push({ event: "autopilot", data: { bookId: SERVER_BOOK.id, at: new Date().toISOString(), seq: ++seq, ...body } as never });

    it("is shown again at once from the snapshot, which takes the place of the preview that was cleared, and the events go on from it", async () => {
      connect();
      await settle();
      push({ type: "task-started", activity: concept });
      push({ type: "task-progress", activityId: concept.id, callSeq: 1, kind: "json", characters: 13, preview: "{\"logline\":\"" });
      await settle();
      expect(live()).toMatchObject({ preview: "{\"logline\":\"", json: true });

      // The stream ends while the JSON goes on: the snapshot says how far it is.
      server.running = true;
      server.live = { activity: concept, characters: JSON_SO_FAR.length, preview: JSON_SO_FAR, json: true, bytes: 300, callSeq: 1 };
      server.open[0].end();
      await vi.advanceTimersByTimeAsync(3_000);
      await settle();
      expect(server.snapshotRequests).toEqual([SERVER_BOOK.id]);
      expect(live()).toEqual(server.live);

      // The numbers that follow keep the text; the JSON that follows goes on from it.
      push({ type: "task-progress", activityId: concept.id, callSeq: 1, bytes: 900, characters: JSON_SO_FAR.length, preview: JSON_SO_FAR });
      await settle();
      expect(live()).toMatchObject({ preview: JSON_SO_FAR, characters: JSON_SO_FAR.length, bytes: 900, json: true });
      push({ type: "task-progress", activityId: concept.id, callSeq: 1, kind: "json", characters: JSON_SO_FAR.length + 4, preview: `${JSON_SO_FAR} the` });
      await settle();
      expect(live()).toMatchObject({ preview: `${JSON_SO_FAR} the`, characters: JSON_SO_FAR.length + 4, bytes: 900 });
    });

    it("is not brought back by a snapshot when the events said it ended", async () => {
      connect();
      await settle();
      push({ type: "task-started", activity: concept });
      push({ type: "task-progress", activityId: concept.id, callSeq: 1, kind: "json", characters: JSON_SO_FAR.length, preview: JSON_SO_FAR });
      // A snapshot taken just before the step ended, downloaded after its end was heard.
      server.running = true;
      server.live = { activity: concept, characters: JSON_SO_FAR.length, preview: JSON_SO_FAR, json: true, callSeq: 1 };
      push({ type: "task-finished", activity: { ...concept, status: "succeeded", endedAt: new Date().toISOString() } });
      await vi.advanceTimersByTimeAsync(1_000);
      await settle();
      expect(server.snapshotRequests).toEqual([SERVER_BOOK.id]);
      expect(live()).toBeNull();
    });
  });

  it("does nothing special for the very first connection: the pages ask for their own books", async () => {
    useAutopilotStore.setState({ live: { [SERVER_BOOK.id]: preview } });
    connect();
    await settle();
    expect(server.snapshotRequests).toEqual([]);
    expect(useAutopilotStore.getState().live[SERVER_BOOK.id]).toEqual(preview);
  });
});

describe("the texts of the connection", () => {
  it.each(["en", "it"])("has a name for the reconnecting state in %s", (lng) => {
    expect(i18n.exists("personalServer.status.reconnecting", { lng })).toBe(true);
    expect(i18n.exists("autopilot.serverReconnecting", { lng })).toBe(true);
  });
});
