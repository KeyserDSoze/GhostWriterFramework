import { AiUnavailableError, type AiPort, type AiRequest, type AiResponse } from "../ai/types.js";
import type { ResearchDepth } from "../editorial/research.js";
import { isAbortError, linkedSignal } from "../util/abort.js";
import { renderResearchReport, saveResearchReport, type ResearchArchive, type ResearchReportRecord } from "./archive.js";
import { modelBrowsesWeb } from "./browsing.js";
import { fetchResearchPage } from "./fetch-page.js";
import { researchUrlProblem } from "./url-guard.js";
import type { ResearchInternalSources } from "./internal.js";
import { resolveResearchIntents } from "./intents.js";
import { researcherRunProblem, type ResearcherProfile } from "./profiles.js";
import { aiOnlyPrompt, internalPrompt, planningPrompt, RESEARCH_AI_ONLY_SCHEMA, RESEARCH_QUERIES_SCHEMA, readQueries, synthesisPrompt } from "./prompts.js";
import { researchProvidersForIntent } from "./providers/index.js";
import { createResearchPacer, rankResearchResults, searchResearchProviders, type ResearchPacer } from "./router.js";
import { RESEARCH_DEPTH_LIMITS, type ResearchAsk, type ResearchErrorKind, type ResearchKeys, type ResearchMode, type ResearchNetwork, type ResearchProviderId, type ResearchProviderUsage, type ResearchRoutableIntent, type ResearchRoutes, type ResearchRunResult, type ResearchRunStatus, type ResearchSearchResult, type ResearchSourceRecord, type ResearchUsage } from "./types.js";

/**
 * What a host lends a research. `ai` is its AI port for the calls of a deep or internal research; `noWebAi` the same port over a route without the
 * models that browse the web on their own (`withoutBrowsingModels`): the only one an AI-only research is ever given — without it there is no AI-only
 * research here. `network` is the host's network (the browser's `fetch`, the personal server's guarded fetch), given only to a deep research;
 * `internal` the book's sources, given only to an internal research; `archive` where the report is saved (absent: nothing is saved, the report is
 * returned). `approved`: the author authorised this research (a researcher that asks for it never runs without).
 */
export interface ResearchPorts {
  ai: AiPort;
  noWebAi?: AiPort;
  network?: ResearchNetwork;
  internal?: ResearchInternalSources;
  archive?: ResearchArchive;
  keys?: ResearchKeys;
  routes?: ResearchRoutes;
  pacer?: ResearchPacer;
  approved?: boolean;
  now?: () => Date;
  signal?: AbortSignal;
  onProgress?: (text: string) => void;
}

const DEPTH_RANK: Record<ResearchDepth, number> = { low: 1, medium: 2, high: 3 };

/** A research that stops with a status of its own (the model is not configured, a model that browses answered, the budget is spent). */
class ResearchStop extends Error {
  constructor(readonly status: Exclude<ResearchRunStatus, "done">, readonly kind: ResearchErrorKind, message: string) {
    super(message);
    this.name = "ResearchStop";
  }
}

interface Meter {
  usage: ResearchUsage;
  models: string[];
}

