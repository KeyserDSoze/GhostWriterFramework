import { clipText, truncate } from "../util/text.js";
import { RESEARCH_MODES, RESEARCH_ROUTABLE_INTENTS, type ResearchMode, type ResearchRoutableIntent } from "../research/types.js";
import { DEFAULT_RESEARCHER_ID } from "../research/profiles.js";
import { editorialPreset, runMaterializer } from "./presets.js";
import { editorialCallsLimit, type EditorialResearchRequest, type EditorialRunState, type EditorialStep } from "./types.js";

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
/** The most spoiler and privacy constraints a request carries, and the length of each of its short fields (period, place, a constraint). */
export const RESEARCH_CONSTRAINTS_MAX = 6;
export const RESEARCH_FIELD_MAX_CHARS = 300;
/** The most model calls a Director may give one research (its budget), within the researcher's own limit and what the run has left. */
export const RESEARCH_BUDGET_CALLS_MAX = 10;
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

/**
 * What the Director asks a Researcher (§12): the question about facts of the world (never the book's private text), its purpose (`reason`), the
 * period and the place, the spoiler and privacy constraints it must keep, the kinds of source it may use, the output wanted and its budget, and the
 * researcher and the mode chosen.
 */
export interface ResearchRequestInput {
  id: string;
  query: string;
  questions: string[];
  /** Historical, geographical, social context of the question (no plot, no secrets, no manuscript). */
  context: string;
  /** The purpose: why the fact matters to the work. */
  reason: string;
  depth: ResearchDepth;
  language: string;
  /** Where it comes from: the run, the round, the step, the scope and the entities it is about (references of the book: never sent to a provider). */
  origin: { kind: "director" | "author" | "copilot"; runId?: string; round?: number; refs: string[]; saga?: string; step?: string };
  /** The researcher chosen (its id); absent: the General researcher. */
  researcher?: string;
  /** The mode asked; absent: the researcher's own default. */
  mode?: ResearchMode;
  period?: string;
  place?: string;
  /** What the research must keep to (no spoiler, nothing private): said to the researcher, checked like the question before it leaves the book. */
  constraints?: string[];
  /** The kinds of source allowed: within the researcher's own, never more. */
  intents?: ResearchRoutableIntent[];
  /** The output wanted (a list, a table, the evidence with its uncertainty…). */
  output?: string;
  /** What the run can pay for it (A41): model calls and money, within the researcher's own limits. */
  budget?: { maxCalls?: number; maxCost?: number };
  /** The author authorised it: a researcher that runs only with her authorisation runs. */
  approved?: boolean;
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

export type ResearchOutcomeStatus = "done" | "reused" | "unavailable" | "failed" | "insufficient" | "refused";

export interface ResearchOutcome {
  status: ResearchOutcomeStatus;
  report?: ResearchReport;
  /** Why it is unavailable, failed, insufficient or refused, in words (provider not configured, quota, no source found, a researcher turned off). */
  problem?: string;
  /** Why, as a code (`offline`, `rate-limited`, `timeout`, `no-provider`, `profile`, `not-allowed`, `budget`…). */
  errorKind?: string;
  cost?: number | null;
  /** `false` when a call did not say what it cost: the cost is then not known. */
  costKnown?: boolean;
  currency?: string;
  /** Model calls the research made (query generation, synthesis): they count in the run's budget. */
  calls?: number;
  /** The tokens of those calls, when the host knows them. */
  inputTokens?: number;
  cachedInputTokens?: number;
  outputTokens?: number;
  /** Requests to the providers and pages read: the research's use of the network (paid providers' fees are not priced). */
  requests?: number;
  durationMs?: number;
  /** The researcher that answered and the mode it worked in. */
  researcher?: { id: string; name: string; version?: number };
  mode?: ResearchMode;
  /** Where the archive keeps it when it is not a report to use (a deep research that found nothing or failed is recorded as such). */
  path?: string;
  /** The archive already had the report of this request (a drive that stopped after the research saved it): adopted, never asked again. */
  adopted?: boolean;
}

/** A researcher as the Director may choose it: what it is for, and which of its modes this host can serve (and why not the others). */
export interface EditorialResearcherOption {
  id: string;
  name: string;
  description: string;
  domains: string[];
  enabled: boolean;
  defaultMode: ResearchMode;
  modes: Array<{ mode: ResearchMode; available: boolean; reason?: string }>;
  intents: ResearchRoutableIntent[];
  /** `always`: it runs only when the author authorises it — never on the Director's request alone. */
  approval: "never" | "always";
}

/**
 * The port a host implements over its Deep Research. `run` must use the SAME engine the Deep Research page and the Copilot use (no second research
 * system), save the report in the same archive with the origin of the request, attribute its costs to the request's correlation id only, and
 * honour the signal. `find` lists the reports of the archive that may answer the request (the host searches; the engine decides on reuse).
 * `adopt` gives back what the archive already keeps for this very request (its id), so that a run resumed after a stop never asks it twice;
 * `researchers` the researchers of the book, so that the Director chooses among those it may use here.
 */
export interface ResearchPort {
  find(request: ResearchRequestInput): Promise<ResearchReport[]>;
  run(request: ResearchRequestInput, options: { signal?: AbortSignal; onProgress?: (text: string) => void }): Promise<ResearchOutcome>;
  adopt?(request: ResearchRequestInput): Promise<ResearchOutcome | null>;
  researchers?(language: string): Promise<EditorialResearcherOption[]>;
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

const RESEARCHER_ID = /^researcher:[A-Za-z0-9][A-Za-z0-9-]{0,79}$/;

/** The fields of a request as they were given (the Director's reply, a request kept in a run), before they are checked. */
export interface ResearchRequestFields {
  query?: unknown;
  questions?: unknown;
  context?: unknown;
  reason?: unknown;
  depth?: unknown;
  researcher?: unknown;
  mode?: unknown;
  period?: unknown;
  place?: unknown;
  constraints?: unknown;
  intents?: unknown;
  output?: unknown;
  budget?: unknown;
}

const shortText = (value: unknown, max = RESEARCH_FIELD_MAX_CHARS): string => clipText(typeof value === "string" ? value.trim() : "", max);

/** The request as it is checked before it leaves the book: limits applied, nothing empty. `problems` says why it cannot be made. */
export function readResearchRequest(value: ResearchRequestFields, defaults: { id: string; depth: ResearchDepth; language: string; origin: ResearchRequestInput["origin"] }): { request?: ResearchRequestInput; problems: string[] } {
  const problems: string[] = [];
  const query = typeof value.query === "string" ? value.query.trim() : "";
  if (!query) problems.push("the research has no question");
  if (query.length > RESEARCH_QUERY_MAX_CHARS) problems.push(`the research question is longer than ${RESEARCH_QUERY_MAX_CHARS} characters`);
  const questions = Array.isArray(value.questions) ? value.questions.filter((entry): entry is string => typeof entry === "string" && Boolean(entry.trim())).map((entry) => clipText(entry.trim(), RESEARCH_QUERY_MAX_CHARS)) : [];
  if (questions.length > RESEARCH_QUESTIONS_MAX) problems.push(`the research has more than ${RESEARCH_QUESTIONS_MAX} sub-questions`);
  const depth = value.depth === "low" || value.depth === "medium" || value.depth === "high" ? value.depth : defaults.depth;
  const researcher = typeof value.researcher === "string" ? value.researcher.trim() : "";
  if (researcher && !RESEARCHER_ID.test(researcher)) problems.push(`«${researcher.slice(0, 80)}» is not a researcher id`);
  const mode = typeof value.mode === "string" && value.mode.trim() ? value.mode.trim() : "";
  if (mode && !(RESEARCH_MODES as readonly string[]).includes(mode)) problems.push(`«${mode.slice(0, 40)}» is not a mode of research (${RESEARCH_MODES.join(", ")})`);
  const constraints = Array.isArray(value.constraints) ? value.constraints.filter((entry): entry is string => typeof entry === "string" && Boolean(entry.trim())).map((entry) => shortText(entry)) : [];
  const intents = Array.isArray(value.intents) ? [...new Set(value.intents.filter((entry): entry is ResearchRoutableIntent => (RESEARCH_ROUTABLE_INTENTS as readonly unknown[]).includes(entry)))] : [];
  const budget = value.budget && typeof value.budget === "object" ? value.budget as { maxCalls?: unknown; calls?: unknown; maxCost?: unknown } : {};
  const askedCalls = Number(budget.maxCalls ?? budget.calls);
  const maxCalls = Number.isSafeInteger(askedCalls) && askedCalls >= 1 ? Math.min(askedCalls, RESEARCH_BUDGET_CALLS_MAX) : undefined;
  const maxCost = typeof budget.maxCost === "number" && Number.isFinite(budget.maxCost) && budget.maxCost > 0 ? budget.maxCost : undefined;
  if (problems.length) return { problems };
  const period = shortText(value.period);
  const place = shortText(value.place);
  const output = shortText(value.output, RESEARCH_CONTEXT_MAX_CHARS);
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
      ...(researcher ? { researcher } : {}),
      ...(mode ? { mode: mode as ResearchMode } : {}),
      ...(period ? { period } : {}),
      ...(place ? { place } : {}),
      ...(constraints.length ? { constraints: constraints.slice(0, RESEARCH_CONSTRAINTS_MAX) } : {}),
      ...(intents.length ? { intents } : {}),
      ...(output ? { output } : {}),
      ...(maxCalls !== undefined || maxCost !== undefined ? { budget: { ...(maxCalls !== undefined ? { maxCalls } : {}), ...(maxCost !== undefined ? { maxCost } : {}) } } : {}),
    },
    problems,
  };
}

