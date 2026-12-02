import {
  AiUnavailableError,
  DEFAULT_RESEARCHER_ID,
  RESEARCH_INTENTS,
  RESEARCH_MODES,
  RESEARCH_ORIGIN_KINDS,
  bookInternalSources,
  bookStoreResearchArchive,
  filterResearchArchive,
  listResearchArchive,
  createFetchAi,
  createResearchPacer,
  createResearchPort,
  hasAiCandidates,
  loadBookResearchers,
  parseResearcher,
  pickAiRuntimeConfig,
  researchUrlProblem,
  RESEARCH_AI_CAPABILITY,
  RESEARCH_PROVIDER_IDS,
  RESEARCH_ROUTABLE_INTENTS,
  runResearch,
  withoutBrowsingModels,
  type AiPort,
  type AiRuntimeConfig,
  type BookStore,
  type ResearchArchive,
  type ResearchArchiveEntry,
  type ResearchHostCapabilities,
  type ResearchAsk,
  type ResearchIntent,
  type ResearchMode,
  type ResearchOriginKind,
  type ResearchKeys,
  type ResearchProviderId,
  type ResearchRoutableIntent,
  type ResearchRoutes,
  type ResearchNetwork,
  type ResearchPort,
  type ResearchPorts,
  type ResearchRunResult,
  type ResearcherProfile,
} from "narrarium-engine";
import { assertAiApproved } from "./ai-approval.js";
import type { BookRegistry, BookRuntime } from "./books.js";
import type { DataDirectory } from "./config.js";
import { HttpError, retryAfter } from "./errors.js";
import { ConcurrencyLimiter, WindowLimiter } from "./limits.js";
import { spendSettingsOf, type SpendLedger, type SpendScope } from "./spend.js";
import { SERVER_VERSION } from "./version.js";

/**
 * The Deep Research of the personal server (D17, A72): the engine's research — the same researchers, router, providers, modes and archive as the
 * browser — with what only the server has: its guarded network (approved origins only, every name resolved and refused when it is private, no redirect
 * followed), which reaches what a browser cannot (Brave Search, whose key never leaves this server, and the pages of the results), the owner's switch
 * and caps on AI spending, and the books' working copies. Nothing here searches by itself: the engine asks, through `ResearchNetwork`.
 */

/**
 * The origins a research may reach while it runs, approved for the time of each request and no longer: the providers' APIs and the public page of a
 * result. The server's outbound network adds them to the owner's approved list (`allowedBases`), so its own checks still apply to every request —
 * the address resolved and pinned, a private one refused, a redirect never followed — and nothing outside a research is ever approved by it.
 */
export class ResearchEgress {
  private readonly active = new Map<string, number>();

  /** The origins approved right now (each while one of its requests is in flight). */
  origins(): string[] {
    return [...this.active.keys()];
  }

  async through<T>(url: string, work: () => Promise<T>): Promise<T> {
    const origin = new URL(url).origin;
    this.active.set(origin, (this.active.get(origin) ?? 0) + 1);
    try {
      return await work();
    } finally {
      const left = (this.active.get(origin) ?? 1) - 1;
      if (left > 0) this.active.set(origin, left);
      else this.active.delete(origin);
    }
  }
}

/**
 * Who asks, on every request of a research from this server: Wikimedia answers 429 to a generic agent (Node's own), and its policy asks a client to
 * say who it is. A browser sends its own and cannot send another.
 */
export const RESEARCH_USER_AGENT = `Narrarium-DeepResearch/${SERVER_VERSION} (narrarium-server; +https://narrarium.net)`;

/**
 * The research network of the server: an address the engine's check refuses (`researchUrlProblem`: a local, private or numeric host, a port, credentials)
 * is never asked, nor approved; any other is asked through the server's outbound fetch with its origin approved for that request only.
 */
export function serverResearchNetwork(egress: ResearchEgress, fetchImpl: (url: string, init?: RequestInit) => Promise<Response> = (url, init) => globalThis.fetch(url, init)): ResearchNetwork {
  return {
    environment: "server",
    pageFetch: true,
    async fetch(url, init) {
      const problem = researchUrlProblem(url);
      if (problem) throw new TypeError(`This address is not read by a research: ${problem}.`);
      const headers = new Headers(init?.headers ?? {});
      if (!headers.has("user-agent")) headers.set("user-agent", RESEARCH_USER_AGENT);
      return egress.through(url, () => fetchImpl(url, { ...(init as RequestInit), headers }));
    },
  };
}

