import { slugifyAny } from "../book/paths.js";
import { BookConflictError, isBookConflictError, type BookStore } from "../book/store.js";
import { RESEARCH_REUSE_MAX_DAYS, type ResearchDepth, type ResearchReport } from "../editorial/research.js";
import { parseMarkdown, renderMarkdown } from "../markdown/frontmatter.js";
import { RESEARCH_ERROR_KINDS, RESEARCH_MODES, RESEARCH_ORIGIN_KINDS, type ResearchErrorKind, type ResearchMode, type ResearchOriginKind, type ResearchRunStatus, type ResearchSourceRecord } from "./types.js";

/**
 * The one archive of the research (`research/`, §13): every mode, every origin, a name of its own for every report. A report is created where nothing
 * is (create-only: a name taken meanwhile takes the next `-N`), never written over another — the deepening of a report is a new report that says what
 * it deepens. The snapshots the MCP writes in `research/wikipedia/` are part of it. The reports of before (schema 1) are read as they are.
 */

/** The schema of the reports this engine writes: 2 (mode, status, researcher, origin, queries, allowed and used providers, sources with their access). */
export const RESEARCH_ARCHIVE_SCHEMA = 2;
export const RESEARCH_DIRECTORY = "research";

/** Where the archive lives, as a host lends it: list its reports, read one, create one where nothing is (`BookConflictError` when the name is taken). */
export interface ResearchArchive {
  list(): Promise<string[]>;
  read(path: string): Promise<{ content: string; hash?: string } | null>;
  create(path: string, content: string, message: string): Promise<{ hash?: string }>;
}

/** A report of the archive: `research/<name>.md`, or a snapshot of `research/wikipedia/` (one level of language folders allowed). */
export function isResearchArchivePath(path: string): boolean {
  return /^research\/[^/]+\.md$/.test(path) || /^research\/wikipedia\/(?:[a-z]{2,3}(?:-[a-z0-9]+)?\/)?[^/]+\.md$/i.test(path);
}

/** The archive over a book's store: its research files, and a commit that creates a report only where nothing is. */
export function bookStoreResearchArchive(store: BookStore): ResearchArchive {
  return {
    async list() {
      return (await store.list()).map((entry) => entry.path).filter(isResearchArchivePath).sort();
    },
    async read(path) {
      const file = await store.read(path);
      return file ? { content: file.content, hash: file.hash } : null;
    },
    async create(path, content, message) {
      await store.commit([{ path, content, expectedHash: null }], message);
      const written = await store.read(path);
      return written ? { hash: written.hash } : {};
    },
  };
}

/** The name of a report from its question: readable, never empty (a question in a script without a Latin reading gets a stable code). */
export function researchSlug(query: string): string {
  return slugifyAny(query, "research", true).slice(0, 60).replace(/-+$/g, "") || "research";
}

/**
 * Saves a new report under `research/<date>-<slug>.md`, or `-2`, `-3`… when the name is taken — also when another device takes it meanwhile (the
 * create fails with a conflict and the next name is tried). Never writes over a report.
 */
export async function saveResearchReport(archive: ResearchArchive, input: { date: Date; query: string; content: string; message: string }): Promise<{ path: string; hash?: string }> {
  const base = `${input.date.toISOString().slice(0, 10)}-${researchSlug(input.query)}`;
  // A name refused by a conflict is taken even when the listing does not show it yet (a host that cannot list its archive, another device).
  const refused = new Set<string>();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const taken = new Set([...await archive.list(), ...refused]);
    let path = `${RESEARCH_DIRECTORY}/${base}.md`;
    for (let index = 2; taken.has(path); index += 1) {
      if (index > 999) throw new Error(`There are too many reports named ${base}.`);
      path = `${RESEARCH_DIRECTORY}/${base}-${index}.md`;
    }
    try {
      const written = await archive.create(path, input.content, input.message);
      return { path, ...(written.hash ? { hash: written.hash } : {}) };
    } catch (error) {
      if (!isBookConflictError(error)) throw error;
      refused.add(path);
    }
  }
  throw new BookConflictError(`The report could not be saved: the names ${base}… kept being taken.`);
}

