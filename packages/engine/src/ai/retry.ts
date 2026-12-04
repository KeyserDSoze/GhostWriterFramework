import { abortError, isAbortError, sleep as abortableSleep } from "../util/abort.js";
import { randomId } from "../util/hash.js";
import { AiProviderError, AiReplyRejectedError, type AiProviderErrorDetails } from "./types.js";

/**
 * The one retry policy of the shared client (mandate §16): a failure of the moment (the network, a timeout that may not happen again, 408, 429, a 5xx) is asked again of the
 * SAME model, after a wait, as many times as the global policy says; only then does the next model of the route the author wrote get the request, with the SAME policy; and when the
 * whole route failed, the loop (`AiLoopPolicy`) may wait and start it again from the first model. A permanent failure (credentials, a request the provider refuses, a capability the model does not have) is never asked again of the same integration, and a cancel
 * or a pause is never followed by anything. It is the one retry layer of every host: the Copilot, the autopilot, the editorial engine and the personal server ask the client,
 * and none of them repeats what the client already repeated.
 */

/** How the waits between the retries grow: `fixed` (every wait is `waitMs`) or `exponential` (doubles from `waitMs`, up to `maxWaitMs`). */
export type AiRetryStrategy = "fixed" | "exponential";

export const AI_RETRY_STRATEGIES: readonly AiRetryStrategy[] = ["fixed", "exponential"];

/** How one model is asked again after a failure of the moment: the same for every model of every route. */
export interface AiRetryPolicy {
  /** The requests after the first one to the same integration: 3 makes at most 4 requests there; 0 turns the retries off. */
  retries: number;
  /** The wait before each retry (`fixed`), or before the first one (`exponential`), in milliseconds. */
  waitMs: number;
  strategy: AiRetryStrategy;
  /** The longest wait of the exponential strategy, in milliseconds. */
  maxWaitMs: number;
  /** Each wait moves by up to a quarter either way, so that the clients that failed together do not come back together. */
  jitter: boolean;
}

/** The policy as the settings say it: only the values it says, the others are the defaults (`DEFAULT_AI_RETRY_POLICY`). */
export type AiRetryPolicyOverride = Partial<AiRetryPolicy>;

/** The defaults of the mandate: three retries, five seconds apart, fixed. A configuration that says nothing gets them (no settings migration is needed). */
export const DEFAULT_AI_RETRY_POLICY: Readonly<AiRetryPolicy> = Object.freeze({ retries: 3, waitMs: 5000, strategy: "fixed", maxWaitMs: 60_000, jitter: false });

/** The limits of a policy: at most ten retries, and no wait longer than two minutes (the Retry-After of a provider included). */
export const AI_RETRY_LIMITS: Readonly<{ maxRetries: number; maxWaitMs: number }> = Object.freeze({ maxRetries: 10, maxWaitMs: 120_000 });

function finite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function clampWhole(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

/**
 * The override a configuration says, with the valid fields only: whole numbers kept within the limits (`AI_RETRY_LIMITS`), a strategy of the two, a flag for the jitter.
 * Anything else is dropped, so that an integration inherits it. `undefined` when nothing valid is left: no override at all.
 */
export function normalizeAiRetryPolicy(raw: unknown): AiRetryPolicyOverride | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const source = raw as Record<string, unknown>;
  const output: AiRetryPolicyOverride = {};
  const retries = finite(source.retries);
  if (retries !== undefined) output.retries = clampWhole(retries, 0, AI_RETRY_LIMITS.maxRetries);
  const waitMs = finite(source.waitMs);
  if (waitMs !== undefined) output.waitMs = clampWhole(waitMs, 0, AI_RETRY_LIMITS.maxWaitMs);
  if (source.strategy === "fixed" || source.strategy === "exponential") output.strategy = source.strategy;
  const maxWaitMs = finite(source.maxWaitMs);
  if (maxWaitMs !== undefined) output.maxWaitMs = clampWhole(maxWaitMs, 0, AI_RETRY_LIMITS.maxWaitMs);
  if (typeof source.jitter === "boolean") output.jitter = source.jitter;
  return Object.keys(output).length ? output : undefined;
}