/** The keys of the research providers this server holds: its owner sets them in its environment (they are never sent to the browser). */
export function serverResearchKeys(env: NodeJS.ProcessEnv = process.env): ResearchKeys {
  const value = (name: string) => env[name]?.trim() || undefined;
  return { ...(value("NARRARIUM_BRAVE_API_KEY") ? { brave: value("NARRARIUM_BRAVE_API_KEY") } : {}), ...(value("NARRARIUM_TAVILY_API_KEY") ? { tavily: value("NARRARIUM_TAVILY_API_KEY") } : {}) };
}

export interface ServerResearchOptions {
  data: DataDirectory;
  spend: SpendLedger;
  /** A fixed AI port (tests), as the books have; otherwise the AI configuration saved on the server. */
  ai?: AiPort;
  egress: ResearchEgress;
  /** The fetch the research goes through (tests); otherwise the process's, which the server's outbound guard replaces. */
  fetch?: (url: string, init?: RequestInit) => Promise<Response>;
  keys?: () => ResearchKeys;
}

/** What a research of a book is made with on this server. */
export interface ServerResearchRequest {
  bookId: string;
  store: BookStore;
  /** Where the report goes (absent: the book's store, committed as the book's own commits are). */
  archive?: ResearchArchive;
  language: string;
  /** The author asked it (the API of the paired app, a client of the MCP the author authorised): a researcher that waits for an authorisation has it. The Director's requests have not. */
  approved?: boolean;
  signal?: AbortSignal;
  onProgress?: (text: string) => void;
  /** The longest the research may take here (the researcher's own limit when it is shorter). */
  maxMs?: number;
  /** The most model calls it may make (what the run that asks it has left; the researcher's own limit when it is lower). */
  maxCalls?: number;
  /** The author's order of the providers for each kind of source (the web app's Settings › Deep Search). */
  routes?: ResearchRoutes;
}

export class ServerResearch {
  private readonly egress: ResearchEgress;

  constructor(private readonly options: ServerResearchOptions) {
    this.egress = options.egress;
  }

  /**
   * The AI port of a research, in the order of the books' own calls: the owner's switch and caps, the saved configuration, the approval of every endpoint
   * the call can reach, the engine's client counting every attempt. `noWeb`: the configuration without the models that browse the web on their own (an
   * AI-only research: such a model is never a candidate, fallbacks included).
   */
  aiPort(bookId: string, noWeb: boolean): AiPort {
    return {
      complete: async (request) => {
        const { spend, data } = this.options;
        const runId = spend.activeRun(bookId);
        const scope: SpendScope | undefined = runId ? { bookId, runId } : undefined;
        spend.assertAllowed(spendSettingsOf(data.config), scope);
        if (this.options.ai) return this.options.ai.complete(request);
        const { config: saved } = await data.aiConfig();
        const config: AiRuntimeConfig = noWeb ? pickAiRuntimeConfig(withoutBrowsingModels(saved).settings) : saved;
        if (!hasAiCandidates(config, request.capability)) throw new AiUnavailableError(request.capability, noWeb ? `No AI model that does not browse the web on its own is configured for the "${request.capability}" task: an AI-only research cannot run.` : undefined);
        assertAiApproved(config, request.capability, data.config.allowedAiBases);
        return createFetchAi(config, { onAttemptEnd: (end) => spend.record(end, scope) }).complete(request);
      },
    };
  }

  network(): ResearchNetwork {
    return serverResearchNetwork(this.egress, this.options.fetch);
  }

  ports(request: ServerResearchRequest): ResearchPorts {
    return {
      ai: this.aiPort(request.bookId, false),
      // With a fixed AI port (tests) the configuration cannot be filtered: the engine's check of the model that answered still refuses one that browses.
      noWebAi: this.aiPort(request.bookId, true),
      network: this.network(),
      internal: bookInternalSources(request.store),
      archive: request.archive ?? bookStoreResearchArchive(request.store),
      keys: (this.options.keys ?? serverResearchKeys)(),
      ...(request.routes ? { routes: request.routes } : {}),
      pacer: createResearchPacer(),
      approved: request.approved !== false,
      ...(request.signal ? { signal: request.signal } : {}),
      ...(request.onProgress ? { onProgress: request.onProgress } : {}),
    };
  }

