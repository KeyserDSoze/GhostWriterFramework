import { normalizeLearnedContextTiers, type AiLearnedContextTiers } from "./tiers.js";
import { normalizeAiLoopPolicy, normalizeAiRetryPolicy, type AiLoopPolicy, type AiRetryPolicyOverride } from "./retry.js";

export type AiProviderKind = "azure_openai" | "openai" | "github_models" | "m365_copilot";

/**
 * How a model is asked without thinking when the request carries function tools (`AiChatModelConfig.noThinkingWithTools`): `true` leaves the level out of the request (a model of the GPT-5.6 family still
 * reasons then), `"none"` sends `reasoning_effort: "none"` (the GPT-6 models that take function tools on Chat Completions refuse a request that leaves the level out, and take `none`).
 */
export type AiNoThinkingWithTools = true | "none";

/** The Azure OpenAI API version used when an integration does not name one. */
export const DEFAULT_AZURE_API_VERSION = "2024-10-21";

/** Whether an endpoint is the v1 API of Azure OpenAI (`https://<resource>.openai.azure.com/openai/v1`), which takes no `api-version` in its address. */
export function isAzureV1Endpoint(endpoint: string | undefined): boolean {
  return /\/openai\/v1$/i.test((endpoint ?? "").trim().replace(/\/+$/, ""));
}

/**
 * The API version a request to a model is sent with, and the one place that says it (the client, the diagnostics, the editor and the configuration of a personal server all ask here): the
 * model's own (`AiChatModelConfig.apiVersion`), else its integration's, else `DEFAULT_AZURE_API_VERSION`. `v1` for the v1 API of Azure OpenAI, which has none in its address, and
 * `undefined` for a provider that has no API version. Whitespace is no version: an empty field inherits. `model` is the model's entry, or a candidate that carries its `apiVersion`.
 */
export function effectiveApiVersion(integration: Pick<AiIntegrationConfig, "provider" | "endpoint" | "apiVersion">, model?: { apiVersion?: string; endpointUrl?: unknown } | null): string | undefined {
  if (integration.provider !== "azure_openai") return undefined;
  // A model with an address of its own is sent where the address says, with no version of ours.
  if (normalizeEndpointUrl(model?.endpointUrl)) return undefined;
  if (isAzureV1Endpoint(integration.endpoint)) return "v1";
  const own = typeof model?.apiVersion === "string" ? model.apiVersion.trim() : "";
  const inherited = typeof integration.apiVersion === "string" ? integration.apiVersion.trim() : "";
  return own || inherited || DEFAULT_AZURE_API_VERSION;
}

/** The API version of Azure OpenAI that a request to the Responses API carries when neither the model nor its integration names one that the Responses API takes: the one the Azure portal's playground sends. */
export const DEFAULT_AZURE_RESPONSES_API_VERSION = "2025-04-01-preview";

/** The first dated API version of Azure OpenAI that has the Responses API: an older one cannot take a request to it. */
const FIRST_RESPONSES_API_VERSION = "2025-03-01";

/** Whether an Azure OpenAI API version can take a request to the Responses API: `v1`, `preview`, or a dated version from 2025-03-01 on. */
export function azureVersionHasResponses(version: string | undefined): boolean {
  const value = (version ?? "").trim();
  if (!value) return false;
  if (/^(?:v1|preview)$/i.test(value)) return true;
  return /^\d{4}-\d{2}-\d{2}/.test(value) && value.slice(0, 10) >= FIRST_RESPONSES_API_VERSION;
}

/**
 * The API version a request to the Responses API of a model is sent with (`effectiveApiVersion` is the one of Chat Completions): `v1` for the v1 API of Azure OpenAI; else the model's own version, which
 * is the author's word for it whatever it is; else its integration's when the Responses API has it (an integration that keeps `2024-10-21` for its Chat Completions models is not made to ask the Responses API
 * with a version that predates it); else `DEFAULT_AZURE_RESPONSES_API_VERSION`. `undefined` for a provider that has no API version. A model with an address of its own (`endpointUrl`) has none: the
 * address says everything.
 */
export function effectiveResponsesApiVersion(integration: Pick<AiIntegrationConfig, "provider" | "endpoint" | "apiVersion">, model?: { apiVersion?: string; endpointUrl?: unknown } | null): string | undefined {
  if (integration.provider !== "azure_openai") return undefined;
  if (normalizeEndpointUrl(model?.endpointUrl)) return undefined;
  if (isAzureV1Endpoint(integration.endpoint)) return "v1";
  const own = typeof model?.apiVersion === "string" ? model.apiVersion.trim() : "";
  const inherited = typeof integration.apiVersion === "string" ? integration.apiVersion.trim() : "";
  return own || (azureVersionHasResponses(inherited) ? inherited : DEFAULT_AZURE_RESPONSES_API_VERSION);
}

/**
 * How the requests of a model are made: `chat-completions` (the default, and what a model that says nothing gets) or `responses`, the Responses API (`/responses`, `input` and `output` items, function tools that work
 * together with reasoning). It is the author's word for the model and is never changed by itself.
 */
