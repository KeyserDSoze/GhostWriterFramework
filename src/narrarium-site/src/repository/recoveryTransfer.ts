import type { RepositorySyncProgress } from "@/repository/repositoryService";
import type { RecoveryContext } from "@/repository/recoveryRun";
import { createResilientFetch } from "@/repository/resilientTransport";

/** The `fetch` of a recovery: deadlines per request, bounded tries, honest waits for GitHub's limits, all reported to the recovery's own state. */
export function recoveryFetch(context: RecoveryContext): typeof fetch {
  return createResilientFetch({ signal: context.signal, observer: context.observer });
}

/**
 * Runs `run` over `items`, at most `limit` at a time. The first failure stops everything: nothing new is started and the requests in flight are aborted
 * (through the signal given to `run`), so a failed transfer does not keep downloading in the background. The first error is the one thrown.
 */
export async function mapLimitStop<T>(items: readonly T[], limit: number, run: (item: T, index: number, signal: AbortSignal) => Promise<void>, signal?: AbortSignal): Promise<void> {
  const inner = new AbortController();
  const forward = () => inner.abort(signal?.reason);
  signal?.addEventListener("abort", forward, { once: true });
  let next = 0;
  let failure: { error: unknown } | null = null;
  const worker = async () => {
    while (next < items.length && !failure && !inner.signal.aborted) {
      const index = next++;
      try {
        await run(items[index], index, inner.signal);
      } catch (error) {
        if (!failure) failure = { error };
        inner.abort(error);
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  } finally {
    signal?.removeEventListener("abort", forward);
  }
  if (failure) throw (failure as { error: unknown }).error;
  signal?.throwIfAborted();
}

/** What a full sync says it is doing, told to the recovery's steps (the point of no return is where the sync starts changing this device). */
export function reportSyncProgress(context: RecoveryContext, progress: RepositorySyncProgress): void {
  switch (progress.step) {
    case "waiting": context.step("prepare"); break;
    case "checking": context.step("list"); break;
    case "downloading": context.step("transfer"); context.progress({ done: progress.done, total: progress.total }); break;
    case "merging": context.step("replace"); context.pointOfNoReturn(); break;
    case "committing": context.step("replace"); break;
    case "publishing": context.step("publish"); context.progress({ done: progress.done, total: progress.total }); break;
  }
}