  /** The researchers of a book: the built-in ones in its language and its `researchers/*.md`. */
  researchers(store: BookStore, language: string): Promise<ResearcherProfile[]> {
    return loadBookResearchers(store, language);
  }

  /**
   * One research of a book with one of its researchers (the General researcher by default), or with the researcher the client resolved (`given`: one of the
   * author's account or of the saga, which the server's copy of the book does not have).
   */
  async run(request: ServerResearchRequest, ask: ResearchAsk, researcherId = DEFAULT_RESEARCHER_ID, given?: ResearcherProfile): Promise<ResearchRunResult> {
    const researchers = given ? [given] : await this.researchers(request.store, request.language);
    const found = researchers.find((entry) => entry.id === researcherId);
    if (!found) {
      return { status: "refused", mode: ask.mode ?? "deep", errorKind: "profile", problem: `there is no researcher ${researcherId} in this book`, sources: [], queries: [], intentsResolved: [], providerUsage: [], skipped: [], usage: { calls: 0, cost: null, costKnown: true, inputTokens: 0, outputTokens: 0, ms: 0 } };
    }
    const limits = {
      ...found.limits,
      ...(request.maxMs !== undefined && request.maxMs < found.limits.timeoutMs ? { timeoutMs: request.maxMs } : {}),
      ...(request.maxCalls !== undefined && request.maxCalls < found.limits.maxCalls ? { maxCalls: request.maxCalls } : {}),
    };
    const profile = { ...found, limits };
    return runResearch(profile, ask, this.ports(request));
  }

  /**
   * What this server can do for a research, as the Director's choice and the policy read it: a network that reads pages, the book's sources, the keys
   * its owner set, and a model without the web when the saved configuration has one for the researchers' task.
   */
  async hostCapabilities(): Promise<ResearchHostCapabilities> {
    const keys = (this.options.keys ?? serverResearchKeys)();
    let noWebAi = true;
    if (!this.options.ai) {
      const { config: saved } = await this.options.data.aiConfig();
      noWebAi = hasAiCandidates(pickAiRuntimeConfig(withoutBrowsingModels(saved).settings), RESEARCH_AI_CAPABILITY);
    }
    return { environment: "server", network: true, pageFetch: true, internal: true, noWebAi, keys: { brave: Boolean(keys.brave), tavily: Boolean(keys.tavily) } };
  }

  /**
   * The Researchers of the editorial runs this server drives: the engine's port over the same research (A72: the same run gives the same research on both
   * hosts), with the researchers of the book for the Director's choice and what this server can serve of each.
   */
  editorialPort(books: BookRegistry, bookId: string): ResearchPort {
    const runtime = () => books.get(bookId);
    return createResearchPort({
      researchers: (language) => this.researchers(runtime().store, language),
      host: () => this.hostCapabilities(),
      ports: (request) => {
        const book = runtime();
        // The report is committed as the book's own commits are (a GitHub book is published after it).
        const archive: BookStore = { list: () => book.store.list(), read: (path) => book.store.read(path), commit: (changes, message) => books.commitFiles(book, changes, message) };
        return this.ports({ bookId, store: book.store, archive: bookStoreResearchArchive(archive), language: request.language, approved: false });
      },
    });
  }
}

const attached = new WeakMap<BookRegistry, ServerResearch>();

/** Ties the research of a server to its books, for the tools of the books' MCP. */
export function attachServerResearch(books: BookRegistry, research: ServerResearch): void {
  attached.set(books, research);
}

/** The research of the server that holds these books (absent from a server made without one). */
export function serverResearchOf(books: BookRegistry): ServerResearch | undefined {
  return attached.get(books);
}

const RESEARCH_DEPTHS = ["low", "medium", "high"] as const;

const shortField = (value: unknown, max = 300): string => (typeof value === "string" ? value.trim().slice(0, max) : "");

