import { APP_VERSION } from "@/config/version";
import { localRuns } from "@/autopilot/localRuns";
import { isNewerAppVersion } from "@/lib/appVersion";
import { hasUnsavedEdits } from "@/store/saveStore";
import { useAppUpdateStore } from "@/store/appUpdateStore";

const HEALED_AT_KEY = "narrarium-stale-healed-at";
/** A page healed on its own is not healed on its own again within this: if the same thing happens, the author is asked. */
const HEAL_GAP_MS = 10 * 60 * 1000;

/** The app files are being taken away: nothing may register or refresh a service worker until the page is reloaded (see `reinstallAppFiles`). Never set back: the page is going away. */
let reinstalling = false;
export const isReinstallingAppFiles = (): boolean => reinstalling;

const REINSTALLED_KEY = "narrarium-reinstalled-at";
/** A reload that follows a reinstall comes at once; a mark older than this is the leftover of something else. */
const REINSTALLED_MAX_AGE_MS = 2 * 60_000;

/**
 * Whether this page was opened by `reinstallAppFiles` (the tab remembers it for the next page only). Read once: the mark is removed.
 */
export function takeReinstalledMark(now: number = Date.now()): boolean {
  try {
    const at = Number(sessionStorage.getItem(REINSTALLED_KEY));
    sessionStorage.removeItem(REINSTALLED_KEY);
    return Number.isFinite(at) && at > 0 && now - at >= 0 && now - at <= REINSTALLED_MAX_AGE_MS;
  } catch {
    return false;
  }
}

/** How long the registrations and the caches of the app are watched after they were taken away, and for how many looks at most: a worker that was told to go can still answer for a moment. */
const CLEAR_WATCH_MS = 100;
const CLEAR_MAX_LOOKS = 12;
/** The looks in a row that must find nothing before the page reloads. */
const CLEAR_CLEAN_LOOKS = 2;
const ownedCache = (name: string): boolean => name.startsWith("narrarium-");
/** The registrations of this app: the scope of its base, not every registration of the origin (another app on the same origin keeps its worker). A registration that says no scope is taken as ours. */
const appScope = (): string => `${(import.meta.env.BASE_URL || "/").replace(/\/$/, "")}/`;
const ownedRegistration = (registration: ServiceWorkerRegistration): boolean => {
  if (typeof registration.scope !== "string") return true;
  try { return new URL(registration.scope).pathname === appScope(); } catch { return false; }
};

/** Resolves when the worker leaves `installing`, or after `INSTALL_SETTLE_MS`. */
const INSTALL_SETTLE_MS = 20_000;
function settledWorker(worker: ServiceWorker): Promise<void> {
  return new Promise((resolve) => {
    if (worker.state !== "installing") { resolve(); return; }
    const timer = setTimeout(done, INSTALL_SETTLE_MS);
    function done() { clearTimeout(timer); worker.removeEventListener("statechange", check); resolve(); }
    function check() { if (worker.state !== "installing") done(); }
    worker.addEventListener("statechange", check);
  });
}

/**
 * Takes away every service worker registration and every cache of the app, and does not stop until it looks twice, a moment apart, and finds none: a registration that a `register()` already
 * on its way brings back (the update check of this very page found the new release and registered it while this ran: registering a script on a scope that is being unregistered *revives* that
 * registration, with the old worker still active) or a cache that the old worker opens again while it answers is taken away again. Bounded: after `CLEAR_MAX_LOOKS` looks the page reloads anyway.
 */
async function clearAppFiles(): Promise<void> {
  let clean = 0;
  for (let look = 0; look < CLEAR_MAX_LOOKS && clean < CLEAR_CLEAN_LOOKS; look += 1) {
    const registrations = "serviceWorker" in navigator ? (await navigator.serviceWorker.getRegistrations()).filter(ownedRegistration) : [];
    const names = "caches" in window ? (await caches.keys()).filter(ownedCache) : [];
    if (registrations.length === 0 && names.length === 0) clean += 1;
    else {
      clean = 0;
      // The registrations first: a worker that is still registered answers the reload with its old pages and opens its caches again.
      // Every worker is told first to write no cache any more: what it has under way (the rest of its precache, an install) would put back what is deleted next.
      for (const registration of registrations) for (const worker of [registration.installing, registration.waiting, registration.active]) worker?.postMessage({ type: "RETIRE" });
      const installing = registrations.map((registration) => registration.installing).filter((worker): worker is ServiceWorker => Boolean(worker));
      await Promise.all(registrations.map((registration) => registration.unregister()));
      // A worker that was installing keeps writing its precache after the unregister: wait for it to settle before the caches are taken away, or it puts them back after the last look.
      await Promise.all(installing.map(settledWorker));
      await Promise.all(names.map((name) => caches.delete(name)));
    }
    if (clean < CLEAR_CLEAN_LOOKS) await new Promise((resolve) => setTimeout(resolve, CLEAR_WATCH_MS));
  }
}