/** What is wrong with a value the author typed for a policy, for a page that says it before anything is saved. */
export interface AiRetryPolicyProblem {
  field: keyof AiRetryPolicy;
  /** `range`: outside its limits (`min`/`max`); `whole`: not a whole number; `below-wait`: a cap shorter than the first wait. */
  problem: "range" | "whole" | "below-wait";
  min?: number;
  max?: number;
}

/**
 * The problems of a policy as the author typed it (before it is normalized): a number of retries that is not a whole number from 0 to 10, a wait outside 0–120 s, a cap shorter
 * than the first wait. Empty when there is nothing to say.
 */
export function aiRetryPolicyProblems(policy: AiRetryPolicyOverride): AiRetryPolicyProblem[] {
  const problems: AiRetryPolicyProblem[] = [];
  const retries = finite(policy.retries);
  if (retries !== undefined) {
    if (!Number.isInteger(retries)) problems.push({ field: "retries", problem: "whole", min: 0, max: AI_RETRY_LIMITS.maxRetries });
    else if (retries < 0 || retries > AI_RETRY_LIMITS.maxRetries) problems.push({ field: "retries", problem: "range", min: 0, max: AI_RETRY_LIMITS.maxRetries });
  }
  for (const field of ["waitMs", "maxWaitMs"] as const) {
    const value = finite(policy[field]);
    if (value !== undefined && (value < 0 || value > AI_RETRY_LIMITS.maxWaitMs)) problems.push({ field, problem: "range", min: 0, max: AI_RETRY_LIMITS.maxWaitMs });
  }
  const full = { ...DEFAULT_AI_RETRY_POLICY, ...normalizeAiRetryPolicy(policy) };
  if (full.strategy === "exponential" && finite(policy.maxWaitMs) !== undefined && full.maxWaitMs < full.waitMs && !problems.some((problem) => problem.field === "maxWaitMs")) {
    problems.push({ field: "maxWaitMs", problem: "below-wait", min: full.waitMs });
  }
  return problems;
}

/**
 * The retry policy of a configuration: the defaults, overridden by what the global policy (`AiRuntimeConfig.retryPolicy`, the settings' `aiRetryPolicy`) says. The one place the client,
 * the settings page, the safe view of a personal server and the docs read: there is no policy of an integration.
 */
export function effectiveAiRetryPolicy(config: { retryPolicy?: unknown }): AiRetryPolicy {
  return { ...DEFAULT_AI_RETRY_POLICY, ...(normalizeAiRetryPolicy(config.retryPolicy) ?? {}) };
}

/**
 * The wait before retry `retry` (from 1) of a policy, in milliseconds: `waitMs` every time for `fixed`; `waitMs · 2^(retry-1)` up to `maxWaitMs` for `exponential`; with the
 * jitter, moved by up to a quarter either way (`random` in [0, 1]: 0.5 moves nothing). Never negative.
 */
export function aiRetryWaitMs(policy: Pick<AiRetryPolicy, "waitMs" | "strategy" | "maxWaitMs" | "jitter">, retry: number, random: () => number = Math.random): number {
  const base = Math.max(0, policy.waitMs);
  const grown = policy.strategy === "exponential" ? Math.min(Math.max(base, policy.maxWaitMs), base * 2 ** Math.max(0, retry - 1)) : base;
  if (!policy.jitter) return Math.round(grown);
  const factor = 0.75 + Math.min(1, Math.max(0, random())) * 0.5;
  return Math.max(0, Math.round(grown * factor));
}

