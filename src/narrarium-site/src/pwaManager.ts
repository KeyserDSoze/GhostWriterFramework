import { APP_VERSION } from "@/config/version";
import { isNewerAppVersion } from "@/lib/appVersion";
import { runUpdateCheck, type InstallReport, type UpdateCheckResult } from "@/lib/updateCheck";
import { activateAvailableUpdate } from "@/pwa";
import { healStalePage, isReinstallingAppFiles, takeReinstalledMark } from "@/lib/staleHeal";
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

/**
 * An install that failed is tried again after a wait that grows (`INSTALL_RETRY_DELAYS_MS`), while the browser is online, and then it is left to the author's check. What is tried is
 * a check, not the same install again: the release that failed may be gone from the site by then, and the one that replaced it is what has to be installed.
 */
function scheduleRetry(): void {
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
    void checkForUpdates().then((result) => { if (result.kind === "register-failed") scheduleRetry(); });
  }, delay);
}

function onReport(data: unknown): void {
  const message = data as { type?: string; event?: string; version?: string; url?: string; status?: number; reason?: InstallReport["reason"]; done?: number; total?: number } | null;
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
    scheduleRetry();
  } else if (message.event === "update-progress") {
    // The files of the release held so far, said while the author waits for it: the splash shows them.
    if (store().getState().updating === "working" && typeof message.done === "number" && typeof message.total === "number") store().setState({ updateProgress: { stage: "downloading", done: message.done, total: message.total, at: Date.now() } });
  } else if (message.event === "update-activating") {
    if (store().getState().updating === "working") store().setState({ updateProgress: { stage: "activating", at: Date.now() } });
  } else if (message.event === "activate-refused") {
    // The release that waits was not put over this one: it had not finished downloading. A newer one may be on the site: look, and go to it (`moveToNewest`).
    store().setState({ blocked: { reason: "incomplete", ...(message.url ? { detail: message.url } : {}) }, promptOpen: true, updateRequested: false, updating: undefined, updateProgress: undefined });
    if (!moving) void moveToNewest();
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
        if (!isReinstallingAppFiles()) worker.postMessage({ type: "CACHE_REMAINING" });
        // A worker that waits for the release that runs (a migration of the browser's own leaves one) is not a new version.
        if (navigator.serviceWorker.controller && isNewerAppVersion(workerVersion(worker), APP_VERSION)) {
          store().getState().setAvailable(worker, workerVersion(worker));
          store().setState({ result: { kind: "waiting", siteVersion: workerVersion(worker) } });
        }
      }
      if (worker.state === "redundant") installingSince = null;
      setPhase(worker.state === "redundant" && !current.waiting && !current.installing ? "redundant" : undefined);
    });
  };
  if (current.waiting && isNewerAppVersion(workerVersion(current.waiting), APP_VERSION)) store().getState().setAvailable(current.waiting, workerVersion(current.waiting));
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
  // The app files are being taken away: a worker registered now would bring the registration that is being removed back, with the old worker active (#133).
  if (isReinstallingAppFiles()) return Promise.resolve(store().getState().result ?? { kind: "unsupported" });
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
    waitingVersion: () => (registration?.waiting ? workerVersion(registration.waiting) : null),
    register: async (version) => {
      if (isReinstallingAppFiles()) return;
      // What the worker said of an earlier try of this release is not what it will say of this one.
      store().setState({ install: undefined });
      const registered = await navigator.serviceWorker.register(swUrl(version), { scope: base() + "/", updateViaCache: "none" });
      // A reinstall began while this registration was pending: it is not followed, and nothing is asked of its workers (#133).
      if (isReinstallingAppFiles()) return;
      registration = registered;
      follow(registration);
    },
    refresh: async () => { if (!isReinstallingAppFiles()) await registration?.update(); },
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

/** How long the worker of this release is waited for after a reinstall, to be put in charge. */
const TAKE_OVER_AFTER_REINSTALL_MS = 60_000;

/**
 * The page was opened by a reinstall of the app files (#133). The registration that was unregistered can still be there when this page registers its own worker (registering on a scope
 * that is being unregistered revives it, with the worker of the old release still active), and then the old worker stays in charge with this release waiting behind it, for good: nothing
 * asks it to go. A worker of an older release in charge of a page of a newer one is not what anybody wants; the worker of this release is asked to take over as soon as it holds every file
 * (the worker itself answers that: `SKIP_WAITING`). What is edited or runs here is protected as for any takeover (`handleServiceWorkerControllerChange` does not reload over it).
 */
