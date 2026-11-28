import { APP_VERSION } from "@/config/version";
import { useAppUpdateStore } from "@/store/appUpdateStore";
import {
  beginUpdateDestinationNavigation,
  clearUpdateDestinationIntentThrough,
  createUpdateDestinationIntent,
  markControllerReloadHandled,
  migrateLegacyUpdateDestinationIntent,
  patchNotesPhysicalUrl,
} from "@/pwaUpdateIntent";
import { lastSaveFailure, triggerCurrentSave } from "@/store/saveStore";
import { localRuns } from "@/autopilot/localRuns";
import { noteStaleChunk } from "@/lib/staleBuild";

function workerVersion(worker: ServiceWorker, fallback: string): string {
  try {
    return new URL(worker.scriptURL).searchParams.get("v") || fallback;
  } catch {
    return fallback;
  }
}

/**
 * The save that must come first did not happen: the update waits, the prompt says why and offers to go on anyway (what is not saved stays in the local working copy of the book).
 * Said, never silent: the author sees it wherever the update was asked for.
 */
function blockOnSave(): false {
  const failure = lastSaveFailure();
  useAppUpdateStore.setState({ blocked: { reason: "save-failed", ...(failure?.message ? { detail: failure.message } : {}) }, promptOpen: true });
  return false;
}

/** `force`: go on although what is being edited could not be saved first (the author was told, and chose it). */
export async function activateAvailableUpdate(openPatchNotes: boolean, options: { force?: boolean } = {}): Promise<boolean> {
  const { worker, version } = useAppUpdateStore.getState();
  if (!worker) return false;
  if (!options.force && !await triggerCurrentSave()) return blockOnSave();
  const targetVersion = version ?? workerVersion(worker, APP_VERSION);
  if (openPatchNotes) createUpdateDestinationIntent(targetVersion);
  else clearUpdateDestinationIntentThrough(targetVersion);
  useAppUpdateStore.setState({ updateRequested: true, blocked: null });
  worker.postMessage({ type: "SKIP_WAITING" });
  return true;
}

/**
 * The update the author chose: the new version that waits takes over (and the page reloads with it), or, when it already took over or the page only
 * learnt that it is out of date (a part of it could not be loaded), the page reloads. What is being edited is saved first.
 */
export async function applyUpdateNow(openPatchNotes = false, options: { force?: boolean } = {}): Promise<boolean> {
  if (useAppUpdateStore.getState().worker) return activateAvailableUpdate(openPatchNotes, options);
  if (!options.force && !await triggerCurrentSave()) return blockOnSave();
  useAppUpdateStore.setState({ blocked: null });
  window.location.reload();
  return true;
}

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

let appShellCachePromise: Promise<boolean> | null = null;
let appShellCached = false;

export function cacheAppShellPwaAssets(): Promise<boolean> {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return Promise.resolve(false);
  if (appShellCached) return Promise.resolve(true);
  if (appShellCachePromise) return appShellCachePromise;
  appShellCachePromise = new Promise<boolean>((resolve) => {
    let channel: MessageChannel | null = null;
    let finished = false;
    const finish = (result: boolean) => { if (finished) return; finished = true; channel?.port1.close(); appShellCachePromise = null; appShellCached = result; resolve(result); };
    const timer = window.setTimeout(() => finish(false), 15_000);
    void navigator.serviceWorker.ready.then((registration) => {
      if (finished || !registration.active) { window.clearTimeout(timer); finish(false); return; }
      channel = new MessageChannel();
      channel.port1.onmessage = (event) => { window.clearTimeout(timer); finish(event.data?.failed === 0); };
      registration.active.postMessage({ type: "CACHE_APP_SHELL_ASSETS" }, [channel.port2]);
    }).catch(() => { window.clearTimeout(timer); finish(false); });
  });
  return appShellCachePromise;
}

interface BrowserLocation {
  replace(url: string): void;
  reload(): void;
}

/**
 * A new version took over the app. This tab reloads to run it, unless an autopilot runs here and the author did not ask for the update in this tab
 * (another tab's update, the first installation): a reload would stop the run, so the page only says that it is out of date, and reloads when the
 * author chooses (`deferred`).
 */
export function handleServiceWorkerControllerChange(
  baseUrl: string,
  browserLocation: BrowserLocation = window.location,
  targetVersion = useAppUpdateStore.getState().version ?? APP_VERSION,
  tabStorage: Storage = sessionStorage,
  runsHere: () => boolean = () => localRuns().length > 0,
): "patch-notes" | "reload" | "ignored" | "deferred" {
  if (!useAppUpdateStore.getState().updateRequested && runsHere()) {
    useAppUpdateStore.getState().setStale();
    return "deferred";
  }
  const intent = migrateLegacyUpdateDestinationIntent(targetVersion, Date.now(), tabStorage);
  if (intent) {
    if (!beginUpdateDestinationNavigation(tabStorage)) return "ignored";
    browserLocation.replace(patchNotesPhysicalUrl(baseUrl));
    return "patch-notes";
  }
  if (!markControllerReloadHandled(targetVersion, tabStorage)) return "ignored";
  browserLocation.reload();
  return "reload";
}

export function registerServiceWorker() {
  migrateLegacyUpdateDestinationIntent(APP_VERSION);
  // A part of the app that Vite could not preload (the files of this version are gone after a deployment): the page says that it is out of date.
  window.addEventListener("vite:preloadError", (event) => { noteStaleChunk((event as Event & { payload?: unknown }).payload); });
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;

  navigator.serviceWorker.addEventListener("controllerchange", () => {
    handleServiceWorkerControllerChange(import.meta.env.BASE_URL || "/");
  });

  // The registration, the checks for a new version and the retries of an install that failed are a chunk of their own: the page does not carry them to start.
  window.addEventListener("load", () => {
    void import("@/pwaManager").then((manager) => manager.startUpdateManager()).catch(() => undefined);
  });
}
