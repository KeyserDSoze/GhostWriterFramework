import type { FetchAiAttempt, FetchAiAttemptEnd } from "./fetch-client.js";
import type { AiModelLearning, AiModelMemory } from "./memory.js";
import type { AiErrorBody } from "./provider-error.js";
import type { AiPromptTiers, PromptTier } from "./tiers.js";
import type { AiLoopNotice, AiNoRetryReason, AiRequestTrace, AiRetryNotice } from "./retry.js";

/** Function-calling schema used to request structured output. */
export interface AiJsonSchema {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface AiUsage {
  /** Every token of the prompt, those served from the provider's cache and those it wrote to it included. */
  inputTokens: number;
  outputTokens: number;
  /** The input tokens the provider served from its cache (a part of `inputTokens`, billed at the cached price). */
  cachedInputTokens: number;
  /** The input tokens the provider wrote to its cache (a part of `inputTokens`, billed at the cache-write price), when it says: Anthropic's `cache_creation_input_tokens`, Azure OpenAI's `cache_write_tokens`. Absent when it does not. */
  cacheWriteInputTokens?: number;
}

/**
 * What has arrived of a streamed reply, for a host that wants to say "the model is answering (12 KB)". Only numbers, never the
 * reply itself: `bytes` are the bytes received (comments that keep the connection open included), `events` the events of the stream,
 * `characters` the characters of the reply so far (its text and the arguments of its function call, not the reasoning).
 */
export interface AiProgress {
  bytes: number;
  events: number;
  characters: number;
}

/**
 * A part of the content of a message: text, or an image given as a data URL. A part of text may say `cacheBreak`: the start of the prompt that stays the same from one call to the next ends
 * with it, which is where an Anthropic model is told to cache (`cache_control`); nothing else reads it, and it is never sent.
 */
export type AiContentPart =
  | { type: "text"; text: string; cacheBreak?: boolean }
  | { type: "image"; dataUrl: string };

/** One message of a conversation: its role and its content, which is text or a list of parts (text and images). */
export interface AiMessage {
  role: "system" | "user" | "assistant";
  content: string | AiContentPart[];
}

export interface AiRequest {
  /** Router capability, e.g. `autopilot`, `director`, `reader-evaluation`, `review`, `simple-tasks`. */
  capability: string;
  /** Short label shown in logs and debug panels. */
  label: string;
  system: string;
  user: string;
  /**
   * Where the start of `user` that stays the same from one call to the next ends, as a number of its characters (see `AiContentPart.cacheBreak`, which says it for `messages`). It matters only to a model
   * that is told where to cache (an Anthropic model: `cache_control`); the text that is sent is `user`, whole, and it is never changed for it.
   */
  cacheBreak?: number;
  /**
   * What the requests that share the start of their prompt have in common (a book and a task: `<book>/<task>`): the engine sends a short hash of it as `prompt_cache_key` to OpenAI and Azure OpenAI, so that
   * the provider routes them to one cache. Absent: no key is sent. It is never sent as it is.
   */
  cacheKey?: string;
  /**
   * The conversation to send, for a host that has one (the web app's Copilot: its history, and the images the author attached). When it is there (and is not empty) it is what
   * is sent, with its roles and its parts, in place of `system` and `user`, which are then not read (give empty text). A part of text goes out as it is and an image as an
   * `image_url` with its data URL. With a structured request, the JSON instruction that a model without tool calls receives is added to the first system message (to a
   * system message of its own when there is none). The engine never changes the messages it is given.
   */
  messages?: AiMessage[];
  /**
   * When present the reply must be one JSON object matching this schema, delivered as the forced call of a function. With "Tools only" off
   * (`AiRuntimeConfig.toolsOnly`), a model marked as without tool calls gets the schema in the message instead, and a JSON in the text is read.
   */
  json?: AiJsonSchema;
  maxOutputTokens?: number;
  /** Multiplies the output limit (after the structured floor and the reasoning margin, up to the model's own maximum). */
  outputBoost?: number;
  temperature?: number;
  signal?: AbortSignal;
  /**
   * Receives the cumulative text while a plain-text reply streams (and once, whole, when it arrives as one JSON body). Never called for a
   * structured request: its progress is `onProgress`.
   */
  onText?: (text: string) => void;
  /**
   * Called while a reply streams, at most every 250 ms, with how much has arrived and no content (see `AiProgress`). It is how a
   * structured reply shows that the model is answering. A listener that throws never breaks the call.
   */
  onProgress?: (progress: AiProgress) => void;
  /**
   * Receives the cumulative JSON of a structured reply while it streams: the arguments of the function the model calls, or its text when it answers in
   * text. It follows the same rule as `onText`: a shorter value, or `""`, starts a new attempt (after a failed candidate). Never called for a plain-text
   * request, and never part of what is sent. Only the providers whose stream the client reads send it (the OpenAI-compatible ones).
   */
  onStructuredText?: (text: string) => void;
  /** An attempt of this call is about to be sent (the client's `onAttempt`, for this call only). Never part of what is sent. */
  onAttempt?: (attempt: FetchAiAttempt) => void;
  /** An attempt of this call ended, worked or not (the client's `onAttemptEnd`, for this call only). Never part of what is sent. */
  onAttemptEnd?: (end: FetchAiAttemptEnd) => void;
  /** What the host remembers of its models between calls (see `AiModelMemory`): the client applies it to the request and tells it what a refusal teaches. Never part of what is sent. */
  memory?: AiModelMemory;
  /** This call learned something about a model (see `AiModelLearning`): said once, when the call learns it. Never part of what is sent. */
  onLearned?: (learning: AiModelLearning) => void;
  /**
   * The logical request this call is and where it belongs (see `AiRequestTrace`): its id survives the retries, and a resume when it is derived from `requestKey`; the run, round,
   * step, agent and family are said on every attempt and in the records. Never part of what is sent.
   */
  trace?: AiRequestTrace;
  /**
   * The listeners of this call (`onText`, `onStructuredText`) apply nothing before the call returns and take a restart (a shorter text, or `""`): a reply that stops after part of it
   * was delivered may then be asked again of the same integration. Without it such a reply is not retried there (its fallback still is asked). Never part of what is sent.
   */
  restartableStream?: boolean;
  /** A wait before a retry of this call begins (the client's `onRetry`, for this call only). Never part of what is sent. */
  onRetry?: (notice: AiRetryNotice) => void;
  /** A pause before the whole route is started again (the client's `onLoop`, for this call only). Never part of what is sent. */
  onLoop?: (notice: AiLoopNotice) => void;
  /**
   * What the router does when a reply is cut by the output limit (`finish_reason: length`): `fail` (the default) ends the call with an `AiOutputTruncatedError`, so that the caller can ask again
   * with less to say or more room; `next-model` goes on to the next model of the route as for any other failure of a model. Never a retry of the same model, never part of what is sent.
   */
  onTruncated?: "fail" | "next-model";
  /**
   * The prompt as a function of the tier of the context ladder (see `AiPromptTiers`). When it is there, `system` and `user` are the extended prompt, and the router chooses the tier of every attempt
   * from the window of the model it is about to ask, from what the host learned of that model (`AiModelMemory.contextTier`, the model's `learnedContextTiers`) and from `startTier`: a fallback with a
   * smaller window is asked a smaller prompt. Never part of what is sent.
   */
  tiers?: AiPromptTiers;
  /** The largest tier this call may start from (a caller whose reply was cut asks again from the one below). Absent: the biggest. */
  startTier?: PromptTier;
  /** A shorter answer is asked (`AiPromptShape.concise`) and the output limit is `AiPromptTiers.conciseOutputTokens`. */
  concise?: boolean;
  /**
   * The thinking level of this call is at most this one, for a model that takes a level (a model that is declared as not reasoning, or whose thinking parameter is `none`, is sent none, as always).
   * It never raises a level the author set lower.
   */
  reasoning?: "low";
  /**
   * The models whose reply to this call was cut by the output limit, when it is asked again after that (`AiPromptTiers`): the model that answers one of them is learned the tier it answered at
   * (`AiContextTierLearning`). Never part of what is sent.
   */
  cutOn?: ReadonlyArray<{ integrationId: string; model: string; exhausted?: boolean }>;
}

export interface AiResponse {
  text: string;
  json?: unknown;
  usage?: AiUsage;
  /** `false` when the provider reported no tokens and `usage` is the engine's estimate. */
  usageKnown?: boolean;
  model?: string;
  provider?: string;
  integrationId?: string;
  cost?: number;
  /** `false` when `cost` is missing because the model has no price, or is an estimate built on estimated tokens. */
  costKnown?: boolean;
  currency?: string;
  /** The provider stopped because of the output token limit. */
  truncated?: boolean;
  /** The logical request the call was (see `AiRequestTrace`): the same on every attempt of it. Set by the engine's client. */
  requestId?: string;
  /** How many requests the call made, the failed ones (retries, fallbacks, repairs) included. Set by the engine's client. */
  attempts?: number;
  /** The tier of the context ladder the answering attempt was asked at, when the call had tiers (`AiRequest.tiers`). */
  tier?: PromptTier;
}

/** The engine's only door to language models. Hosts adapt their own routing to it. */
export interface AiPort {
  complete(request: AiRequest): Promise<AiResponse>;
}

export class AiUnavailableError extends Error {
  /** The targets of the route that cannot be called, when the author wrote one and none of them can (see `AiRouteStep`). */
  route?: AiRouteStep[];

