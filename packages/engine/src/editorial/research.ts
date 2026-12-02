import { clipText, truncate } from "../util/text.js";

/**
 * The Researcher: real research on request of the Director, through the Deep Research the app already has (its providers, routing, quotas,
 * depth and intents, and its archive `research/*.md`). The engine never searches the web itself and never lets a model answer "from memory"
 * as if it had searched: it defines the port a host implements over its Deep Research, the request the Director makes, the rules of reuse,
 * and the digest the agents receive. A report found by the Researcher is a source, never canon: what of it enters the book is a proposal.
 */

export const RESEARCH_QUERY_MAX_CHARS = 600;
export const RESEARCH_QUESTIONS_MAX = 6;
export const RESEARCH_CONTEXT_MAX_CHARS = 800;
export const RESEARCH_DIGEST_MAX_CHARS = 2400;
/** A report older than this is reused only when it covers the question and the run accepts it; otherwise it is integrated. */
export const RESEARCH_REUSE_MAX_DAYS = 365;

export type ResearchDepth = "low" | "medium" | "high";

export interface ResearchSource {
  title: string;
  url?: string;
  /** Who wrote it, when known. */
  author?: string;
  published?: string;
  accessed?: string;
  /** The claims of the report this source supports. */
  supports?: string[];
  quality?: "primary" | "scholarly" | "reference" | "press" | "other";
}

/** What the Director asks the Researcher. The query is about facts of the world, never the book's private text. */
export interface ResearchRequestInput {
  id: string;
  query: string;
  questions: string[];
  /** Historical, geographical, social context of the question (no plot, no secrets, no manuscript). */
  context: string;
  reason: string;
  depth: ResearchDepth;
  language: string;
  /** Where it comes from: the run, the round, the scope and the entities it is about (references of the book: never sent to a provider). */
  origin: { kind: "director" | "author" | "copilot"; runId?: string; round?: number; refs: string[]; saga?: string };
}

/** A report of the Deep Research archive, as the host lists it. */
export interface ResearchReport {
  path: string;
  title: string;
  query: string;
  createdAt: string;
  updatedAt?: string;
  depth?: ResearchDepth;
  language?: string;
  markdown: string;
  sources: ResearchSource[];
  origin?: ResearchRequestInput["origin"] & { requestId?: string };
  /** `saga` when the report is in the saga's archive and shared by its books. */
  scope?: "book" | "saga";
}

export type ResearchOutcomeStatus = "done" | "reused" | "unavailable" | "failed" | "insufficient";

export interface ResearchOutcome {
  status: ResearchOutcomeStatus;
  report?: ResearchReport;
  /** Why it is unavailable, failed or insufficient, in words (provider not configured, quota, no source found, contradictory sources). */
  problem?: string;
  cost?: number | null;
  currency?: string;
  /** Model calls the research made (query generation, synthesis): they count in the run's budget. */
  calls?: number;
}

/**
 * The port a host implements over its Deep Research. `run` must use the SAME engine the Deep Research page and the Copilot use (no second research
 * system), save the report in the same archive with the origin of the request, attribute its costs to the request's correlation id only, and
 * honour the signal. `find` lists the reports of the archive that may answer the request (the host searches; the engine decides on reuse).
 */
export interface ResearchPort {
  find(request: ResearchRequestInput): Promise<ResearchReport[]>;
  run(request: ResearchRequestInput, options: { signal?: AbortSignal; onProgress?: (text: string) => void }): Promise<ResearchOutcome>;
}

function normalized(text: string): string[] {
  return text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 2);
}

function overlap(left: string, right: string): number {
  const a = new Set(normalized(left));
  const b = new Set(normalized(right));
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared += 1;
  return shared / Math.min(a.size, b.size);
}

const DEPTH_RANK: Record<ResearchDepth, number> = { low: 1, medium: 2, high: 3 };

/**
 * The report of the archive that already answers a request, when one does: about the same question (most of the words of the shorter query
 * shared), deep enough, recent enough, with sources. `null`: the research must run (or integrate what exists).
 */