/**
 * One research request of the Director's decision tool (§12): the question, and what makes it a structured request — the researcher and its mode, the
 * purpose, the period and the place, the spoiler and privacy constraints, the kinds of source allowed, the output wanted, the depth and the budget.
 */
export const EDITORIAL_RESEARCH_REQUEST_SCHEMA = {
  type: "object",
  properties: {
    researcher: { type: "string", description: "The id of the researcher you choose among those listed (researcher:…); absent: the General researcher." },
    mode: { type: "string", enum: [...RESEARCH_MODES], description: "deep: external sources; ai-only: the model alone, not verified; internal: the book's own sources. Only a mode the researcher has here." },
    query: { type: "string", description: "The question: facts of the world, never the plot or the book's secrets." },
    questions: { type: "array", items: { type: "string" }, description: "Sub-questions." },
    reason: { type: "string", description: "The purpose: why the fact matters to the work." },
    period: { type: "string", description: "The period (never assume a year zero or a convention without saying it)." },
    place: { type: "string", description: "The place or the area." },
    context: { type: "string", description: "Historical, geographical, social context, no plot." },
    constraints: { type: "array", items: { type: "string" }, description: "Spoiler and privacy constraints the research must keep: what it must not ask about or reveal." },
    intents: { type: "array", items: { type: "string", enum: [...RESEARCH_ROUTABLE_INTENTS] }, description: "The kinds of source allowed (within the researcher's own)." },
    output: { type: "string", description: "The output you need (e.g. the facts with their evidence and their uncertainty)." },
    depth: { type: "string", enum: ["low", "medium", "high"] },
    budget: { type: "object", properties: { maxCalls: { type: "integer", minimum: 1, maximum: RESEARCH_BUDGET_CALLS_MAX } }, description: "The most model calls this research may make." },
  },
  required: ["query", "reason"],
} as const;