/** Why the same integration is not asked again after a failure. */
export type AiNoRetryReason =
  /** Its retries were all made. */
  | "exhausted"
  /** The policy has no retries. */
  | "disabled"
  /** The failure is not of the moment (credentials, a request the provider refuses, a cut reply...). */
  | "permanent"
  /** The reply was refused by the client: repairing it is the caller's work, never a technical retry. */
  | "rejected"
  /** Part of the reply had been delivered to the caller while it streamed: it is not asked again (a caller whose listeners take a restart says `restartableStream`). */
  | "streamed"
  /** The provider asked to wait (Retry-After) longer than the longest wait the policy allows. */
  | "retry-after-too-long";

/** The wait before the next retry, or why there is none. */
export type AiRetryWaitPlan = { waitMs: number } | { skip: Extract<AiNoRetryReason, "retry-after-too-long"> };

/**
 * The wait before retry `retry` of a policy: the policy's own (`aiRetryWaitMs`), never shorter than what the provider asked (`retryAfterMs`). A Retry-After longer than
 * `AI_RETRY_LIMITS.maxWaitMs` (and than the policy's own wait) is not waited for: the model is not asked again (`retry-after-too-long`), the next one is.
 */
export function planAiRetryWait(input: { policy: AiRetryPolicy; retry: number; retryAfterMs?: number; random?: () => number }): AiRetryWaitPlan {
  const own = aiRetryWaitMs(input.policy, input.retry, input.random);
  const asked = finite(input.retryAfterMs) !== undefined && input.retryAfterMs! > 0 ? Math.round(input.retryAfterMs!) : 0;
  if (asked > Math.max(own, AI_RETRY_LIMITS.maxWaitMs)) return { skip: "retry-after-too-long" };
  return { waitMs: Math.max(own, asked) };
}

/** The most rounds a loop can be given, when it is not unlimited. */
export const AI_LOOP_LIMITS: Readonly<{ maxRounds: number; minPauseMs: number; maxPauseMs: number }> = Object.freeze({ maxRounds: 1000, minPauseMs: 1000, maxPauseMs: 86_400_000 });

/**
 * The loop: when the whole route (every model, each with all its retries) failed with a failure of the moment, the client waits and starts the route again from the first model, round after round,
 * until a model answers, the author stops it, or `maxRounds` rounds were made. Off: the call ends with the error of the route.
 */
export interface AiLoopPolicy {
  enabled: boolean;
  /** How many rounds the route is run in all (1 is the route once, with no loop); `null`: unlimited. */
  maxRounds: number | null;
  /** The pause before the second round (`fixed`), or before the second round and then growing (`exponential`), in milliseconds. */
  pauseMs: number;
  pauseStrategy: AiRetryStrategy;
  /** The longest pause of the exponential strategy, in milliseconds. */
  pauseMaxMs: number;
}

/** The loop is off unless the author turns it on; once on, it pauses a minute (fixed), with no round limit. */
export const DEFAULT_AI_LOOP_POLICY: Readonly<AiLoopPolicy> = Object.freeze({ enabled: false, maxRounds: null, pauseMs: 60_000, pauseStrategy: "fixed", pauseMaxMs: 900_000 });

/** The loop as the settings say it (`maxRounds: null` is unlimited, a missing value is the default), with the valid fields only; `undefined` when nothing valid is there. */
export function normalizeAiLoopPolicy(raw: unknown): AiLoopPolicy | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const source = raw as Record<string, unknown>;
  const output: AiLoopPolicy = { ...DEFAULT_AI_LOOP_POLICY };
  let seen = false;
  if (typeof source.enabled === "boolean") {
    output.enabled = source.enabled;
    seen = true;
  }
  if (source.maxRounds === null) {
    output.maxRounds = null;
    seen = true;
  } else if (finite(source.maxRounds) !== undefined) {
    output.maxRounds = clampWhole(source.maxRounds as number, 1, AI_LOOP_LIMITS.maxRounds);
    seen = true;
  }
  const pauseMs = finite(source.pauseMs);
  if (pauseMs !== undefined) {
    output.pauseMs = clampWhole(pauseMs, AI_LOOP_LIMITS.minPauseMs, AI_LOOP_LIMITS.maxPauseMs);
    seen = true;
  }
  if (source.pauseStrategy === "fixed" || source.pauseStrategy === "exponential") {
    output.pauseStrategy = source.pauseStrategy;
    seen = true;
  }
  const pauseMaxMs = finite(source.pauseMaxMs);
  if (pauseMaxMs !== undefined) {
    output.pauseMaxMs = clampWhole(pauseMaxMs, AI_LOOP_LIMITS.minPauseMs, AI_LOOP_LIMITS.maxPauseMs);
    seen = true;
  }
  return seen ? output : undefined;
}

