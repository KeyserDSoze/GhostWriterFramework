import { APP_VERSION } from "@/config/version";
import { runUpdateCheck, type InstallReport, type UpdateCheckResult } from "@/lib/updateCheck";
import { INSTALL_RETRY_DELAYS_MS, useAppUpdateStore, type WorkerPhase } from "@/store/appUpdateStore";

/**
 * The registration of the service worker and everything the app does to learn that there is a new version: the checks (at load, every five minutes, when the page comes back to the
 * foreground, is restored from the back-forward cache, gets the focus or the network), the report of the install that the service worker sends, and the retries of an install that failed.
 * It is the part of `pwa.ts` that the page does not need to start, so it is a chunk of its own. Every outcome is kept in the update store, so the page can say it in words.
 */

const CHECK_INTERVAL_MS = 5 * 60 * 1000;
/** The triggers that come in bursts (the page is shown, focused and online at once) check at most this often; the check by hand never waits. */
const CHECK_GUARD_MS = 60_000;
const REPORT_CHANNEL = "narrarium-sw";

let registration: ServiceWorkerRegistration | null = null;
let installingSince: number | null = null;
let lastRun = 0;
let running: Promise<UpdateCheckResult> | null = null;
let retryTimer: number | undefined;

const store = () => useAppUpdateStore;
const base = () => (import.meta.env.BASE_URL || "/").replace(/\/$/, "");
const swUrl = (version: string) => `${base()}/sw.js?v=${encodeURIComponent(version)}`;

function workerVersion(worker: ServiceWorker): string {
  try {
    return new URL(worker.scriptURL).searchParams.get("v") || APP_VERSION;
  } catch {
    return APP_VERSION;
  }
}

function phaseOf(current: ServiceWorkerRegistration | null): WorkerPhase {
  if (!current) return "none";
  if (current.installing) return "installing";
  if (current.waiting) return "waiting";
  return current.active ? "active" : "none";
}

function setPhase(phase?: WorkerPhase): void {
  store().setState({ phase: phase ?? phaseOf(registration) });
}

function clearRetry(): void {
  window.clearTimeout(retryTimer);
  retryTimer = undefined;
  store().setState({ retry: { made: 0, at: null } });
}

/** An install that failed is tried again after a wait that grows (`INSTALL_RETRY_DELAYS_MS`), while the browser is online, and then it is left to the author's check. */
function scheduleRetry(version: string): void {
  const { retry } = store().getState();
  const delay = INSTALL_RETRY_DELAYS_MS[retry.made];
  window.clearTimeout(retryTimer);
  if (delay === undefined) {
    store().setState({ retry: { made: retry.made, at: null } });
    return;
  }
  store().setState({ retry: { made: retry.made, at: Date.now() + delay } });
  retryTimer = window.setTimeout(() => {
    store().setState({ retry: { made: retry.made + 1, at: null } });
    if (navigator.onLine === false) return;
    void navigator.serviceWorker.register(swUrl(version), { scope: base() + "/", updateViaCache: "none" }).then((next) => { registration = next; follow(next); }).catch(() => scheduleRetry(version));
  }, delay);
}

function onReport(data: unknown): void {
  const message = data as { type?: string; event?: string; version?: string; url?: string; status?: number; reason?: InstallReport["reason"] } | null;
  if (!message || message.type !== "NARRARIUM_SW" || typeof message.version !== "string") return;
  const version = message.version;
  if (message.event === "install-started") store().setState({ install: { version, phase: "installing" } });
  else if (message.event === "install-ok") {
    store().setState({ install: { version, phase: "installed" } });
    clearRetry();
  } else if (message.event === "install-failed") {
    const detail = { ...(message.url ? { url: message.url } : {}), ...(message.status !== undefined ? { status: message.status } : {}), ...(message.reason ? { reason: message.reason } : {}) };
    // What the page says follows what the service worker reports, also after the check that started the install has answered.
    store().setState({ install: { version, phase: "failed", ...detail }, phase: "redundant", result: { kind: "install-failed", siteVersion: version, ...detail } });
    scheduleRetry(version);
  }
}

/** Follows the workers of a registration: the one that installs, and the one that waits, which is the new version the author may take. */
const followed = new WeakSet<ServiceWorkerRegistration>();
function follow(current: ServiceWorkerRegistration): void {
  if (followed.has(current)) { setPhase(); return; }
  followed.add(current);
  const watch = (worker: ServiceWorker) => {
    if (worker.state === "installing") installingSince ??= Date.now();
    worker.addEventListener("statechange", () => {
      if (worker.state === "installing") installingSince ??= Date.now();
      if (worker.state === "installed") {
        installingSince = null;
        // The release is whole: the rest of its files are fetched while it waits (an update) or as it takes over (the first install).
        worker.postMessage({ type: "CACHE_REMAINING" });
        if (navigator.serviceWorker.controller) {
          store().getState().setAvailable(worker, workerVersion(worker));
          store().setState({ result: { kind: "waiting", siteVersion: workerVersion(worker) } });
        }
      }
      if (worker.state === "redundant") installingSince = null;
      setPhase(worker.state === "redundant" && !current.waiting && !current.installing ? "redundant" : undefined);
    });
  };
  if (current.waiting) store().getState().setAvailable(current.waiting, workerVersion(current.waiting));
  if (current.installing) watch(current.installing);
  current.addEventListener("updatefound", () => {
    if (current.installing) watch(current.installing);
    setPhase();
  });
  setPhase();
}

