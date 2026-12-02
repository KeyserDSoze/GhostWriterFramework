import type { ResearchDepth } from "../editorial/research.js";

/**
 * The Deep Research of the engine: the providers, the router, the page fetcher and the three modes of a Researcher, with the network supplied by each
 * host (the browser's `fetch`, the personal server's guarded outbound fetch). The engine never opens a socket of its own: every request goes through the
 * `ResearchNetwork` it is given, and a mode that must not use the network is never given one.
 */

/** How a Researcher works: with external sources (`deep`), with the model alone and no network (`ai-only`), or on the book's own sources (`internal`). */
export type ResearchMode = "deep" | "ai-only" | "internal";
export const RESEARCH_MODES: readonly ResearchMode[] = ["deep", "ai-only", "internal"];

/** What kind of source a question needs: `auto` lets the words of the question decide. */
export type ResearchIntent = "auto" | "news" | "encyclopedia" | "internet";
export type ResearchRoutableIntent = Exclude<ResearchIntent, "auto">;
export const RESEARCH_INTENTS: readonly ResearchIntent[] = ["auto", "news", "encyclopedia", "internet"];
export const RESEARCH_ROUTABLE_INTENTS: readonly ResearchRoutableIntent[] = ["news", "encyclopedia", "internet"];

/** The search providers of the Deep Research (no other is added without a reason). */
export type ResearchProviderId = "gdelt" | "wikipedia" | "wikidata" | "brave" | "duckduckgo_instant" | "tavily";
export const RESEARCH_PROVIDER_IDS: readonly ResearchProviderId[] = ["gdelt", "wikipedia", "wikidata", "brave", "duckduckgo_instant", "tavily"];

/** The book's own sources an internal research may read: never the manuscript (chapters, drafts), secrets only when the profile says `author`. */
export type ResearchInternalKind = "canon" | "bible" | "outline" | "research" | "notes" | "guidelines";
export const RESEARCH_INTERNAL_KINDS: readonly ResearchInternalKind[] = ["canon", "bible", "outline", "research", "notes", "guidelines"];

/** Who asked a research: the author on the page, the Copilot, the Director of an editorial run, a client of the MCP, the autopilot. */
export type ResearchOriginKind = "author" | "copilot" | "director" | "mcp" | "autopilot";
export const RESEARCH_ORIGIN_KINDS: readonly ResearchOriginKind[] = ["author", "copilot", "director", "mcp", "autopilot"];

/** What a depth allows of a research at most (a profile may allow less). */
export interface ResearchDepthLimits {
  maxQueries: number;
  maxResultsPerQuery: number;
  /** Results whose page is read, when the host can read pages. */
  fetchTop: number;
  /** Providers of an intent that must answer with results before the next ones are left alone. */
  providerFanout: number;
}

export const RESEARCH_DEPTH_LIMITS: Readonly<Record<ResearchDepth, ResearchDepthLimits>> = Object.freeze({
  low: { maxQueries: 2, maxResultsPerQuery: 3, fetchTop: 2, providerFanout: 1 },
  medium: { maxQueries: 4, maxResultsPerQuery: 5, fetchTop: 4, providerFanout: 2 },
  high: { maxQueries: 6, maxResultsPerQuery: 8, fetchTop: 6, providerFanout: 3 },
});

/** The response a `ResearchNetwork` gives: the standard one (`fetch`'s). */
export type ResearchResponse = Response;

/** What a request of the research says: a GET or a POST, its headers, its body, its signal, and whether the network may follow a redirect. */
export interface ResearchRequestInit {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
  /** The page fetcher asks `manual` and checks every hop itself; the providers' APIs do not redirect. */
  redirect?: "manual" | "follow" | "error";
}

/**
 * The network a host lends a research: the browser's `fetch`, the personal server's guarded outbound fetch (approved origins, public addresses,
 * no redirect followed), a fake in the tests. `environment` and `pageFetch` say what can be asked of it, `unavailable` the providers it cannot
 * reach and why (a browser cannot call Brave: no CORS).
 */
export interface ResearchNetwork {
  fetch(url: string, init?: ResearchRequestInit): Promise<ResearchResponse>;
  environment: "browser" | "server" | "test";
  /** Whether this host may read the pages of the results (a browser may not: most sites send no CORS headers, and arbitrary addresses are not its to read). */
  pageFetch: boolean;
  unavailable?: Partial<Record<ResearchProviderId, string>>;
}

/** The keys of the providers that need one. They are sent only to their provider, in its header, and never written anywhere. */
export interface ResearchKeys {
  brave?: string;
  tavily?: string;
}

/** The author's order of providers for each intent (Settings › Deep Search): the primary, then the fallbacks. */
export type ResearchRoutes = Partial<Record<ResearchRoutableIntent, { primary?: ResearchProviderId; fallbacks?: ResearchProviderId[] }>>;

/** One result of a provider, as every provider gives it. `body` is text the provider itself gave (an encyclopedia's extract), or the page read later. */
export interface ResearchSearchResult {
  id: string;
  title: string;
  url: string;
  snippet?: string;
  body?: string;
  source: string;
  provider: ResearchProviderId;
  intent: ResearchRoutableIntent;
  publishedAt?: string;
  language?: string;
  /** How its content was had: the provider's own text, the page read, or only its snippet. */
  content?: "provider-text" | "page" | "snippet";
  /** What happened when its page was read, when it was tried. */
  fetch?: string;
}

