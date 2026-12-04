import { DEFAULT_MAX_INPUT_TOKENS, likelyMessageTokens, likelyTextTokens, modelWindow, resolveModelTokenBudgets } from "./budget.js";
import type { AiNoThinkingWithTools, AiRuntimeConfig } from "./config.js";
import { redactSecrets } from "./redact.js";
import { buildChatRequest, candidateDestination, effectiveAiBase, endpointOrigin, type ChatRequest } from "./request.js";
import { chooseTier, smallerTier, TIER_WINDOW_SHARE, type AiPromptVariant, type AiTierChoice, type PromptTier } from "./tiers.js";
import { describeAiRoute, type AiCandidate, type AiRouteEntry } from "./router.js";
import { AiOutputTruncatedError, AiPromptTooLargeError, AiProviderError, AiToolsRequiredError, AiUnavailableError, type AiLeftOutReason, type AiRequest, type AiRouteStep, type AiRoutingBudgetDetail } from "./types.js";

/** What a fallback's privacy boundary is: the integration (one provider account). Same as the web app's `candidateBoundary`. */
export function candidateBoundary(candidate: Pick<AiCandidate, "integration">): string {
  return `integration:${candidate.integration.id}`;
}

/** With `sameBoundaryOnly`, only the candidates in the primary's boundary remain. */
export function applySameBoundaryPolicy<C extends Pick<AiCandidate, "integration">>(config: Pick<AiRuntimeConfig, "fallbackDisclosure">, candidates: C[]): C[] {
  if (!config.fallbackDisclosure?.sameBoundaryOnly || candidates.length < 2) return candidates;
  const primary = candidateBoundary(candidates[0]);
  return candidates.filter((candidate) => candidateBoundary(candidate) === primary);
}

/** The limits of one routed call; a limit that is `undefined` does not apply. There is no limit of time. */
export interface RoutingLimits {
  maxTokenAttempts?: number;
  maxEstimatedCost?: number;
}

export interface AttemptEstimate {
  tokens: number;
  cost: number;
}

/** A candidate with the request it would be sent and what that attempt would use at most. */
export interface PlannedAttempt {
  candidate: AiCandidate;
  /** Position in the route as the author wrote it: 0 is the primary (a target that cannot be called keeps its place). */
  index: number;
  /** `null` when the integration cannot be called (the attempt fails with `buildError`). */
  built: ChatRequest | null;
  buildError?: AiProviderError;
  /** Tokens of the prompt, tool schema included, as estimated before sending. */
  inputTokens: number;
  estimate: AttemptEstimate;
  /** The request as this attempt sends it: the call's own, or, for a call with tiers (`AiRequest.tiers`), with the prompt of the tier chosen for this model. Repairs are built from it. */
  request: AiRequest;
  /** The tier of the context ladder this attempt is asked at and why, for a call with tiers. */
  tier?: AiTierChoice & { reduced: boolean; reasoning?: "low" };
}

/** A candidate that will not be asked, and why: with "Tools only" on, a structured request skips a model marked as without tool calls. */
export interface SkippedAttempt {
  candidate: AiCandidate;
  /** Position in the route as the author wrote it: 0 is the primary. */
  index: number;
  reason: "no-tool-calls";
}

export interface AttemptPlan {
  attempts: PlannedAttempt[];
  /** The first candidate of the route: the boundary content is meant to stay in (also when "Tools only" skips it). */
  primary: AiCandidate;
  limits: RoutingLimits;
  /** Candidates left out because `sameBoundaryOnly` keeps content inside the primary's account. */
  excludedByBoundary: number;
  /** Candidates left out because "Tools only" is on and they are marked as without tool calls; empty for a request without a function. */
  skipped: SkippedAttempt[];
  /**
   * Everything of the route that the plan leaves out, each with its place in the route and why (see `AiRouteStep`): the targets that cannot be called, the fallbacks the privacy policy
   * keeps back, the models "Tools only" skips, the ones whose context window cannot hold the prompt and the ones the routing limits cut. In the order of the route.
   */
  leftOut: AiRouteStep[];
  /** The fallbacks the routing limits leave out: which limit, what they would have needed together up to the first one left out, and the limit. Absent when none is left out. */
  fallbackBudget?: AiRoutingBudgetDetail;
}

