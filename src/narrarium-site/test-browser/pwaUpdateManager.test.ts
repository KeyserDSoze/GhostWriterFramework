import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_VERSION } from "@/config/version";

const mocks = vi.hoisted(() => ({ heal: vi.fn(async () => true), activate: vi.fn(async () => true), reinstalling: false }));
vi.mock("@/lib/staleHeal", async (original) => ({ ...(await original<typeof import("@/lib/staleHeal")>()), healStalePage: mocks.heal, isReinstallingAppFiles: () => mocks.reinstalling }));
vi.mock("@/pwa", async (original) => ({ ...(await original<typeof import("@/pwa")>()), activateAvailableUpdate: mocks.activate }));

// The registration of the service worker and its checks, with a service worker of the browser that is a fake: workers that change state when the test says, a registration that
// registers what it is asked, a channel that carries what the worker reports. What the page learns of an install, and what it does about it, is what is under test.

class FakeWorker extends EventTarget {
  state: ServiceWorkerState = "installing";
  postMessage = vi.fn();
  constructor(readonly scriptURL: string) { super(); }
  become(state: ServiceWorkerState) { this.state = state; this.dispatchEvent(new Event("statechange")); }
}

class FakeRegistration extends EventTarget {
  installing: FakeWorker | null = null;
  waiting: FakeWorker | null = null;
  active: FakeWorker | null = new FakeWorker(`https://x.test/sw.js?v=${APP_VERSION}`);
  update = vi.fn(async () => undefined);
}

const channels: FakeChannel[] = [];
class FakeChannel {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  constructor(readonly name: string) { channels.push(this); }
  close() {}
}

const NEWER = "999.0.0";
let registration: FakeRegistration;
let registered: Array<{ url: string; options: unknown }>;
let site: { ok: boolean; status: number; body: unknown } | "throw";
/** What happens when a worker of a new version is registered: it begins to install, and the test decides how it ends. */
let onRegister: (worker: FakeWorker) => void;
let manager: typeof import("@/pwaManager");
/** The store the manager uses: the modules are loaded again for each test, so that each starts without what the one before left. */
let useAppUpdateStore: typeof import("@/store/appUpdateStore").useAppUpdateStore;

/** The listeners the manager put on the page, taken off after each test: the page of the next test is a new one. */
const listeners: Array<[EventTarget, string, EventListenerOrEventListenerObject]> = [];
const track = (target: EventTarget) => {
  const add = target.addEventListener.bind(target);
  vi.spyOn(target, "addEventListener").mockImplementation((type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) => {
    if (listener) listeners.push([target, type, listener]);
    add(type, listener, options);
  });
};

const report = (data: object) => channels[0]!.onmessage?.({ data: { type: "NARRARIUM_SW", ...data } });
const flush = async () => { for (let turn = 0; turn < 8; turn += 1) await Promise.resolve(); };

beforeEach(async () => {
  mocks.heal.mockReset().mockResolvedValue(true);
  mocks.activate.mockReset().mockResolvedValue(true);
  mocks.reinstalling = false;
  vi.useFakeTimers();
  vi.stubEnv("PROD", true);
  track(window);
  track(document);
  channels.length = 0;
  registered = [];
  site = { ok: true, status: 200, body: { version: APP_VERSION } };
  onRegister = () => undefined;
  registration = new FakeRegistration();
  vi.stubGlobal("BroadcastChannel", FakeChannel);
  vi.stubGlobal("fetch", vi.fn(async () => {
    if (site === "throw") throw new TypeError("Failed to fetch");
    return { ok: site.ok, status: site.status, json: async () => site === "throw" ? {} : site.body };
  }));
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: Object.assign(new EventTarget(), {
      controller: {},
      register: vi.fn(async (url: string, options: unknown) => {
        registered.push({ url, options });
        if (url.includes(`v=${NEWER}`) && !registration.installing && !registration.waiting) {
          const worker = new FakeWorker(`https://x.test${url}`);
          registration.installing = worker;
          registration.dispatchEvent(new Event("updatefound"));
          onRegister(worker);
        }
        return registration;
      }),
    }),
  });
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  localStorage.clear();
  vi.resetModules();
  useAppUpdateStore = (await import("@/store/appUpdateStore")).useAppUpdateStore;
  manager = await import("@/pwaManager");
});