export const AI_API_PROTOCOLS = ["chat-completions", "responses"] as const;
export type AiApiProtocol = (typeof AI_API_PROTOCOLS)[number];

/** The protocol a configuration says: `responses` exactly, and nothing for anything else (Chat Completions is what no value means, so the settings of before are the settings they were). */
export function normalizeApiProtocol(value: unknown): "responses" | undefined {
  return value === "responses" ? "responses" : undefined;
}

/** What is wrong with an address typed for a model, or `undefined` when it is fine or empty (no address of its own): it is not an address, it is not http or https, or it carries a user name or a password. */
export type EndpointUrlProblem = "invalid" | "scheme" | "credentials";

export function endpointUrlProblem(value: unknown): EndpointUrlProblem | undefined {
  const written = typeof value === "string" ? value.trim() : "";
  if (!written) return undefined;
  let url: URL;
  try {
    url = new URL(written);
  } catch {
    return "invalid";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "scheme";
  if (url.username || url.password) return "credentials";
  return undefined;
}

/** The address of a model as the engine keeps it: exactly what was written, without the spaces around it, when it is an http or https address with no credentials; nothing for anything else. */
export function normalizeEndpointUrl(value: unknown): string | undefined {
  const written = typeof value === "string" ? value.trim() : "";
  return written && !endpointUrlProblem(written) ? written : undefined;
}

/** The query keys that carry a secret in the addresses of some gateways (`?key=`, `?api-key=`, `?sig=`, `?code=`, `?token=`). */
const SECRET_QUERY_KEY = /^(?:key|api[-_]?key|apikey|token|access[-_]?token|auth|authorization|sig|signature|sas|secret|password|pwd|code)$/i;

/** The names of the parameters of the query of an address that look like a key, in the order they are written, each once: the editor warns of them, since the address is saved with the settings and travels to a personal server. */
export function endpointUrlSecretKeys(value: unknown): string[] {
  if (typeof value !== "string" || endpointUrlProblem(value)) return [];
  const names: string[] = [];
  try {
    new URL(value.trim()).searchParams.forEach((_value, name) => {
      if (SECRET_QUERY_KEY.test(name) && !names.includes(name)) names.push(name);
    });
  } catch {
    return [];
  }
  return names;
}

/** Whether the query of an address carries what looks like a key (see `endpointUrlSecretKeys`). */
export function endpointUrlHasSecret(value: unknown): boolean {
  return endpointUrlSecretKeys(value).length > 0;
}

/**
 * Where an address goes, and nothing else: its host and its path (`oai-gw.openai.azure.com/openai/responses`), never its query, its fragment or the credentials in it, which is what may be shown and saved about it.
 * `undefined` for anything that is not an http or https address.
 */
export function describeUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || endpointUrlProblem(value) || !value.trim()) return undefined;
  try {
    const url = new URL(value.trim());
    return `${url.host}${url.pathname.replace(/\/+$/, "")}`;
  } catch {
    return undefined;
  }
}

/** The path of an address, and nothing else (`/openai/responses`): never its query, its fragment or the credentials in it. `undefined` for anything that is not an http or https address, and for an address that has no path. */
export function addressPath(value: unknown): string | undefined {
  if (typeof value !== "string" || endpointUrlProblem(value) || !value.trim()) return undefined;
  try {
    return new URL(value.trim()).pathname.replace(/\/+$/, "") || undefined;
  } catch {
    return undefined;
  }
}

/** Whether the path of an address ends with `/responses`: the address of the Responses API, which a model whose address is that is likely to be asked through. */
export function looksLikeResponsesUrl(value: unknown): boolean {
  if (typeof value !== "string" || endpointUrlProblem(value) || !value.trim()) return false;
  try {
    return /\/responses$/i.test(new URL(value.trim()).pathname.replace(/\/+$/, ""));
  } catch {
    return false;
  }
}

export interface AiPricingConfig {
  inputPerMTok?: number;
  /** What a million input tokens served from the provider's cache cost (a fraction of `inputPerMTok`: a tenth for GPT-5 and Claude, a quarter for GPT-4.1, a half for GPT-4o). Absent: they cost like any input. */
  cachedPerMTok?: number;
  /** What a million input tokens that the provider writes to its cache cost, for the providers that charge for the write (Anthropic: 1.25 times the input; GPT-5.6 and later: the same). Absent: the write costs like any input. */
  cacheWritePerMTok?: number;
  outputPerMTok?: number;
}

/**
 * Whether a model caches the start of the prompts it is sent (`AiChatModelConfig.promptCaching`), which decides whether the engine sends the hints that help a provider find its cache, and whether an estimate counts on one:
 * `supported` (the author says it does), `unsupported` (the author says it does not: no hint is sent, no saving is counted on), `learned` (a response of this model reported tokens served from its cache: set by
 * the engine, never by the author) and `unknown` (nothing is said, which is what an absent value means: the requests are what they always were, and the engine learns). It changes no request but for the hints.
 */
export const AI_PROMPT_CACHING = ["unknown", "supported", "unsupported", "learned"] as const;
export type AiPromptCaching = (typeof AI_PROMPT_CACHING)[number];