/** The step that says a candidate was left out: who it is, and why (`extra` has the numbers). Names are cleaned of the credentials of the configuration. */
export function leftOutStep(candidate: AiCandidate, position: number, reason: AiLeftOutReason, secrets: readonly string[], githubModelsBaseUrl?: string, extra: Partial<AiRouteStep> = {}): AiRouteStep {
  const { endpoint, path, protocol } = candidateDestination(candidate, githubModelsBaseUrl);
  return {
    position,
    integrationId: redactSecrets(candidate.integration.id, secrets),
    integrationName: redactSecrets(candidate.integration.name, secrets),
    provider: candidate.integration.provider,
    model: redactSecrets(candidate.model, secrets),
    outcome: "left-out",
    ...(endpoint ? { endpoint } : {}),
    ...(path ? { path: redactSecrets(path, secrets) } : {}),
    ...(protocol ? { protocol } : {}),
    leftOut: reason,
    ...extra,
  };
}

/** The route of a failed plan, in the order the author wrote it: what a host puts on the error it ends with. */
export function sortedRoute(steps: readonly AiRouteStep[]): AiRouteStep[] {
  return [...steps].sort((left, right) => left.position - right.position);
}

function withRoute<E extends Error>(error: E, steps: readonly AiRouteStep[]): E {
  if (steps.length) (error as E & { route?: AiRouteStep[] }).route = sortedRoute(steps);
  return error;
}

export function routingLimits(config: AiRuntimeConfig): RoutingLimits {
  const execution = config.routingExecution;
  return { maxTokenAttempts: execution?.maxTokenAttempts ?? undefined, maxEstimatedCost: execution?.maxEstimatedCost ?? undefined };
}

function estimateAttempt(candidate: AiCandidate, inputTokens: number, outputLimit: number | undefined): AttemptEstimate {
  const output = resolveModelTokenBudgets(candidate.maxInputTokens, outputLimit).outputTokens;
  return {
    tokens: inputTokens + output,
    cost: candidate.pricing ? inputTokens / 1_000_000 * (candidate.pricing.inputPerMTok ?? 0) + output / 1_000_000 * (candidate.pricing.outputPerMTok ?? 0) : 0,
  };
}

/** The step that says a target of the route cannot be called at all: who it is as far as the configuration knows it, and why. */
function unusableStep(entry: AiRouteEntry, config: AiRuntimeConfig, secrets: readonly string[], githubModelsBaseUrl?: string): AiRouteStep {
  const target = entry.target;
  const integration = config.aiIntegrations.find((candidate) => candidate.id === target?.integrationId);
  const endpoint = integration ? endpointOrigin(effectiveAiBase(integration, githubModelsBaseUrl)) : undefined;
  return {
    position: entry.position,
    integrationId: redactSecrets(target?.integrationId ?? "", secrets),
    integrationName: redactSecrets(integration?.name ?? target?.integrationId ?? "", secrets),
    provider: integration?.provider ?? "",
    model: redactSecrets(target?.model ?? "", secrets),
    outcome: "left-out",
    ...(endpoint ? { endpoint } : {}),
    leftOut: "unusable",
    ...(entry.unusable ? { why: entry.unusable } : {}),
  };
}

/** What the author reads when a route is written and none of its targets can be called. */
function unusableMessage(capability: string, steps: readonly AiRouteStep[]): string {
  const why: Record<NonNullable<AiRouteStep["why"]>, string> = {
    "integration-missing": "its integration is no longer there",
    "provider-unsupported": "its provider cannot run chat tasks here",
    "model-missing": "the model is not in the integration",
    "task-not-allowed": "the model is not allowed for this task",
  };
  const list = steps.map((step) => `"${step.model}" in "${step.integrationName}" (${step.why ? why[step.why] : "it cannot be called"})`).join("; ");
  return `No model of the route of the "${capability}" task can be called: ${list}. Fix the route in the AI router or the models in AI Integrations. Nothing was sent.`;
}

/**
 * The candidates a call will try, in order, with the request each would get: the route's order, minus the targets that cannot be called, minus the fallbacks the
 * privacy policy excludes, minus (for a structured request, with "Tools only" on, which is the default) the models marked as without
 * tool calls, minus the candidates whose context window cannot hold the prompt (a prompt is never cut),
 * kept while the estimated attempts stay within the limits: the cost limit holds for all of them, the token-attempt limit for the fallbacks after the first (the first is
 * bounded by its window). A prompt no window holds, a first attempt estimated above the cost limit, or a route where no model can call a function, is refused before anything is sent.
 * The privacy policy is applied to the whole route first, so a primary that is skipped is still the account content is meant to stay in.
 * Whatever is left out has its place in the route and its reason in `leftOut`, and in the `route` of the error when nothing is left to ask: a candidate is never dropped without a word.
 */