/**
 * A research asked through the API or the MCP, its fields checked: the question (at most 600 characters), sub-questions, context, mode, researcher,
 * depth, intents, and the structured fields of a request (§12: period, place, spoiler and privacy constraints, output wanted).
 */
export function readResearchQuestion(body: Record<string, unknown>): { ask: Omit<ResearchAsk, "id" | "language" | "origin">; researcher?: string } | { problem: string } {
  const query = typeof body.query === "string" ? body.query.trim() : "";
  if (!query) return { problem: "`query` is the question of the research: a text." };
  if (query.length > 600) return { problem: "`query` is longer than 600 characters." };
  const questions = Array.isArray(body.questions) ? body.questions.filter((entry): entry is string => typeof entry === "string" && Boolean(entry.trim())).map((entry) => entry.trim().slice(0, 600)) : [];
  if (questions.length > 6) return { problem: "`questions` has more than 6 sub-questions." };
  const context = typeof body.context === "string" ? body.context.trim().slice(0, 800) : "";
  const mode = (RESEARCH_MODES as readonly unknown[]).includes(body.mode) ? body.mode as ResearchMode : undefined;
  if (body.mode !== undefined && !mode) return { problem: `\`mode\` is one of ${RESEARCH_MODES.join(", ")}.` };
  const depth = (RESEARCH_DEPTHS as readonly unknown[]).includes(body.depth) ? body.depth as (typeof RESEARCH_DEPTHS)[number] : undefined;
  if (body.depth !== undefined && !depth) return { problem: "`depth` is low, medium or high." };
  const intents = Array.isArray(body.intents) ? body.intents.filter((entry): entry is ResearchIntent => (RESEARCH_INTENTS as readonly unknown[]).includes(entry)) : [];
  const researcher = typeof body.researcher === "string" && body.researcher.trim() ? body.researcher.trim() : undefined;
  const constraints = Array.isArray(body.constraints) ? body.constraints.map((entry) => shortField(entry)).filter(Boolean).slice(0, 6) : [];
  const period = shortField(body.period);
  const place = shortField(body.place);
  const output = shortField(body.output, 800);
  const reason = shortField(body.reason, 800);
  return { ask: { query, ...(questions.length ? { questions } : {}), ...(context ? { context } : {}), ...(reason ? { reason } : {}), ...(period ? { period } : {}), ...(place ? { place } : {}), ...(constraints.length ? { constraints } : {}), ...(output ? { output } : {}), ...(mode ? { mode } : {}), ...(depth ? { depth } : {}), ...(intents.length ? { intents } : {}) }, ...(researcher ? { researcher } : {}) };
}

const REQUEST_ID = /^rq-[A-Za-z0-9][A-Za-z0-9-]{0,95}$/;
const RUN_ID = /^run-[A-Za-z0-9][A-Za-z0-9-]{0,95}$/;
const STEP_KEY = /^r\d{1,3}:[a-z-]{2,24}:[a-z-]{2,24}:[A-Za-z0-9:._-]{1,120}$/;
const BOOK_REF = /^[a-z][a-z-]{1,30}:[\p{L}\p{N}:/._-]{1,200}$/u;

/**
 * Who asked a research through the API (B44: the web app's correlation): the author (default), the Copilot, or the Director of a run the app drives,
 * with the run, its round, the step and the references of the book; and the request's own id, so that the same request asked again is answered
 * with the report it already has. Anything that is not one of these is refused.
 */