afterEach(() => {
  for (const [target, type, listener] of listeners.splice(0)) target.removeEventListener(type, listener);
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** The worker of the new version installs, and ends as `state`: the way the browser moves it. */
const installsAs = (state: "installed" | "redundant") => (worker: FakeWorker) => {
  setTimeout(() => {
    if (state === "installed") { registration.installing = null; registration.waiting = worker; }
    else registration.installing = null;
    worker.become(state);
  }, 10);
};

describe("the start of the update manager", () => {
  it("registers the worker of this version without the HTTP cache, and checks at once", async () => {
    manager.startUpdateManager();
    await flush();
    expect(registered[0]).toEqual({ url: `/sw.js?v=${APP_VERSION}`, options: { scope: "/", updateViaCache: "none" } });
    expect((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]).toMatch(/^\/version\.json\?_=\d+$/);
    expect(useAppUpdateStore.getState().result).toEqual({ kind: "up-to-date", siteVersion: APP_VERSION });
    expect(useAppUpdateStore.getState().phase).toBe("active");
    expect(useAppUpdateStore.getState().lastCheckAt).toBeTypeOf("number");
  });

  it("says that the browser refused the registration", async () => {
    (navigator.serviceWorker.register as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("SecurityError"));
    manager.startUpdateManager();
    await flush();
    expect(useAppUpdateStore.getState().result).toMatchObject({ kind: "register-failed", detail: "SecurityError" });
  });
});

describe("while the app files are being taken away (#133)", () => {
  beforeEach(() => { site = { ok: true, status: 200, body: { version: NEWER } }; });

  it("registers nothing, refreshes nothing and asks the site nothing: a worker registered now would bring back the registration that is being removed, with the old worker active", async () => {
    site = { ok: true, status: 200, body: { version: APP_VERSION } };
    manager.startUpdateManager();
    await flush();
    site = { ok: true, status: 200, body: { version: NEWER } };
    registered.length = 0;
    (fetch as unknown as ReturnType<typeof vi.fn>).mockClear();
    registration.update.mockClear();
    mocks.reinstalling = true;
    const before = useAppUpdateStore.getState().result;
    await manager.checkForUpdates({ manual: true });
    await manager.checkForUpdates();
    await vi.advanceTimersByTimeAsync(6 * 60 * 1000);
    expect(registered).toEqual([]);
    expect(registration.update).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(useAppUpdateStore.getState().result).toEqual(before);
  });

  it("a check that was already on its way when the files began to go registers nothing and refreshes nothing either", async () => {
    let release: () => void = () => undefined;
    (fetch as unknown as ReturnType<typeof vi.fn>).mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve({ ok: true, status: 200, json: async () => ({ version: NEWER }) }); }));
    manager.startUpdateManager();
    await flush();
    registered.length = 0;
    mocks.reinstalling = true;
    release();
    await flush();
    await vi.advanceTimersByTimeAsync(50);
    expect(registered).toEqual([]);
  });

  it("does not start at all when it is loaded while the files are being taken away", async () => {
    mocks.reinstalling = true;
    manager.startUpdateManager();
    await flush();
    expect(registered).toEqual([]);
  });
});

