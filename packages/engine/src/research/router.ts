import type { ResearchDepth } from "../editorial/research.js";
import { isAbortError, linkedSignal, sleep } from "../util/abort.js";
import { researchProvider, researchProvidersForIntent, type ResearchProviderAdapter } from "./providers/index.js";
import { RESEARCH_DEPTH_LIMITS, RESEARCH_PROVIDER_IDS, type ResearchKeys, type ResearchNetwork, type ResearchProviderId, type ResearchProviderUsage, type ResearchRoutableIntent, type ResearchRoutes, type ResearchSearchResult } from "./types.js";

/** How long a provider may take to answer before the next one is asked (a profile may say less or more). */
export const RESEARCH_PROVIDER_TIMEOUT_MS = 15_000;

/**
 * What a research remembers of its providers from one query to the next: when each was last asked (GDELT asks one request every five seconds) and which
 * answered 429 (never asked again in the same research: no storm of retries that would lock the author out). One pacer per research; the clock and the
 * wait are the host's (a test gives its own).
 */
export interface ResearchPacer {
  /** Waits until `provider` may be asked, then marks it asked now. */
  ready(provider: ResearchProviderAdapter, signal?: AbortSignal): Promise<void>;
  limited(provider: ResearchProviderId): string | undefined;
  markLimited(provider: ResearchProviderId, reason: string): void;
}

export function createResearchPacer(clock: { now?: () => number; sleep?: (ms: number, signal?: AbortSignal) => Promise<void> } = {}): ResearchPacer {
  const now = clock.now ?? (() => Date.now());
  const wait = clock.sleep ?? sleep;
  const last = new Map<ResearchProviderId, number>();
  const limited = new Map<ResearchProviderId, string>();
  return {
    async ready(provider, signal) {
      const interval = provider.minIntervalMs ?? 0;
      const previous = last.get(provider.id);
      if (interval > 0 && previous !== undefined) {
        const left = previous + interval - now();
        if (left > 0) await wait(left, signal);
      }
      last.set(provider.id, now());
    },
    limited: (provider) => limited.get(provider),
    markLimited: (provider, reason) => {
      limited.set(provider, reason);
    },
  };
}

/** The providers an intent asks, in order: the author's primary and fallbacks (Settings › Deep Search), then the engine's others of that intent. */
export function researchProviderOrder(intent: ResearchRoutableIntent, routes: ResearchRoutes | undefined): ResearchProviderAdapter[] {
  const route = routes?.[intent];
  const ids: ResearchProviderId[] = [];
  for (const id of [...(route?.primary ? [route.primary] : []), ...(route?.fallbacks ?? []), ...researchProvidersForIntent(intent).map((provider) => provider.id)]) {
    const provider = researchProvider(id);
    if (provider && provider.intent === intent && !ids.includes(provider.id)) ids.push(provider.id);
  }
  return ids.map((id) => researchProvider(id)!);
}

export interface ResearchSearchInput {
  query: string;
  depth: ResearchDepth;
  language: string;
  intents: readonly ResearchRoutableIntent[];
  network: ResearchNetwork;
  /** The providers the profile allows (absent: every one). A provider not in it is never asked. */
  allowed?: readonly ResearchProviderId[];
  routes?: ResearchRoutes;
  keys?: ResearchKeys;
  /** Results asked of each provider (absent: the depth's). */
  resultsPerQuery?: number;
  /** Providers of an intent that must answer with results (absent: the depth's). */
  fanout?: number;
  providerTimeoutMs?: number;
  pacer?: ResearchPacer;
  signal?: AbortSignal;
  onProgress?: (text: string) => void;
}

export interface ResearchSearchOutput {
  results: ResearchSearchResult[];
  usage: ResearchProviderUsage[];
}

const usageOf = (provider: ResearchProviderAdapter, intent: ResearchRoutableIntent, status: ResearchProviderUsage["status"], extra: Partial<ResearchProviderUsage> = {}): ResearchProviderUsage => ({ provider: provider.id, intent, status, ok: status === "ok", resultCount: 0, ...extra });

const SCORE: Partial<Record<ResearchProviderId, number>> = { wikipedia: 3, wikidata: 2, brave: 3, tavily: 3, gdelt: 3, duckduckgo_instant: 1 };

function score(result: ResearchSearchResult): number {
  let value = SCORE[result.provider] ?? 0;
  if (result.intent === "encyclopedia") value += 5;
  if (result.intent === "news") value += 4;
  if (result.body) value += 2;
  if (result.publishedAt) value += 1;
  return value;
}