export function readResearchOrigin(body: Record<string, unknown>): { requestId?: string; origin: ResearchAsk["origin"] } | { problem: string } {
  const requestId = body.requestId === undefined ? undefined : typeof body.requestId === "string" && REQUEST_ID.test(body.requestId) ? body.requestId : null;
  if (requestId === null) return { problem: "`requestId` is a request id (rq-…)." };
  if (body.origin === undefined) return { ...(requestId ? { requestId } : {}), origin: { kind: "author" } };
  const origin = body.origin && typeof body.origin === "object" && !Array.isArray(body.origin) ? body.origin as Record<string, unknown> : null;
  const kind = origin?.kind;
  if (!origin || (kind !== "author" && kind !== "copilot" && kind !== "director")) return { problem: "`origin.kind` is author, copilot or director." };
  if (origin.runId !== undefined && !(typeof origin.runId === "string" && RUN_ID.test(origin.runId))) return { problem: "`origin.runId` is an editorial run id (run-…)." };
  if (origin.round !== undefined && !(Number.isSafeInteger(origin.round) && (origin.round as number) >= 1 && (origin.round as number) <= 100)) return { problem: "`origin.round` is a round number." };
  if (origin.step !== undefined && !(typeof origin.step === "string" && STEP_KEY.test(origin.step))) return { problem: "`origin.step` is the key of a step of the run." };
  const refs = Array.isArray(origin.refs) ? origin.refs : [];
  if (refs.length > 20 || !refs.every((ref) => typeof ref === "string" && BOOK_REF.test(ref))) return { problem: "`origin.refs` are references of the book (chapter:…, scene:…), at most 20." };
  return {
    ...(requestId ? { requestId } : {}),
    origin: { kind, ...(typeof origin.runId === "string" ? { runId: origin.runId } : {}), ...(typeof origin.round === "number" ? { round: origin.round } : {}), ...(typeof origin.step === "string" ? { step: origin.step } : {}), ...(refs.length ? { refs: refs as string[] } : {}) },
  };
}

/** The research a client may ask through the API at most per minute, the researches a book makes at the same time, and the longest one (B48). */
export const RESEARCH_API_PER_MINUTE = 6;
export const RESEARCH_API_IN_FLIGHT_PER_BOOK = 1;
export const RESEARCH_API_MAX_MS = 240_000;

/**
 * The limits of the research route (B48): a book researches one question at a time (another one is refused while it runs: `research_busy`), and a
 * client asks at most `RESEARCH_API_PER_MINUTE` researches a minute (`rate_limit`, with when to try again). Both in memory, both refused with 429.
 */
export class ResearchApiGate {
  private readonly window: WindowLimiter;
  private readonly flights = new ConcurrencyLimiter(RESEARCH_API_IN_FLIGHT_PER_BOOK);

  constructor(options: { perMinute?: number; now?: () => number } = {}) {
    this.window = new WindowLimiter({ max: options.perMinute ?? RESEARCH_API_PER_MINUTE, windowMs: 60_000, ...(options.now ? { now: options.now } : {}) });
  }

  /** Takes the book for one research of `clientId`: the function that gives it back, or a refusal. */
  enter(clientId: string, bookId: string): () => void {
    const leave = this.flights.enter(bookId);
    if (!leave) throw new HttpError(429, "research_busy", "This book is already making a research: wait for it to end and try again.", retryAfter(5_000));
    const verdict = this.window.hit(clientId);
    if (!verdict.allowed) {
      leave();
      throw new HttpError(429, "rate_limit", `Too many researches: at most ${RESEARCH_API_PER_MINUTE} a minute.`, retryAfter(verdict.retryAfterMs));
    }
    return leave;
  }
}

/** What a research answers to a client (the API and the MCP): its status and why, its report, its sources, the providers and what it cost. */
export function researchAnswer(result: ResearchRunResult): Record<string, unknown> {
  return {
    status: result.status,
    mode: result.mode,
    ...(result.problem ? { problem: result.problem } : {}),
    ...(result.errorKind ? { errorKind: result.errorKind } : {}),
    ...(result.path ? { path: result.path } : {}),
    ...(result.title ? { title: result.title } : {}),
    sources: result.sources,
    providers: result.providerUsage.map((entry) => ({ provider: entry.provider, status: entry.status, results: entry.resultCount, ...(entry.error ? { error: entry.error } : {}) })),
    ...(result.skipped.length ? { notUsed: result.skipped } : {}),
    calls: result.usage.calls,
    cost: result.usage.cost,
    ...(result.usage.requests ? { requests: result.usage.requests } : {}),
  };
}

