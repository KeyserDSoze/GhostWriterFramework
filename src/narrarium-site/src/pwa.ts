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
import { hasUnsavedEdits, lastSaveFailure, triggerCurrentSave } from "@/store/saveStore";
import { localRuns } from "@/autopilot/localRuns";
import { noteStaleChunk } from "@/lib/staleBuild";
import { checkUpdateAttempt, healStalePage, markUpdateAttempt, reinstallAppFiles } from "@/lib/staleHeal";

export { reinstallAppFiles };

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
  // The splash opens at once: what is edited is saved first, and the author sees that it is.
  const store = useAppUpdateStore;
  if (!options.force) {
    store.setState({ updating: "working", updateProgress: { stage: "saving", at: Date.now() } });
    if (!await triggerCurrentSave()) {
      store.setState({ updating: undefined, updateProgress: undefined });
      return blockOnSave();
    }
  }
  const targetVersion = version ?? workerVersion(worker, APP_VERSION);
  if (openPatchNotes) createUpdateDestinationIntent(targetVersion);
  else clearUpdateDestinationIntentThrough(targetVersion);
  store.setState({ updateRequested: true, blocked: null, promptOpen: false, updating: "working", updateProgress: { stage: "downloading", at: Date.now() } });
  markUpdateAttempt();
  worker.postMessage({ type: "SKIP_WAITING" });
  watchTheUpdate();
  return true;
}

/** How long the update that was asked for may go without a word of the worker before the page stops waiting for it. */
const UPDATE_STALL_MS = 90_000;
let updateWatch: number | undefined;

/**
 * A worker that says nothing (it was stopped, the connection is gone) must not leave the author in front of the splash: after a while without a word the update is said not to have
 * finished, in the prompt, and the app can be used and tried again.
 */
function watchTheUpdate(): void {
  window.clearInterval(updateWatch);
  updateWatch = window.setInterval(() => {
    const { updating, updateProgress, updateRequested } = useAppUpdateStore.getState();
    if (updating !== "working" || !updateRequested) { window.clearInterval(updateWatch); return; }
    if (Date.now() - (updateProgress?.at ?? 0) < UPDATE_STALL_MS) return;
    window.clearInterval(updateWatch);
    useAppUpdateStore.setState({ updating: undefined, updateProgress: undefined, updateRequested: false, blocked: { reason: "incomplete" }, promptOpen: true });
  }, 5_000);
}

/**
 * The update the author chose: the new version that waits takes over (and the page reloads with it), or, when it already took over or the page only
 * learnt that it is out of date (a part of it could not be loaded), the page reloads. What is being edited is saved first.
 */
export async function applyUpdateNow(openPatchNotes = false, options: { force?: boolean } = {}): Promise<boolean> {
  if (useAppUpdateStore.getState().worker) return activateAvailableUpdate(openPatchNotes, options);
  if (!options.force && !await triggerCurrentSave()) return blockOnSave();
  useAppUpdateStore.setState({ blocked: null });
  // A page that could not load a part of itself is not mended by a reload (the service worker serves it its old pages again). One press ends on the new version: the service worker is
  // asked for it, and if it does not come in a short time the app files are taken away and loaded anew (`moveToNewest`; without that chunk, at once).
  if (useAppUpdateStore.getState().staleReason === "chunk") {
    markUpdateAttempt();
    try {
      if (await (await import("@/pwaManager")).moveToNewest()) return true;
    } catch {
      if (await healStalePage(false)) return true;
    }
  }
  window.location.reload();
  return true;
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
  // A version that takes over without being asked (the browser installed it) never reloads the tab over an autopilot that runs here or over what is being edited: the author is asked.
  if (!useAppUpdateStore.getState().updateRequested && (runsHere() || hasUnsavedEdits())) {
    useAppUpdateStore.getState().setStale();
    return "deferred";
  }
  if (useAppUpdateStore.getState().updating === "working") useAppUpdateStore.setState({ updateProgress: { stage: "restarting", at: Date.now() } });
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
  checkUpdateAttempt();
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