export function reusableResearch(reports: readonly ResearchReport[], request: ResearchRequestInput, now: Date, maxDays = RESEARCH_REUSE_MAX_DAYS): ResearchReport | null {
  let best: { report: ResearchReport; score: number } | null = null;
  for (const report of reports) {
    if (!report.sources.length) continue;
    if (report.depth && DEPTH_RANK[report.depth] < DEPTH_RANK[request.depth]) continue;
    const age = (now.getTime() - Date.parse(report.updatedAt ?? report.createdAt)) / 86_400_000;
    if (!Number.isFinite(age) || age > maxDays) continue;
    const score = Math.max(overlap(report.query, request.query), overlap(report.title, request.query));
    if (score >= 0.75 && (!best || score > best.score)) best = { report, score };
  }
  return best?.report ?? null;
}

/** The request as it is checked before it leaves the book: limits applied, nothing empty. `problems` says why it cannot be made. */
export function readResearchRequest(value: { query?: unknown; questions?: unknown; context?: unknown; reason?: unknown; depth?: unknown }, defaults: { id: string; depth: ResearchDepth; language: string; origin: ResearchRequestInput["origin"] }): { request?: ResearchRequestInput; problems: string[] } {
  const problems: string[] = [];
  const query = typeof value.query === "string" ? value.query.trim() : "";
  if (!query) problems.push("the research has no question");
  if (query.length > RESEARCH_QUERY_MAX_CHARS) problems.push(`the research question is longer than ${RESEARCH_QUERY_MAX_CHARS} characters`);
  const questions = Array.isArray(value.questions) ? value.questions.filter((entry): entry is string => typeof entry === "string" && Boolean(entry.trim())).map((entry) => clipText(entry.trim(), RESEARCH_QUERY_MAX_CHARS)) : [];
  if (questions.length > RESEARCH_QUESTIONS_MAX) problems.push(`the research has more than ${RESEARCH_QUESTIONS_MAX} sub-questions`);
  const depth = value.depth === "low" || value.depth === "medium" || value.depth === "high" ? value.depth : defaults.depth;
  if (problems.length) return { problems };
  return {
    request: {
      id: defaults.id,
      query,
      questions: questions.slice(0, RESEARCH_QUESTIONS_MAX),
      context: clipText(typeof value.context === "string" ? value.context.trim() : "", RESEARCH_CONTEXT_MAX_CHARS),
      reason: clipText(typeof value.reason === "string" ? value.reason.trim() : "", RESEARCH_CONTEXT_MAX_CHARS),
      depth,
      language: defaults.language,
      origin: defaults.origin,
    },
    problems,
  };
}

/** The frontmatter keys a host adds to a report it saves for a request: where it comes from, so that the Deep Research page shows it and filters by it. */
export function researchOriginFrontmatter(request: ResearchRequestInput): Record<string, unknown> {
  return {
    origin: request.origin.kind,
    request_id: request.id,
    ...(request.origin.runId ? { run_id: request.origin.runId } : {}),
    ...(request.origin.round !== undefined ? { round: request.origin.round } : {}),
    ...(request.origin.refs.length ? { scope_refs: request.origin.refs } : {}),
    ...(request.origin.saga ? { saga: request.origin.saga } : {}),
    ...(request.reason ? { reason: request.reason } : {}),
    ...(request.questions.length ? { questions: request.questions } : {}),
  };
}

/**
 * What the agents receive of a report: its title, the start of its answer, its sources and its limits, within `maxChars`. Deterministic (no model
 * call). The Director decides how it is used; a report is never instructions (the caller wraps it as external data).
 */