/** Results without the same address twice (its fragment aside), the best first: an encyclopedia's own text before a snippet. */
export function rankResearchResults(results: readonly ResearchSearchResult[]): ResearchSearchResult[] {
  const seen = new Set<string>();
  const unique: ResearchSearchResult[] = [];
  for (const result of results) {
    const key = result.url.replace(/#.*$/, "").replace(/\/$/, "");
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(result);
  }
  return unique.map((result, index) => ({ result, index })).sort((left, right) => score(right.result) - score(left.result) || left.index - right.index).map((entry) => entry.result);
}

/**
 * One query through the providers of its intents (B43, B47, B50). For each intent the providers are asked in the author's order until as many
 * as the depth wants have answered with results — a provider that fails or finds nothing gives its place to the next one, it does not use a
 * slot. A provider is never asked when the profile does not allow it (`not-allowed`), when this host cannot reach it (`unavailable`, with the
 * reason: a browser and Brave), when it needs a key that is missing (`not-configured`), or when it answered 429 earlier in the same research
 * (`rate-limited`). Every provider has its own time limit (`timeout`); GDELT is paced. A cancellation of the caller is thrown.
 */
export async function searchResearchProviders(input: ResearchSearchInput): Promise<ResearchSearchOutput> {
  const limits = RESEARCH_DEPTH_LIMITS[input.depth] ?? RESEARCH_DEPTH_LIMITS.medium;
  const allowed = new Set<ResearchProviderId>(input.allowed ?? RESEARCH_PROVIDER_IDS);
  const fanout = Math.max(1, input.fanout ?? limits.providerFanout);
  const perQuery = Math.max(1, input.resultsPerQuery ?? limits.maxResultsPerQuery);
  const timeoutMs = input.providerTimeoutMs ?? RESEARCH_PROVIDER_TIMEOUT_MS;
  const pacer = input.pacer ?? createResearchPacer();
  const usage: ResearchProviderUsage[] = [];
  const results: ResearchSearchResult[] = [];
  for (const intent of input.intents) {
    let answered = 0;
    for (const provider of researchProviderOrder(intent, input.routes)) {
      if (answered >= fanout) break;
      if (!allowed.has(provider.id)) continue;
      const unreachable = input.network.unavailable?.[provider.id] ?? (input.network.environment === "browser" && !provider.browser.ok ? provider.browser.reason : undefined);
      if (unreachable) {
        usage.push(usageOf(provider, intent, "unavailable", { error: unreachable }));
        continue;
      }
      const apiKey = provider.id === "brave" ? input.keys?.brave : provider.id === "tavily" ? input.keys?.tavily : undefined;
      if (provider.requiresKey && !apiKey?.trim()) {
        usage.push(usageOf(provider, intent, "not-configured", { error: `${provider.label} has no key` }));
        continue;
      }
      const earlier = pacer.limited(provider.id);
      if (earlier) {
        usage.push(usageOf(provider, intent, "rate-limited", { error: `${provider.label} already answered 429 in this research: not asked again (${earlier})` }));
        continue;
      }
      input.signal?.throwIfAborted();
      await pacer.ready(provider, input.signal);
      input.onProgress?.(`Searching ${provider.label}…`);
      const started = Date.now();
      const bound = linkedSignal(input.signal, timeoutMs);
      try {
        const outcome = await provider.search({ query: input.query, depth: input.depth, language: input.language, limit: perQuery, ...(apiKey ? { apiKey } : {}), network: input.network, signal: bound.signal });
        const ms = Date.now() - started;
        if (outcome.status === "rate-limited") pacer.markLimited(provider.id, outcome.error ?? "429");
        usage.push(usageOf(provider, intent, outcome.status, { resultCount: outcome.results.length, ...(outcome.error ? { error: outcome.error } : {}), ...(outcome.httpStatus ? { httpStatus: outcome.httpStatus } : {}), ms }));
        if (outcome.status === "ok" && outcome.results.length) {
          answered += 1;
          results.push(...outcome.results);
        }
      } catch (error) {
        if (bound.timedOut() && !input.signal?.aborted) {
          usage.push(usageOf(provider, intent, "timeout", { error: `${provider.label} did not answer within ${Math.round(timeoutMs / 1000)} s`, ms: Date.now() - started }));
          continue;
        }
        if (isAbortError(error) || input.signal?.aborted) throw error;
        usage.push(usageOf(provider, intent, "network-error", { error: error instanceof Error ? error.message : String(error), ms: Date.now() - started }));
      } finally {
        bound.dispose();
      }
    }
  }
  return { results: rankResearchResults(results), usage };
}
