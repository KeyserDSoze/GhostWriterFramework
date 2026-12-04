import {
  AI_LOOP_LIMITS,
  AI_RETRY_LIMITS,
  DEFAULT_AI_LOOP_POLICY,
  DEFAULT_AI_TIMEOUTS,
  MAX_IDLE_TIMEOUT_MS,
  MAX_REQUEST_TIMEOUT_MS,
  MIN_IDLE_TIMEOUT_MS,
  MIN_REQUEST_TIMEOUT_MS,
  TOTAL_REQUEST_CAP_MS,
  aiLoopPauseMs,
  aiRetryWaitMs,
  effectiveAiRetryPolicy,
  normalizeAiLoopPolicy,
  normalizeAiTimeouts,
  type AiLoopPolicy,
  type AiRetryPolicy,
  type AiTimeouts,
} from "narrarium-engine";
import { DEFAULT_SETTINGS, type AppSettings, type RoutingExecutionLimits } from "@/types/settings";

/**
 * The one policy of the AI Router as the settings page reads it: the two timeouts, the retries of a model, the loop over the whole route and the safety limits, every one with its
 * default filled in (what an absent key means). Pure: the page, its summary and the tests read the same numbers.
 */
export interface RouterPolicyView {
  timeouts: AiTimeouts;
  retry: AiRetryPolicy;
  loop: AiLoopPolicy;
  limits: RoutingExecutionLimits;
}

export const TIMEOUT_BOUNDS = Object.freeze({
  start: { min: MIN_REQUEST_TIMEOUT_MS, max: MAX_REQUEST_TIMEOUT_MS },
  idle: { min: MIN_IDLE_TIMEOUT_MS, max: MAX_IDLE_TIMEOUT_MS },
});

/** The bounds of the safety limits (the same as the cloud settings and the refusal's raise). */
export const LIMIT_BOUNDS = Object.freeze({
  maxCandidates: { min: 1, max: 8 },
  maxTokenAttempts: { min: 1_000, max: 2_000_000 },
  maxEstimatedCost: { min: 0.01, max: 1_000 },
});

export const LOOP_BOUNDS = Object.freeze({ maxRounds: { min: 1, max: AI_LOOP_LIMITS.maxRounds }, pauseMs: { min: AI_LOOP_LIMITS.minPauseMs, max: AI_LOOP_LIMITS.maxPauseMs } });

export function routerPolicyView(settings: Pick<AppSettings, "aiTimeouts" | "aiRetryPolicy" | "aiLoop" | "routingExecution">): RouterPolicyView {
  return {
    timeouts: { ...DEFAULT_AI_TIMEOUTS, ...(normalizeAiTimeouts(settings.aiTimeouts) ?? {}) },
    retry: effectiveAiRetryPolicy({ retryPolicy: settings.aiRetryPolicy }),
    loop: { ...DEFAULT_AI_LOOP_POLICY, ...(normalizeAiLoopPolicy(settings.aiLoop) ?? {}) },
    limits: settings.routingExecution ?? DEFAULT_SETTINGS.routingExecution,
  };
}

/** The waits of every retry of a policy together (without the jitter). */
export function totalRetryWaitMs(policy: AiRetryPolicy): number {
  let total = 0;
  for (let retry = 1; retry <= policy.retries; retry += 1) total += aiRetryWaitMs({ ...policy, jitter: false }, retry);
  return total;
}

/**
 * What a call to one model can take at worst, without a loop: every attempt (the first and each retry) used up to the start timeout (the provider that never answers) plus the waits between
 * them. A model that answers is not waited for at all; one that fails at once costs only the waits. The four hours that no attempt may pass are the only other limit.
 */
export function worstCaseMs(view: Pick<RouterPolicyView, "timeouts" | "retry">): { attempts: number; waitsMs: number; totalMs: number } {
  const attempts = view.retry.retries + 1;
  const waitsMs = totalRetryWaitMs(view.retry);
  return { attempts, waitsMs, totalMs: Math.min(TOTAL_REQUEST_CAP_MS * attempts, attempts * view.timeouts.startMs + waitsMs) };
}

/** The pause before a round of the loop, as the client waits it (the second round is round 2). */
export function loopPauseMs(loop: AiLoopPolicy, round: number): number {
  return aiLoopPauseMs(loop, round);
}

export { AI_RETRY_LIMITS };
