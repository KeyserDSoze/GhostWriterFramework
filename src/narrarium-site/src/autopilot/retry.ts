import type { AutopilotErrorDetail, AutopilotErrorKind, AutopilotStateSummary } from "narrarium-engine";

export { waitWords } from "@/autopilot/format";

/**
 * «Retry now» as the pages read it: the wait a run is in, when the next attempt is (in the time zone of the author), and the failures that a wait may cure. Pure.
 */

/** The wait before the next attempt of a failed step (a quick retry of the run). */
export interface RetryWait {
  /** ISO time of the next attempt. */
  at: string;
  /** The quick retry about to happen, and how many there are. */
  attempt: number;
  retries: number;
}

/** The wait the run is in, or `null`: a wait is only a wait while the run runs (a summary that a pause left behind says nothing). */
export function retryWaitOf(summary: Pick<AutopilotStateSummary, "status" | "retry"> | null | undefined): RetryWait | null {
  const retry = summary?.status === "running" ? summary.retry : undefined;
  if (!retry) return null;
  const { at, attempt, retries } = retry;
  return { at, attempt, retries };
}

/** The wait in one line: «In attesa di riprovare · tentativo 2 di 3», "Waiting to retry · retry 2 of 3". */
export function waitLineText(t: (key: string, options?: Record<string, unknown>) => string, wait: RetryWait): string {
  return [t("autopilot.retry.waiting"), t("autopilot.retry.quick", { attempt: wait.attempt, retries: wait.retries })].join(" · ");
}

/** The kinds of failure that pass with time: an endpoint that cannot be reached, a limit of requests, an answer that is too slow. */
const PASSING: ReadonlySet<AutopilotErrorKind> = new Set(["network", "rate_limit", "timeout"]);

/**
 * Whether the loop of the AI Router covers a failure: the transient failures of the provider the router waits for (the network, a timeout, a rate limit, an overload
 * or a failure of its server: 408, 429, 5xx). A provider error that says no status is not guessed; a key, a reply that was discarded or cut, the
 * configuration, the budget or a file of the book never pass with time.
 */
export function mayPassWithTime(kind: AutopilotErrorKind, detail: Pick<AutopilotErrorDetail, "status"> = {}): boolean {
  if (PASSING.has(kind)) return true;
  if (kind !== "provider" || typeof detail.status !== "number") return false;
  return detail.status === 408 || detail.status === 429 || (detail.status >= 500 && detail.status <= 599);
}
