import { effectiveAiRetryPolicy, retryWithPolicy } from "narrarium-engine";
import type { AppSettings } from "@/types/settings";

/**
 * The retries of the images and of the voice: the engine's one retry policy (`effectiveAiRetryPolicy`: the integration's own, else the AI settings', else 3 retries 5 s apart), applied
 * by `retryWithPolicy` to each candidate of `executeMediaFallback` before the next one is asked. A failure of the moment (the network, the deadline of a request, 408, 429, a 5xx) is
 * asked again; any other failure goes to the next candidate at once; the author's Stop ends a wait at once. A wait that would pass the routing time (`maxTotalDurationMs`) is not made.
 */
export function mediaRetry(settings: AppSettings, signal?: AbortSignal) {
  return <T>(ask: () => Promise<T>, candidate: { integration?: unknown }): Promise<T> => retryWithPolicy(() => ask(), {
    policy: effectiveAiRetryPolicy({ retryPolicy: settings.aiRetryPolicy }, candidate.integration as { retryPolicy?: unknown } | undefined),
    ...(signal ? { signal } : {}),
    ...(settings.routingExecution?.maxTotalDurationMs ? { deadlineMs: settings.routingExecution.maxTotalDurationMs } : {}),
  });
}