export function planAttempts(config: AiRuntimeConfig, request: AiRequest, githubModelsBaseUrl?: string): AttemptPlan {
  const entries = describeAiRoute(config, request.capability);
  const resolved = entries.flatMap((entry) => (entry.candidate ? [entry.candidate] : []));
  const secrets = config.aiIntegrations.map((integration) => integration.apiKey);
  const leftOut: AiRouteStep[] = entries.filter((entry) => entry.unusable).map((entry) => unusableStep(entry, config, secrets, githubModelsBaseUrl));
  if (!resolved.length) {
    const unavailable = new AiUnavailableError(request.capability, leftOut.length ? redactSecrets(unusableMessage(request.capability, leftOut), secrets) : undefined);
    throw withRoute(unavailable, leftOut);
  }
  const positions = new Map<AiCandidate, number>(entries.flatMap((entry) => (entry.candidate ? [[entry.candidate, entry.position] as [AiCandidate, number]] : [])));
  const place = (candidate: AiCandidate): number => positions.get(candidate) ?? 0;
  const limits = routingLimits(config);
  const inBoundary = applySameBoundaryPolicy(config, resolved);
  for (const candidate of resolved) if (!inBoundary.includes(candidate)) leftOut.push(leftOutStep(candidate, place(candidate), "boundary", secrets, githubModelsBaseUrl));
  const toolsOnly = config.toolsOnly !== false && Boolean(request.json);
  const skipped: SkippedAttempt[] = [];
  const allowed = inBoundary.filter((candidate) => {
    if (!toolsOnly || candidate.supportsToolCalls !== false) return true;
    skipped.push({ candidate, index: place(candidate), reason: "no-tool-calls" });
    leftOut.push(leftOutStep(candidate, place(candidate), "no-tool-calls", secrets, githubModelsBaseUrl));
    return false;
  });
  if (!allowed.length) {
    throw withRoute(new AiToolsRequiredError(
      redactSecrets(toolsRequiredMessage(skipped), secrets),
      skipped.map((entry) => redactSecrets(entry.candidate.model, secrets)),
      skipped.map((entry) => ({ integration: entry.candidate.integration.id, model: redactSecrets(entry.candidate.model, secrets) })),
    ), leftOut);
  }
  // A model that cut its reply at every tier of the context ladder (`AiRequest.cutOn`) is not asked the same again: the next model of the route is, and when there is none the call ends as the truncation it is.
  const spent = request.cutOn?.filter((cut) => cut.exhausted) ?? [];
  const asked = spent.length ? allowed.filter((entry) => !spent.some((cut) => cut.integrationId === entry.integration.id && cut.model === entry.model)) : allowed;
  for (const entry of allowed) if (!asked.includes(entry)) leftOut.push(leftOutStep(entry, place(entry), "context-ladder", secrets, githubModelsBaseUrl));
  if (!asked.length) {
    const last = spent[spent.length - 1];
    throw withRoute(new AiOutputTruncatedError(redactSecrets(`"${last.model}" cut its reply at every size of the prompt, and no other model of the route can be asked.`, secrets), last.model, undefined, "length"), leftOut);
  }
  const planned: PlannedAttempt[] = asked.map((entry) => {
    const index = place(entry);
    // What the host has learned of the model (see `AiModelMemory`) is applied as if the author had set it: a model known to refuse thinking with tools is not sent a level with them.
    const remembered = request.memory?.noThinkingWithTools(entry.integration.id, entry.model);
    const how: AiNoThinkingWithTools | undefined = remembered === "none" || entry.noThinkingWithTools === "none" ? "none" : entry.noThinkingWithTools ?? remembered;
    // The same for the prompt caching: a model that answered with tokens served from its cache is known to cache (unless the author said otherwise), and a provider that refused the hints is not sent them again.
    const learnedCaching = entry.promptCaching === undefined ? request.memory?.promptCaching?.(entry.integration.id, entry.model) : undefined;
    const hintsRefused = request.memory?.promptCacheHintsRefused?.(entry.integration.id, entry.model) === true;
    const candidate = how !== entry.noThinkingWithTools || learnedCaching || hintsRefused
      ? { ...entry, ...(how !== entry.noThinkingWithTools ? { noThinkingWithTools: how } : {}), ...(learnedCaching ? { promptCaching: learnedCaching } : {}), ...(hintsRefused ? { promptCacheHintsRefused: true } : {}) }
      : entry;
    try {
      const prepared = request.tiers ? tieredAttempt(candidate, request, { githubModelsBaseUrl, promptCacheHints: config.promptCacheHints }) : { candidate, request, built: buildChatRequest(candidate, request, { githubModelsBaseUrl, promptCacheHints: config.promptCacheHints }), tier: undefined };
      const built = prepared.built;
      const tools = built.useTools ? likelyTextTokens(JSON.stringify(built.body.tools)) + 8 : 0;
      const inputTokens = likelyMessageTokens(built.messages) + tools;
      return { candidate: prepared.candidate, index, built, inputTokens, estimate: estimateAttempt(prepared.candidate, inputTokens, built.outputLimit), request: prepared.request, ...(prepared.tier ? { tier: prepared.tier } : {}) };
    } catch (error) {
      return { candidate, index, built: null, buildError: error instanceof AiProviderError ? error : new AiProviderError(error instanceof Error ? error.message : String(error)), inputTokens: 0, estimate: { tokens: 0, cost: 0 }, request };
    }
  });

  // Every model is judged by its own window: the one set for it in AI Integrations, else the default (`modelWindow`). A prompt it cannot hold is refused, never cut.
  let largestBudget = 0;
  let estimated = 0;
  const assumed: string[] = [];
  const fitting = planned.filter((attempt) => {
    if (!attempt.built) return true;
    const window = modelWindow(attempt.candidate);
    const available = resolveModelTokenBudgets(window.tokens, attempt.built.outputLimit).inputTokens;
    if (attempt.inputTokens <= available) return true;
    largestBudget = Math.max(largestBudget, available);
    estimated = Math.max(estimated, attempt.inputTokens);
    if (window.source === "default") assumed.push(`"${attempt.candidate.model}" in "${attempt.candidate.integration.name}"`);
    leftOut.push(leftOutStep(attempt.candidate, attempt.index, "context-window", secrets, githubModelsBaseUrl, { promptTokens: attempt.inputTokens, windowTokens: available, ...(window.source === "default" ? { windowDefault: true } : {}) }));
    return false;
  });
  if (!fitting.length) {
    const unset = assumed.length ? ` The window of ${assumed.join(", ")} is not set, so the default of ${DEFAULT_MAX_INPUT_TOKENS} tokens was assumed.` : "";
    throw withRoute(new AiPromptTooLargeError(
      redactSecrets(`The prompt (about ${estimated} tokens) is larger than the context window of every model routed to this task (largest input budget: ${largestBudget} tokens, after the output reserve and a 5% safety margin). Nothing was sent.${unset} Set the models' context window ("Context window tokens" in AI Integrations) if they hold more, or route this task to a model with a larger context window.`, secrets),
      estimated,
      largestBudget,
    ), leftOut);
  }

  // The first attempt is bounded by its model's window alone (above). The routing limits are a safety for what the fallbacks after it may add together, `maxTokenAttempts` for their
  // tokens and `maxEstimatedCost` for their cost, so that a chain of fallbacks cannot multiply a request; the first fallback they leave out, and the totals, are said.
  const attempts: PlannedAttempt[] = [];
  let fallbackTokens = 0;
  let fallbackCost = 0;
  let fallbackBudget: AiRoutingBudgetDetail | undefined;
  for (const [at, attempt] of fitting.entries()) {
    if (attempts.length) {
      const tokens = fallbackTokens + attempt.estimate.tokens;
      const cost = fallbackCost + attempt.estimate.cost;
      const overCost = limits.maxEstimatedCost !== undefined && cost > limits.maxEstimatedCost;
      const overTokens = limits.maxTokenAttempts !== undefined && tokens > limits.maxTokenAttempts;
      if (overCost || overTokens) {
        fallbackBudget = overCost ? { limit: "cost", estimated: cost, allowed: limits.maxEstimatedCost! } : { limit: "tokens", estimated: tokens, allowed: limits.maxTokenAttempts! };
        for (const rest of fitting.slice(at)) leftOut.push(leftOutStep(rest.candidate, rest.index, "budget", secrets, githubModelsBaseUrl));
        break;
      }
      fallbackTokens = tokens;
      fallbackCost = cost;
    }
    attempts.push(attempt);
  }
  return { attempts, primary: resolved[0], limits, excludedByBoundary: resolved.length - inBoundary.length, skipped, leftOut: sortedRoute(leftOut), ...(fallbackBudget ? { fallbackBudget } : {}) };
}