/** The pause before round `round` (from 2) of a loop, in milliseconds: `pauseMs` every time for `fixed`; `pauseMs · 2^(round-2)` up to `pauseMaxMs` for `exponential`. */
export function aiLoopPauseMs(policy: Pick<AiLoopPolicy, "pauseMs" | "pauseStrategy" | "pauseMaxMs">, round: number): number {
  const base = Math.max(0, policy.pauseMs);
  if (policy.pauseStrategy !== "exponential") return base;
  return Math.min(Math.max(base, policy.pauseMaxMs), base * 2 ** Math.max(0, round - 2));
}

/** A pause before the route is started again is about to begin: what a host shows («all the models failed: next round in 60 s») and keeps. Never a word of the provider. */
export interface AiLoopNotice {
  requestId: string;
  label: string;
  capability: string;
  /** The round that just failed (from 1), and how many there may be (`null`: unlimited). */
  round: number;
  of: number | null;
  /** The pause before the next round, in milliseconds. */
  waitMs: number;
  /** Why the last model failed: see `aiFailureReason`. */
  reason: string;
}

/** What a failure of an attempt is to the retry policy: of the moment (`transient`), not (`permanent`), a reply the client refused (`rejected`), or a cancel (`cancelled`). */
export type AiFailureClass = "transient" | "permanent" | "rejected" | "cancelled";

/** The HTTP status of an error, when it has one (`status`, or `statusCode` of some SDKs). */
function statusOf(error: unknown): number | undefined {
  const source = error && typeof error === "object" ? error as { status?: unknown; statusCode?: unknown } : undefined;
  const status = source?.status ?? source?.statusCode;
  return typeof status === "number" && Number.isInteger(status) && status >= 100 && status < 600 ? status : undefined;
}

/**
 * How the retry policy reads a failure. A cancel (an `AbortError`) is `cancelled`. A reply the client refused (`AiReplyRejectedError`) is `rejected`. By status: 408, 429 and
 * every 5xx but 501 and 505 are `transient`; any other status is `permanent`. Without a status: a timeout of the start or of the silence of a stream is `transient`, one of the
 * four hours no request may pass is `permanent`; a reply that the output limit cut is `permanent`; a failure the client marks `transient` (the network, a
 * stream that stopped, a reply that could not be read) is `transient`; anything else is `permanent` (an empty reply depends on the prompt, not on the moment).
 */
export function classifyAiFailure(error: unknown): AiFailureClass {
  if (isAbortError(error)) return "cancelled";
  if (error instanceof AiReplyRejectedError || (error as { name?: unknown } | null)?.name === "AiReplyRejectedError") return "rejected";
  const status = statusOf(error);
  if (status !== undefined) {
    if (status === 408 || status === 429) return "transient";
    if (status >= 500 && status !== 501 && status !== 505) return "transient";
    return "permanent";
  }
  const source = error && typeof error === "object" ? error as Partial<AiProviderError> : undefined;
  if (!source) return "permanent";
  if (source.truncated === true) return "permanent";
  if (source.timedOut === true) {
    return source.timeout?.phase === "total" ? "permanent" : "transient";
  }
  if (source.transient === true) return "transient";
  const name = (error as { name?: unknown }).name;
  // The per-request deadline of the media, and what the openai SDK (images, voice) and `fetch` say when the connection could not be made.
  if (name === "CandidateTimeoutError" || name === "APIConnectionError" || name === "APIConnectionTimeoutError") return "transient";
  if (error instanceof TypeError && /fetch|network/i.test(error.message)) return "transient";
  return "permanent";
}

