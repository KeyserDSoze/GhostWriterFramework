// ─── Research Provider Registry (the Settings › Deep Search view of the engine's providers) ──────

import { allResearchProviders as engineProviders, researchProvidersForIntent, type ResearchDepth, type ResearchProviderAdapter, type ResearchProviderId, type ResearchRoutableIntent } from "narrarium-engine";
import { browserResearchNetwork } from "@/research/browserNetwork";

/** What Settings › Deep Search shows of a provider and how it tests one: the engine's provider, called from this browser. */
export interface ResearchProviderView {
  readonly id: ResearchProviderId;
  readonly label: string;
  readonly intent: ResearchRoutableIntent;
  readonly requiresApiKey: boolean;
  /** Whether this browser can call it, and why not (Brave sends no CORS headers). */
  readonly browserCompatible: boolean;
  readonly browserReason?: string;
  isConfigured(config: { apiKey?: string }): boolean;
  /** One search from this browser, as a research would make it: the error says why nothing came back (a browser cannot call Brave, a 429, offline). */
  search(query: string, options: { depth: ResearchDepth; language: string; intent: ResearchRoutableIntent; apiKey?: string; signal?: AbortSignal }): Promise<{ results: Array<{ title: string; url: string }>; error?: string }>;
}

/** Why a browser cannot call a provider (Brave), or `undefined` when it can. */
function browserReason(provider: ResearchProviderAdapter): string | undefined {
  return "reason" in provider.browser ? provider.browser.reason : undefined;
}

function view(provider: ResearchProviderAdapter): ResearchProviderView {
  const reason = browserReason(provider);
  return {
    id: provider.id,
    label: provider.label,
    intent: provider.intent,
    requiresApiKey: provider.requiresKey,
    browserCompatible: provider.browser.ok,
    ...(reason ? { browserReason: reason } : {}),
    isConfigured: (config) => !provider.requiresKey || Boolean(config.apiKey?.trim()),
    async search(query, options) {
      const network = browserResearchNetwork();
      const unreachable = network.unavailable?.[provider.id] ?? reason;
      if (unreachable) return { results: [], error: unreachable };
      const outcome = await provider.search({ query, depth: options.depth, language: options.language, limit: 3, ...(options.apiKey ? { apiKey: options.apiKey } : {}), network, signal: options.signal ?? new AbortController().signal });
      return { results: outcome.results.map((result) => ({ title: result.title, url: result.url })), ...(outcome.status !== "ok" && outcome.status !== "empty" ? { error: outcome.error ?? outcome.status } : {}) };
    },
  };
}

export function allResearchProviders(): ResearchProviderView[] {
  return engineProviders().map(view);
}

export function providersForIntent(intent: ResearchRoutableIntent): ResearchProviderView[] {
  return researchProvidersForIntent(intent).map(view);
}