/**
 * The attempt of a call with tiers (`AiRequest.tiers`) for one candidate: the tier its prompt is written at, chosen from the window of THIS model (the largest tier within `TIER_WINDOW_SHARE` of its input
 * budget, never above what the call or what the host learned of this model says), the output limit and the thinking level of a call that asks for less (`concise`, `reasoning`).
 */
function tieredAttempt(candidate: AiCandidate, request: AiRequest, options: { githubModelsBaseUrl?: string; promptCacheHints?: boolean }): { candidate: AiCandidate; request: AiRequest; built: ChatRequest; tier: AiTierChoice & { reduced: boolean; reasoning?: "low" } } {
  const tiers = request.tiers!;
  const learned = request.memory?.contextTier?.(candidate.integration.id, candidate.model, tiers.kind) ?? candidate.learnedContextTiers?.[tiers.kind];
  const asked: PromptTier = request.startTier ?? "extended";
  const floor = learned ? smallerTier(asked, learned.tier) : asked;
  const floorWhy = learned && floor === learned.tier && floor !== asked ? "learned" : floor !== "extended" ? "escalated" : "default";
  const reduced = request.concise === true || learned?.reduced === true;
  const concise = reduced && tiers.conciseOutputTokens !== undefined;
  const lower = request.reasoning === "low" || (learned?.reduced === true && tiers.advisory === true);
  const level = lowered(candidate, lower);
  const variants = new Map<PromptTier, { request: AiRequest; built: ChatRequest; tokens: number }>();
  const at = (tier: PromptTier) => {
    const known = variants.get(tier);
    if (known) return known;
    const variant: AiPromptVariant = tiers.build(tier, { concise });
    const own: AiRequest = {
      ...request,
      system: variant.system ?? request.system,
      user: variant.user,
      ...(variant.cacheBreak !== undefined ? { cacheBreak: variant.cacheBreak } : {}),
      ...(concise ? { maxOutputTokens: Math.min(tiers.conciseOutputTokens!, request.maxOutputTokens ?? tiers.conciseOutputTokens!) } : {}),
    };
    const built = buildChatRequest(level, own, options);
    const toolTokens = built.useTools ? likelyTextTokens(JSON.stringify(built.body.tools)) + 8 : 0;
    const made = { request: own, built, tokens: likelyMessageTokens(built.messages) + toolTokens };
    variants.set(tier, made);
    return made;
  };
  const first = at(floor);
  const allowed = Math.floor(resolveModelTokenBudgets(modelWindow(candidate).tokens, first.built.outputLimit).inputTokens * TIER_WINDOW_SHARE);
  const choice = chooseTier({ floor, floorWhy, tokens: (tier) => at(tier).tokens, allowed });
  const chosen = at(choice.tier);
  return { candidate: level, request: chosen.request, built: chosen.built, tier: { ...choice, reduced, ...(lower ? { reasoning: "low" as const } : {}) } };
}