/** A short reason for a failure, for the trace of the attempt that follows it: the HTTP status, else `timeout`, `stream`, `network` or `error`. Never words of the provider. */
export function aiFailureReason(error: unknown): string {
  const status = statusOf(error);
  if (status !== undefined) return String(status);
  const source = error && typeof error === "object" ? error as Partial<AiProviderError> & { name?: unknown } : undefined;
  if (source?.timedOut === true || source?.name === "CandidateTimeoutError" || source?.name === "APIConnectionTimeoutError") return "timeout";
  if (source?.name === "AiStreamInterruptedError") return "stream";
  if (source?.transient === true || source?.name === "APIConnectionError" || error instanceof TypeError) return "network";
  return "error";
}

/** The clock of the retries: what tells the time, waits, and draws the jitter. The system's in a host; a test gives its own and counts the waits without waiting. */
export interface AiRetryClock {
  now(): number;
  /** Resolves after `ms`; rejects at once, with the reason of `signal`, when it aborts (a pause or a stop ends the wait at once). */
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
  random(): number;
}

export const SYSTEM_AI_RETRY_CLOCK: AiRetryClock = {
  now: () => Date.now(),
  sleep: (ms, signal) => abortableSleep(ms, signal),
  random: () => Math.random(),
};

/** A wait before a retry is about to begin: what a host shows («retrying in 5 s, 2 of 3») and what a debug panel keeps. Never a word of the provider. */
export interface AiRetryNotice {
  /** The logical request the retry belongs to. */
  requestId: string;
  label: string;
  capability: string;
  integrationId: string;
  integrationName: string;
  model: string;
  /** Which retry comes (from 1), and how many the policy allows. */
  retry: number;
  of: number;
  /** The wait before it, in milliseconds (the provider's Retry-After when it is longer than the policy's). */
  waitMs: number;
  /** Why: the status, else `timeout`, `stream`, `network`, `empty` (see `aiFailureReason`). */
  reason: string;
}

/** Why an attempt of a call is made: the first of the call, a retry of the same candidate, the first of a fallback, the same candidate asked again with a repaired request, or the first of a new round of the loop. */
export type AiAttemptCause = "first" | "retry" | "fallback" | "repair" | "loop";

/** One request of a chain that failed, as the typed error of an exhausted chain lists it. */
export interface AiChainAttempt {
  attemptId: string;
  integrationId: string;
  model: string;
  /** The place of the candidate in the route the author wrote: 0 is the primary. */
  position: number;
  /** Which request to this candidate it was, from 1 (2 is its first retry). */
  candidateAttempt: number;
  cause: AiAttemptCause;
  failure: AiFailureClass;
  status?: number;
  /** See `aiFailureReason`. */
  reason: string;
  /** The wait before this request, when it was a retry. */
  waitedMs?: number;
  /** The round of the loop this request belongs to, from 1 (the route is started again after every pause of the loop). */
  round: number;
  durationMs: number;
}

/** What marks the error a chain ends with: every request of it, and the logical request (see `AiChainExhaustedError`). */
export interface AiChainExhaustion {
  chainExhausted: true;
  /** Every request of the chain, in the order they were made. */
  attempts: AiChainAttempt[];
  /** The logical request whose chain is exhausted (see `AiRequestTrace`). */
  requestId: string;
}