/** The AI calls of a research, counted (calls, tokens, cost of their attempts, failed ones included, as the client reports it) and kept within its limits. */
function metered(ai: AiPort, meter: Meter, profile: ResearcherProfile, options: { refuseBrowsing?: boolean } = {}): (request: AiRequest) => Promise<AiResponse> {
  return async (request) => {
    if (meter.usage.calls >= profile.limits.maxCalls) throw new ResearchStop("failed", "budget", `the researcher «${profile.name}» may make at most ${profile.limits.maxCalls} model calls`);
    if (profile.limits.maxCost !== undefined && meter.usage.cost !== null && meter.usage.cost >= profile.limits.maxCost) throw new ResearchStop("failed", "budget", `the research reached the cost limit of «${profile.name}» (${profile.limits.maxCost})`);
    let response: AiResponse;
    try {
      response = await ai.complete(request);
    } catch (error) {
      if (isAbortError(error) || request.signal?.aborted) throw error;
      if (error instanceof AiUnavailableError || (error as { name?: unknown })?.name === "AiUnavailableError") throw new ResearchStop("unavailable", "ai-unavailable", error instanceof Error ? error.message : String(error));
      throw new ResearchStop("failed", "ai-error", `the model failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    meter.usage.calls += 1;
    meter.usage.inputTokens += response.usage?.inputTokens ?? 0;
    meter.usage.cachedInputTokens = (meter.usage.cachedInputTokens ?? 0) + (response.usage?.cachedInputTokens ?? 0);
    meter.usage.outputTokens += response.usage?.outputTokens ?? 0;
    if (typeof response.cost === "number" && Number.isFinite(response.cost)) meter.usage.cost = Math.round(((meter.usage.cost ?? 0) + response.cost) * 1e9) / 1e9;
    if (typeof response.cost !== "number" || response.costKnown === false) meter.usage.costKnown = false;
    if (response.currency && !meter.usage.currency) meter.usage.currency = response.currency;
    if (response.model && !meter.models.includes(response.model)) meter.models.push(response.model);
    if (options.refuseBrowsing && response.model && modelBrowsesWeb({ model: response.model }).browses) {
      throw new ResearchStop("refused", "browsing-model", `the reply came from ${response.model}, a model that browses the web on its own: an AI-only research never uses one`);
    }
    return response;
  };
}

const URL_PATTERN = /https?:\/\/[^\s<>()[\]"'`]+/gi;
const normalizedUrl = (url: string) => url.replace(/^http:/i, "https:").replace(/[#].*$/, "").replace(/\/+$/, "").toLowerCase();
const trimUrl = (url: string) => url.replace(/[.,;:!?]+$/, "");

/**
 * The text of a report without the addresses that are not sources (B45, A60): a link to an address the research did not find becomes its words,
 * a bare one becomes its host and path without the scheme (no link) and is listed apart. Nothing a model wrote becomes a source by being written.
 */
export function withoutUnsourcedAddresses(markdown: string, allowed: readonly string[]): { text: string; removed: string[] } {
  const known = new Set(allowed.map(normalizedUrl));
  const removed: string[] = [];
  const note = (url: string) => {
    if (!removed.includes(url)) removed.push(url);
  };
  const linked = markdown.replace(/\[([^\]]*)\]\(\s*(https?:\/\/[^)\s]+)(?:\s+"[^"]*")?\s*\)/gi, (match, words: string, url: string) => {
    if (known.has(normalizedUrl(trimUrl(url)))) return match;
    note(trimUrl(url));
    return words.trim() || url.replace(/^https?:\/\//i, "");
  });
  const text = linked.replace(URL_PATTERN, (raw) => {
    const url = trimUrl(raw);
    const tail = raw.slice(url.length);
    if (known.has(normalizedUrl(url))) return raw;
    note(url);
    return `${url.replace(/^https?:\/\//i, "")} (not among the sources)${tail}`;
  });
  // Listed in the order the text gives them.
  removed.sort((left, right) => markdown.indexOf(left) - markdown.indexOf(right));
  return { text, removed };
}

const titleOf = (markdown: string, fallback: string) => markdown.match(/^#\s+(.+)$/m)?.[1]?.trim().slice(0, 200) || fallback.slice(0, 200);

interface ModeOutcome {
  status: ResearchRunStatus;
  problem?: string;
  errorKind?: ResearchErrorKind;
  title?: string;
  body?: string;
  sources: ResearchSourceRecord[];
  queries: string[];
  intentsResolved: ResearchRoutableIntent[];
  providerUsage: ResearchProviderUsage[];
  skipped: Array<{ provider: ResearchProviderId; reason: string }>;
  providersAllowed?: ResearchProviderId[];
  pageFetch?: boolean;
  internalSources?: string[];
  secretsRead?: boolean;
  unverifiedAddresses?: string[];
  uncertainties?: string[];
  errors?: string[];
  /** Whether a provider was asked: a deep research that asked is recorded in the archive even when it found nothing or failed. */
  asked: boolean;
}

const blank = (): Omit<ModeOutcome, "status"> => ({ sources: [], queries: [], intentsResolved: [], providerUsage: [], skipped: [], asked: false });

const FAILURES: ReadonlySet<ResearchProviderUsage["status"]> = new Set(["rate-limited", "timeout", "network-error", "auth", "http-error", "malformed"]);

function failureKind(usage: readonly ResearchProviderUsage[]): ResearchErrorKind {
  const failed = usage.filter((entry) => FAILURES.has(entry.status));
  if (failed.length && failed.every((entry) => entry.status === "network-error")) return "offline";
  if (failed.some((entry) => entry.status === "rate-limited")) return "rate-limited";
  if (failed.length && failed.every((entry) => entry.status === "timeout" || entry.status === "network-error")) return "timeout";
  return "provider-error";
}

const providerLines = (usage: readonly ResearchProviderUsage[]) => usage.map((entry) => `${entry.intent} · ${entry.provider}: ${entry.status === "ok" ? `${entry.resultCount} result(s)` : `${entry.status}${entry.error ? ` (${entry.error})` : ""}`}`);

/**
 * A research with external sources (B43): the queries planned by the model, the providers the profile allows and this host reaches (in the author's
 * order, a failed provider giving its place to the next), the pages read where the host can read them (checked, never a redirect to an internal
 * address), the synthesis written only from what was found, every address that is not a source removed. Nothing found: `insufficient`; every
 * provider failed: `failed` with the cause — never «no results» for an error, never a synthesis without sources.
 */
async function runWeb(profile: ResearcherProfile, ask: ResearchAsk, depth: ResearchDepth, ports: { call: (request: AiRequest) => Promise<AiResponse>; network: ResearchNetwork; keys?: ResearchKeys; routes?: ResearchRoutes; pacer: ResearchPacer; now: () => Date; signal?: AbortSignal; onProgress?: (text: string) => void }): Promise<ModeOutcome> {
  const limits = RESEARCH_DEPTH_LIMITS[depth];
  const intentsResolved = resolveResearchIntents(ask.query, ask.intents).filter((intent) => profile.intents.includes(intent));
  const skipped: ModeOutcome["skipped"] = [];
  const allowed: ResearchProviderId[] = [];
  for (const intent of intentsResolved) {
    for (const provider of researchProvidersForIntent(intent)) {
      if (!profile.providers.includes(provider.id)) continue;
      const unreachable = ports.network.unavailable?.[provider.id] ?? (ports.network.environment === "browser" && !provider.browser.ok ? provider.browser.reason : undefined);
      if (unreachable) skipped.push({ provider: provider.id, reason: unreachable });
      else if (provider.requiresKey && !(provider.id === "brave" ? ports.keys?.brave : ports.keys?.tavily)?.trim()) skipped.push({ provider: provider.id, reason: `${provider.label} has no key` });
      else allowed.push(provider.id);
    }
  }
  if (!allowed.length) {
    const reasons = skipped.map((entry) => `${entry.provider}: ${entry.reason}`);
    return { ...blank(), status: "unavailable", errorKind: "no-provider", intentsResolved, skipped, problem: `no provider can be used for this research here${reasons.length ? ` (${reasons.join("; ")})` : intentsResolved.length ? "" : ": the researcher allows none of the kinds of source this question needs"}` };
  }
  const maxQueries = Math.max(1, Math.min(limits.maxQueries, profile.limits.maxQueries));
  const perQuery = Math.max(1, Math.min(limits.maxResultsPerQuery, profile.limits.maxResultsPerQuery));
  ports.onProgress?.("Planning the search…");
  let queries = [ask.query.trim().slice(0, 300)];
  // A researcher allowed a single model call keeps it for the synthesis: the question itself is the query.
  if (profile.limits.maxCalls >= 2 && maxQueries > 1) {
    const plan = planningPrompt(profile, ask, maxQueries, intentsResolved);
    const reply = await ports.call({ capability: profile.capability, label: `deep-research:plan#${ask.id}`, ...plan, json: RESEARCH_QUERIES_SCHEMA, maxOutputTokens: 800, ...(ports.signal ? { signal: ports.signal } : {}) });
    queries = readQueries(reply, ask, maxQueries);
  }
  const usage: ResearchProviderUsage[] = [];
  const found: ResearchSearchResult[] = [];
  for (const query of queries) {
    ports.signal?.throwIfAborted();
    ports.onProgress?.(`Searching: «${query}»`);
    const out = await searchResearchProviders({ query, depth, language: ask.language, intents: intentsResolved, network: ports.network, allowed, ...(ports.routes ? { routes: ports.routes } : {}), ...(ports.keys ? { keys: ports.keys } : {}), resultsPerQuery: perQuery, providerTimeoutMs: profile.limits.providerTimeoutMs, pacer: ports.pacer, ...(ports.signal ? { signal: ports.signal } : {}), ...(ports.onProgress ? { onProgress: ports.onProgress } : {}) });
    usage.push(...out.usage);
    found.push(...out.results);
  }
  // A result that points at an address a research never reads (a local, private or numeric host, credentials, another scheme) is no source: it is
  // never read, never cited, and the report says it was left out (A61).
  const internal = found.filter((result) => researchUrlProblem(result.url));
  const results = rankResearchResults(found.filter((result) => !researchUrlProblem(result.url))).slice(0, profile.limits.maxSources);
  const asked = usage.some((entry) => entry.status !== "not-configured" && entry.status !== "unavailable" && entry.status !== "not-allowed");
  const errors = [
    ...usage.filter((entry) => FAILURES.has(entry.status)).map((entry) => `${entry.provider}: ${entry.error ?? entry.status}`),
    ...(internal.length ? [`${internal.length} result(s) pointing at an internal address left out`] : []),
  ];
  const base = { ...blank(), queries, intentsResolved, providerUsage: usage, skipped, providersAllowed: allowed, asked, ...(errors.length ? { errors } : {}) };
  if (!results.length) {
    const answered = usage.some((entry) => entry.status === "ok" || entry.status === "empty");
    if (answered) return { ...base, status: "insufficient", problem: "the providers answered, but found nothing for this question: no source, so no report was written from it" };
    const kind = failureKind(usage);
    const why = kind === "offline" ? "no provider could be reached (offline, or refused by the browser)" : kind === "rate-limited" ? "a provider limits its requests (429) and the others failed" : kind === "timeout" ? "the providers did not answer in time" : "the providers failed";
    return { ...base, status: "failed", errorKind: kind, problem: `${why}: ${errors.join("; ") || "no provider answered"}` };
  }
  const pageFetch = profile.fetchPages && ports.network.pageFetch;
  if (pageFetch) {
    const top = Math.min(limits.fetchTop, profile.limits.maxFetches);
    for (const result of results.filter((entry) => !entry.body).slice(0, top)) {
      ports.onProgress?.(`Reading ${result.source}…`);
      const page = await fetchResearchPage(result.url, { network: ports.network, timeoutMs: profile.limits.providerTimeoutMs, ...(ports.signal ? { signal: ports.signal } : {}) });
      result.fetch = page.status;
      if (page.status === "full" && page.text) {
        result.body = page.text;
        result.content = "page";
      }
    }
  }
  ports.onProgress?.(`Writing the report from ${results.length} result(s)…`);
  const prompt = synthesisPrompt(profile, ask, results, providerLines(usage));
  const reply = await ports.call({ capability: profile.capability, label: `deep-research:synthesize#${ask.id}`, ...prompt, maxOutputTokens: 6000, ...(ports.signal ? { signal: ports.signal } : {}) });
  const accessed = ports.now().toISOString();
  const cleaned = withoutUnsourcedAddresses(reply.text.trim(), results.map((result) => result.url));
  return {
    ...base,
    status: "done",
    title: titleOf(cleaned.text, ask.query),
    body: cleaned.text,
    pageFetch,
    unverifiedAddresses: cleaned.removed,
    sources: results.map((result) => ({ title: result.title, url: result.url, provider: result.provider, accessed, content: result.content ?? (result.body ? "provider-text" : "snippet"), ...(result.fetch ? { fetch: result.fetch } : {}) })),
  };
}

const AI_ONLY_BANNER: Record<"en" | "it", string> = {
  en: "> **Analysis based on the model and the authorised context, not verified against external sources.** No source was consulted: what follows is the model's knowledge and reasoning, each claim qualified.",
  it: "> **Analisi basata sul modello e sul contesto autorizzato, non verificata su fonti esterne.** Nessuna fonte è stata consultata: ciò che segue è conoscenza e ragionamento del modello, con ogni affermazione qualificata.",
};
const CLAIM_LABELS: Record<"en" | "it", Record<string, string>> = {
  en: { "model-knowledge": "Model knowledge", reasoning: "Reasoning", hypothesis: "Hypothesis", "to-verify": "To verify", claims: "Claims", uncertainties: "Uncertainties", verify: "What to verify", removed: "The model wrote addresses: they are not sources and were removed from the text (the report's data lists them)." },
  it: { "model-knowledge": "Conoscenza del modello", reasoning: "Ragionamento", hypothesis: "Ipotesi", "to-verify": "Da verificare", claims: "Affermazioni", uncertainties: "Incertezze", verify: "Cosa verificare", removed: "Il modello ha scritto degli indirizzi: non sono fonti e sono stati tolti dal testo (i dati del report li elencano)." },
};

/**
 * A research with the model alone (B40, B45): one call, through the port without models that browse the web, with no network and no tool but the
 * function of its reply. The report says it is not verified, qualifies every claim, has no source, and lists apart every address the model wrote.
 */
async function runAiOnly(profile: ResearcherProfile, ask: ResearchAsk, ports: { call: (request: AiRequest) => Promise<AiResponse>; signal?: AbortSignal; onProgress?: (text: string) => void }): Promise<ModeOutcome> {
  ports.onProgress?.("Asking the model (no web)…");
  const prompt = aiOnlyPrompt(profile, ask);
  const reply = await ports.call({ capability: profile.capability, label: `deep-research:ai-only#${ask.id}`, ...prompt, json: RESEARCH_AI_ONLY_SCHEMA, maxOutputTokens: 5000, ...(ports.signal ? { signal: ports.signal } : {}) });
  const data = reply.json && typeof reply.json === "object" ? reply.json as Record<string, unknown> : {};
  const lang = ask.language.toLowerCase().startsWith("it") ? "it" : "en";
  const labels = CLAIM_LABELS[lang];
  const strings = (value: unknown) => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string" && Boolean(entry.trim())).map((entry) => entry.trim()) : []);
  const claims = (Array.isArray(data.claims) ? data.claims : []).filter((entry): entry is { text: string; kind?: unknown } => Boolean(entry) && typeof entry === "object" && typeof (entry as { text?: unknown }).text === "string");
  const answer = typeof data.answer === "string" && data.answer.trim() ? data.answer.trim() : reply.text.trim();
  if (!answer && !claims.length) throw new ResearchStop("failed", "ai-error", "the model gave no answer");
  const title = typeof data.title === "string" && data.title.trim() ? data.title.trim().slice(0, 200) : ask.query.slice(0, 200);
  const uncertainties = strings(data.uncertainties);
  const verify = strings(data.to_verify);
  const groups = ["model-knowledge", "reasoning", "hypothesis", "to-verify"].map((kind) => ({ kind, items: claims.filter((claim) => (claim.kind === kind || (kind === "to-verify" && !["model-knowledge", "reasoning", "hypothesis"].includes(String(claim.kind))))).map((claim) => claim.text.trim()) })).filter((group) => group.items.length);
  const draft = [
    `# ${title}`,
    AI_ONLY_BANNER[lang],
    answer,
    groups.length ? `## ${labels.claims}\n\n${groups.map((group) => `### ${labels[group.kind]}\n\n${group.items.map((item) => `- ${item}`).join("\n")}`).join("\n\n")}` : "",
    uncertainties.length ? `## ${labels.uncertainties}\n\n${uncertainties.map((item) => `- ${item}`).join("\n")}` : "",
    verify.length ? `## ${labels.verify}\n\n${verify.map((item) => `- ${item}`).join("\n")}` : "",
  ].filter(Boolean).join("\n\n");
  // No address of an AI-only report is a source: every one is taken out of the text.
  const cleaned = withoutUnsourcedAddresses(draft, []);
  const body = cleaned.removed.length ? `${cleaned.text}\n\n_${labels.removed}_` : cleaned.text;
  return { ...blank(), status: "done", title, body, unverifiedAddresses: cleaned.removed, ...(uncertainties.length ? { uncertainties } : {}) };
}

/** A research on the book's own sources (B42): the kinds the profile allows, the secrets only when it says so, never the network or the manuscript. */
async function runInternal(profile: ResearcherProfile, ask: ResearchAsk, ports: { call: (request: AiRequest) => Promise<AiResponse>; internal: ResearchInternalSources; signal?: AbortSignal; onProgress?: (text: string) => void }): Promise<ModeOutcome> {
  if (!profile.internalSources.length) return { ...blank(), status: "refused", errorKind: "not-allowed", problem: `«${profile.name}» allows none of the book's sources` };
  ports.onProgress?.("Reading the book's sources…");
  const excerpts = await ports.internal.search([ask.query, ...(ask.questions ?? [])].join(" "), { kinds: profile.internalSources, secrets: profile.secrets === "author", limit: Math.min(12, profile.limits.maxSources), ...(ports.signal ? { signal: ports.signal } : {}) });
  const base = { ...blank(), internalSources: [...profile.internalSources] };
  if (!excerpts.length) return { ...base, status: "insufficient", problem: "nothing in the book's sources this researcher may read matches the question" };
  const prompt = internalPrompt(profile, ask, excerpts);
  const reply = await ports.call({ capability: profile.capability, label: `deep-research:internal#${ask.id}`, ...prompt, maxOutputTokens: 5000, ...(ports.signal ? { signal: ports.signal } : {}) });
  const cleaned = withoutUnsourcedAddresses(reply.text.trim(), []);
  return {
    ...base,
    status: "done",
    title: titleOf(cleaned.text, ask.query),
    body: cleaned.text,
    unverifiedAddresses: cleaned.removed,
    secretsRead: excerpts.some((excerpt) => excerpt.secret),
    sources: excerpts.map((excerpt) => ({ title: excerpt.title, path: excerpt.path, ...(excerpt.hash ? { hash: excerpt.hash } : {}), content: "book" as const })),
  };
}

function result(mode: ResearchMode, outcome: ModeOutcome, usage: ResearchUsage, extra: Partial<ResearchRunResult> = {}): ResearchRunResult {
  return {
    status: outcome.status,
    mode,
    ...(outcome.problem ? { problem: outcome.problem } : {}),
    ...(outcome.errorKind ? { errorKind: outcome.errorKind } : {}),
    ...(outcome.title ? { title: outcome.title } : {}),
    sources: outcome.sources,
    queries: outcome.queries,
    intentsResolved: outcome.intentsResolved,
    providerUsage: outcome.providerUsage,
    skipped: outcome.skipped,
    usage,
    ...extra,
  };
}

/**
 * A research by a researcher (B38–B45): its mode (the one asked, else the profile's default) checked against the profile (on, without problems, the
 * mode allowed, authorised when it asks for it) and against the host (a network for a deep research, the port without models that browse for an
 * AI-only one, the book's sources for an internal one), then run by the function of that mode — each given only the ports its mode may use: an
 * AI-only research is never given a network nor the book's sources, an internal one never a network. The report is saved in the archive under a
 * name of its own (`saveResearchReport`) when there is something to record: a finished research, or a deep research whose providers were asked
 * (found nothing, or failed). Never throws for what a provider or a model did; a cancellation is thrown. The editorial engine can call it directly
 * with the request it persisted before (its id is the request's: the calls carry it, the report records it).
 */
export async function runResearch(profile: ResearcherProfile, ask: ResearchAsk, ports: ResearchPorts): Promise<ResearchRunResult> {
  const started = Date.now();
  const now = ports.now ?? (() => new Date());
  const mode = ask.mode ?? profile.defaultMode;
  const meter: Meter = { usage: { calls: 0, cost: null, costKnown: true, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, ms: 0, requests: 0 }, models: [] };
  // Every request of the research through the host's network is counted (A41: its use of the network is part of what it spent).
  const network: ResearchNetwork | undefined = ports.network ? { ...ports.network, fetch: (url, init) => { meter.usage.requests = (meter.usage.requests ?? 0) + 1; return ports.network!.fetch(url, init); } } : undefined;
  const finish = (outcome: ModeOutcome, extra: Partial<ResearchRunResult> = {}) => result(mode, outcome, { ...meter.usage, ms: Date.now() - started }, extra);
  const stop = (status: ResearchRunStatus, errorKind: ResearchErrorKind, problem: string) => finish({ ...blank(), status, errorKind, problem });

  const unusable = researcherRunProblem(profile);
  if (unusable) return stop("refused", "profile", unusable);
  if (!profile.modes.includes(mode)) return stop("refused", "not-allowed", `the researcher «${profile.name}» does not work in the ${mode} mode (it allows: ${profile.modes.join(", ")})`);
  if (profile.approval === "always" && ports.approved !== true) return stop("refused", "not-allowed", `the researcher «${profile.name}» runs only when the author authorises it`);
  const asked = ask.depth ?? profile.depth;
  const depth: ResearchDepth = DEPTH_RANK[asked] > DEPTH_RANK[profile.maxDepth] ? profile.maxDepth : asked;

  const deadline = linkedSignal(ports.signal, profile.limits.timeoutMs);
  let outcome: ModeOutcome;
  try {
    if (mode === "deep") {
      if (!network) return stop("unavailable", "no-network", "no network is lent to research here: a deep research cannot run");
      outcome = await runWeb(profile, ask, depth, { call: metered(ports.ai, meter, profile), network, ...(ports.keys ? { keys: ports.keys } : {}), ...(ports.routes ? { routes: ports.routes } : {}), pacer: ports.pacer ?? createResearchPacer(), now, signal: deadline.signal, ...(ports.onProgress ? { onProgress: ports.onProgress } : {}) });
    } else if (mode === "ai-only") {
      if (!ports.noWebAi) return stop("unavailable", "ai-unavailable", "no model without access to the web is available here for an AI-only research");
      outcome = await runAiOnly(profile, ask, { call: metered(ports.noWebAi, meter, profile, { refuseBrowsing: true }), signal: deadline.signal, ...(ports.onProgress ? { onProgress: ports.onProgress } : {}) });
    } else {
      if (!ports.internal) return stop("unavailable", "no-internal", "the book's sources are not lent to research here");
      outcome = await runInternal(profile, ask, { call: metered(ports.ai, meter, profile), internal: ports.internal, signal: deadline.signal, ...(ports.onProgress ? { onProgress: ports.onProgress } : {}) });
    }
  } catch (error) {
    if (error instanceof ResearchStop) return stop(error.status, error.kind, error.message);
    if (deadline.timedOut() && !ports.signal?.aborted) return stop("failed", "timeout", `the research took longer than ${Math.round(profile.limits.timeoutMs / 1000)} s`);
    throw error;
  } finally {
    deadline.dispose();
  }

  const usage: ResearchUsage = { ...meter.usage, ms: Date.now() - started };
  const record = mode === "deep" && outcome.status !== "done" ? outcome.status !== "unavailable" && outcome.status !== "refused" && outcome.asked : outcome.status === "done";
  if (outcome.status !== "done" && !record) return finish(outcome);
  const createdAt = now();
  const lang = ask.language.toLowerCase().startsWith("it") ? "it" : "en";
  const title = outcome.title ?? ask.query.slice(0, 200);
  const body = outcome.body ?? [
    `# ${title}`,
    lang === "it"
      ? (outcome.status === "insufficient" ? "La ricerca non ha trovato fonti per questa domanda: nessun report è stato scritto, nessuna fonte è riportata." : `La ricerca non è riuscita: ${outcome.problem ?? ""}`)
      : (outcome.status === "insufficient" ? "The research found no source for this question: no report was written, no source is listed." : `The research failed: ${outcome.problem ?? ""}`),
    outcome.providerUsage.length ? providerLines(outcome.providerUsage).map((line) => `- ${line}`).join("\n") : "",
  ].filter(Boolean).join("\n\n");
  const reportRecord: ResearchReportRecord = {
    title,
    query: ask.query,
    createdAt: createdAt.toISOString(),
    mode,
    status: outcome.status as ResearchReportRecord["status"],
    depth,
    language: ask.language,
    researcher: { id: profile.id, version: profile.version, name: profile.name },
    origin: { kind: ask.origin.kind, requestId: ask.id, ...(ask.origin.runId ? { runId: ask.origin.runId } : {}), ...(ask.origin.round !== undefined ? { round: ask.origin.round } : {}), ...(ask.origin.step ? { step: ask.origin.step } : {}), ...(ask.origin.refs?.length ? { refs: [...ask.origin.refs] } : {}), ...(ask.origin.saga ? { saga: ask.origin.saga } : {}), ...(ask.reason ? { reason: ask.reason } : {}), ...(ask.questions?.length ? { questions: [...ask.questions] } : {}) },
    ...(ask.intents?.length ? { intents: [...ask.intents] } : {}),
    ...(outcome.intentsResolved.length ? { intentsResolved: outcome.intentsResolved } : {}),
    ...(outcome.queries.length ? { queries: outcome.queries } : {}),
    ...(outcome.providersAllowed ? { providersAllowed: outcome.providersAllowed } : {}),
    ...(mode === "deep" ? { providers: [...new Set(outcome.providerUsage.filter((entry) => entry.status === "ok" && entry.resultCount > 0).map((entry) => entry.provider))] } : {}),
    ...(outcome.providerUsage.length ? { providerUsage: outcome.providerUsage.map((entry) => ({ ...entry })) } : {}),
    ...(outcome.pageFetch !== undefined ? { pageFetch: outcome.pageFetch } : {}),
    ...(outcome.internalSources ? { internalSources: outcome.internalSources } : {}),
    ...(outcome.secretsRead ? { secretsRead: true } : {}),
    route: { capability: profile.capability, ...(meter.models.length ? { models: [...meter.models] } : {}) },
    ...(outcome.sources.length ? { sources: outcome.sources } : {}),
    ...(outcome.unverifiedAddresses?.length ? { unverifiedAddresses: outcome.unverifiedAddresses } : {}),
    ...(outcome.uncertainties?.length ? { uncertainties: outcome.uncertainties } : {}),
    ...(outcome.errors?.length ? { errors: outcome.errors } : {}),
    ...(outcome.errorKind ? { errorKind: outcome.errorKind } : {}),
    ...(outcome.status !== "done" && outcome.problem ? { problem: outcome.problem } : {}),
    ...(ask.constraints?.length ? { constraints: [...ask.constraints] } : {}),
    ...(ask.output ? { output: ask.output } : {}),
    durationMs: usage.ms,
    calls: usage.calls,
    tokens: { input: usage.inputTokens, output: usage.outputTokens },
    ...(usage.requests ? { requests: usage.requests } : {}),
    cost: usage.cost,
    costKnown: usage.costKnown,
    ...(usage.currency ? { currency: usage.currency } : {}),
    ...(ask.relatedEntity ? { relatedEntity: ask.relatedEntity } : {}),
    ...(ask.deepenedFrom ? { deepenedFrom: ask.deepenedFrom } : {}),
    ...(ask.period ? { period: ask.period } : {}),
    ...(ask.place ? { place: ask.place } : {}),
  };
  const markdown = renderResearchReport(reportRecord, body);
  if (!ports.archive) return finish({ ...outcome, title }, { markdown });
  ports.onProgress?.("Saving the report…");
  const saved = await saveResearchReport(ports.archive, { date: createdAt, query: ask.query, content: markdown, message: `Add research: ${title}` });
  return finish({ ...outcome, title }, { markdown, path: saved.path, ...(saved.hash ? { hash: saved.hash } : {}) });
}
