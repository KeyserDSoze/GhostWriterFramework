import { create } from "zustand";
import type { InstallReport, UpdateCheckResult } from "@/lib/updateCheck";

/** The backoff between the retries of an install that failed: it is tried again after these waits, and then the author decides (the check by hand starts over). */
export const INSTALL_RETRY_DELAYS_MS: readonly number[] = [15_000, 60_000, 5 * 60_000, 15 * 60_000];

const DISMISSED_UPDATE_KEY = "narrarium-dismissed-update-version";

/** What stopped an update that the author asked for: the save that must come first failed (`detail`: what it said, when it said anything). */
export interface UpdateBlock {
  /** `save-failed`: what is being edited could not be saved first. `incomplete`: the new version did not finish downloading, so it was not put over this one (`detail`: the file). */
  reason: "save-failed" | "incomplete";
  detail?: string;
}

/** The steps of an update that the author asked for, in order. */
export type UpdateStage = "saving" | "downloading" | "activating" | "restarting";

/** The newest service worker of the registration, as the page sees it. */
export type WorkerPhase = "none" | "installing" | "waiting" | "active" | "redundant";

interface AppUpdateState {
  worker: ServiceWorker | null;
  version: string | null;
  promptOpen: boolean;
  /**
   * This page runs an older version than the site serves: a part of it could not be loaded (the files of the old version are gone), or a new
   * version took over the app in another tab. Only a reload brings the new one, which the author chooses.
   */
  stale: boolean;
  /** Why: a part of the page could not be loaded (`chunk`, and a reload does not mend it), or another tab took the new version (`took-over`, and a reload does). */
  staleReason?: "chunk" | "took-over";
  /** The author asked for the update in this tab: the new version taking over reloads it even while an autopilot runs here (they were told). */
  updateRequested?: boolean;
  /** What the app is doing about an update the author asked for, in words: getting the new version, reinstalling its files, or that it is offline and changed nothing. */
  updating?: "working" | "reinstalling" | "offline";
  /** Where the update the author asked for is: saving what is being edited, downloading the files of the new version (`done` of `total` once the worker says it), switching to it, restarting. `at`: when it last moved. */
  updateProgress?: { stage: UpdateStage; done?: number; total?: number; at: number };
  /** An update that was asked for and did not start, and why. */
  blocked: UpdateBlock | null;
  /** The last check: when, what the site said it serves, what it found. */
  checking?: boolean;
  lastCheckAt?: number;
  siteVersion?: string | null;
  result?: UpdateCheckResult;
  phase: WorkerPhase;
  install?: InstallReport;
  /** The retries of a failed install that are still to come: how many were made, and when the next one is (ms). */
  retry: { made: number; at: number | null };
  setAvailable: (worker: ServiceWorker, version: string) => void;
  setStale: (reason?: "chunk" | "took-over") => void;
  openPrompt: () => void;
  dismissPrompt: () => void;
}

export const useAppUpdateStore = create<AppUpdateState>((set, get) => ({
  worker: null,
  version: null,
  promptOpen: false,
  stale: false,
  blocked: null,
  phase: "none",
  retry: { made: 0, at: null },
  setAvailable: (worker, version) => {
    const current = get();
    if (current.worker === worker && current.version === version) return;
    set({
      worker,
      version,
      phase: "waiting",
      blocked: null,
      promptOpen: localStorage.getItem(DISMISSED_UPDATE_KEY) !== version,
    });
  },
  // Said once: what could not be loaded asks the author again only through the page that failed.
  setStale: (reason = "took-over") => { if (!get().stale) set({ stale: true, staleReason: reason, promptOpen: true }); },
  openPrompt: () => set({ promptOpen: true }),
  dismissPrompt: () => {
    const version = get().version;
    if (version && !get().stale) localStorage.setItem(DISMISSED_UPDATE_KEY, version);
    set({ promptOpen: false });
  },
}));