  constructor(readonly capability: string, message?: string) {
    super(message ?? `No AI model is configured for the "${capability}" task. Configure an integration in the AI router.`);
    this.name = "AiUnavailableError";
  }
}

/**
 * The integration a failed request was sent to (the last candidate tried), so that a client can say where it failed. Never a key, and the
 * endpoint is only the origin of its address. It is separate from `model`, `provider` and `integrationId` of the error, whose presence
 * means that the model had started to answer (and is billed).
 */
export interface AiErrorTarget {
  provider: string;
  model: string;
  integrationId: string;
  /** The origin (`https://api.openai.com`) of the integration's address, or of the model's own address: never its path or its query (`path` is the path of an address of the model's own). */
  endpoint?: string;
  /** The API version the request carried (Azure OpenAI's `api-version`, or `v1`), as `effectiveApiVersion` says it for the model that was asked. Absent for a provider that has none. */
  apiVersion?: string;
  /** The model was asked through the Responses API (absent: Chat Completions). */
  protocol?: "responses";
  /** The path of the model's own address (`endpointUrl`), when it has one: with `endpoint`, where the request went. Never its query. */
  path?: string;
}

/** Which deadline of a call ran out: the provider did not start answering (`start`), went silent while it answered (`idle`), or the call took longer than any call may (`total`). */
export type AiTimeoutPhase = "start" | "idle" | "total";

/** Which deadline ran out and how long it was, on the error of a call that timed out. Never a secret. */
export interface AiTimeoutDetails {
  phase: AiTimeoutPhase;
  /** The limit that ran out, in milliseconds. */
  ms: number;
}

/**
 * Why a candidate of a route was not asked: its target cannot be called at all (`unusable`), "Tools only" skips a model without tool calls (`no-tool-calls`), the privacy policy keeps content in the
 * primary's account (`boundary`), the prompt does not fit the model's context window (`context-window`), the routing limits of tokens or cost were reached (`budget`), the author did not acknowledge
 * sending content to another account (`not-acknowledged`), the model already cut its reply at every tier of the context ladder (`context-ladder`).
 */
export type AiLeftOutReason = "unusable" | "no-tool-calls" | "boundary" | "context-window" | "budget" | "not-acknowledged" | "context-ladder";

/** Why a target the author wrote in a route cannot be called: its integration is gone, its provider cannot run chat here, its model is not in the integration, or the model is not allowed this task. */
export type AiUnusableWhy = "integration-missing" | "provider-unsupported" | "model-missing" | "task-not-allowed";

/**
 * What became of one candidate of the route of a call: it was asked (and how it ended) or it was left out (and why). The route is the author's, in the order they wrote it: `position` 0 is the
 * primary, and a candidate that the router could not use or the plan left out has its place in it, so that the primary that did not answer is never taken for the one that did. Names are the author's
 * and are cleaned of credentials; nothing here is a key or the text of a request or a reply. A host keeps it on the error of a call that failed (`AiProviderError.route`) and in its records.
 */
export interface AiRouteStep {
  position: number;
  integrationId: string;
  integrationName: string;
  provider: string;
  model: string;
  outcome: "ok" | "failed" | "timeout" | "cancelled" | "left-out";
  /** The origin of the integration's address, or of the model's own address (never a path or a query). */
  endpoint?: string;
  /** The API version the attempt carried (Azure OpenAI's `api-version`, or `v1`), when the provider has one: the model's own, else its integration's. */
  apiVersion?: string;
  /** The model was asked through the Responses API (absent: Chat Completions). */
  protocol?: "responses";
  /** The path of the model's own address (`endpointUrl`), when it has one: with `endpoint`, where the request went. Never its query. */
  path?: string;
  /** The HTTP status the provider answered, when it did. */
  status?: number;
  /** How long the attempt took, in milliseconds. Absent for a candidate that was left out. */
  durationMs?: number;
  /** What the provider or the engine said, cleaned of credentials and cut short. Absent for a candidate that was left out. */
  message?: string;
  /** What the provider answered, in its own words (message, type, param, code and the status), when it refused the request: the whole of what `message` shortens. */
  body?: AiErrorBody;
  /** For a timeout: which deadline ran out and how long it was. */
  timeoutPhase?: AiTimeoutPhase;
  timeoutMs?: number;
  /** For a candidate that was left out: why, and the numbers that say it. */
  leftOut?: AiLeftOutReason;
  why?: AiUnusableWhy;
  /** `context-window`: the tokens the prompt needs (as estimated before sending) and what the model's window leaves for it. */
  promptTokens?: number;
  windowTokens?: number;
  /** `context-window`: the model's window is not set, and the default (`DEFAULT_MAX_INPUT_TOKENS`) was assumed. */
  windowDefault?: boolean;
  /** For a retry of the candidate: which one (from 1), and the wait before it, in milliseconds. Absent for the first request to the candidate. */
  retry?: number;
  waitedMs?: number;
  /**
   * Why the candidate was not asked again after this request although its policy has retries: they were all made (`exhausted`), part of the reply had streamed to the caller
   * (`streamed`), or the provider asked for a wait longer than the policy allows (`retry-after-too-long`). Absent when it was asked again, or the failure was not one to retry.
   */
  noRetry?: Extract<AiNoRetryReason, "exhausted" | "streamed" | "retry-after-too-long">;
}

/**
 * How a streamed reply ended, as far as the engine could tell: `done` (the provider closed it with `[DONE]`), `closed` (the provider closed the connection without
 * it), `reset` (the connection broke while the stream was read), `error` (the provider reported a failure, or an abort, inside the stream) or `timeout` (a deadline ran out).
 */
export type AiStreamEnd = "done" | "closed" | "reset" | "error" | "timeout";

/** The most characters of the end of a stream that its diagnostics keep. */
export const TRANSPORT_TAIL_CHARACTERS = 300;

/**
 * What the transport saw of a call, to say where a reply stopped and why when it did: the numbers of the response, the end of what arrived and how the stream ended. Never a key:
 * the tail is cleaned of credentials before it is kept, and the request id is only what a gateway puts in a header to find the call in its logs.
 */
export interface AiTransportDiagnostics {
  /** The HTTP status of the response. Absent when none arrived (the connection failed first). */
  status?: number;
  /** The reply was read as a stream of events (and not as one JSON body). */
  streamed: boolean;
  /** Bytes of the body that arrived (comments that only keep the connection open included), the reads that brought them, and the events they held. */
  bytes: number;
  chunks: number;
  events: number;
  /** When the last chunk of the body arrived: the milliseconds from the start of the attempt, and the time. Absent when no chunk did. */
  lastChunkAfterMs?: number;
  lastChunkAt?: string;
  /** The milliseconds between the last chunk and the end of the attempt: the silence that came before the end. Absent when no chunk arrived. */
  silentMs?: number;
  /** The last `TRANSPORT_TAIL_CHARACTERS` characters that arrived, as they came (the end of the last event, usually), with credentials replaced. */
  tail?: string;
  /** How the provider said the reply ended (`stop`, `length`...), when it said. */
  finishReason?: string;
  /** The provider reported the tokens of the call (a usage object came in the stream or the body). */
  usageReceived: boolean;
  /** `stream_options.include_usage` was in the request that this response answers. `false` for a provider that refused it, and for a reply that is not a stream. */
  usageRequested: boolean;
  /** How the stream ended. Absent for a reply that was not a stream. */
  end?: AiStreamEnd;
  /** What the provider or its gateway calls this request (`X-LlmProxy-Request-Id`, `X-Request-Id`), to find it in their logs. */
  requestId?: string;
}

/** What a failed attempt already cost: the provider may bill a reply the engine rejects. */
export interface AiProviderErrorDetails {
  /** What the provider answered, in its own words: the status, and the message, type, param and code of its error (see `AiErrorBody`). Present on the failure of an HTTP request that was refused. */
  body?: AiErrorBody;
  /** Where the request went. Set by the engine's client on the errors of the candidates it tried. */
  target?: AiErrorTarget;
  /** What the transport saw of the failed call (see `AiTransportDiagnostics`). */
  transport?: AiTransportDiagnostics;
  /**
   * The reply that had arrived when the call failed: its text, or the arguments of its function call. The engine never applies it, and does not lose it: it is here for a host
   * that wants to show or keep it. At most `MAX_PARTIAL_CHARACTERS` characters. Absent when nothing of the reply had arrived.
   */
  partialText?: string;
  usage?: AiUsage;
  /** `false` when the provider reported no tokens and `usage` is an estimate. */
  usageKnown?: boolean;
  cost?: number;
  costKnown?: boolean;
  currency?: string;
  model?: string;
  provider?: string;
  integrationId?: string;
  /** The provider stopped because of the output token limit. */
  truncated?: boolean;
  /** The reply was cut by the output limit while the model had only reasoned: none of the answer was written. */
  reasoningOnly?: boolean;
  /** The request already asked for the model's own maximum output: asking for more cannot help. */
  limitReached?: boolean;
  /** The provider's `Retry-After` on a 429 or 503, in milliseconds (at most five minutes). */
  retryAfterMs?: number;
  /** The failure depends on the moment (rate limit, overload, network): waiting and repeating may succeed. */
  transient?: boolean;
  /** The request ran out of time. */
  timedOut?: boolean;
  /** Which deadline ran out, for a request that timed out. */
  timeout?: AiTimeoutDetails;
  /**
   * Every candidate of the route of the call that failed, in the order the author wrote it: the ones that were asked and how each ended, the ones that were left out and why. Set by the engine's client
   * on the error it ends with, so that a host does not take the last candidate for the only one.
   */
  route?: AiRouteStep[];
}

/** The most characters of a reply that stopped halfway that an error keeps (`AiProviderErrorDetails.partialText`). */
export const MAX_PARTIAL_CHARACTERS = 200_000;

export class AiProviderError extends Error {
  body?: AiErrorBody;
  target?: AiErrorTarget;
  transport?: AiTransportDiagnostics;
  partialText?: string;
  usage?: AiUsage;
  usageKnown?: boolean;
  cost?: number;
  costKnown?: boolean;
  currency?: string;
  model?: string;
  provider?: string;
  integrationId?: string;
  truncated?: boolean;
  reasoningOnly?: boolean;
  limitReached?: boolean;
  retryAfterMs?: number;
  transient?: boolean;
  timedOut?: boolean;
  timeout?: AiTimeoutDetails;
  route?: AiRouteStep[];
  /**
   * A routing limit left fallbacks of this call out (`AiRoutingBudgetDetail`): which limit, what the fallbacks up to the first one left out would have needed together, and the limit.
   * What lets a host offer to raise it. Absent when no limit left anything out.
   */
  budget?: AiRoutingBudgetDetail;