/** A prompt-caching state as the engine keeps it: `supported`, `unsupported` or `learned`, spelled exactly; `unknown` is the absence of a value, and anything else is no value. */
export function normalizePromptCaching(value: unknown): Exclude<AiPromptCaching, "unknown"> | undefined {
  return value === "supported" || value === "unsupported" || value === "learned" ? value : undefined;
}

export interface AiChatModelConfig {
  id: string;
  name: string;
  underlyingModel?: string;
  capabilities: string[];
  /** The model can be asked to answer through a function. Only `false` has an effect: with "Tools only" on, a structured request skips the model. */
  supportsToolCalls?: boolean;
  /** The model streams its replies. Only `false` has an effect: the model is then called without `stream`, whatever the integration's `streamMode` says. */
  supportsStreaming?: boolean;
  /**
   * The model reasons. `true`: it gets the margin of output for its reasoning (as a model known to reason by its name), a reply cut before it wrote a
   * word is a reply cut while reasoning, and a thinking level may be sent. `false`: a thinking level is not sent to it. The name of a model that is known
   * to reason is not undone by `false`.
   */
  supportsReasoning?: boolean;
  /** The model reads images. Data only: nothing in a request depends on it. */
  supportsVision?: boolean;
  /**
   * How the thinking level reaches this model ("Thinking parameter"): `reasoning_effort` (the OpenAI field; also what an absent value means, and the requests
   * of a model that does not say are exactly the ones they always were), `chat_template_kwargs.reasoning_strength` (the level as an argument of the chat
   * template: Muse Glimmer takes it so, and does not take `reasoning_effort`) or `none` (no level is sent, even when the task or the integration asks for one).
   * `suggestedReasoningParameter` says what the documented sources know of a model name; the engine never applies it by itself.
   */
  reasoningParameter?: AiReasoningParameter;
  /**
   * The model refuses a thinking level when the request carries function tools («Function tools with reasoning_effort are not supported for gpt-6-luna…»): a request with tools is asked without thinking,
   * and a request without tools keeps its level. `true` leaves the level out of the request; `"none"` sends `reasoning_effort: "none"`, for a model that refuses a request with tools that leaves it out
   * (the GPT-6 models that take function tools on Chat Completions do). The author sets it, and the engine learns it from the refusal (`AiModelMemory`) when the provider says so. Any other value is no value.
   * It is a rule of Chat Completions: a model asked through the Responses API (`apiProtocol`) is sent its level with tools, whatever this says.
   */
  noThinkingWithTools?: AiNoThinkingWithTools;
  /**
   * The tier of the context ladder that worked for this model after a reply of it was cut (`AiLearnedContextTiers`, by the kind of call): the next call of that kind starts there. The engine learns it
   * (`AiContextTierLearning`), the host keeps it with the settings of the model, and the author can forget it. Absent: nothing was learned.
   */
  learnedContextTiers?: AiLearnedContextTiers;
  /**
   * Whether the model caches the start of the prompts it is sent (`AiPromptCaching`): `supported` and `learned` let the engine send the hints that route a request to the cache of an earlier one and let an estimate count on
   * the cached price (`pricing.cachedPerMTok`); `unsupported` sends no hint and counts on no saving. The engine learns it (`learned`) from the first response that reports tokens served from the cache, never over what
   * the author said. Absent: `unknown`.
   */
  promptCaching?: AiPromptCaching;
  /**
   * The API version this model's requests carry (Azure OpenAI's `api-version`): each deployment may need its own. Absent or empty: the integration's `apiVersion`, else
   * `DEFAULT_AZURE_API_VERSION`. `effectiveApiVersion` is the one place that says which is used; it only has an effect for an Azure OpenAI integration.
   */
  apiVersion?: string;
  /**
   * How this model's requests are made (`AI_API_PROTOCOLS`): absent or `chat-completions`, Chat Completions, as always; `responses`, the Responses API. The key of the integration is sent the way its provider
   * takes it (the `api-key` header of Azure OpenAI, a bearer token for the others), whichever protocol it is. With the Responses API a thinking level and function tools work together, so `noThinkingWithTools` is not used,
   * and its one field for the level (`reasoning.effort`) leaves the chat-template parameter of `reasoningParameter` without a use.
   */
  apiProtocol?: AiApiProtocol;
  /**
   * The address this model's requests go to, used exactly as it was written (its query included): for a gateway whose address is not the one the engine would build from the integration. It has to be an http or
   * https address with no user name or password in it; anything else is no value. It is the address of the request, not a base: `…/openai/responses?api-version=2025-04-01-preview`. The API version of the
   * model and of its integration are not used for it. The key of the integration is sent as ever. Do not put a key in it: it is saved with the settings, and travels to a personal server.
   */
  endpointUrl?: string;
  /** The context window of the model: what a prompt and its answer may be together. The engine subtracts the answer and a margin itself. */
  maxInputTokens?: number;
  /** The largest answer that can be asked of the model. */
  maxOutputTokens?: number;
  pricing?: AiPricingConfig;
  /**
   * Whether the model searches the web on its own (`native`: an online model, a «search» model) or not (`none`), as the author declares it. Absent: what
   * the engine knows of its name (`modelBrowsesWeb`). An AI-only research never uses a model that browses, fallbacks included (B40, B41).
   */
  webAccess?: "native" | "none";
}

