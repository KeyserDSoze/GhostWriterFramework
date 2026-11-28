import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_VERSION } from "@/config/version";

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

    const attempts = () => registered.filter((entry) => entry.url.includes(`v=${NEWER}`)).length;
    const before = attempts();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(attempts()).toBe(before + 1);
    expect(useAppUpdateStore.getState().retry.made).toBe(1);
    onRegister = installsAs("redundant");
    // The next waits: 1 minute, 5 minutes, 15 minutes; then it stops.
    for (const wait of [60_000, 5 * 60_000, 15 * 60_000]) {
      report({ event: "install-failed", version: NEWER, url: "https://x.test/assets/a.js", status: 0, reason: "network" });
      expect(useAppUpdateStore.getState().retry.at).toBe(Date.now() + wait);
      await vi.advanceTimersByTimeAsync(wait);
    }
    report({ event: "install-failed", version: NEWER, url: "https://x.test/assets/a.js", status: 0, reason: "network" });
    state = useAppUpdateStore.getState();
    expect(state.retry).toEqual({ made: 4, at: null });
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