/** Everything a report records (§13): what is rendered as its frontmatter. Absent values are left out of the file. */
export interface ResearchReportRecord {
  title: string;
  query: string;
  createdAt: string;
  mode: ResearchMode;
  status: Exclude<ResearchRunStatus, "unavailable" | "refused">;
  depth?: ResearchDepth;
  language: string;
  researcher: { id: string; version: number; name: string };
  origin: { kind: ResearchOriginKind; requestId: string; runId?: string; round?: number; step?: string; refs?: string[]; saga?: string; reason?: string; questions?: string[] };
  intents?: string[];
  intentsResolved?: string[];
  queries?: string[];
  providersAllowed?: string[];
  providers?: string[];
  providerUsage?: Array<Record<string, unknown>>;
  pageFetch?: boolean;
  internalSources?: string[];
  secretsRead?: boolean;
  route?: { capability: string; models?: string[] };
  sources?: ResearchSourceRecord[];
  unverifiedAddresses?: string[];
  uncertainties?: string[];
  errors?: string[];
  /** Why a research that failed failed, as a code (`offline`, `rate-limited`, `timeout`…), and in words. */
  errorKind?: ResearchErrorKind;
  problem?: string;
  /** The spoiler and privacy constraints it kept, and the output asked. */
  constraints?: string[];
  output?: string;
  durationMs?: number;
  calls?: number;
  tokens?: { input: number; output: number };
  /** HTTP requests through the host's network (the providers' APIs and the pages read). */
  requests?: number;
  cost?: number | null;
  costKnown?: boolean;
  currency?: string;
  relatedEntity?: { id: string; type: string };
  deepenedFrom?: string;
  period?: string;
  place?: string;
}

/** The text of a report: its v2 frontmatter (with the keys of schema 1 the readers of before know) and its body. */
export function renderResearchReport(record: ResearchReportRecord, body: string): string {
  const frontmatter: Record<string, unknown> = {
    type: "research",
    schema: RESEARCH_ARCHIVE_SCHEMA,
    title: record.title,
    createdAt: record.createdAt,
    updatedAt: record.createdAt,
    query: record.query,
    mode: record.mode,
    status: record.status,
    ...(record.mode === "ai-only" ? { verified: false } : {}),
    ...(record.mode === "deep" ? { sourceMode: record.intentsResolved?.length === 1 && record.intentsResolved[0] === "encyclopedia" ? "wikipedia" : "internet" } : {}),
    depth: record.depth,
    language: record.language,
    researcher: record.researcher.id,
    researcher_version: record.researcher.version,
    researcher_name: record.researcher.name,
    origin: record.origin.kind,
    request_id: record.origin.requestId,
    run_id: record.origin.runId,
    round: record.origin.round,
    step: record.origin.step,
    scope_refs: record.origin.refs,
    saga: record.origin.saga,
    reason: record.origin.reason,
    questions: record.origin.questions,
    period: record.period,
    place: record.place,
    intents: record.intents,
    intents_resolved: record.intentsResolved,
    queries: record.queries,
    providers_allowed: record.providersAllowed,
    providers: record.providers,
    providerUsage: record.providerUsage,
    page_fetch: record.pageFetch,
    internal_sources: record.internalSources,
    ...(record.secretsRead ? { secrets_read: true, visibility: "author-only" } : {}),
    route: record.route,
    sources: record.sources?.map((source) => Object.fromEntries(Object.entries(source).filter(([, value]) => value !== undefined && value !== ""))),
    unverified_addresses: record.unverifiedAddresses,
    uncertainties: record.uncertainties,
    errors: record.errors,
    error_kind: record.errorKind,
    problem: record.problem,
    constraints: record.constraints,
    output: record.output,
    duration_ms: record.durationMs,
    calls: record.calls,
    tokens: record.tokens,
    network_requests: record.requests,
    // `costEur` is the key the reports of before used for the cost (in the currency of the settings, whatever its name says).
    costEur: record.cost ?? undefined,
    cost_known: record.costKnown === false ? false : undefined,
    currency: record.currency,
    relatedEntityId: record.relatedEntity?.id,
    relatedEntityType: record.relatedEntity?.type,
    deepened_from: record.deepenedFrom,
  };
  return renderMarkdown(frontmatter, body);
}

