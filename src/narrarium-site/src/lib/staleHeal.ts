import { APP_VERSION } from "@/config/version";
import { localRuns } from "@/autopilot/localRuns";
import { isNewerAppVersion } from "@/lib/appVersion";
import { hasUnsavedEdits } from "@/store/saveStore";
import { useAppUpdateStore } from "@/store/appUpdateStore";

const HEALED_AT_KEY = "narrarium-stale-healed-at";
/** A page healed on its own is not healed on its own again within this: if the same thing happens, the author is asked. */
const HEAL_GAP_MS = 10 * 60 * 1000;

/**
 * The way out when the app files cannot be trusted: the service worker is unregistered and the caches of the app (`narrarium-*`) are deleted, and the page reloads from the
 * network. Books, settings and everything else stored on this device (IndexedDB, local storage) are not touched. It needs nothing but the browser, so the pages that say that
 * something failed can offer it.
 */
export async function reinstallAppFiles(): Promise<void> {
  try {
    const registrations = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistrations() : [];
    await Promise.all(registrations.map((registration) => registration.unregister()));
    const names = "caches" in window ? await caches.keys() : [];
    await Promise.all(names.filter((name) => name.startsWith("narrarium-")).map((name) => caches.delete(name)));
  } finally {
    window.location.reload();
  }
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
