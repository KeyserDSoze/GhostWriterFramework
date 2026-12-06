import { useMemo } from "react";
import { useBranchSyncStore } from "@/branches/syncStore";
import { sameRepositorySyncTarget, useRepositorySyncStore, type RepositoryDivergenceCheck, type RepositorySyncConflictRequest, type RepositorySyncFailure, type RepositorySyncOperation, type RepositorySyncRegistration } from "@/store/repositorySyncStore";

/**
 * The one honest answer to «how is the repository of this book?», read by every surface that speaks of it (the banner, the pill, its menu, the window of
 * recovery) so that none of them can say something else. It is derived, never stored: the facts it is made of live in `repositorySyncStore` (what the shell
 * registered, the operation under way, the last failure, the conflict, the check of GitHub) and in the branch sync store (what the automatic sync saw).
 *
 * In order of what matters most to the person:
 * - `syncing`: an operation is under way (its step is in `operation`); nothing else is claimed meanwhile.
 * - `diverged`: GitHub and this device both changed the book; nothing was overwritten. `files` is how many files conflict when it is known, and `mergeable` that
 *   the read-only check found no file changed on both sides, so the two versions can simply be combined.
 * - `needs-recovery`: the working copy on this device could not be read.
 * - `failed`: the last sync could not finish; `message` says why in words. Work is safe on this device.
 * - `offline` / `not-connected`: GitHub cannot be reached or has no credential; the changes wait here.
 * - `waiting`: changes are kept here and go to GitHub with the next sync (`nextSyncAt`, or by hand).
 * - `in-sync` / `device-only`: nothing waits.
 */
export type RepositorySyncState =
  | { kind: "device-only" }
  | { kind: "in-sync" }
  | { kind: "waiting"; changes: number; nextSyncAt: number | null }
  | { kind: "syncing"; operation: RepositorySyncOperation; changes: number }
  | { kind: "offline"; changes: number }
  | { kind: "not-connected"; changes: number }
  | { kind: "diverged"; files: number | null; mergeable: boolean }
  | { kind: "failed"; message: string; changes: number }
  | { kind: "needs-recovery" };

export interface RepositorySyncFacts {
  registration: RepositorySyncRegistration | null;
  conflict: RepositorySyncConflictRequest | null;
  operation: RepositorySyncOperation | null;
  failure: RepositorySyncFailure | null;
  divergenceCheck: RepositoryDivergenceCheck | null;
  nextSyncAt: number | null;
  /** What the automatic sync last saw of the branch on the screen. */
  branchOutcome: string | undefined;
}

/** `null` while no book is open (nothing is registered): there is no repository to speak of. */
export function deriveRepositorySyncState(facts: RepositorySyncFacts): RepositorySyncState | null {
  const { registration: current, conflict, operation, failure, divergenceCheck } = facts;
  const target = current?.target;
  if (!current || !target) return null;
  const mine = <T extends { target: typeof target }>(fact: T | null): T | null => (fact && sameRepositorySyncTarget(fact.target, target) ? fact : null);
  const changes = Math.max(0, current.localChanges ?? 0);

  if (current.availability === "local") return { kind: "device-only" };
  const running = mine(operation);
  if (running) return { kind: "syncing", operation: running, changes };
  const conflicts = mine(conflict);
  if (conflicts) return { kind: "diverged", files: conflicts.error.conflicts.length, mergeable: false };
  if (facts.branchOutcome === "diverged") return { kind: "diverged", files: null, mergeable: mine(divergenceCheck)?.outcome === "mergeable" };
  if (current.statusError) return { kind: "needs-recovery" };
  const failed = mine(failure);
  if (failed) return { kind: "failed", message: failed.message, changes };
  if (current.availability === "no-credential") return { kind: "not-connected", changes };
  if (current.availability === "offline") return { kind: "offline", changes };
  if (changes > 0) return { kind: "waiting", changes, nextSyncAt: facts.nextSyncAt };
  return { kind: "in-sync" };
}

/** The state of the repository on the screen, live. */
export function useRepositorySyncState(): RepositorySyncState | null {
  const registration = useRepositorySyncStore((state) => state.current);
  const conflict = useRepositorySyncStore((state) => state.conflict);
  const operation = useRepositorySyncStore((state) => state.operation);
  const failure = useRepositorySyncStore((state) => state.failure);
  const divergenceCheck = useRepositorySyncStore((state) => state.divergenceCheck);
  const nextSyncAt = useRepositorySyncStore((state) => state.nextSyncAt);
  const branchOutcome = useBranchSyncStore((state) => registration?.target ? state.books[registration.target.bookId]?.branches[registration.target.branch]?.outcome : undefined);
  return useMemo(
    () => deriveRepositorySyncState({ registration, conflict, operation, failure, divergenceCheck, nextSyncAt, branchOutcome }),
    [registration, conflict, operation, failure, divergenceCheck, nextSyncAt, branchOutcome],
  );
}