describe("a page opened by a reinstall of the app files (#133)", () => {
  const MARK = "narrarium-reinstalled-at";
  const worker = (version: string) => new FakeWorker(`https://x.test/sw.js?v=${version}`);
  // The tests run as version 0.0.0, which no worker is older than: this page runs 5.0.0, and the old release is 4.0.0.
  const PAGE = "5.0.0";
  const OLD = "4.0.0";
  beforeEach(async () => {
    sessionStorage.clear();
    vi.stubGlobal("__APP_VERSION__", PAGE);
    vi.resetModules();
    manager = await import("@/pwaManager");
    registration.active = worker(OLD);
  });

  it("asks the worker of this release to take over when the registration came back with the worker of the old release in charge: nothing else would ask it to go", async () => {
    sessionStorage.setItem(MARK, String(Date.now()));
    const ours = worker(PAGE);
    registration.installing = ours;
    manager.startUpdateManager();
    await flush();
    expect(ours.postMessage).not.toHaveBeenCalledWith({ type: "SKIP_WAITING", rebuild: true, version: PAGE });
    registration.installing = null;
    registration.waiting = ours;
    ours.become("installed");
    await flush();
    expect(ours.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING", rebuild: true, version: PAGE });
    expect(sessionStorage.getItem(MARK), "the mark is for this page only").toBeNull();
  });

  it("asks at once when the worker of this release already waits behind the old one", async () => {
    sessionStorage.setItem(MARK, String(Date.now()));
    const ours = worker(PAGE);
    registration.waiting = ours;
    manager.startUpdateManager();
    await flush();
    expect(ours.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING", rebuild: true, version: PAGE });
  });

  it("leaves everything as it is when the page was not opened by a reinstall, when the worker in charge is this release's, or when the mark is the leftover of something else", async () => {
    for (const [mark, active] of [[null, OLD], [String(Date.now()), PAGE], [String(Date.now() - 3 * 60_000), OLD], ["not a time", OLD]] as const) {
      sessionStorage.clear();
      if (mark) sessionStorage.setItem(MARK, mark);
      registration.active = worker(active);
      const ours = worker(PAGE);
      registration.installing = null;
      registration.waiting = ours;
      vi.resetModules();
      manager = await import("@/pwaManager");
      manager.startUpdateManager();
      await flush();
      expect(ours.postMessage, `${mark} ${active}`).not.toHaveBeenCalledWith({ type: "SKIP_WAITING", rebuild: true, version: PAGE });
    }
  });

  it("does not put a worker of another release in charge, and gives up when the worker of this release never comes", async () => {
    sessionStorage.setItem(MARK, String(Date.now()));
    const other = worker("4.5.0");
    registration.waiting = other;
    manager.startUpdateManager();
    await flush();
    await vi.advanceTimersByTimeAsync(61_000);
    expect(other.postMessage).not.toHaveBeenCalledWith({ type: "SKIP_WAITING", rebuild: true, version: PAGE });
  });
});

describe("what a page does with the workers around a reinstall (#133)", () => {
  const MARK = "narrarium-reinstalled-at";
  it("asks nothing of the worker in charge at the start unless it is of this release: a worker of another release ignores what a reinstall retired and would put its caches back", async () => {
    registration.active = new FakeWorker("https://x.test/sw.js?v=9.9.9");
    manager.startUpdateManager();
    await flush();
    expect(registration.active.postMessage).not.toHaveBeenCalledWith({ type: "CACHE_REMAINING" });
    vi.resetModules();
    manager = await import("@/pwaManager");
    registration.active = new FakeWorker(`https://x.test/sw.js?v=${APP_VERSION}`);
    manager.startUpdateManager();
    await flush();
    expect(registration.active.postMessage).toHaveBeenCalledWith({ type: "CACHE_REMAINING" });
  });

  it("does not ask the files of a worker that installed while the app files are being taken away", async () => {
    mocks.reinstalling = true;
    manager.startUpdateManager();
    await flush();
    mocks.reinstalling = false;
    registration.active = new FakeWorker(`https://x.test/sw.js?v=${APP_VERSION}`);
    manager.startUpdateManager();
    await flush();
    const worker = new FakeWorker(`https://x.test/sw.js?v=${NEWER}`);
    registration.installing = worker;
    registration.dispatchEvent(new Event("updatefound"));
    mocks.reinstalling = true;
    worker.become("installed");
    expect(worker.postMessage).not.toHaveBeenCalledWith({ type: "CACHE_REMAINING" });
  });

  it("does not ask for the takeover when a reinstall began while the worker of this release was awaited", async () => {
    vi.stubGlobal("__APP_VERSION__", "5.0.0");
    vi.resetModules();
    manager = await import("@/pwaManager");
    sessionStorage.setItem(MARK, String(Date.now()));
    registration.active = new FakeWorker("https://x.test/sw.js?v=4.0.0");
    const ours = new FakeWorker("https://x.test/sw.js?v=5.0.0");
    registration.installing = ours;
    manager.startUpdateManager();
    await flush();
    mocks.reinstalling = true;
    registration.installing = null;
    registration.waiting = ours;
    ours.become("installed");
    await flush();
    expect(ours.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: "SKIP_WAITING" }));
  });
});

describe("a registration still pending when the app files are taken away (#133)", () => {
  it("is not followed, and the worker in charge is not asked for anything, once it resolves", async () => {
    const active = new FakeWorker("https://x.test/sw.js?v=0.0.1");
    registration.active = active;
    let resolveRegister: (r: unknown) => void = () => {};
    const register = vi.fn(() => new Promise((resolve) => { resolveRegister = resolve; }));
    (navigator.serviceWorker as unknown as { register: unknown }).register = register;
    manager.startUpdateManager();
    mocks.reinstalling = true;
    resolveRegister(registration);
    await flush();
    expect(active.postMessage).not.toHaveBeenCalledWith({ type: "CACHE_REMAINING" });
    expect(register).toHaveBeenCalledTimes(1);
    mocks.reinstalling = false;
  });
});