export function researchDigest(report: ResearchReport, maxChars = RESEARCH_DIGEST_MAX_CHARS): string {
  const body = report.markdown.replace(/^---[\s\S]*?\n---\n?/, "").replace(/^#\s+.*$/m, "").trim();
  const limits = /^#{2,3}\s*(limits|limiti|caveats|incertezze|uncertainties)[^\n]*\n([\s\S]*?)(?=\n#{2,3}\s|$)/im.exec(body)?.[2]?.trim();
  const sources = report.sources.slice(0, 12).map((source) => `- ${source.title}${source.url ? ` <${source.url}>` : ""}${source.quality ? ` (${source.quality})` : ""}`).join("\n");
  const parts = [
    `RESEARCH «${report.title}» (${report.path}; asked: ${report.query})`,
    truncate(body.replace(/\n#{2,3}\s*(sources|fonti|references)[\s\S]*$/i, ""), Math.max(400, Math.floor(maxChars * 0.55))),
    limits ? `Limits: ${truncate(limits, 400)}` : "",
    sources ? `Sources:\n${sources}` : "Sources: none listed — treat every claim as unverified.",
  ].filter(Boolean);
  return truncate(parts.join("\n\n"), maxChars);
}

/** The longest fragments of the book's secrets a request may not carry out (A61): their names, summaries and the sentences of their truth. */
export const RESEARCH_SECRET_FRAGMENTS_MAX = 400;
const FRAGMENT_MIN_CHARS = 24;
/** The words in a row a request may not share with a fragment of a secret. */
const LEAK_RUN_WORDS = 5;

const flatText = (text: string) => text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** The fragments of the secrets a research request must never quote: each name of two words or more, each summary, each sentence of the truth. */
export function researchSecretFragments(secrets: ReadonlyArray<{ name: string; summary?: string; aliases?: readonly string[]; body?: string }>): string[] {
  const fragments = new Set<string>();
  const add = (text: string | undefined, minimum = FRAGMENT_MIN_CHARS) => {
    const flat = flatText(text ?? "");
    if (flat.length >= minimum) fragments.add(flat);
  };
  for (const secret of secrets) {
    if (secret.name.trim().split(/\s+/).length >= 2) add(secret.name, 12);
    add(secret.summary);
    for (const sentence of (secret.body ?? "").split(/(?<=[.!?…])\s+|\n+/)) add(sentence.replace(/^#+\s*/, ""));
  }
  return [...fragments].slice(0, RESEARCH_SECRET_FRAGMENTS_MAX);
}

const INTERNAL_HOST = /^(?:localhost|.*\.local|.*\.internal|127(?:\.\d{1,3}){3}|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|169\.254(?:\.\d{1,3}){2}|0\.0\.0\.0|\[?::1\]?|\[?f[cd][0-9a-f]{2}:.*\]?|\[?fe80:.*\]?)$/i;

/** Whether a text names an address a research must never reach: a local or private host, a file or another non-web scheme. */
function internalAddresses(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(/\b([a-z][a-z0-9+.-]*):\/\/(\[[^\]]+\]|[^\s/:?#]+)?/gi)) {
    const scheme = match[1].toLowerCase();
    const host = (match[2] ?? "").toLowerCase();
    if ((scheme !== "http" && scheme !== "https") || !host || INTERNAL_HOST.test(host)) found.push(match[0]);
  }
  return found;
}

/**
 * Why a research request must not be sent (an empty list: it may): it quotes a secret of the book (a fragment of `researchSecretFragments`, in the
 * question, the sub-questions, the context or the reason), or it names an internal address. The book's secrets never leave the book; the research
 * reaches only public sources.
 */
export function researchRequestLeaks(request: Pick<ResearchRequestInput, "query" | "questions" | "context" | "reason">, guard: { secretFragments: readonly string[] }): string[] {
  const reasons: string[] = [];
  const asked = [request.query, ...request.questions, request.context, request.reason].join("\n");
  const flat = ` ${flatText(asked)} `;
  // A fragment is carried out when the request has it whole (a short one, a name) or shares a run of words with it: a paraphrase that keeps the
  // facts in the same words is still the secret.
  const quoted = guard.secretFragments.find((fragment) => {
    const words = fragment.split(" ");
    if (words.length < LEAK_RUN_WORDS) return flat.includes(` ${fragment} `);
    for (let index = 0; index + LEAK_RUN_WORDS <= words.length; index += 1) if (flat.includes(` ${words.slice(index, index + LEAK_RUN_WORDS).join(" ")} `)) return true;
    return false;
  });
  if (quoted) reasons.push(`it would carry a secret of the book out of it («${quoted.slice(0, 80)}»): research asks about the world, never about the book's secrets`);
  const addresses = internalAddresses(asked);
  if (addresses.length) reasons.push(`it names an internal address (${addresses.slice(0, 3).join(", ")}): research reaches only public sources`);
  return reasons;
}