/**
 * What a provider answered, in words that are true: `ok` with results, `empty` (it answered, with nothing), or why it gave nothing — its limit
 * (`rate-limited`), its time (`timeout`), the network (`network-error`: offline, or a browser that the provider's CORS refuses), a refusal of the key
 * (`auth`), another status (`http-error`), an answer that is not what it should be (`malformed`), no key (`not-configured`), not allowed by the
 * profile (`not-allowed`), not reachable from this host (`unavailable`).
 */
export type ResearchProviderStatus = "ok" | "empty" | "rate-limited" | "timeout" | "network-error" | "auth" | "http-error" | "malformed" | "not-configured" | "not-allowed" | "unavailable";

export interface ResearchProviderUsage {
  provider: ResearchProviderId;
  intent: ResearchRoutableIntent;
  status: ResearchProviderStatus;
  /** Kept for the reports of before: `status === "ok"`. */
  ok: boolean;
  resultCount: number;
  error?: string;
  httpStatus?: number;
  ms?: number;
}

/** The question of a research, whoever asks it. The query is about the world; the references of the book are never sent to a provider. */
export interface ResearchAsk {
  /** The request's id: its calls carry it (their cost is counted by it), the report records it, a run finds its report by it. */
  id: string;
  query: string;
  questions?: string[];
  /** Historical, geographical, social context of the question (no plot, no secrets). */
  context?: string;
  reason?: string;
  /** The period and the place the question is about, and the output wanted (the Director's structured question). */
  period?: string;
  place?: string;
  output?: string;
  /** Spoiler and privacy constraints the research keeps (what it must not ask about or reveal). */
  constraints?: string[];
  /** Absent: the profile's depth (never above its `maxDepth`). */
  depth?: ResearchDepth;
  language: string;
  /** Absent: the profile's default mode. */
  mode?: ResearchMode;
  /** The intents asked; absent or `auto`: the words of the question decide. */
  intents?: ResearchIntent[];
  relatedEntity?: { id: string; type: string };
  /** Who asked it, and for what: the run, its round and the step that carries it out (`r<round>:research:researcher:<request>`), the references, the saga. */
  origin: { kind: ResearchOriginKind; runId?: string; round?: number; refs?: string[]; saga?: string; step?: string };
  /** The report this one deepens (a new report, never written over the old one). */
  deepenedFrom?: string;
}

/** Why a research ended as it did, beyond its status: what a host shows and what a run decides on. */
export type ResearchErrorKind = "offline" | "rate-limited" | "timeout" | "provider-error" | "no-provider" | "ai-unavailable" | "ai-error" | "browsing-model" | "not-allowed" | "profile" | "no-network" | "no-internal" | "budget";
export const RESEARCH_ERROR_KINDS: readonly ResearchErrorKind[] = ["offline", "rate-limited", "timeout", "provider-error", "no-provider", "ai-unavailable", "ai-error", "browsing-model", "not-allowed", "profile", "no-network", "no-internal", "budget"];

/**
 * `done` (a report), `insufficient` (the providers answered, with nothing usable), `failed` (the providers or the model failed: `errorKind` says
 * how), `unavailable` (nothing could be asked here: no provider, no model, no network), `refused` (the profile or the policy does not allow it).
 */
export type ResearchRunStatus = "done" | "insufficient" | "failed" | "unavailable" | "refused";

/** A source of a report, as the archive keeps it: where it is (an address or a path of the book), who gave it, when it was read and how. */
export interface ResearchSourceRecord {
  title: string;
  url?: string;
  /** For an internal source: the file of the book and the hash it was read with. */
  path?: string;
  hash?: string;
  provider?: string;
  accessed?: string;
  content?: "provider-text" | "page" | "snippet" | "book";
  fetch?: string;
}

export interface ResearchUsage {
  calls: number;
  /** Known cost of the research's model calls (their failed attempts included); `null` when no call said its cost. */
  cost: number | null;
  costKnown: boolean;
  currency?: string;
  inputTokens: number;
  cachedInputTokens?: number;
  outputTokens: number;
  ms: number;
  /** HTTP requests the research made through the host's network (the providers' APIs and the pages read, every redirect hop). */
  requests?: number;
}

export interface ResearchRunResult {
  status: ResearchRunStatus;
  mode: ResearchMode;
  problem?: string;
  errorKind?: ResearchErrorKind;
  title?: string;
  /** The report as it was saved (or would be, when no archive was given). */
  markdown?: string;
  /** Where it was saved, and the hash it was saved with. */
  path?: string;
  hash?: string;
  sources: ResearchSourceRecord[];
  queries: string[];
  intentsResolved: ResearchRoutableIntent[];
  providerUsage: ResearchProviderUsage[];
  /** The providers that could not be used, and why. */
  skipped: Array<{ provider: ResearchProviderId; reason: string }>;
  usage: ResearchUsage;
}