/**
 * Whether requests ask for a streamed reply: `auto` (the default) streams every chat request, the forced function of a structured one
 * included, so that a provider that answers slowly is never silent; `off` never streams, for a provider or a proxy that cannot.
 */
export type AiStreamMode = "auto" | "off";

/**
 * How hard a model is asked to think, per integration and per route target. `low`, `medium`, `high` and `xhigh` are sent to the provider as
 * `reasoning_effort` (or as the argument of the chat template that the model's `reasoningParameter` says); `automatic` sends nothing (the provider's
 * own default), even when the integration sets a level. Absent means nothing was chosen: a route target takes the level of its integration, and an
 * integration without one sends nothing.
 */
export const AI_THINKING_LEVELS = ["automatic", "low", "medium", "high", "xhigh"] as const;
export type AiThinking = (typeof AI_THINKING_LEVELS)[number];

/** A thinking level as the engine keeps it: one of `AI_THINKING_LEVELS`, spelled exactly; anything else is no value. */
export function normalizeThinking(value: unknown): AiThinking | undefined {
  return typeof value === "string" && (AI_THINKING_LEVELS as readonly string[]).includes(value) ? value as AiThinking : undefined;
}

/**
 * How a thinking level reaches a model: the setting of the model (`AiChatModelConfig.reasoningParameter`, "Thinking parameter"). `reasoning_effort` is the
 * OpenAI field, and what is sent when a model says nothing; `chat_template_kwargs.reasoning_strength` sends the level as an argument of the model's chat
 * template (`chat_template_kwargs: { reasoning_strength: <level> }`), which is how Muse Glimmer takes it; `none` sends no level to the model at all.
 */
export const AI_REASONING_PARAMETERS = ["reasoning_effort", "chat_template_kwargs.reasoning_strength", "none"] as const;
export type AiReasoningParameter = (typeof AI_REASONING_PARAMETERS)[number];

/** A thinking parameter as the engine keeps it: one of `AI_REASONING_PARAMETERS`, spelled exactly; anything else is no value. */
export function normalizeReasoningParameter(value: unknown): AiReasoningParameter | undefined {
  return typeof value === "string" && (AI_REASONING_PARAMETERS as readonly string[]).includes(value) ? value as AiReasoningParameter : undefined;
}

/** How long the provider has to begin answering (the connection and the headers) when the settings say nothing: the global start timeout of the AI Router. */
export const DEFAULT_REQUEST_TIMEOUT_MS = 600_000;
/** The shortest start timeout: a smaller value of the settings is raised to it. */
export const MIN_REQUEST_TIMEOUT_MS = 30_000;
/** The longest start timeout the settings accept. */
export const MAX_REQUEST_TIMEOUT_MS = 3_600_000;
/** The longest silence the engine waits for between two pieces of a streamed reply when the settings say nothing: the global idle timeout of the AI Router. */
export const DEFAULT_IDLE_TIMEOUT_MS = 600_000;
/** The idle timeout is kept within these limits. */
export const MIN_IDLE_TIMEOUT_MS = 30_000;
export const MAX_IDLE_TIMEOUT_MS = 3_600_000;

/** The two client-side timeouts of every attempt of every model, whatever its integration (`AiRuntimeConfig.timeouts`, the settings' `aiTimeouts`). */
export interface AiTimeouts {
  /** How long the provider has to begin answering (the connection and the headers), in milliseconds. */
  startMs: number;
  /** The longest silence between two pieces of a streamed reply, in milliseconds. */
  idleMs: number;
}

export const DEFAULT_AI_TIMEOUTS: Readonly<AiTimeouts> = Object.freeze({ startMs: DEFAULT_REQUEST_TIMEOUT_MS, idleMs: DEFAULT_IDLE_TIMEOUT_MS });

/** The timeouts as the settings say them: whole milliseconds kept within their limits, only what is valid (`undefined` when nothing is). */
export function normalizeAiTimeouts(raw: unknown): Partial<AiTimeouts> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const source = raw as Record<string, unknown>;
  const output: Partial<AiTimeouts> = {};
  const within = (value: unknown, min: number, max: number): number | undefined => (typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : undefined);
  const startMs = within(source.startMs, MIN_REQUEST_TIMEOUT_MS, MAX_REQUEST_TIMEOUT_MS);
  const idleMs = within(source.idleMs, MIN_IDLE_TIMEOUT_MS, MAX_IDLE_TIMEOUT_MS);
  if (startMs !== undefined) output.startMs = startMs;
  if (idleMs !== undefined) output.idleMs = idleMs;
  return Object.keys(output).length ? output : undefined;
}