/** A report of the archive as the hosts list, filter and explain it, from any schema (1, 2, or a snapshot of the MCP). */
export interface ResearchArchiveEntry {
  path: string;
  kind: "report" | "snapshot";
  schema: number;
  title: string;
  query: string;
  createdAt: string;
  updatedAt?: string;
  mode: ResearchMode;
  status: Exclude<ResearchRunStatus, "unavailable" | "refused">;
  /** `false` for an AI-only report: an analysis of the model, not verified against external sources. */
  verified: boolean;
  depth?: ResearchDepth;
  language?: string;
  researcher?: { id: string; version?: number; name?: string };
  origin: { kind: ResearchOriginKind; requestId?: string; runId?: string; round?: number; step?: string; refs: string[]; saga?: string; reason?: string; questions: string[] };
  providers: string[];
  sources: ResearchSourceRecord[];
  unverifiedAddresses: string[];
  deepenedFrom?: string;
  cost?: number;
  currency?: string;
  /** Why a research that failed failed, when the report says it (as a code, and in words). */
  errorKind?: ResearchErrorKind;
  problem?: string;
  /** What the research spent, as its report records it (a run that adopts the report counts it from here). */
  usage?: { calls: number; inputTokens?: number; outputTokens?: number; costKnown: boolean; requests?: number; durationMs?: number };
  secretsRead: boolean;
  markdown: string;
  hash?: string;
}

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : typeof value === "number" && Number.isFinite(value) ? String(value) : "");
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.map(text).filter(Boolean) : typeof value === "string" && value.trim() ? [value.trim()] : []);

function sourcesOf(value: unknown): ResearchSourceRecord[] {
  if (!Array.isArray(value)) return [];
  const out: ResearchSourceRecord[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const source: ResearchSourceRecord = { title: text(record.title) || text(record.url) || text(record.path) };
    for (const key of ["url", "path", "hash", "provider", "accessed", "fetch"] as const) if (text(record[key])) source[key] = text(record[key]);
    const content = text(record.content);
    if (content === "provider-text" || content === "page" || content === "snippet" || content === "book") source.content = content;
    if (source.title) out.push(source);
  }
  return out;
}

/**
 * A report of the archive read from its text, whatever its schema: a report of before (no `schema`: a deep research of the author unless it says
 * another origin), a v2 report, a snapshot of `research/wikipedia/` (`type: research-note`: one source, written by the MCP). `null` for a report whose
 * frontmatter cannot be read — it is left out and never rewritten.
 */
