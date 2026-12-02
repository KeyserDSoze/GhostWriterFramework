import type { ResearchProviderId, ResearchRoutableIntent } from "../types.js";
import { braveProvider } from "./brave.js";
import type { ResearchProviderAdapter } from "./common.js";
import { duckDuckGoProvider } from "./duckduckgo.js";
import { gdeltProvider } from "./gdelt.js";
import { tavilyProvider } from "./tavily.js";
import { wikidataProvider } from "./wikidata.js";
import { wikipediaProvider } from "./wikipedia.js";

export type { ResearchProviderAdapter, ResearchProviderOutcome, ResearchProviderSearchInput } from "./common.js";
export { BRAVE_BROWSER_REASON } from "./brave.js";
export { RESEARCH_GDELT_INTERVAL_MS } from "./gdelt.js";

const PROVIDERS: readonly ResearchProviderAdapter[] = [gdeltProvider, wikipediaProvider, wikidataProvider, braveProvider, tavilyProvider, duckDuckGoProvider];

/** The six providers of the Deep Research, by id. */
export const RESEARCH_PROVIDERS: Readonly<Record<ResearchProviderId, ResearchProviderAdapter>> = Object.freeze(Object.fromEntries(PROVIDERS.map((provider) => [provider.id, provider])) as Record<ResearchProviderId, ResearchProviderAdapter>);

/** A provider by its id (`undefined` for an id this engine does not know: an old setting is never a provider). */
export function researchProvider(id: string): ResearchProviderAdapter | undefined {
  return Object.prototype.hasOwnProperty.call(RESEARCH_PROVIDERS, id) ? RESEARCH_PROVIDERS[id as ResearchProviderId] : undefined;
}

/** The providers of an intent, in the engine's order. */
export function researchProvidersForIntent(intent: ResearchRoutableIntent): ResearchProviderAdapter[] {
  return PROVIDERS.filter((provider) => provider.intent === intent);
}

/** Every provider, in the engine's order. */
export function allResearchProviders(): ResearchProviderAdapter[] {
  return [...PROVIDERS];
}