/**
 * Every integration of the route the author configured was asked, and asked again as its policy allows, and none answered: the error a host turns into a recoverable pause
 * (the run keeps its state and resumes from the request that failed). The client throws the last provider error of the chain as it is (an `AiStreamInterruptedError` stays
 * one, with its status, its flags, its route and what the failed attempts cost), marked with `attempts` (every request) and `requestId`: `error instanceof AiChainExhaustedError`
 * and `isAiChainExhausted(error)` are true for it, and every check of its own class still holds. A reply the client refused (`AiReplyRejectedError`), a cut reply (`truncated`)
 * and a cancel are never this: the first two are the caller's to repair, the last is the author's. A host may also make one (`new AiChainExhaustedError(...)`), for an error that
 * crossed a boundary.
 */
export class AiChainExhaustedError extends AiProviderError implements AiChainExhaustion {
  declare chainExhausted: true;
  declare attempts: AiChainAttempt[];
  declare requestId: string;

  /** True for an error the client marked (`markAiChainExhausted`), whatever its class, and for an instance of this class. */
  static [Symbol.hasInstance](value: unknown): value is AiChainExhaustedError {
    return isAiChainExhausted(value);
  }

  constructor(message: string, status?: number, retryable = false, details: AiProviderErrorDetails = {}, attempts: AiChainAttempt[] = [], requestId = "") {
    super(message, status, retryable, details);
    this.name = "AiChainExhaustedError";
    this.chainExhausted = true;
    this.attempts = attempts;
    this.requestId = requestId;
  }
}

/** Marks the last error of an exhausted chain (see `AiChainExhaustedError`): it keeps its class and everything it says. */
export function markAiChainExhausted<E extends AiProviderError>(error: E, attempts: AiChainAttempt[], requestId: string): E & AiChainExhaustion {
  return Object.assign(error, { chainExhausted: true as const, attempts, requestId });
}

/** Whether an error is the end of an exhausted chain: one the client marked, an `AiChainExhaustedError`, or one that crossed a boundary (a personal server, a worker) and kept its marks or its name. */
export function isAiChainExhausted(error: unknown): error is AiProviderError & AiChainExhaustion {
  const source = error && typeof error === "object" ? error as { name?: unknown; attempts?: unknown; chainExhausted?: unknown } : undefined;
  if (!source || !Array.isArray(source.attempts)) return false;
  return source.chainExhausted === true || source.name === "AiChainExhaustedError";
}

/**
 * The correlation of a request with what asked it: the logical request (an id the caller already has, or a key it is derived from), and where it belongs (the run, the round, the step,
 * the agent and its family, where it comes from). It is carried on every attempt and on the records of the call; it is never sent to the provider.
 */
export interface AiRequestTrace {
  /** The id of the logical request, when the caller already has it (a request that is resumed): it wins over `requestKey`. */
  requestId?: string;
  /** What makes the request the same request after a retry, a resume or a restart (`<book>/<step>/<participant>/<prompt hash>`): the id is derived from it (`aiRequestIdOf`). */
  requestKey?: string;
  runId?: string;
  round?: number;
  step?: string;
  agent?: string;
  family?: string;
  /** Where the request comes from: `autopilot`, `editorial`, `copilot`, `chat`, `mcp`, `manual`... */
  origin?: string;
}

/** What of a trace is said on an attempt and in the records: everything but the key and the id, which are said apart. */
export type AiTraceFields = Omit<AiRequestTrace, "requestId" | "requestKey">;

const SAFE_ID = /^[A-Za-z0-9_-]{1,100}$/;

/** Two FNV-1a hashes of 32 bits with different seeds: 16 hex digits, the same in every host, for an id (not for security). */
function hash64(text: string): string {
  let first = 0x811c9dc5;
  let second = 0x01000193 ^ 0x9e3779b9;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193) >>> 0;
    second = Math.imul(second ^ code, 0x5bd1e995) >>> 0;
    second ^= second >>> 15;
  }
  return first.toString(16).padStart(8, "0") + (second >>> 0).toString(16).padStart(8, "0");
}

/** The id of a logical request derived from its key: `req_` and 16 hex digits, the same for the same key in every host, so that a resumed request keeps its id. */
export function aiRequestIdOf(key: string): string {
  return `req_${hash64(String(key))}`;
}