describe("a new version on the site", () => {
  beforeEach(() => { site = { ok: true, status: 200, body: { version: NEWER } }; });

  it("is installed, kept as the version that waits, and the rest of its files are asked for", async () => {
    onRegister = installsAs("installed");
    manager.startUpdateManager();
    await flush();
    await vi.advanceTimersByTimeAsync(20);
    const state = useAppUpdateStore.getState();
    expect(registered.map((entry) => entry.url)).toEqual([`/sw.js?v=${APP_VERSION}`, `/sw.js?v=${NEWER}`]);
    expect(state.version).toBe(NEWER);
    expect(state.worker).toBe(registration.waiting);
    expect(state.phase).toBe("waiting");
    expect(state.result).toEqual({ kind: "waiting", siteVersion: NEWER });
    expect(registration.waiting!.postMessage).toHaveBeenCalledWith({ type: "CACHE_REMAINING" });
  });

  it("asks the worker that is installed to finish what the install left, at every start, and the worker of a first install as soon as it installs", async () => {
    manager.startUpdateManager();
    await flush();
    expect(registration.active!.postMessage).toHaveBeenCalledWith({ type: "CACHE_REMAINING" });
    const first = new FakeWorker(`https://x.test/sw.js?v=${APP_VERSION}`);
    (navigator.serviceWorker as unknown as { controller: unknown }).controller = null;
    registration.installing = first;
    registration.dispatchEvent(new Event("updatefound"));
    first.become("installed");
    expect(first.postMessage).toHaveBeenCalledWith({ type: "CACHE_REMAINING" });
    expect(useAppUpdateStore.getState().worker, "a first install is not an update that waits").toBeNull();
  });

  it("says which file the install failed on, and tries again by itself after a wait that grows, until the tries are used", async () => {
    onRegister = installsAs("redundant");
    manager.startUpdateManager();
    await flush();
    await vi.advanceTimersByTimeAsync(20);
    report({ event: "install-failed", version: NEWER, url: "https://x.test/assets/a.js", status: 404, reason: "http" });
    let state = useAppUpdateStore.getState();
    expect(state.install).toEqual({ version: NEWER, phase: "failed", url: "https://x.test/assets/a.js", status: 404, reason: "http" });
    expect(state.result).toEqual({ kind: "install-failed", siteVersion: NEWER, url: "https://x.test/assets/a.js", status: 404, reason: "http" });
    expect(state.phase).toBe("redundant");
    expect(state.retry.made).toBe(0);
    expect(state.retry.at).toBe(Date.now() + 15_000);

    // Each retry is a check (the release that failed may be gone from the site, and the one that replaced it is what must be installed): it asks the site for its version.
    const asked = () => (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.length;
    const before = asked();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(asked(), "the retry asked the site which version it serves").toBe(before + 1);
    expect(useAppUpdateStore.getState().retry.made).toBe(1);
    onRegister = installsAs("redundant");
    // The next waits grow: 1 minute, 5 minutes, 15 minutes; then it stops.
    for (const [made, wait] of [[1, 60_000], [2, 5 * 60_000], [3, 15 * 60_000]] as const) {
      report({ event: "install-failed", version: NEWER, url: "https://x.test/assets/a.js", status: 0, reason: "network" });
      expect(useAppUpdateStore.getState().retry).toEqual({ made, at: Date.now() + wait });
      await vi.advanceTimersByTimeAsync(wait);
    }
    report({ event: "install-failed", version: NEWER, url: "https://x.test/assets/a.js", status: 0, reason: "network" });
    state = useAppUpdateStore.getState();
    expect(state.retry).toEqual({ made: 4, at: null });
  });

  it("tries the newest release again, not the one that failed: the site has moved on", async () => {
    onRegister = installsAs("redundant");
    manager.startUpdateManager();
    await flush();
    await vi.advanceTimersByTimeAsync(20);
    report({ event: "install-failed", version: NEWER, url: "https://x.test/assets/a.js", status: 404, reason: "http" });
    const newest = "999.0.1";
    site = { ok: true, status: 200, body: { version: newest } };
    await vi.advanceTimersByTimeAsync(15_000);
    expect(registered[registered.length - 1]?.url).toBe(`/sw.js?v=${newest}`);
  });

  it("does not try again while the browser is offline", async () => {
    manager.startUpdateManager();
    await flush();
    report({ event: "install-failed", version: NEWER, url: "https://x.test/assets/a.js", status: 0, reason: "network" });
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    const before = registered.length;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(registered.length).toBe(before);
  });

  it("says that the new version was not put over this one when it had not finished downloading, and looks for a newer one", async () => {
    onRegister = installsAs("installed");
    manager.startUpdateManager();
    await flush();
    await vi.advanceTimersByTimeAsync(20);
    const asked = () => (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.length;
    const before = asked();
    useAppUpdateStore.setState({ promptOpen: false, updateRequested: true });
    report({ event: "activate-refused", version: NEWER, url: "https://x.test/assets/a.js", status: 404, reason: "http", failed: 1 });
    expect(useAppUpdateStore.getState()).toMatchObject({ blocked: { reason: "incomplete", detail: "https://x.test/assets/a.js" }, promptOpen: true, updateRequested: false });
    await flush();
    expect(asked(), "a newer release may be on the site: it asks").toBe(before + 1);
  });

  it("follows the files of the new version while the author waits: how many are held, then that it takes over", async () => {
    manager.startUpdateManager();
    await flush();
    report({ event: "update-progress", version: NEWER, done: 5, total: 20 });
    expect(useAppUpdateStore.getState().updateProgress, "nothing to say when no update was asked for").toBeUndefined();
    useAppUpdateStore.setState({ updating: "working", updateRequested: true });
    report({ event: "update-progress", version: NEWER, done: 5, total: 20 });
    expect(useAppUpdateStore.getState().updateProgress).toMatchObject({ stage: "downloading", done: 5, total: 20 });
    report({ event: "update-progress", version: NEWER, done: 20, total: 20 });
    expect(useAppUpdateStore.getState().updateProgress).toMatchObject({ stage: "downloading", done: 20, total: 20 });
    report({ event: "update-activating", version: NEWER });
    expect(useAppUpdateStore.getState().updateProgress?.stage).toBe("activating");
    report({ event: "activate-refused", version: NEWER, url: "https://x.test/assets/a.js", status: 404, reason: "http", failed: 1 });
    // The newest release is looked for next (`moveToNewest`), which says it is working again, without a count.
    expect(useAppUpdateStore.getState().updateProgress).toBeUndefined();
    expect(useAppUpdateStore.getState().blocked).toMatchObject({ reason: "incomplete" });
  });

  it("forgets the retries when the install worked", async () => {
    manager.startUpdateManager();
    await flush();
    report({ event: "install-failed", version: NEWER, url: "https://x.test/assets/a.js", status: 0, reason: "timeout" });
    expect(useAppUpdateStore.getState().retry.at).not.toBeNull();
    report({ event: "install-ok", version: NEWER });
    expect(useAppUpdateStore.getState().retry).toEqual({ made: 0, at: null });
    expect(useAppUpdateStore.getState().install).toEqual({ version: NEWER, phase: "installed" });
  });

  it("ignores what is not a report of the service worker", async () => {
    manager.startUpdateManager();
    await flush();
    channels[0]!.onmessage?.({ data: { type: "other", event: "install-failed", version: NEWER } });
    channels[0]!.onmessage?.({ data: null });
    expect(useAppUpdateStore.getState().install).toBeUndefined();
  });
});

describe("one press that must end on the new version", () => {
  it("offline changes nothing and says so", async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    expect(await manager.moveToNewest()).toBe(true);
    expect(useAppUpdateStore.getState()).toMatchObject({ updating: "offline", promptOpen: true });
    expect(mocks.heal).not.toHaveBeenCalled();
    expect(registered).toEqual([]);
  });

  it("when the site cannot be asked, leaves it to the replacement of the files, which does nothing without the site's word", async () => {
    site = "throw";
    mocks.heal.mockResolvedValue(false);
    expect(await manager.moveToNewest()).toBe(false);
    expect(mocks.activate).not.toHaveBeenCalled();
    expect(useAppUpdateStore.getState().updating).toBeUndefined();
  });

  it("asks the worker for the new version, and lets it take over: the page goes away with it, and the files are not touched", async () => {
    site = { ok: true, status: 200, body: { version: NEWER } };
    onRegister = installsAs("installed");
    const pending = manager.moveToNewest();
    await vi.advanceTimersByTimeAsync(20);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await pending).toBe(true);
    expect(mocks.activate).toHaveBeenCalledWith(false);
    expect(registered.map((entry) => entry.url)).toContain(`/sw.js?v=${NEWER}`);
    // The worker did not take the page over in the time it was given: the files are replaced.
    expect(mocks.heal).toHaveBeenCalledWith(false);
  });

  it("when no worker of the new version installs, replaces the app files, once the site is known to serve it", async () => {
    site = { ok: true, status: 200, body: { version: NEWER } };
    onRegister = installsAs("redundant");
    const pending = manager.moveToNewest();
    await vi.advanceTimersByTimeAsync(20);
    expect(await pending).toBe(true);
    expect(mocks.activate).not.toHaveBeenCalled();
    expect(mocks.heal).toHaveBeenCalledWith(false);
    expect(useAppUpdateStore.getState().updating).toBe("working");
  });

  it("says nothing is being done and lets the caller reload when the files cannot be replaced (nothing newer, or what runs here is not to be gone over)", async () => {
    mocks.heal.mockResolvedValue(false);
    expect(await manager.moveToNewest()).toBe(false);
    expect(useAppUpdateStore.getState().updating).toBeUndefined();
  });

  it("is one press at a time", async () => {
    mocks.heal.mockImplementation(() => new Promise(() => undefined));
    void manager.moveToNewest();
    await vi.advanceTimersByTimeAsync(50);
    expect(await manager.moveToNewest()).toBe(true);
    expect(mocks.heal).toHaveBeenCalledTimes(1);
  });

  it("a release that was refused for being incomplete is gone over by the same way", async () => {
    manager.startUpdateManager();
    await flush();
    report({ event: "activate-refused", version: NEWER, url: "https://x.test/assets/a.js", status: 404, reason: "http", failed: 1 });
    await vi.advanceTimersByTimeAsync(20);
    expect(mocks.heal).toHaveBeenCalledWith(false);
  });
});