  constructor(message: string, readonly status?: number, readonly retryable = false, details: AiProviderErrorDetails = {}) {
    super(message);
    this.name = "AiProviderError";
    Object.assign(this, details);
  }
}

/**
 * A reply was cut by the output limit (`finish_reason: length`): asking the same model the same way would end the same way, so it is not retried and, unless the call said `onTruncated: "next-model"`,
 * not sent to another model either. It is the caller's to act on (ask again smaller, or with more room): it says which model answered, how many tokens the request used and how the provider ended the reply.
 */
export class AiOutputTruncatedError extends AiProviderError {
  /** How the provider ended the reply (`length`, `max_tokens`...). */
  readonly finishReason: string;
  constructor(message: string, readonly modelName: string, readonly tokensUsed: AiUsage | undefined, finishReason: string, details: AiProviderErrorDetails = {}) {
    super(message, undefined, false, { ...details, truncated: true });
    this.name = "AiOutputTruncatedError";
    this.finishReason = finishReason;
  }
}

/** How a reply that was being streamed stopped: the connection was lost (`lost`), the provider closed the stream too early (`ended`), reported a failure inside it (`provider-error`) or ended it with an abort (`provider-abort`). */
export type AiStreamInterruption = "lost" | "ended" | "provider-error" | "provider-abort";

/**
 * A reply that was being streamed stopped before it was complete: the connection was lost, the provider closed the stream early, reported a failure inside it or ended it with an abort.
 * The provider had accepted the request and was answering, so a stream that stops is a failure of the moment: it is always retryable and `transient`, and the run repeats the
 * step as it repeats any transient failure. What had arrived is not thrown away: `partialText` and `transport` say where it stopped. The engine never applies a reply that stopped halfway.
 */
export class AiStreamInterruptedError extends AiProviderError {
  constructor(message: string, readonly how: AiStreamInterruption, status?: number, details: AiProviderErrorDetails = {}) {
    super(message, status, true, { ...details, transient: true });
    this.name = "AiStreamInterruptedError";
  }
}

/**
 * The provider answered, but the reply cannot be used (missing fields, not JSON, empty prose...).
 * Always retryable: the retried request carries the reason, never the rejected reply.
 */
export class AiReplyRejectedError extends AiProviderError {
  constructor(message: string, details: AiProviderErrorDetails = {}) {
    super(message, undefined, true, details);
    this.name = "AiReplyRejectedError";
  }
}

/** No candidate's context window holds the prompt: nothing was sent, and the same request would end the same way. */
export class AiPromptTooLargeError extends AiProviderError {
  constructor(message: string, readonly estimatedTokens: number, readonly largestBudget: number) {
    super(message, undefined, false);
    this.name = "AiPromptTooLargeError";
  }
}

/**
 * Which limit of the AI router left models of a call out, and by how much: what the author needs to raise it (Settings > AI Router > Routing options). The limits are a safety for
 * the fallbacks after the first attempt, together: `tokens` is `maxTokenAttempts` (the tokens they may use), `cost` is `maxEstimatedCost` (the cost they may be estimated at);
 * `estimated` is what they would have needed, up to the first one left out, `allowed` the limit.
 */
export interface AiRoutingBudgetDetail {
  limit: "tokens" | "cost";
  estimated: number;
  allowed: number;
}

/**
 * The routing limits (token attempts, estimated cost) left no candidate to call. An engine of today never refuses the first attempt for them (a model is bounded by its own window),
 * so this is what an older engine, or a host of its own, reports; `budget` says which limit and by how much (absent from an engine that did not say: the message is all there is).
 */
export class AiRoutingBudgetError extends AiProviderError {
  constructor(message: string, budget?: AiRoutingBudgetDetail) {
    super(message, undefined, false);
    this.name = "AiRoutingBudgetError";
    if (budget) this.budget = budget;
  }
}

/** The fields of a routing limit's refusal as an error that crossed a boundary may still carry them (`budget`, read softly): `null` when they are not there. */
export function routingBudgetOf(error: unknown): AiRoutingBudgetDetail | null {
  const budget = error && typeof error === "object" ? (error as { budget?: unknown }).budget : undefined;
  if (!budget || typeof budget !== "object") return null;
  const { limit, estimated, allowed } = budget as Record<string, unknown>;
  if ((limit !== "tokens" && limit !== "cost") || typeof estimated !== "number" || !Number.isFinite(estimated) || typeof allowed !== "number" || !Number.isFinite(allowed)) return null;
  return { limit, estimated, allowed };
}

/** The privacy policy for fallbacks left no candidate to call. */
export class AiFallbackBlockedError extends AiProviderError {
  constructor(message: string) {
    super(message, undefined, false);
    this.name = "AiFallbackBlockedError";
  }
}

/** A model that "Tools only" left out: its name, and the id of the integration it belongs to (two integrations may have models of the same name). */
export interface AiSkippedModel {
  integration: string;
  model: string;
}

/**
 * "Tools only" is on and no model of the route can call a function, so a structured request has nowhere to go: nothing was sent, and the same
 * configuration would end the same way. `models` are the names of the models that were left out, and `skippedModels` the same with the integration
 * of each (empty from a host that made the error without them). The message names them and says the two ways out.
 */
export class AiToolsRequiredError extends AiProviderError {
  constructor(message: string, readonly models: string[] = [], readonly skippedModels: AiSkippedModel[] = []) {
    super(message, undefined, false);
    this.name = "AiToolsRequiredError";
  }
}

/** The router's task of the Copilot. */
export const COPILOT_CAPABILITY = "copilot";
/**
 * The router's task of Brainstorming, the Copilot's mode on the Synopsis page of the web app: a task of its own, with its row in the router, and a
 * stable name, for whatever classifies a call by its task (the debug history, the costs). While it has no route of its own it follows the Copilot's
 * (`AI_CAPABILITY_FOLLOWS`).
 */
export const BRAINSTORMING_CAPABILITY = "brainstorming";
/** The router's task of the review (the specialists of the editor and of the autopilot). */
export const REVIEW_CAPABILITY = "review";
/**
 * The router's task of the wildcards («Fuori dal coro»): the voices of the room, asked by the author, the Copilot, Brainstorming or the autopilot. While it
 * has no route of its own it follows the review's (`AI_CAPABILITY_FOLLOWS`).
 */
export const WILDCARDS_CAPABILITY = "wildcards";
/** The router's task of the Provocateurs of the editorial team (ideas): while it has no route of its own it follows the wildcards' room, where they were before. */
export const PROVOCATEURS_CAPABILITY = "provocateurs";
/** The router's task of the Guardians of the editorial team (objections, consistency): while it has no route of its own it follows the wildcards' room, where they were before. */
export const GUARDIANS_CAPABILITY = "guardians";
/** The router's task of the Brainstormer of the editorial loop: while it has no route of its own it follows the autopilot's writer, which it was. */
export const BRAINSTORMER_CAPABILITY = "brainstormer";
/** The router's task of the Ghostwriter of the editorial runs (the materializer): while it has no route of its own it follows the autopilot's writer, which it was. */
export const GHOSTWRITER_CAPABILITY = "ghostwriter";
/** The router's task of the Researchers (planning and synthesis of a research, never its web requests): while it has no route of its own it follows Deep Research. */
export const RESEARCHERS_CAPABILITY = "researchers";
/** The router's task of the auditors of the editorial loop: while it has no route of its own it follows the review, which they used. An auditor that names its own task keeps it. */
export const AUDITORS_CAPABILITY = "auditors";
/** The router's task of the Ghostwriter in Scripting (script to prose, prose to script): while it has no route of its own it follows the Default route, which it used. */
export const SCRIPT_CAPABILITY = "script";
/** The router's task of the merge of two versions (the Director's and the Ghostwriter's merge of a draft and a final): while it has no route of its own it follows the Default route, which it used. */
export const MERGE_CAPABILITY = "merge";
/** The router's task for a proposal that reconciles a local repository with GitHub; it follows Copilot when no dedicated route is set. */
export const REPOSITORY_MERGE_CAPABILITY = "repository-merge";
/** The router's task of the voice dialogue (a fast model for the spoken turns of the Copilot): while it has no route of its own it follows the Copilot. */
export const VOICE_CAPABILITY = "voice";
/**
 * The task a task follows while it has no route of its own: its route is the followed task's, and a model the author allows the followed task is allowed
 * it too (not the other way round). Without that route either, it is resolved as the followed task is, with its own tags first: the models tagged for it,
 * then those tagged for the followed task, then the default writing integration and the `default` models. Brainstorming follows the Copilot and the
 * wildcards the review, so nobody has to route them, and a setup made before they existed keeps working as it was. The families of the editorial team follow
 * the task they used before they had one of their own (a chain: the Provocateurs follow the wildcards, which follow the review), so that nothing changes
 * until the author routes them.
 */
export const AI_CAPABILITY_FOLLOWS: Readonly<Record<string, string>> = Object.freeze({
  [BRAINSTORMING_CAPABILITY]: COPILOT_CAPABILITY,
  [WILDCARDS_CAPABILITY]: REVIEW_CAPABILITY,
  [PROVOCATEURS_CAPABILITY]: WILDCARDS_CAPABILITY,
  [GUARDIANS_CAPABILITY]: WILDCARDS_CAPABILITY,
  [BRAINSTORMER_CAPABILITY]: "autopilot",
  [GHOSTWRITER_CAPABILITY]: "autopilot",
  [RESEARCHERS_CAPABILITY]: "deep-research",
  [AUDITORS_CAPABILITY]: REVIEW_CAPABILITY,
  [SCRIPT_CAPABILITY]: "default",
  [MERGE_CAPABILITY]: "default",
  [REPOSITORY_MERGE_CAPABILITY]: COPILOT_CAPABILITY,
  [VOICE_CAPABILITY]: COPILOT_CAPABILITY,
});

/** A task, then the task it follows, then the one that follows, and so on (`AI_CAPABILITY_FOLLOWS`): the order in which a task takes a route and a tag. Never loops. */
export function aiCapabilityChain(capability: string): string[] {
  const chain = [capability];
  for (let current = capability; Object.prototype.hasOwnProperty.call(AI_CAPABILITY_FOLLOWS, current);) {
    const next = AI_CAPABILITY_FOLLOWS[current];
    if (chain.includes(next)) break;
    chain.push(next);
    current = next;
  }
  return chain;
}

/** The task an auditor of the editorial loop is asked through: its own when it names another than the review, else the auditors'. */
export function auditorCapabilityOf(capability: string | undefined | null): string {
  const own = typeof capability === "string" ? capability.trim() : "";
  return own && own !== REVIEW_CAPABILITY ? own : AUDITORS_CAPABILITY;
}

/** Router capabilities used by the autopilot and the director. Missing routes fall back to `default` models. */
export const AI_CAPABILITIES = {
  writer: "autopilot",
  director: "director",
  reader: "reader-evaluation",
  readerSummary: "reader-evaluation-summary",
  specialist: "review",
  summary: "simple-tasks",
} as const;