/** The candidate with its thinking level lowered to `low` for a call that asks for it, when the model takes a level and the level it would be sent is above `low` (or none was chosen but the model says it reasons). */
function lowered(candidate: AiCandidate, lower: boolean): AiCandidate {
  if (!lower || candidate.supportsReasoning === false || candidate.reasoningParameter === "none") return candidate;
  const current = candidate.thinking ?? candidate.integration.thinking;
  const chosen = current && current !== "automatic" ? current : undefined;
  if (chosen === "low") return candidate;
  if (!chosen && candidate.supportsReasoning !== true) return candidate;
  return { ...candidate, thinking: "low" };
}

/** What the routing limits left out, in the words of the error a failed call ends with: the models not tried, the total they would have needed, the limit, and where it is. */
export function fallbackBudgetNote(models: readonly string[], budget: AiRoutingBudgetDetail, currency = "USD"): string {
  const money = (value: number) => `${value.toFixed(value < 1 ? 3 : 2)} ${currency}`;
  const need = budget.limit === "cost"
    ? `would be estimated at ${money(budget.estimated)} together, and the limit is ${money(budget.allowed)} (maxEstimatedCost: "Estimated cost of all fallbacks"`
    : `would use about ${Math.round(budget.estimated)} tokens together, and the limit is ${Math.round(budget.allowed)} (maxTokenAttempts: "Estimated tokens of all fallbacks"`;
  return `Not tried: ${models.join(", ")}: the fallbacks after the first attempt ${need} in Settings > AI Router > Timeouts, retries and fallback).`;
}

function toolsRequiredMessage(skipped: readonly SkippedAttempt[]): string {
  const models = skipped.map(({ candidate }) => `"${candidate.model}" in "${candidate.integration.name}"`).join(", ");
  return `"Tools only" is on, and every model this task can use is marked as without tool calls (${models}), so a structured answer has nowhere to go. Turn on "Forced tool calls" for the model in AI Integrations, or turn off "Tools only" in the AI Router. Nothing was sent.`;
}