export interface AiIntegrationConfig {
  id: string;
  name: string;
  provider: AiProviderKind;
  endpoint?: string;
  apiKey: string;
  /** The API version of the integration's models that do not name their own (`AiChatModelConfig.apiVersion`): Azure OpenAI's `api-version`. Absent: `DEFAULT_AZURE_API_VERSION`. */
  apiVersion?: string;
  /** Absent: `auto`. */
  streamMode?: AiStreamMode;
  /** The thinking level of every model of this integration, unless a route target says another. Absent: none is sent. */
  thinking?: AiThinking;
  chatModels?: AiChatModelConfig[];
  /** @deprecated legacy single-model fields, still honored. */
  modelWriting?: string;
  modelReview?: string;
  pricing?: AiPricingConfig;
}

export interface AiRouteTarget {
  integrationId: string;
  model: string;
  /** The thinking level for this task with this model. Absent: the integration's; `automatic`: none, even when the integration has one. */
  thinking?: AiThinking;
}

export interface AiTaskRoute {
  primary?: AiRouteTarget;
  fallbacks?: AiRouteTarget[];
}

/** Privacy of fallbacks: what may leave the primary integration's account (the boundary is the integration). */
export interface AiFallbackDisclosure {
  /** Never send content to a fallback outside the primary's integration. */
  sameBoundaryOnly: boolean;
  /** Ask the host before sending content to a fallback outside the boundary the content already went to. */
  requireAcknowledgement: boolean;
}

/**
 * Safety limits of one routed call, each `null` for «no limit»: the length of the route (candidates), the estimated tokens of the fallbacks after the first attempt together (NOT the size of
 * the prompt) and their estimated cost. There is no limit of time: a call follows the router to the end.
 */
export interface AiRoutingExecution {
  maxCandidates: number | null;
  maxTokenAttempts: number | null;
  maxEstimatedCost: number | null;
}

/** The web app's defaults for the routing limits. */
export const DEFAULT_ROUTING_EXECUTION: Readonly<AiRoutingExecution> = Object.freeze({
  maxCandidates: 4,
  maxTokenAttempts: 200_000,
  maxEstimatedCost: 5,
});

/**
 * The subset of the web app's AI router settings needed to run chat tasks.
 * The same JSON is configured in the browser and, with consent, sent to a personal server.
 */
export interface AiRuntimeConfig {
  aiIntegrations: AiIntegrationConfig[];
  taskRouting?: Record<string, AiTaskRoute | undefined>;
  defaultWritingIntegrationId?: string;
  defaultReviewIntegrationId?: string;
  costCurrency?: string;
  /** Absent (a configuration saved before this existed): fallbacks are not restricted. */
  fallbackDisclosure?: AiFallbackDisclosure;
  /** Absent fields (and `null`) are not limited, except the route length, which is `DEFAULT_ROUTING_EXECUTION.maxCandidates` when absent. A configuration sent by the web app has them all. */
  routingExecution?: Partial<AiRoutingExecution>;
  /**
   * "Tools only" (the settings call it `aiToolsOnly`): a structured reply must be the call of its function, and a model marked as without tool
   * calls is not used for one. Absent or true: on. False: a model without tool calls gets the schema in the message, and a JSON in the reply's text is read.
   */
  toolsOnly?: boolean;
  /**
   * The hints that help a provider find the cache of an earlier request (`prompt_cache_key` for OpenAI and Azure OpenAI, `cache_control` for an Anthropic model): sent unless this is false. A model whose
   * `promptCaching` is `unsupported` gets none whatever this says, and a provider that refuses one is not sent it again (`AiModelMemory`). The settings call it `aiPromptCacheHints`.
   */
  promptCacheHints?: boolean;
  /**
   * The one retry policy of every model of every route: how a failure of the moment is asked again of the same model before the next one of the route is (see `ai/retry.ts`). Only what it
   * says overrides the defaults (`DEFAULT_AI_RETRY_POLICY`: 3 retries, 5 s, fixed). The settings call it `aiRetryPolicy`. Absent: the defaults.
   */
  retryPolicy?: AiRetryPolicyOverride;
  /** The start and idle timeouts of every attempt (the settings call it `aiTimeouts`). Only what it says overrides the defaults (`DEFAULT_AI_TIMEOUTS`). */
  timeouts?: Partial<AiTimeouts>;
  /** The loop over the whole route (the settings call it `aiLoop`). Absent: off. */
  loop?: AiLoopPolicy;
}