/** Resolves once the worker that installs has settled (installed or failed), or after `timeoutMs`. */
function settle(timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(resolve, timeoutMs);
    const done = () => { window.clearTimeout(timer); resolve(); };
    const current = registration;
    const wait = (worker: ServiceWorker | null) => {
      if (!worker || worker.state === "installed" || worker.state === "redundant" || worker.state === "activated") { done(); return; }
      worker.addEventListener("statechange", () => { if (worker.state !== "installing") done(); });
    };
    if (current?.installing) wait(current.installing);
    else if (current) current.addEventListener("updatefound", () => wait(current.installing), { once: true });
    else done();
  });
}

async function fetchSiteVersion(): Promise<{ ok: boolean; status: number; version?: string }> {
  const response = await fetch(`${base()}/version.json?_=${Date.now()}`, { cache: "no-store" });
  if (!response.ok) return { ok: false, status: response.status };
  try {
    const payload = await response.json() as { version?: unknown };
    return { ok: true, status: response.status, ...(typeof payload.version === "string" && payload.version ? { version: payload.version } : {}) };
  } catch {
    return { ok: true, status: response.status };
  }
}

/**
 * Looks for a new version now and says what it found (`UpdateCheckResult`), also in the store. The triggers that come in bursts are limited (`CHECK_GUARD_MS`); `manual` is the author asking,
 * which never waits and starts the retries of a failed install over. One check at a time: a second one asked while it runs gets the same answer.
 */
export function checkForUpdates(options: { manual?: boolean; guard?: boolean } = {}): Promise<UpdateCheckResult> {
  if (running) return running;
  if (options.guard && Date.now() - lastRun < CHECK_GUARD_MS) return Promise.resolve(store().getState().result ?? { kind: "unsupported" });
  if (options.manual) clearRetry();
  lastRun = Date.now();
  store().setState({ checking: true });
  running = runUpdateCheck({
    supported: import.meta.env.PROD && "serviceWorker" in navigator,
    online: () => navigator.onLine !== false,
    fetchSiteVersion,
    appVersion: APP_VERSION,
    registration: () => (registration ? { waiting: Boolean(registration.waiting), installing: Boolean(registration.installing) } : null),
    register: async (version) => {
      registration = await navigator.serviceWorker.register(swUrl(version), { scope: base() + "/", updateViaCache: "none" });
      follow(registration);
    },
    refresh: async () => { await registration?.update(); },
    settle,
    installReport: () => store().getState().install ?? null,
    installingSince: () => installingSince,
    now: () => Date.now(),
  }).then((result) => {
    const siteVersion = "siteVersion" in result ? result.siteVersion : store().getState().siteVersion;
    store().setState({ result, lastCheckAt: Date.now(), siteVersion, checking: false });
    setPhase();
    return result;
  }).finally(() => { running = null; });
  return running;
}

/** Called once the page has loaded (see `registerServiceWorker`): registers this version's worker, follows it, and starts the checks. */
export function startUpdateManager(): void {
  const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(REPORT_CHANNEL) : null;
  if (channel) channel.onmessage = (event) => onReport(event.data);
  else navigator.serviceWorker.addEventListener("message", (event) => onReport(event.data));
  void navigator.serviceWorker.register(swUrl(APP_VERSION), { scope: base() + "/", updateViaCache: "none" }).then((current) => {
    registration = current;
    follow(current);
    // What the install left for after it (a phone that was put away in the middle of it): the worker keeps what it holds and fetches what is missing.
    current.active?.postMessage({ type: "CACHE_REMAINING" });
    void checkForUpdates();
  }).catch((error: unknown) => {
    store().setState({ result: { kind: "register-failed", siteVersion: APP_VERSION, detail: error instanceof Error ? error.message : String(error) }, lastCheckAt: Date.now() });
  });
  const interval = window.setInterval(() => void checkForUpdates(), CHECK_INTERVAL_MS);
  const soon = () => void checkForUpdates({ guard: true });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") soon(); });
  // A phone brings an installed app back from the background without loading it again, and its timers sleep meanwhile: these are the moments it has.
  window.addEventListener("pageshow", soon);
  window.addEventListener("focus", soon);
  window.addEventListener("online", () => void checkForUpdates());
  window.addEventListener("beforeunload", () => { window.clearInterval(interval); channel?.close(); }, { once: true });
}