/** The archive of a book as `GET /api/v1/books/:id/research` lists it, with the filters of its query string. */
export async function researchArchiveList(store: BookStore, query: URLSearchParams): Promise<{ total: number; reports: ResearchArchiveEntrySummary[] }> {
  const pick = (name: string) => query.get(name)?.trim() || undefined;
  const mode = pick("mode");
  const origin = pick("origin");
  const status = pick("status");
  const entries = filterResearchArchive(await listResearchArchive(bookStoreResearchArchive(store)), {
    ...(mode && (RESEARCH_MODES as readonly string[]).includes(mode) ? { mode: mode as ResearchMode } : {}),
    ...(origin && (RESEARCH_ORIGIN_KINDS as readonly string[]).includes(origin) ? { origin: origin as ResearchOriginKind } : {}),
    ...(status === "done" || status === "insufficient" || status === "failed" ? { status } : {}),
    ...(pick("researcher") ? { researcher: pick("researcher") } : {}),
    ...(pick("run") ? { run: pick("run") } : {}),
    ...(pick("ref") ? { ref: pick("ref") } : {}),
    ...(pick("text") ? { text: pick("text") } : {}),
  });
  const limit = Math.min(500, Math.max(1, Number(query.get("limit")) || 100));
  return { total: entries.length, reports: entries.slice(0, limit).map(researchEntrySummary) };
}

export type ResearchArchiveEntrySummary = Record<string, unknown>;

/** A report of the archive in a list of a client: what it is, who asked, what it rests on. */
export function researchEntrySummary(entry: ResearchArchiveEntry): ResearchArchiveEntrySummary {
  return {
    path: entry.path,
    title: entry.title,
    query: entry.query,
    createdAt: entry.createdAt,
    kind: entry.kind,
    mode: entry.mode,
    status: entry.status,
    verified: entry.verified,
    ...(entry.researcher ? { researcher: entry.researcher.id } : {}),
    origin: entry.origin.kind,
    ...(entry.origin.runId ? { runId: entry.origin.runId } : {}),
    ...(entry.origin.refs.length ? { refs: entry.origin.refs } : {}),
    sources: entry.sources.length,
    ...(entry.deepenedFrom ? { deepenedFrom: entry.deepenedFrom } : {}),
  };
}

/**
 * The author's order of the providers a client sends with a research (`routes`: for each kind of source, the primary and the fallbacks), checked: only
 * the kinds and the providers the research has. It orders the providers a researcher allows; it never adds one.
 */
export function readResearchRoutes(value: unknown): ResearchRoutes | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "object" || Array.isArray(value)) throw new HttpError(400, "invalid_request", "`routes` gives, for each kind of source, `{ primary, fallbacks }`.");
  const routes: ResearchRoutes = {};
  for (const [intent, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!(RESEARCH_ROUTABLE_INTENTS as readonly string[]).includes(intent)) throw new HttpError(400, "invalid_request", `\`routes\` has no kind of source «${intent.slice(0, 40)}».`);
    const route = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as { primary?: unknown; fallbacks?: unknown } : null;
    const provider = (entry: unknown): ResearchProviderId => {
      if (typeof entry !== "string" || !(RESEARCH_PROVIDER_IDS as readonly string[]).includes(entry)) throw new HttpError(400, "invalid_request", `\`routes.${intent}\` names a provider the research does not have.`);
      return entry as ResearchProviderId;
    };
    if (!route) throw new HttpError(400, "invalid_request", `\`routes.${intent}\` is \`{ primary, fallbacks }\`.`);
    const fallbacks = Array.isArray(route.fallbacks) ? route.fallbacks.slice(0, RESEARCH_PROVIDER_IDS.length).map(provider) : [];
    routes[intent as ResearchRoutableIntent] = { ...(route.primary !== undefined ? { primary: provider(route.primary) } : {}), fallbacks };
  }
  return routes;
}

/** The longest researcher file a client may send with a research. */
const RESEARCHER_FILE_MAX_CHARS = 32_000;

/**
 * The researcher a client sends with a research (`researcherFile`: one of the author's account or of the saga, which the book on this server does not have),
 * read as a file of the book is read: it must be the researcher the request names, and a file with problems is refused. Absent: the book's own.
 */
export function researcherOfFile(text: unknown, id: string): ResearcherProfile | undefined {
  if (text === undefined || text === null) return undefined;
  if (typeof text !== "string" || !text.trim() || text.length > RESEARCHER_FILE_MAX_CHARS) throw new HttpError(400, "invalid_request", "`researcherFile` is the file of a researcher, at most 32,000 characters.");
  const profile = parseResearcher(text, { source: "run" });
  if (profile.id !== id) throw new HttpError(400, "invalid_request", `\`researcherFile\` is the researcher ${profile.id}, not ${id}.`);
  if (profile.warnings?.length) throw new HttpError(400, "invalid_request", `The researcher's file has problems: ${profile.warnings.join("; ")}`);
  return profile;
}