export function readResearchArchiveEntry(path: string, content: string, hash?: string): ResearchArchiveEntry | null {
  const document = parseMarkdown(content);
  if (document.error) return null;
  const front = document.frontmatter;
  const snapshot = front.type === "research-note" || /^research\/wikipedia\//.test(path);
  const schema = typeof front.schema === "number" ? front.schema : 1;
  const mode = RESEARCH_MODES.find((entry) => entry === front.mode) ?? "deep";
  const statusText = text(front.status);
  const status = statusText === "insufficient" || statusText === "failed" ? statusText : "done";
  const originText = text(front.origin);
  const kind: ResearchOriginKind = snapshot ? "mcp" : (RESEARCH_ORIGIN_KINDS.find((entry) => entry === originText) ?? "author");
  const createdAt = text(front.createdAt) || text(front.retrieved_at) || text(front.created_at) || new Date(0).toISOString();
  const depth = front.depth === "low" || front.depth === "medium" || front.depth === "high" ? front.depth : undefined;
  const sources = snapshot && text(front.source_url)
    ? [{ title: text(front.title) || path, url: text(front.source_url), provider: "wikipedia", ...(text(front.retrieved_at) ? { accessed: text(front.retrieved_at) } : {}) }]
    : sourcesOf(front.sources);
  const researcherId = text(front.researcher);
  const round = typeof front.round === "number" ? front.round : undefined;
  const cost = typeof front.costEur === "number" ? front.costEur : undefined;
  const errorKind = RESEARCH_ERROR_KINDS.find((entry) => entry === text(front.error_kind));
  const count = (value: unknown) => (typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined);
  const tokens = front.tokens && typeof front.tokens === "object" ? front.tokens as Record<string, unknown> : {};
  const calls = count(front.calls);
  const usage = calls === undefined ? undefined : {
    calls,
    ...(count(tokens.input) !== undefined ? { inputTokens: count(tokens.input) } : {}),
    ...(count(tokens.output) !== undefined ? { outputTokens: count(tokens.output) } : {}),
    costKnown: front.cost_known !== false,
    ...(count(front.network_requests) !== undefined ? { requests: count(front.network_requests) } : {}),
    ...(count(front.duration_ms) !== undefined ? { durationMs: count(front.duration_ms) } : {}),
  };
  return {
    path,
    kind: snapshot ? "snapshot" : "report",
    schema,
    title: text(front.title) || document.body.match(/^#\s+(.+)$/m)?.[1]?.trim() || path,
    query: text(front.query) || text(front.title),
    createdAt,
    ...(text(front.updatedAt) ? { updatedAt: text(front.updatedAt) } : {}),
    mode,
    status,
    verified: mode !== "ai-only" && front.verified !== false,
    ...(depth ? { depth } : {}),
    ...(text(front.language) || text(front.lang) ? { language: text(front.language) || text(front.lang) } : {}),
    ...(researcherId ? { researcher: { id: researcherId, ...(typeof front.researcher_version === "number" ? { version: front.researcher_version } : {}), ...(text(front.researcher_name) ? { name: text(front.researcher_name) } : {}) } } : {}),
    origin: {
      kind,
      ...(text(front.request_id) ? { requestId: text(front.request_id) } : {}),
      ...(text(front.run_id) ? { runId: text(front.run_id) } : {}),
      ...(round !== undefined ? { round } : {}),
      ...(text(front.step) ? { step: text(front.step) } : {}),
      refs: texts(front.scope_refs),
      ...(text(front.saga) ? { saga: text(front.saga) } : {}),
      ...(text(front.reason) ? { reason: text(front.reason) } : {}),
      questions: texts(front.questions),
    },
    providers: texts(front.providers),
    sources,
    unverifiedAddresses: texts(front.unverified_addresses),
    ...(text(front.deepened_from) ? { deepenedFrom: text(front.deepened_from) } : {}),
    ...(cost !== undefined ? { cost } : {}),
    ...(text(front.currency) ? { currency: text(front.currency) } : {}),
    ...(errorKind ? { errorKind } : {}),
    ...(status !== "done" && text(front.problem) ? { problem: text(front.problem) } : {}),
    ...(usage ? { usage } : {}),
    secretsRead: front.secrets_read === true,
    markdown: content,
    ...(hash ? { hash } : {}),
  };
}

/** Every report of the archive, the newest first; a report that cannot be read is left out. */
export async function listResearchArchive(archive: ResearchArchive): Promise<ResearchArchiveEntry[]> {
  const entries: ResearchArchiveEntry[] = [];
  for (const path of await archive.list()) {
    if (!isResearchArchivePath(path)) continue;
    const file = await archive.read(path);
    const entry = file ? readResearchArchiveEntry(path, file.content, file.hash) : null;
    if (entry) entries.push(entry);
  }
  return entries.sort((left, right) => right.createdAt.localeCompare(left.createdAt) || left.path.localeCompare(right.path));
}

/** What the archive can be filtered by (§13): the request, researcher, mode, origin, status, run, a reference of the book (a chapter, a scene), the saga, words. */
export interface ResearchArchiveFilter {
  /** The report of one request (a run that persisted its request before the call finds its report after a crash). */
  requestId?: string;
  researcher?: string;
  mode?: ResearchMode;
  origin?: ResearchOriginKind;
  status?: ResearchArchiveEntry["status"];
  run?: string;
  ref?: string;
  saga?: string;
  text?: string;
}

export function filterResearchArchive(entries: readonly ResearchArchiveEntry[], filter: ResearchArchiveFilter): ResearchArchiveEntry[] {
  const needle = filter.text?.trim().toLowerCase();
  return entries.filter((entry) => {
    if (filter.requestId && entry.origin.requestId !== filter.requestId) return false;
    if (filter.researcher && entry.researcher?.id !== filter.researcher) return false;
    if (filter.mode && entry.mode !== filter.mode) return false;
    if (filter.origin && entry.origin.kind !== filter.origin) return false;
    if (filter.status && entry.status !== filter.status) return false;
    if (filter.run && entry.origin.runId !== filter.run) return false;
    if (filter.ref && !entry.origin.refs.some((ref) => ref === filter.ref || ref.startsWith(`${filter.ref}/`))) return false;
    if (filter.saga && entry.origin.saga !== filter.saga) return false;
    if (needle && !`${entry.title} ${entry.query} ${entry.path}`.toLowerCase().includes(needle)) return false;
    return true;
  });
}

/** Whether a report may be out of date: older than the reuse limit, or deepened by a newer report. */
export function researchStaleness(entry: Pick<ResearchArchiveEntry, "path" | "createdAt" | "updatedAt">, now: Date, others: readonly Pick<ResearchArchiveEntry, "path" | "deepenedFrom">[] = [], maxDays = RESEARCH_REUSE_MAX_DAYS): { stale: boolean; ageDays: number; supersededBy?: string } {
  const ageDays = Math.floor((now.getTime() - Date.parse(entry.updatedAt ?? entry.createdAt)) / 86_400_000);
  const newer = others.find((other) => other.deepenedFrom === entry.path);
  return { stale: !Number.isFinite(ageDays) || ageDays > maxDays || Boolean(newer), ageDays: Number.isFinite(ageDays) ? ageDays : 0, ...(newer ? { supersededBy: newer.path } : {}) };
}

/** A report of the archive as the editorial engine reads it (its reuse and its digest): only a finished report with its sources counts. */
export function researchEntryToReport(entry: ResearchArchiveEntry): ResearchReport {
  const origin = entry.origin.kind === "director" || entry.origin.kind === "author" || entry.origin.kind === "copilot"
    ? { origin: { kind: entry.origin.kind, refs: entry.origin.refs, ...(entry.origin.runId ? { runId: entry.origin.runId } : {}), ...(entry.origin.round !== undefined ? { round: entry.origin.round } : {}), ...(entry.origin.saga ? { saga: entry.origin.saga } : {}), ...(entry.origin.requestId ? { requestId: entry.origin.requestId } : {}) } }
    : {};
  return {
    path: entry.path,
    title: entry.title,
    query: entry.query,
    createdAt: entry.createdAt,
    ...(entry.updatedAt ? { updatedAt: entry.updatedAt } : {}),
    ...(entry.depth ? { depth: entry.depth } : {}),
    ...(entry.language ? { language: entry.language } : {}),
    markdown: entry.markdown,
    sources: entry.sources.filter((source) => source.url || source.path).map((source) => ({ title: source.title, ...(source.url ? { url: source.url } : {}), ...(source.accessed ? { accessed: source.accessed } : {}) })),
    ...origin,
  };
}
