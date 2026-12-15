import { useEffect, useRef } from "react";
import { create } from "zustand";
import { triggerCurrentSave } from "@/store/saveStore";
import { useBranchSyncStore } from "@/branches/syncStore";
import type { ExactRepositoryTarget, RepositorySyncConflictError, RepositorySyncStep } from "@/repository/repositoryService";
import { RecoveryRun, type RecoveryKind, type RecoverySnapshot } from "@/repository/recoveryRun";
import type { GitHubRemoteAvailability } from "@/github/remoteAvailability";
import type { RepositorySyncCadence } from "@/types/settings";

export const REPOSITORY_SYNC_INTERVAL_MS = 5 * 60_000;
export type RepositorySyncReason = "manual" | "automatic" | "checkpoint" | "handover";
let syncInFlight: Promise<boolean> | null = null;

/** What the repository of the book is doing now, said once for every surface (the banner, the pill, the window of recovery): never two operations at once. */
export interface RepositorySyncOperation {
  kind: "sync" | "check" | "apply" | "recover-github" | "recover-local";
  /** Why a `sync` started: the person asked, or the batch tick, a checkpoint, a handover. */
  reason?: RepositorySyncReason;
  step?: RepositorySyncStep;
  done?: number;
  total?: number;
  startedAt: number;
  /** Tells this operation from the next one that starts in the same millisecond. */
  id: number;
  target: ExactRepositoryTarget;
}

/** The last sync that failed for a reason other than a conflict, in a sentence the person can read; the next success clears it. */
export interface RepositorySyncFailure {
  message: string;
  at: number;
  target: ExactRepositoryTarget;
}

/** What the read-only check of GitHub found out about a diverged book: the two versions can be combined (no file changed on both sides), or files conflict. */
export interface RepositoryDivergenceCheck {
  outcome: "mergeable" | "conflicts";
  at: number;
  target: ExactRepositoryTarget;
}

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

/** The recovery under way, or the last one of this session (kept after it ends so that «Last sync details» can answer where it got lost). */
export interface RepositoryRecoverySession {
  target: ExactRepositoryTarget;
  run: RecoveryRun;
  snapshot: RecoverySnapshot;
}

interface RepositorySyncState {
  recovery: RepositoryRecoverySession | null;
  current: RepositorySyncRegistration | null;
  conflict: RepositorySyncConflictRequest | null;
  nextSyncAt: number | null;
  operation: RepositorySyncOperation | null;
  failure: RepositorySyncFailure | null;
  divergenceCheck: RepositoryDivergenceCheck | null;
  setCurrent: (registration: RepositorySyncRegistration | null) => void;
  setConflict: (conflict: RepositorySyncConflictRequest | null) => void;
  setNextSyncAt: (at: number | null) => void;
  setFailure: (failure: RepositorySyncFailure | null) => void;
  setDivergenceCheck: (check: RepositoryDivergenceCheck | null) => void;
}

export const useRepositorySyncStore = create<RepositorySyncState>()((set) => ({
  recovery: null,
  current: null,
  conflict: null,
  nextSyncAt: null,
  operation: null,
  failure: null,
  divergenceCheck: null,
  setCurrent: (registration) => set({ current: registration }),
  setConflict: (conflict) => set({ conflict }),
  setNextSyncAt: (nextSyncAt) => set({ nextSyncAt }),
  setFailure: (failure) => set({ failure }),
  setDivergenceCheck: (divergenceCheck) => set({ divergenceCheck }),
}));

/** Starts the state of a recovery: every surface (the window, the banner, the pill's menu) reads it from the store while the operation reports to it. */
export function startRecoveryRun(kind: RecoveryKind, target: ExactRepositoryTarget): RecoveryRun {
  // A retry after a failure goes on with the same run: what it already downloaded is not downloaded again.
  const previous = useRepositorySyncStore.getState().recovery;
  if (previous && previous.run.kind === kind && sameRepositorySyncTarget(previous.target, target) && previous.snapshot.view.state === "failed") return previous.run;
  const run: RecoveryRun = new RecoveryRun({
    kind,
    publish: (snapshot) => useRepositorySyncStore.setState((state) => (state.recovery?.run === run ? { recovery: { ...state.recovery, snapshot } } : state)),
  });
  useRepositorySyncStore.setState({ recovery: { target, run, snapshot: run.snapshot() } });
  return run;
}

let operationCounter = 0;

/** Runs one operation of the repository as the one the whole app shows: its steps reach `operation` as they happen, and it ends (well or not) by clearing it. */
export async function runRepositoryOperation<T>(operation: Omit<RepositorySyncOperation, "startedAt" | "id">, run: (report: (progress: { step: RepositorySyncStep; done?: number; total?: number }) => void) => Promise<T>): Promise<T> {
  const mine: RepositorySyncOperation = { ...operation, startedAt: Date.now(), id: ++operationCounter };
  useRepositorySyncStore.setState({ operation: mine });
  try {
    return await run((progress) => {
      useRepositorySyncStore.setState((state) => (state.operation?.id === mine.id ? { operation: { ...state.operation!, step: progress.step, done: progress.done, total: progress.total } } : state));
    });
  } finally {
    useRepositorySyncStore.setState((state) => (state.operation?.id === mine.id ? { operation: null } : state));
  }
}

/** The repository of this target is whole again (a sync or a recovery ended well): the conflict, the failure, the check and the branch's «diverged» go away together. */
export function markRepositoryInSync(target: ExactRepositoryTarget, entryIds: readonly string[] = []): void {
  useRepositorySyncStore.setState((state) => ({
    conflict: state.conflict && sameRepositorySyncTarget(state.conflict.target, target) ? null : state.conflict,
    failure: state.failure && sameRepositorySyncTarget(state.failure.target, target) ? null : state.failure,
    divergenceCheck: state.divergenceCheck && sameRepositorySyncTarget(state.divergenceCheck.target, target) ? null : state.divergenceCheck,
  }));
  // The branch state is kept per library entry; `target.bookId` is the owner of the working copy, and a book of a project that shares it has its own entry.
  for (const id of new Set([target.bookId, ...entryIds])) {
    const branches = useBranchSyncStore.getState().books[id]?.branches;
    const known = branches?.[target.branch];
    if (known && known.outcome !== "synced") useBranchSyncStore.getState().patchBook(id, { branches: { ...branches, [target.branch]: { ...known, outcome: "synced", at: Date.now() } } });
  }
}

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
