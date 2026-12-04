import { AiProviderError, DEFAULT_AI_LOOP_POLICY, aiLoopPauseMs, classifyAiFailure, normalizeAiLoopPolicy, sleep } from "narrarium-engine";
import { CompletionFallbackError } from "@/assistant/completionFallback";
import type { RetryNotice } from "@/assistant/retryNotice";
import type { AppSettings } from "@/types/settings";

/**
 * The loop of the AI Router for the Copilot's own routed calls: when the whole route (every model, each with all its retries, which the engine's client makes) failed with a failure of
 * the moment, the call waits the pause of the loop and starts the route again from its first model, until a model answers, the author stops it (the wait ends at once), or the rounds
 * the author allowed are used up. The same loop the engine's client runs for the autopilot (`AiLoopPolicy`); off unless the author turned it on.
 */

/** Whether a route that ended with this error failed with a failure of the moment, so that the loop may start it again: never a refusal, a reply that was cut, a prompt that does not fit or a Stop. */
export function routeFailedTransiently(error: unknown): boolean {
  if (error instanceof CompletionFallbackError) return error.transient;
  return error instanceof AiProviderError && error.truncated !== true && classifyAiFailure(error) === "transient";
}

export async function loopRoute<T>(settings: AppSettings, signal: AbortSignal | undefined, run: () => Promise<T>, announce?: (notice: RetryNotice) => void): Promise<T> {
  const loop = { ...DEFAULT_AI_LOOP_POLICY, ...(normalizeAiLoopPolicy(settings.aiLoop) ?? {}) };
  for (let round = 1; ; round += 1) {
    try {
      return await run();
    } catch (error) {
      if (signal?.aborted) throw error;
      if (!loop.enabled || !routeFailedTransiently(error) || (loop.maxRounds !== null && round >= loop.maxRounds)) throw error;
      const waitMs = aiLoopPauseMs(loop, round + 1);
      announce?.({ attempt: round + 1, of: loop.maxRounds ?? 0, waitMs, loop: { round, of: loop.maxRounds } });
      try {
        await sleep(waitMs, signal);
      } catch (waitError) {
        throw signal?.aborted ? (signal.reason instanceof Error ? signal.reason : waitError) : waitError;
      }
    }
  }
}
