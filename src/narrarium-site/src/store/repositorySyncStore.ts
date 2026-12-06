import { useEffect, useRef } from "react";
import { create } from "zustand";
import { triggerCurrentSave } from "@/store/saveStore";
import type { ExactRepositoryTarget, RepositorySyncConflictError } from "@/repository/repositoryService";
import type { GitHubRemoteAvailability } from "@/github/remoteAvailability";
import type { RepositorySyncCadence } from "@/types/settings";

export const REPOSITORY_SYNC_INTERVAL_MS = 5 * 60_000;
export type RepositorySyncReason = "manual" | "automatic" | "checkpoint" | "handover";
let syncInFlight: Promise<boolean> | null = null;

export interface RepositorySyncConflictRequest {
  error: RepositorySyncConflictError;
  target: ExactRepositoryTarget;
}

export interface RepositorySyncRegistration {
  /** True while a repository sync is already running. */
  busy: boolean;
  /** Commit/push the active book repository. */
  sync: (reason: RepositorySyncReason) => boolean | void | Promise<boolean | void>;
  /** Exact working copy selected by the shell. This makes the registration the single live source for repository sync warnings. */
  target?: ExactRepositoryTarget;
  availability?: GitHubRemoteAvailability;
  /** Dirty files plus unpushed commits, from the same authoritative local snapshot as the top-bar pill. */
  localChanges?: number;
  /** Reading that snapshot failed: do not leave the last status looking current. */
  statusError?: boolean;
  cadence?: RepositorySyncCadence;
  publishOnOfficialCheckpoints?: boolean;
}

interface RepositorySyncState {
  current: RepositorySyncRegistration | null;
  conflict: RepositorySyncConflictRequest | null;
  nextSyncAt: number | null;
  setCurrent: (registration: RepositorySyncRegistration | null) => void;
  setConflict: (conflict: RepositorySyncConflictRequest | null) => void;
  setNextSyncAt: (at: number | null) => void;
}

export const useRepositorySyncStore = create<RepositorySyncState>()((set) => ({
  current: null,
  conflict: null,
  nextSyncAt: null,
  setCurrent: (registration) => set({ current: registration }),
  setConflict: (conflict) => set({ conflict }),
  setNextSyncAt: (nextSyncAt) => set({ nextSyncAt }),
}));

export function sameRepositorySyncTarget(a: ExactRepositoryTarget, b: ExactRepositoryTarget): boolean {
  return a.bookId === b.bookId
    && a.owner === b.owner
    && a.repo === b.repo
    && a.branch === b.branch
    && a.accountIdentity === b.accountIdentity;
}

/** Trigger the current book sync after flushing active page edits, when possible. Concurrent requests share one publication. */
export function triggerCurrentRepositorySync(reason: RepositorySyncReason = "manual"): Promise<boolean> {
  if (syncInFlight) return syncInFlight;
  const current = useRepositorySyncStore.getState().current;
  if (!current || current.busy) return Promise.resolve(false);
  syncInFlight = (async () => {
    if (!await triggerCurrentSave()) return false;
    return (await current.sync(reason)) !== false;
  })().finally(() => { syncInFlight = null; });
  return syncInFlight;
}

/** Publish once after an editorial/Director decision batch or an official outline/prose/script adoption. */
export async function triggerOfficialRepositoryCheckpoint(): Promise<boolean> {
  const current = useRepositorySyncStore.getState().current;
  if (!current?.publishOnOfficialCheckpoints || current.cadence === "off") return false;
  return triggerCurrentRepositorySync("checkpoint");
}

export function useRegisterRepositorySync(registration: {
  enabled?: boolean;
  busy: boolean;
  onSync: (reason: RepositorySyncReason) => boolean | void | Promise<boolean | void>;
  target?: ExactRepositoryTarget;
  availability?: GitHubRemoteAvailability;
  localChanges?: number;
  statusError?: boolean;
  cadence?: RepositorySyncCadence;
  publishOnOfficialCheckpoints?: boolean;
}) {
  const { enabled = true, busy, onSync, target, availability, localChanges, statusError, cadence = "five-minutes", publishOnOfficialCheckpoints = true } = registration;
  const onSyncRef = useRef(onSync);
  onSyncRef.current = onSync;

  // A book/account/branch change is a handover boundary: flush the old copy once before the shell swaps registrations.
  useEffect(() => () => {
    const current = useRepositorySyncStore.getState().current;
    if (target && current?.target && sameRepositorySyncTarget(target, current.target) && current.availability === "ready" && current.cadence !== "off") void triggerCurrentRepositorySync("handover");
  }, [target?.accountIdentity, target?.bookId, target?.branch, target?.owner, target?.repo]);

  useEffect(() => {
    if (!enabled) {
      useRepositorySyncStore.getState().setCurrent(null);
      return;
    }
    const sync = (reason: RepositorySyncReason) => onSyncRef.current(reason);
    useRepositorySyncStore.getState().setCurrent({ busy, sync, target, availability, localChanges, statusError, cadence, publishOnOfficialCheckpoints });
    return () => {
      useRepositorySyncStore.setState((state) => (state.current?.sync === sync ? { current: null } : state));
    };
  }, [availability, busy, cadence, enabled, localChanges, publishOnOfficialCheckpoints, statusError, target?.accountIdentity, target?.bookId, target?.branch, target?.owner, target?.repo]);

  useEffect(() => {
    if (!enabled || cadence !== "five-minutes" || !target) {
      useRepositorySyncStore.getState().setNextSyncAt(null);
      return undefined;
    }
    let timer: number | undefined;
    let cancelled = false;
    const schedule = () => {
      const at = Date.now() + REPOSITORY_SYNC_INTERVAL_MS;
      useRepositorySyncStore.getState().setNextSyncAt(at);
      timer = window.setTimeout(async () => {
        const current = useRepositorySyncStore.getState().current;
        if (!cancelled && current?.availability === "ready") await triggerCurrentRepositorySync("automatic");
        if (!cancelled) schedule();
      }, REPOSITORY_SYNC_INTERVAL_MS);
    };
    schedule();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
      useRepositorySyncStore.setState((state) => state.nextSyncAt !== null ? { nextSyncAt: null } : state);
    };
  }, [cadence, enabled, target?.accountIdentity, target?.bookId, target?.branch, target?.owner, target?.repo]);
}