describe("when the check runs", () => {
  const fetches = () => (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.length;

  it("runs on the pageshow, the focus and the return to the foreground of the page, at most once a minute, and on the network coming back at once", async () => {
    manager.startUpdateManager();
    await flush();
    const first = fetches();
    window.dispatchEvent(new Event("pageshow"));
    window.dispatchEvent(new Event("focus"));
    await flush();
    expect(fetches(), "a burst a few seconds after the first check is one thing, and it has been checked").toBe(first);
    await vi.advanceTimersByTimeAsync(61_000);
    window.dispatchEvent(new Event("pageshow"));
    await flush();
    expect(fetches()).toBe(first + 1);
    await vi.advanceTimersByTimeAsync(61_000);
    window.dispatchEvent(new Event("focus"));
    await flush();
    expect(fetches()).toBe(first + 2);
    await vi.advanceTimersByTimeAsync(61_000);
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
    await flush();
    expect(fetches()).toBe(first + 3);
    window.dispatchEvent(new Event("online"));
    await flush();
    expect(fetches(), "the network back is no burst: it is checked at once").toBe(first + 4);
  });

  it("runs every five minutes", async () => {
    manager.startUpdateManager();
    await flush();
    const first = fetches();
    await vi.advanceTimersByTimeAsync(5 * 60_000 + 10);
    expect(fetches()).toBeGreaterThan(first);
  });

  it("is made by hand whenever the author asks, answers in the store, and is one check at a time", async () => {
    manager.startUpdateManager();
    await flush();
    const first = fetches();
    const a = manager.checkForUpdates({ manual: true });
    const b = manager.checkForUpdates({ manual: true });
    expect(a).toBe(b);
    expect(await a).toEqual({ kind: "up-to-date", siteVersion: APP_VERSION });
    expect(fetches()).toBe(first + 1);
    expect(useAppUpdateStore.getState().checking).toBe(false);
    site = "throw";
    expect(await manager.checkForUpdates({ manual: true })).toEqual({ kind: "site-unreachable", detail: "Failed to fetch" });
    expect(useAppUpdateStore.getState().result).toEqual({ kind: "site-unreachable", detail: "Failed to fetch" });
    expect(useAppUpdateStore.getState().siteVersion, "what the site last said is kept").toBe(APP_VERSION);
  });

  it("starts the retries of a failed install over when the author checks by hand", async () => {
    manager.startUpdateManager();
    await flush();
    useAppUpdateStore.setState({ retry: { made: 4, at: null } });
    await manager.checkForUpdates({ manual: true });
    expect(useAppUpdateStore.getState().retry).toEqual({ made: 0, at: null });
  });
});