/** What the archive keeps for a request id, as the route answers it when the same request is asked again: the report (or its record), never a second research. */
function adoptedAnswer(entry: ResearchArchiveEntry, requestId: string): Record<string, unknown> {
  return {
    status: entry.status,
    mode: entry.mode,
    requestId,
    adopted: true,
    path: entry.path,
    title: entry.title,
    ...(entry.problem ? { problem: entry.problem } : {}),
    ...(entry.errorKind ? { errorKind: entry.errorKind } : {}),
    ...(entry.researcher ? { researcher: entry.researcher.id } : {}),
    sources: entry.sources,
    providers: [],
    calls: entry.usage?.calls ?? 0,
    cost: entry.cost ?? null,
    markdown: entry.markdown,
  };
}

/**
 * `POST /api/v1/books/:id/research`: a research of the book made on this server for a client of the API (the web app paired with it), as the browser
 * makes one — the same researchers, modes and archive — but through this server's network (Brave Search with the owner's key, the pages of the
 * results). Its report is committed as the book's own commits are. The client may say who asked (the author by default, the Copilot, or the Director
 * of a run it drives) and the request's id: the report records them, and the same request asked again is answered with what the archive has for it.
 * One research at a time per book, a few a minute per client, never longer than `RESEARCH_API_MAX_MS` (B48); a client that goes away stops it.
 */
export async function researchFromApi(research: ServerResearch, books: BookRegistry, runtime: BookRuntime, body: Record<string, unknown>, context: { clientId: string; gate: ResearchApiGate; signal?: AbortSignal }): Promise<Record<string, unknown>> {
  const read = readResearchQuestion(body);
  if ("problem" in read) throw new HttpError(400, "invalid_request", read.problem);
  const who = readResearchOrigin(body);
  if ("problem" in who) throw new HttpError(400, "invalid_request", who.problem);
  const language = typeof body.language === "string" && /^[a-z]{2,3}(?:-[A-Za-z0-9]+)?$/.test(body.language) ? body.language : "en";
  const leave = context.gate.enter(context.clientId, runtime.book.bookId);
  try {
    const store = runtime.store;
    if (who.requestId) {
      const [kept] = filterResearchArchive(await listResearchArchive(bookStoreResearchArchive(store)), { requestId: who.requestId });
      if (kept) return adoptedAnswer(kept, who.requestId);
    }
    const archive: BookStore = { list: () => store.list(), read: (path) => store.read(path), commit: (changes, message) => books.commitFiles(runtime, changes, message) };
    const id = who.requestId ?? `rq-api-${Date.now().toString(36)}`;
    // The author (or the Copilot for her) authorises what she asks; the Director's request does not authorise a researcher that waits for her.
    const budget = body.budget && typeof body.budget === "object" ? Number((body.budget as Record<string, unknown>).maxCalls) : Number.NaN;
    const maxCalls = Number.isSafeInteger(budget) && budget >= 0 ? budget : undefined;
    if (maxCalls === 0) return { status: "failed", mode: read.ask.mode ?? "deep", requestId: id, errorKind: "budget", problem: "the run has no model calls left for this research", sources: [], providers: [], calls: 0, cost: 0 };
    const given = researcherOfFile(body.researcherFile, read.researcher ?? DEFAULT_RESEARCHER_ID);
    const routes = readResearchRoutes(body.routes);
    const result = await research.run({ bookId: runtime.book.bookId, store, archive: bookStoreResearchArchive(archive), language, approved: who.origin.kind !== "director", ...(context.signal ? { signal: context.signal } : {}), maxMs: RESEARCH_API_MAX_MS, ...(maxCalls !== undefined ? { maxCalls } : {}), ...(routes ? { routes } : {}) }, { ...read.ask, id, language, origin: who.origin }, read.researcher, given);
    return { ...researchAnswer(result), requestId: id, ...(result.markdown ? { markdown: result.markdown } : {}) };
  } finally {
    leave();
  }
}
