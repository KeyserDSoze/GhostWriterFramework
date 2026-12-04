import { DEFAULT_REQUEST_TIMEOUT_MS, effectiveAiRetryPolicy, retryWithPolicy } from "narrarium-engine";
import type { AppSettings } from "@/types/settings";

/**
 * The retries of the images and of the voice: the engine's one retry policy (`effectiveAiRetryPolicy`: the AI Router's, else 3 retries 5 s apart, the same for every integration), applied
 * by `retryWithPolicy` to each candidate of `executeMediaFallback` before the next one is asked. A failure of the moment (the network, the deadline of a request, 408, 429, a 5xx) is
 * asked again; any other failure goes to the next candidate at once; the author's Stop ends a wait at once. There is no time limit of the whole route.
 */
export function mediaRetry(settings: AppSettings, signal?: AbortSignal) {
  return <T>(ask: () => Promise<T>): Promise<T> => retryWithPolicy(() => ask(), {
    policy: effectiveAiRetryPolicy({ retryPolicy: settings.aiRetryPolicy }),
    ...(signal ? { signal } : {}),
  });
}

/** How long a provider has to answer one request of the images or of the voice: the start timeout of the AI Router, the same for every integration. */
export function mediaTimeoutMs(settings: AppSettings): number {
  const written = settings.aiTimeouts?.startMs;
  return typeof written === "number" && Number.isFinite(written) && written > 0 ? written : DEFAULT_REQUEST_TIMEOUT_MS;
}