/**
 * The way out when the app files cannot be trusted: the service worker is unregistered and the caches of the app (`narrarium-*`) are deleted, and the page reloads from the
 * network. Books, settings and everything else stored on this device (IndexedDB, local storage) are not touched. It needs nothing but the browser, so the pages that say that
 * something failed can offer it. From the first step the update manager registers and refreshes nothing, and what is taken away is looked for again (`clearAppFiles`), so that no
 * worker of the old release is left to answer the reload and put its caches back.
 */
let reinstallRun: Promise<void> | null = null;
export function reinstallAppFiles(): Promise<void> {
  reinstalling = true;
  reinstallRun ??= (async () => {
    try {
      await clearAppFiles();
    } finally {
      // The page that follows says that it follows a reinstall (`takeReinstalledMark`): set when the reload is at hand, so that a slow clean-up does not age it out.
      try { sessionStorage.setItem(REINSTALLED_KEY, String(Date.now())); } catch { /* A tab that keeps nothing keeps no mark: the page then waits for the author, as any page does. */ }
      window.location.reload();
    }
  })().finally(() => { reinstallRun = null; });
  return reinstallRun;
}

/** The site answers and serves a newer version than this page runs: the network is there, and the new files with it. */
async function siteServesNewer(): Promise<boolean> {
  try {
    const response = await fetch(`${(import.meta.env.BASE_URL || "/").replace(/\/$/, "")}/version.json?_=${Date.now()}`, { cache: "no-store" });
    const payload = response.ok ? await response.json() as { version?: unknown } : null;
    return typeof payload?.version === "string" && isNewerAppVersion(payload.version, APP_VERSION);
  } catch {
    return false;
  }
}

/**
 * A page that learnt that it runs an older version than the site (a part of it could not be loaded) cannot be mended by reloading: the service worker serves the pages it
 * kept, the old ones, to every reload. What mends it is to take those files away and load the new ones: `reinstallAppFiles`, once the site is known to serve a newer version
 * (a network that fails must not leave the page with no files at all). On its own (`automatic`) it never goes over an autopilot that runs here or what is being edited, and
 * not again within ten minutes of the last time. `true`: the page is reloading.
 */
export async function healStalePage(automatic: boolean): Promise<boolean> {
  if (navigator.onLine === false) return false;
  if (automatic && (localRuns().length > 0 || hasUnsavedEdits() || Date.now() - Number(localStorage.getItem(HEALED_AT_KEY) ?? 0) < HEAL_GAP_MS)) return false;
  if (!await siteServesNewer()) return false;
  localStorage.setItem(HEALED_AT_KEY, String(Date.now()));
  // Said while it is done: the prompt shows what is happening, and that books and settings are not touched.
  useAppUpdateStore.setState({ updating: "reinstalling", promptOpen: true });
  await reinstallAppFiles();
  return true;
}

const ATTEMPT_KEY = "narrarium-update-attempt";

/** An update is being asked for: the release this page runs is kept for the next page of this tab, which says whether the update happened. */
export function markUpdateAttempt(): void {
  try { sessionStorage.setItem(ATTEMPT_KEY, APP_VERSION); } catch { /* A tab that keeps nothing keeps no loop detection. */ }
}

/**
 * The page that opens after an update was asked for: if it runs the release the asked-for page ran, the update did not happen (the loop of #133: the pages the service worker serves are the
 * old ones), and the app files are taken away and loaded anew, once, when that is safe (`healStalePage`); otherwise the author is asked.
 */
export function checkUpdateAttempt(): void {
  let from: string | null = null;
  try {
    from = sessionStorage.getItem(ATTEMPT_KEY);
    sessionStorage.removeItem(ATTEMPT_KEY);
  } catch { /* See above. */ }
  if (from !== APP_VERSION) return;
  useAppUpdateStore.setState({ stale: true, staleReason: "chunk" });
  void healStalePage(true).then((started) => { if (!started) useAppUpdateStore.getState().openPrompt(); });
}
