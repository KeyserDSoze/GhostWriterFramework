import type { ResearchDepth } from "../../editorial/research.js";
import { isAbortError } from "../../util/abort.js";
import { htmlToText } from "../fetch-page.js";
import type { ResearchNetwork, ResearchProviderId, ResearchProviderStatus, ResearchRequestInit, ResearchRoutableIntent, ResearchSearchResult } from "../types.js";

/** What a provider is asked: one query, how many results at most, the key when it needs one, the host's network and the signal that bounds it. */
export interface ResearchProviderSearchInput {
  query: string;
  depth: ResearchDepth;
  language: string;
  limit: number;
  apiKey?: string;
  network: ResearchNetwork;
  signal: AbortSignal;
}

/** What a provider answered (`ResearchProviderStatus`), its results, and in words what went wrong. */
export interface ResearchProviderOutcome {
  status: ResearchProviderStatus;
  results: ResearchSearchResult[];
  error?: string;
  httpStatus?: number;
  /** How long the provider asked to wait (`Retry-After`), when it said. */
  retryAfterMs?: number;
}

/**
 * One provider of the Deep Research: its id, its intent, whether it needs a key, whether a browser can call it (and why not), the least time between
 * two of its requests, and its search. A search never throws for what the provider did (it says it in the outcome); it throws only when the signal it
 * was given is aborted, so that the router can tell its own time limit from a cancellation.
 */
export interface ResearchProviderAdapter {
  readonly id: ResearchProviderId;
  readonly label: string;
  readonly intent: ResearchRoutableIntent;
  readonly requiresKey: boolean;
  readonly browser: { ok: true } | { ok: false; reason: string };
  readonly minIntervalMs?: number;
  search(input: ResearchProviderSearchInput): Promise<ResearchProviderOutcome>;
}

export const outcome = (status: ResearchProviderStatus, results: ResearchSearchResult[] = [], extra: Partial<ResearchProviderOutcome> = {}): ResearchProviderOutcome => ({ status, results, ...extra });

const short = (text: string, max = 200) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max)}…` : line;
};

function retryAfter(response: Response): number | undefined {
  const header = response.headers.get("retry-after");
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(header);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : undefined;
}

/**
 * A request of a provider through the host's network, read as JSON: the parsed body, or the outcome that says why there is none — the network
 * failed (offline, or a browser refused by the provider's CORS: both are `network-error`), 429 (`rate-limited`, with what the provider said),
 * 401/403 (`auth`), another status (`http-error`), a body that is not JSON (`malformed`, with its beginning). An abort is thrown.
 */
export async function requestJson(label: string, input: ResearchProviderSearchInput, url: string, init: ResearchRequestInit = {}): Promise<{ data: unknown } | { failed: ResearchProviderOutcome }> {
  let response: Response;
  try {
    response = await input.network.fetch(url, { ...init, signal: input.signal });
  } catch (error) {
    if (isAbortError(error) || input.signal.aborted) throw error;
    const reason = error instanceof Error ? error.message : String(error);
    return { failed: outcome("network-error", [], { error: `${label} could not be reached (${short(reason, 120)})${input.network.environment === "browser" ? ": offline, or the browser refused it (CORS)" : ""}` }) };
  }
  let body: string;
  try {
    body = await response.text();
  } catch (error) {
    if (isAbortError(error) || input.signal.aborted) throw error;
    return { failed: outcome("network-error", [], { error: `${label}: the answer was cut (${error instanceof Error ? error.message : String(error)})`, httpStatus: response.status }) };
  }
  if (response.status === 429) {
    const wait = retryAfter(response);
    return { failed: outcome("rate-limited", [], { error: `${label} limits its requests (429)${body.trim() ? `: ${short(body)}` : ""}`, httpStatus: 429, ...(wait !== undefined ? { retryAfterMs: wait } : {}) }) };
  }
  if (response.status === 401 || response.status === 403) return { failed: outcome("auth", [], { error: `${label} refused the key (${response.status})`, httpStatus: response.status }) };
  if (!response.ok) return { failed: outcome("http-error", [], { error: `${label} answered ${response.status}${body.trim() ? `: ${short(body, 120)}` : ""}`, httpStatus: response.status }) };
  try {
    return { data: JSON.parse(body) as unknown };
  } catch {
    return { failed: outcome("malformed", [], { error: `${label} did not answer with data${body.trim() ? `: ${short(body)}` : ""}`, httpStatus: response.status }) };
  }
}

export const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
export const textOf = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** Text a provider gave as HTML (Wikipedia's excerpts carry its search markup): as plain text. */
export const plainText = (value: unknown): string => {
  const text = textOf(value);
  return text.includes("<") || text.includes("&") ? htmlToText(text).replace(/\s+/g, " ").trim() : text;
};

export function hostnameOf(url: string, fallback: string): string {
  try {
    return new URL(url).hostname || fallback;
  } catch {
    return fallback;
  }
}

/** A web address a result may carry: absolute, http or https; anything else is no result. */
export function webAddress(value: unknown): string | null {
  const text = textOf(value);
  if (!text) return null;
  try {
    const url = new URL(text);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

/** The outcome of results that were read: `ok` with some, `empty` with none. */
export const resultsOutcome = (results: ResearchSearchResult[], limit: number): ResearchProviderOutcome => (results.length ? outcome("ok", results.slice(0, Math.max(1, limit))) : outcome("empty"));