const PROVIDERS: AiProviderKind[] = ["azure_openai", "openai", "github_models", "m365_copilot"];

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function positive(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function streamMode(value: unknown): AiStreamMode | undefined {
  return value === "auto" || value === "off" ? value : undefined;
}

function pricing(value: unknown): AiPricingConfig | undefined {
  const source = record(value);
  const output: AiPricingConfig = {};
  for (const key of ["inputPerMTok", "cachedPerMTok", "cacheWritePerMTok", "outputPerMTok"] as const) {
    const amount = source[key];
    if (typeof amount === "number" && Number.isFinite(amount) && amount >= 0) output[key] = amount;
  }
  return Object.keys(output).length ? output : undefined;
}

function target(value: unknown): AiRouteTarget | undefined {
  const source = record(value);
  const integrationId = text(source.integrationId);
  const model = text(source.model);
  const thinking = normalizeThinking(source.thinking);
  return integrationId && model ? { integrationId, model, ...(thinking ? { thinking } : {}) } : undefined;
}

/**
 * The routing limits with the web app's normalization: whole numbers within the same bounds, `null` for no limit, the defaults for what is missing. A number outside the bounds is brought
 * back into them.
 */
export function normalizeRoutingExecution(raw: unknown): AiRoutingExecution {
  const source = record(raw);
  const bounded = (key: keyof AiRoutingExecution, min: number, max: number, whole: boolean): number | null => {
    const value = source[key];
    if (value === null) return null;
    const kept = typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : DEFAULT_ROUTING_EXECUTION[key];
    return kept === null ? null : whole ? Math.floor(kept) : kept;
  };
  return {
    maxCandidates: bounded("maxCandidates", 1, 8, true),
    maxTokenAttempts: bounded("maxTokenAttempts", 1_000, 2_000_000, true),
    maxEstimatedCost: bounded("maxEstimatedCost", 0.01, 1_000, false),
  };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Extract and sanitize the AI configuration from a web-app settings object (or a server config file). */
export function pickAiRuntimeConfig(settings: unknown): AiRuntimeConfig {
  const source = record(settings);
  const integrations: AiIntegrationConfig[] = [];
  for (const entry of Array.isArray(source.aiIntegrations) ? source.aiIntegrations : []) {
    const item = record(entry);
    const id = text(item.id);
    const provider = PROVIDERS.includes(item.provider as AiProviderKind) ? item.provider as AiProviderKind : undefined;
    if (!id || !provider) continue;
    const chatModels: AiChatModelConfig[] = [];
    for (const modelEntry of Array.isArray(item.chatModels) ? item.chatModels : []) {
      const model = record(modelEntry);
      const name = text(model.name);
      if (!name) continue;
      chatModels.push({
        id: text(model.id) ?? name,
        name,
        underlyingModel: text(model.underlyingModel),
        capabilities: Array.isArray(model.capabilities) ? model.capabilities.filter((capability): capability is string => typeof capability === "string") : [],
        supportsToolCalls: typeof model.supportsToolCalls === "boolean" ? model.supportsToolCalls : undefined,
        ...(typeof model.supportsStreaming === "boolean" ? { supportsStreaming: model.supportsStreaming } : {}),
        ...(typeof model.supportsReasoning === "boolean" ? { supportsReasoning: model.supportsReasoning } : {}),
        ...(typeof model.supportsVision === "boolean" ? { supportsVision: model.supportsVision } : {}),
        ...reasoningParameterOf(model.reasoningParameter),
        ...(model.noThinkingWithTools === true || model.noThinkingWithTools === "none" ? { noThinkingWithTools: model.noThinkingWithTools } : {}),
        ...(normalizeLearnedContextTiers(model.learnedContextTiers) ? { learnedContextTiers: normalizeLearnedContextTiers(model.learnedContextTiers) } : {}),
        ...(normalizePromptCaching(model.promptCaching) ? { promptCaching: normalizePromptCaching(model.promptCaching) } : {}),
        ...(text(model.apiVersion) ? { apiVersion: text(model.apiVersion) } : {}),
        ...(normalizeApiProtocol(model.apiProtocol) ? { apiProtocol: normalizeApiProtocol(model.apiProtocol) } : {}),
        ...(normalizeEndpointUrl(model.endpointUrl) ? { endpointUrl: normalizeEndpointUrl(model.endpointUrl) } : {}),
        maxInputTokens: positive(model.maxInputTokens),
        maxOutputTokens: positive(model.maxOutputTokens),
        pricing: pricing(model.pricing),
        ...(model.webAccess === "native" || model.webAccess === "none" ? { webAccess: model.webAccess } : {}),
      });
    }
    const mode = streamMode(item.streamMode);
    const thinking = normalizeThinking(item.thinking);
    integrations.push({
      id,
      name: text(item.name) ?? provider,
      provider,
      endpoint: text(item.endpoint),
      apiKey: typeof item.apiKey === "string" ? item.apiKey.trim() : "",
      apiVersion: text(item.apiVersion),
      ...(mode ? { streamMode: mode } : {}),
      ...(thinking ? { thinking } : {}),
      chatModels,
      modelWriting: text(item.modelWriting),
      modelReview: text(item.modelReview),
      pricing: pricing(item.pricing),
    });
  }
  const taskRouting: Record<string, AiTaskRoute> = {};
  for (const [task, routeValue] of Object.entries(record(source.taskRouting))) {
    const route = record(routeValue);
    const primary = target(route.primary);
    const fallbacks = (Array.isArray(route.fallbacks) ? route.fallbacks : []).map(target).filter((entry): entry is AiRouteTarget => Boolean(entry));
    if (primary || fallbacks.length) taskRouting[task] = { primary, fallbacks };
  }
  const routingExecution = isObject(source.routingExecution) ? normalizeRoutingExecution(source.routingExecution) : undefined;
  const disclosure = isObject(source.fallbackDisclosure) ? source.fallbackDisclosure : undefined;
  // The settings say `aiToolsOnly`; a configuration that was already picked (what a personal server stores and reads back) says `toolsOnly`.
  const toolsOnly = typeof source.aiToolsOnly === "boolean" ? source.aiToolsOnly : typeof source.toolsOnly === "boolean" ? source.toolsOnly : undefined;
  const promptCacheHints = typeof source.aiPromptCacheHints === "boolean" ? source.aiPromptCacheHints : typeof source.promptCacheHints === "boolean" ? source.promptCacheHints : undefined;
  // The settings say `aiRetryPolicy`; a configuration that was already picked (what a personal server stores and reads back) says `retryPolicy`.
  const retryPolicy = normalizeAiRetryPolicy(source.aiRetryPolicy) ?? normalizeAiRetryPolicy(source.retryPolicy);
  const timeouts = normalizeAiTimeouts(source.aiTimeouts) ?? normalizeAiTimeouts(source.timeouts);
  const loop = normalizeAiLoopPolicy(source.aiLoop) ?? normalizeAiLoopPolicy(source.loop);
  return {
    aiIntegrations: integrations,
    taskRouting,
    defaultWritingIntegrationId: text(source.defaultWritingIntegrationId),
    defaultReviewIntegrationId: text(source.defaultReviewIntegrationId),
    costCurrency: text(source.costCurrency),
    ...(disclosure ? { fallbackDisclosure: { sameBoundaryOnly: disclosure.sameBoundaryOnly === true, requireAcknowledgement: disclosure.requireAcknowledgement === true } } : {}),
    ...(routingExecution ? { routingExecution } : {}),
    ...(toolsOnly !== undefined ? { toolsOnly } : {}),
    ...(promptCacheHints !== undefined ? { promptCacheHints } : {}),
    ...(retryPolicy ? { retryPolicy } : {}),
    ...(timeouts ? { timeouts } : {}),
    ...(loop ? { loop } : {}),
  };
}

export interface RedactedAiIntegration {
  id: string;
  name: string;
  provider: AiProviderKind;
  endpoint?: string;
  hasApiKey: boolean;
  /** Whether replies stream, when the integration says (absent: `auto`). */
  streamMode?: AiStreamMode;
  /** The thinking level of the integration, when it sets one. */
  thinking?: AiThinking;
  /** The API version of the integration (Azure OpenAI), when it names one: the default of its models that do not name their own. */
  apiVersion?: string;
  models: RedactedAiModel[];
}

/** A model as the safe view shows it: its name and routes, and what its configuration declares of it (only what it declares). */
export interface RedactedAiModel {
  name: string;
  capabilities: string[];
  supportsToolCalls?: boolean;
  supportsStreaming?: boolean;
  supportsReasoning?: boolean;
  supportsVision?: boolean;
  /** How the thinking level reaches the model, when the model says (absent: `reasoning_effort`). */
  reasoningParameter?: AiReasoningParameter;
  /** Whether the model refuses thinking when the request carries tools, and how it is asked then (see `AiChatModelConfig.noThinkingWithTools`); absent: it does not, as far as is known. */
  noThinkingWithTools?: AiNoThinkingWithTools;
  /** The tiers of the context ladder learned for the model, by the kind of call (see `AiChatModelConfig.learnedContextTiers`); absent: none. */
  learnedContextTiers?: AiLearnedContextTiers;
  /** Whether the model is declared (or was learned) to cache the start of its prompts, when it says (see `AiChatModelConfig.promptCaching`); absent: unknown. */
  promptCaching?: Exclude<AiPromptCaching, "unknown">;
  /** The API version of the model, when it names its own (Azure OpenAI): absent, it takes the integration's. */
  apiVersion?: string;
  /** The Responses API, when the model is asked through it (absent: Chat Completions). */
  apiProtocol?: "responses";
  /** Where the model's requests go, when it has an address of its own: its host and its path, never its query (which may hold a key) or credentials. */
  endpointUrl?: string;
  maxInputTokens?: number;
  maxOutputTokens?: number;
}

/** A route target as the safe view shows it: which model of which integration, and its thinking level when it sets one. */
export interface RedactedAiRouteTarget {
  integrationId: string;
  model: string;
  thinking?: AiThinking;
}

export interface RedactedAiTaskRoute {
  primary?: RedactedAiRouteTarget;
  fallbacks: RedactedAiRouteTarget[];
}

/** What `redactAiRuntimeConfig` says: nothing in it is a secret. */
export interface RedactedAiRuntimeConfig {
  integrations: RedactedAiIntegration[];
  routedTasks: string[];
  /** The route of every routed task (`{}` when none is), primary first, then the fallbacks in order. */
  taskRouting: Record<string, RedactedAiTaskRoute>;
  /** Whether "Tools only" is in force: true unless the configuration turned it off. */
  toolsOnly: boolean;
  /** Whether the cache hints are sent: true unless the configuration turned them off (`AiRuntimeConfig.promptCacheHints`). */
  promptCacheHints: boolean;
  fallbackDisclosure?: AiFallbackDisclosure;
  routingExecution?: Partial<AiRoutingExecution>;
  /** The global retry policy, when the configuration says one (absent: the defaults, `DEFAULT_AI_RETRY_POLICY`). */
  retryPolicy?: AiRetryPolicyOverride;
  /** The global timeouts, when the configuration says them (absent: the defaults, `DEFAULT_AI_TIMEOUTS`). */
  timeouts?: Partial<AiTimeouts>;
  /** The loop over the whole route, when the configuration says it (absent: off). */
  loop?: AiLoopPolicy;
}

/** The field for a model that says how its thinking level is sent, and nothing for one that does not (or whose word is not one of the three). */
function reasoningParameterOf(value: unknown): { reasoningParameter?: AiReasoningParameter } {
  const parameter = normalizeReasoningParameter(value);
  return parameter ? { reasoningParameter: parameter } : {};
}

function redactedModel(model: AiChatModelConfig): RedactedAiModel {
  const flag = (value: unknown): boolean | undefined => (typeof value === "boolean" ? value : undefined);
  const supportsToolCalls = flag(model.supportsToolCalls);
  const supportsStreaming = flag(model.supportsStreaming);
  const supportsReasoning = flag(model.supportsReasoning);
  const supportsVision = flag(model.supportsVision);
  const maxInputTokens = positive(model.maxInputTokens);
  const maxOutputTokens = positive(model.maxOutputTokens);
  return {
    name: model.name,
    capabilities: model.capabilities,
    ...(supportsToolCalls !== undefined ? { supportsToolCalls } : {}),
    ...(supportsStreaming !== undefined ? { supportsStreaming } : {}),
    ...(supportsReasoning !== undefined ? { supportsReasoning } : {}),
    ...(supportsVision !== undefined ? { supportsVision } : {}),
    ...reasoningParameterOf(model.reasoningParameter),
    ...(model.noThinkingWithTools === true || model.noThinkingWithTools === "none" ? { noThinkingWithTools: model.noThinkingWithTools } : {}),
    ...(normalizeLearnedContextTiers(model.learnedContextTiers) ? { learnedContextTiers: normalizeLearnedContextTiers(model.learnedContextTiers) } : {}),
    ...(normalizePromptCaching(model.promptCaching) ? { promptCaching: normalizePromptCaching(model.promptCaching) } : {}),
    ...(text(model.apiVersion) ? { apiVersion: text(model.apiVersion) } : {}),
    ...(normalizeApiProtocol(model.apiProtocol) ? { apiProtocol: "responses" as const } : {}),
    ...(describeUrl(model.endpointUrl) ? { endpointUrl: describeUrl(model.endpointUrl) } : {}),
    ...(maxInputTokens !== undefined ? { maxInputTokens } : {}),
    ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
  };
}

function redactedTarget(entry: AiRouteTarget): RedactedAiRouteTarget {
  const thinking = normalizeThinking(entry.thinking);
  return { integrationId: entry.integrationId, model: entry.model, ...(thinking ? { thinking } : {}) };
}

/** Safe view of a configuration: never exposes API keys. */
export function redactAiRuntimeConfig(config: AiRuntimeConfig): RedactedAiRuntimeConfig {
  const taskRouting: Record<string, RedactedAiTaskRoute> = {};
  for (const [task, route] of Object.entries(config.taskRouting ?? {})) {
    if (!route || (!route.primary && !route.fallbacks?.length)) continue;
    taskRouting[task] = { ...(route.primary ? { primary: redactedTarget(route.primary) } : {}), fallbacks: (route.fallbacks ?? []).map(redactedTarget) };
  }
  return {
    integrations: config.aiIntegrations.map((integration) => {
      const thinking = normalizeThinking(integration.thinking);
      return {
        id: integration.id,
        name: integration.name,
        provider: integration.provider,
        endpoint: integration.endpoint,
        hasApiKey: Boolean(integration.apiKey),
        ...(integration.streamMode ? { streamMode: integration.streamMode } : {}),
        ...(thinking ? { thinking } : {}),
        ...(text(integration.apiVersion) ? { apiVersion: text(integration.apiVersion) } : {}),
        models: (integration.chatModels ?? []).map(redactedModel),
      };
    }),
    routedTasks: Object.keys(config.taskRouting ?? {}).sort(),
    taskRouting,
    toolsOnly: config.toolsOnly !== false,
    promptCacheHints: config.promptCacheHints !== false,
    ...(config.fallbackDisclosure ? { fallbackDisclosure: config.fallbackDisclosure } : {}),
    ...(config.routingExecution ? { routingExecution: config.routingExecution } : {}),
    ...(normalizeAiRetryPolicy(config.retryPolicy) ? { retryPolicy: normalizeAiRetryPolicy(config.retryPolicy) } : {}),
    ...(normalizeAiTimeouts(config.timeouts) ? { timeouts: normalizeAiTimeouts(config.timeouts) } : {}),
    ...(normalizeAiLoopPolicy(config.loop) ? { loop: normalizeAiLoopPolicy(config.loop) } : {}),
  };
}
