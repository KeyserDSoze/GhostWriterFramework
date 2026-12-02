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
  pickAiRuntimeConfig,
  researchUrlProblem,
  runResearch,
  withoutBrowsingModels,
  type AiPort,
  type AiRuntimeConfig,
  type BookStore,
  type ResearchArchive,
  type ResearchArchiveEntry,
  type ResearchAsk,
  type ResearchIntent,
  type ResearchMode,
  type ResearchOriginKind,
  type ResearchKeys,
  type ResearchNetwork,
  type ResearchPort,
  type ResearchPorts,
  type ResearchRunResult,
  type ResearcherProfile,
} from "narrarium-engine";
import { assertAiApproved } from "./ai-approval.js";
import type { BookRegistry, BookRuntime } from "./books.js";
import type { DataDirectory } from "./config.js";
import { HttpError } from "./errors.js";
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

  /** One research of a book with one of its researchers (the General researcher by default). */
  async run(request: ServerResearchRequest, ask: ResearchAsk, researcherId = DEFAULT_RESEARCHER_ID): Promise<ResearchRunResult> {
    const researchers = await this.researchers(request.store, request.language);
    const profile = researchers.find((entry) => entry.id === researcherId);
    if (!profile) {
      return { status: "refused", mode: ask.mode ?? "deep", errorKind: "profile", problem: `there is no researcher ${researcherId} in this book`, sources: [], queries: [], intentsResolved: [], providerUsage: [], skipped: [], usage: { calls: 0, cost: null, costKnown: true, inputTokens: 0, outputTokens: 0, ms: 0 } };
    }
    return runResearch(profile, ask, this.ports(request));
  }

  /** The Researcher of the editorial runs this server drives: the engine's port over the same research (A72: the same run gives the same research on both hosts). */
  editorialPort(books: BookRegistry, bookId: string): ResearchPort {
    const runtime = () => books.get(bookId);
    return createResearchPort({
      profile: async (request) => {
        const researchers = await this.researchers(runtime().store, request.language);
        return researchers.find((entry) => entry.id === DEFAULT_RESEARCHER_ID) ?? researchers[0];
      },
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

/** A research asked through the API or the MCP, its fields checked: the question (at most 600 characters), sub-questions, context, mode, researcher, depth, intents. */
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
  return { ask: { query, ...(questions.length ? { questions } : {}), ...(context ? { context } : {}), ...(mode ? { mode } : {}), ...(depth ? { depth } : {}), ...(intents.length ? { intents } : {}) }, ...(researcher ? { researcher } : {}) };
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
 * `POST /api/v1/books/:id/research`: a research of the book made on this server for a client of the API (the web app paired with it), as the browser
 * makes one — the same researchers, modes and archive — but through this server's network (Brave Search with the owner's key, the pages of the
 * results). Its report is committed as the book's own commits are (`origin: author`: the author asked it through the app).
 */
export async function researchFromApi(research: ServerResearch, books: BookRegistry, runtime: BookRuntime, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const read = readResearchQuestion(body);
  if ("problem" in read) throw new HttpError(400, "invalid_request", read.problem);
  const language = typeof body.language === "string" && /^[a-z]{2,3}(?:-[A-Za-z0-9]+)?$/.test(body.language) ? body.language : "en";
  const store = runtime.store;
  const archive: BookStore = { list: () => store.list(), read: (path) => store.read(path), commit: (changes, message) => books.commitFiles(runtime, changes, message) };
  const result = await research.run({ bookId: runtime.book.bookId, store, archive: bookStoreResearchArchive(archive), language }, { ...read.ask, id: `rq-api-${Date.now().toString(36)}`, language, origin: { kind: "author" } }, read.researcher);
  return researchAnswer(result);
}