/** The frontmatter keys a host adds to a report it saves for a request: where it comes from, so that the Deep Research page shows it and filters by it. */
export function researchOriginFrontmatter(request: ResearchRequestInput): Record<string, unknown> {
  return {
    origin: request.origin.kind,
    request_id: request.id,
    ...(request.origin.runId ? { run_id: request.origin.runId } : {}),
    ...(request.origin.round !== undefined ? { round: request.origin.round } : {}),
    ...(request.origin.refs.length ? { scope_refs: request.origin.refs } : {}),
    ...(request.origin.saga ? { saga: request.origin.saga } : {}),
    ...(request.origin.step ? { step: request.origin.step } : {}),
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
export function researchRequestLeaks(request: Pick<ResearchRequestInput, "query" | "questions" | "context" | "reason"> & Partial<Pick<ResearchRequestInput, "period" | "place" | "constraints" | "output">>, guard: { secretFragments: readonly string[] }): string[] {
  const reasons: string[] = [];
  // Every word of the request may reach a provider (the researcher plans its queries from all of it): every field is checked.
  const asked = [request.query, ...request.questions, request.context, request.reason, request.period ?? "", request.place ?? "", ...(request.constraints ?? []), request.output ?? ""].join("\n");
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

// ─── The research of a run (§12) ─────────────────────────────────────────────────────────────────────────────────────────

/** The statuses of a request that is still to be carried out: asked by the Director, or begun by a drive that stopped (`running`). */
export const EDITORIAL_RESEARCH_OPEN: ReadonlySet<EditorialResearchRequest["status"]> = new Set(["requested", "running"]);
/** The statuses of a request that ended without facts the run can rest on. */
export const EDITORIAL_RESEARCH_UNVERIFIED: ReadonlySet<EditorialResearchRequest["status"]> = new Set(["failed", "insufficient", "unavailable", "refused"]);

/**
 * What a research of round `round` may still spend (A41: one budget for the run and its research): the calls the run has left once the decisions
 * that must follow are paid for — the second decision and the final sub-phase in the last round, the next version and its decision otherwise —
 * shared by the requests carried out at the same time; and the money left, shared the same way (none when the run's cost is not known).
 * A run with no calls limit has no calls left to share: it gives no ceiling of its own, and the researcher's own limit of calls holds.
 */
export function researchBudgetOf(state: EditorialRunState, round: number): { maxCalls?: number; maxCost?: number } {
  const { config, usage } = state;
  const preset = editorialPreset(config.preset);
  const materializes = runMaterializer(preset, config.mode) !== null;
  const last = round >= config.rounds.count;
  const reserve = last ? 1 + (config.rounds.forceFinalDecision && materializes ? 2 : 0) : (materializes ? 1 : 0) + 1;
  const sharing = Math.max(1, state.research.filter((entry) => entry.round === round && EDITORIAL_RESEARCH_OPEN.has(entry.status)).length);
  const calls = editorialCallsLimit(config.limits);
  const maxCalls = calls !== undefined ? Math.max(0, Math.floor((calls - usage.calls - reserve) / sharing)) : undefined;
  const left = config.limits.maxCost !== undefined && usage.cost !== null ? Math.max(0, config.limits.maxCost - usage.cost) / sharing : undefined;
  return { ...(maxCalls !== undefined ? { maxCalls } : {}), ...(left !== undefined ? { maxCost: left } : {}) };
}

/**
 * The run waiting for its research (§12): `awaiting_research`, each request of the phase `running` with the time it began. A host writes it before
 * any research is asked, so that a run that stops meanwhile says what it waits for, and a later drive finds the request and adopts its report.
 */
export function awaitingResearch(state: EditorialRunState, steps: readonly EditorialStep[], at: string): EditorialRunState {
  const ids = new Set(steps.map((step) => step.research).filter((id): id is string => Boolean(id)));
  return {
    ...state,
    status: "awaiting_research",
    research: state.research.map((entry) => (ids.has(entry.id) && EDITORIAL_RESEARCH_OPEN.has(entry.status) ? { ...entry, status: "running", startedAt: entry.startedAt ?? at } : entry)),
    updatedAt: at,
    version: state.version + 1,
  };
}

/** The researchers the Director may choose, as its prompt lists them: the enabled ones, with the modes this host can serve and why not the others. */
export function researcherOptionsText(options: readonly EditorialResearcherOption[]): string {
  const usable = options.filter((option) => option.enabled);
  if (!usable.length) return "No researcher is enabled in this book: no research can be asked.";
  return [
    "THE RESEARCHERS YOU MAY CHOOSE (by id; ask only a mode marked available):",
    ...usable.map((option) => {
      const modes = option.modes.map((entry) => `${entry.mode}${entry.mode === option.defaultMode ? " (default)" : ""}${entry.available ? "" : ` — not available here: ${entry.reason ?? "no reason given"}`}`).join("; ");
      return `- ${option.id} — ${option.name}${option.domains.length ? ` [${option.domains.join(", ")}]` : ""}: ${option.description}${option.description ? " " : ""}Modes: ${modes}.${option.approval === "always" ? " It runs only when the author authorises it." : ""}`;
    }),
  ].join("\n");
}

/** Whether a request names a researcher and a mode the Director may use here: `null` when it may, else the status it ends with and why. */
export function researchChoiceProblem(request: Pick<ResearchRequestInput, "researcher" | "mode">, options: readonly EditorialResearcherOption[] | undefined): { status: "refused" | "unavailable" | "needs_approval"; problem: string } | null {
  if (!options) return null;
  const id = request.researcher ?? DEFAULT_RESEARCHER_ID;
  const option = options.find((entry) => entry.id === id);
  if (!option) return { status: "refused", problem: `there is no researcher ${id} in this book` };
  if (!option.enabled) return { status: "refused", problem: `the researcher «${option.name}» is turned off` };
  const mode = request.mode ?? option.defaultMode;
  const entry = option.modes.find((candidate) => candidate.mode === mode);
  if (!entry) return { status: "refused", problem: `the researcher «${option.name}» does not work in the ${mode} mode` };
  if (!entry.available) return { status: "unavailable", problem: `the ${mode} mode of «${option.name}» is not available here: ${entry.reason ?? "no reason given"}` };
  // A researcher that runs only with the author's authorisation is not refused: the run asks her, and waits for her answer.
  if (option.approval === "always") return { status: "needs_approval", problem: `the researcher «${option.name}» runs only when the author authorises it: the run asks her` };
  return null;
}

/** The research requests that take one of the run's research slots (`research.maxRequests`): every one but those refused or skipped, which asked nothing. */
export function researchSlotsUsed(state: Pick<EditorialRunState, "research">): number {
  return state.research.filter((entry) => entry.status !== "refused" && entry.status !== "skipped").length;
}

/**
 * What the Director reads of the research of the run (§12): every request with its researcher, its mode and how it ended — what was found, or why
 * nothing was — and the rule when a research gives no facts: go on declaring the uncertainty, or ask the author. Never a source that was not found.
 */
export function researchOutcomesText(state: Pick<EditorialRunState, "research">): string {
  const asked = state.research.filter((entry) => entry.status !== "requested");
  if (!asked.length) return "";
  const lines = asked.map((entry) => {
    const who = [entry.researcherName ?? entry.researcher, entry.mode].filter(Boolean).join(", ");
    const head = `- ${entry.id} (round ${entry.round}${who ? `, ${who}` : ""}) «${truncate(entry.query, 160)}»`;
    switch (entry.status) {
      case "done":
      case "reused":
        return `${head}: ${entry.status === "reused" ? "an earlier report answers it" : entry.adopted ? "done (its report was already saved)" : "done"} — ${entry.report ?? "no report"}, ${entry.sources?.length ?? 0} source(s)${entry.mode === "ai-only" ? " (AI-only: not verified against external sources)" : ""}.`;
      case "running":
        return `${head}: still running.`;
      case "needs_approval":
        return `${head}: waits for the author's authorisation of its researcher.`;
      case "skipped":
        return `${head}: not carried out — ${entry.problem ?? "skipped"}.`;
      default:
        return `${head}: ${entry.status}${entry.errorKind ? ` (${entry.errorKind})` : ""} — ${entry.problem ?? "no reason given"}. No fact was found for it and no source is cited.`;
    }
  });
  const unverified = asked.some((entry) => EDITORIAL_RESEARCH_UNVERIFIED.has(entry.status));
  return [
    "THE RESEARCH OF THIS RUN (what the researchers found, or why they could not):",
    ...lines,
    unverified
      ? "A research that failed, was refused, found nothing or could not run gives you no verified fact: either go on and declare the uncertainty (say it in your summary and keep it among the open questions), or ask the author (needs_author). Never ask the same research again in this run, and never treat a fact it did not establish as verified."
      : "",
  ].filter(Boolean).join("\n");
}

/** The requests of the run that ended without the facts they were asked for: a run whose research policy makes facts blocking is not approved over them. */
export function researchFactsUnverified(state: Pick<EditorialRunState, "research">): EditorialResearchRequest[] {
  return state.research.filter((entry) => EDITORIAL_RESEARCH_UNVERIFIED.has(entry.status));
}