async function takeOverAfterReinstall(current: ServiceWorkerRegistration): Promise<void> {
  const olderInCharge = () => {
    const active = current.active;
    return Boolean(active) && workerVersion(active!) !== APP_VERSION && isNewerAppVersion(APP_VERSION, workerVersion(active!));
  };
  const ours = () => (current.waiting && workerVersion(current.waiting) === APP_VERSION ? current.waiting : null);
  if (!olderInCharge() || isReinstallingAppFiles()) return;
  if (!ours()) await settle(TAKE_OVER_AFTER_REINSTALL_MS);
  // The worker that waits may be the one the reinstall retired, its precache taken away and revived by the registration: `rebuild` lets a worker of this very release hold its files again
  // before it takes over; a worker of another release is never asked, and one that is not of this release ignores it.
  if (olderInCharge() && !isReinstallingAppFiles()) ours()?.postMessage({ type: "SKIP_WAITING", rebuild: true, version: APP_VERSION });
}

/** Called once the page has loaded (see `registerServiceWorker`): registers this version's worker, follows it, and starts the checks. */
export function startUpdateManager(): void {
  const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(REPORT_CHANNEL) : null;
  if (channel) channel.onmessage = (event) => onReport(event.data);
  else navigator.serviceWorker.addEventListener("message", (event) => onReport(event.data));
  if (isReinstallingAppFiles()) return;
  void navigator.serviceWorker.register(swUrl(APP_VERSION), { scope: base() + "/", updateViaCache: "none" }).then((current) => {
    if (isReinstallingAppFiles()) return;
    registration = current;
    follow(current);
    if (takeReinstalledMark()) void takeOverAfterReinstall(current);
    // What the install left for after it (a phone that was put away in the middle of it): the worker keeps what it holds and fetches what is missing.
    if (current.active && workerVersion(current.active) === APP_VERSION) current.active.postMessage({ type: "CACHE_REMAINING" });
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

let moving = false;

/** Resolves `true` as soon as `done()` is, `false` after `ms`; the update store is looked at when it changes. */
function untilStore(done: () => boolean, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    if (done()) { resolve(true); return; }
    const timer = window.setTimeout(() => { stop(); resolve(false); }, ms);
    const stop = store().subscribe(() => { if (done()) { window.clearTimeout(timer); stop(); resolve(true); } });
  });
}

/** How long a worker that was asked to take over is given before the app stops waiting for it. */
const TAKE_OVER_MS = 20_000;

/**
 * One press ends on the new version. The service worker is asked for it: the site is looked at, the newest release is installed next to the one in use and, when it holds every file, takes over
 * (the page reloads with it). If it does not come (no new worker installs in a short time while online, or it is refused because it could not be completed) the app files are taken away
 * and loaded anew from the site (`healStalePage`: books and settings are not touched), and the page says what it is doing. Offline nothing is changed, and that is said. `true`: it was
 * handled (the page is going away, or it said why it did nothing); `false`: nothing was done and the caller reloads.
 */
export async function moveToNewest(): Promise<boolean> {
  if (moving) return true;
  moving = true;
  try {
    if (navigator.onLine === false) {
      store().setState({ updating: "offline", promptOpen: true });
      return true;
    }
    store().setState({ updating: "working", promptOpen: true });
    const found = await checkForUpdates({ manual: true });
    if (found.kind === "offline") {
      store().setState({ updating: "offline" });
      return true;
    }
    if (found.kind === "waiting" && store().getState().worker) {
      if (!await activateAvailableUpdate(false)) { store().setState({ updating: undefined, updateProgress: undefined }); return true; }
      // The page reloads when the new version takes over; if it does not, or the version was refused, the files are replaced.
      await untilStore(() => store().getState().blocked?.reason === "incomplete", TAKE_OVER_MS);
    }
    if (await healStalePage(false)) return true;
    store().setState({ updating: undefined, updateProgress: undefined });
    return false;
  } finally {
    moving = false;
  }
}