/** The id of the logical request of a call: the one its trace names (when it is safe for a file name), else the one derived from its key, else a new one. */
export function resolveAiRequestId(trace?: AiRequestTrace | null): string {
  const given = typeof trace?.requestId === "string" ? trace.requestId.trim() : "";
  if (given && SAFE_ID.test(given)) return given;
  const key = typeof trace?.requestKey === "string" ? trace.requestKey : "";
  return key ? aiRequestIdOf(key) : randomId("req").replace(/[^A-Za-z0-9_-]/g, "");
}

/** The fields of a trace that are said on an attempt: short texts and a whole round, nothing else. `undefined` when there are none. */
export function aiTraceFields(trace?: AiRequestTrace | null): AiTraceFields | undefined {
  if (!trace) return undefined;
  const output: AiTraceFields = {};
  const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim().slice(0, 120) : undefined);
  const runId = text(trace.runId);
  if (runId) output.runId = runId;
  if (typeof trace.round === "number" && Number.isInteger(trace.round) && trace.round >= 0) output.round = trace.round;
  for (const key of ["step", "agent", "family", "origin"] as const) {
    const value = text(trace[key]);
    if (value) output[key] = value;
  }
  return Object.keys(output).length ? output : undefined;
}

/** What `retryWithPolicy` says before each wait. */
export interface AiPolicyRetryNotice {
  /** Which retry comes, from 1, and how many the policy allows. */
  retry: number;
  of: number;
  waitMs: number;
  reason: string;
}

/** The `Retry-After` an SDK error carries in its headers, in milliseconds (seconds only), when it has one. */
function retryAfterOf(error: unknown): number | undefined {
  const source = error && typeof error === "object" ? error as { retryAfterMs?: unknown; headers?: unknown } : undefined;
  if (typeof source?.retryAfterMs === "number" && Number.isFinite(source.retryAfterMs)) return source.retryAfterMs;
  const headers = source?.headers;
  const raw = headers && typeof (headers as Headers).get === "function"
    ? (headers as Headers).get("retry-after")
    : headers && typeof headers === "object" ? (headers as Record<string, unknown>)["retry-after"] : undefined;
  const text = typeof raw === "string" ? raw.trim() : "";
  return /^\d+(?:\.\d+)?$/.test(text) ? Math.round(Number(text) * 1000) : undefined;
}

/**
 * The same policy for a request that does not go through the chat client (an image, a voice): `run(attempt)` is called, and called again after a failure of the moment
 * (`classifyAiFailure`) as the policy allows, after the wait it says (never shorter than a `Retry-After` the error carries).
 * A permanent failure, a refused reply, or the last failure is thrown as it is (the caller's fallback goes on to its next candidate); an abort of `signal` ends a wait at once.
 */
export async function retryWithPolicy<T>(run: (attempt: number) => Promise<T>, options: { policy: AiRetryPolicy; signal?: AbortSignal; clock?: AiRetryClock; onRetry?: (notice: AiPolicyRetryNotice) => void }): Promise<T> {
  const clock = options.clock ?? SYSTEM_AI_RETRY_CLOCK;
  for (let attempt = 1; ; attempt += 1) {
    options.signal?.throwIfAborted();
    try {
      return await run(attempt);
    } catch (error) {
      if (options.signal?.aborted) throw options.signal.reason instanceof Error ? options.signal.reason : abortError();
      const retry = attempt;
      if (classifyAiFailure(error) !== "transient" || retry > options.policy.retries) throw error;
      const plan = planAiRetryWait({ policy: options.policy, retry, retryAfterMs: retryAfterOf(error), random: clock.random });
      if ("skip" in plan) throw error;
      try {
        options.onRetry?.({ retry, of: options.policy.retries, waitMs: plan.waitMs, reason: aiFailureReason(error) });
      } catch {
        // A listener must never break the request.
      }
      await clock.sleep(plan.waitMs, options.signal);
    }
  }
}
