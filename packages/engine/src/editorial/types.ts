import type { AiUsage } from "../ai/types.js";

/**
 * The contract of an editorial run: the one loop with which the agents of Narrarium work together on a part of a book or of a saga (its
 * description, its Synopsis, the design of a chapter or of its scenes, the prose, a review, the resolution of findings, the comparison of
 * versions). The Autopilot decides WHAT is worked on and WHEN; the editorial engine decides HOW the agents collaborate, round by round, and
 * returns versions, decisions and proposals with their state. Nothing a run produces is applied to the active files of the book unless the
 * finalization policy of the run allows it, and then only with the guards of a ChangeSet (see `editorial/changes/` and `finalize.ts`).
 *
 * The whole state of a run is in the book (`editorial/runs/<runId>/run.json` with every round's contributions, and one file per candidate
 * version), written in the same commit as the step that produced it: a run interrupted at any point is resumed where it stopped, and a step
 * that was recorded is never run again (its idempotency key is in `steps`). Within a step, every reply of the AI is saved as it completes
 * (`checkpoints/`, D13), so a step interrupted before it was recorded asks again only the calls whose reply never arrived: a call that was
 * on its way when the run stopped may still be billed twice by its provider, and the autopilot says so (`stats.possibleDuplicateCalls`).
 */

export const EDITORIAL_RUN_SCHEMA_VERSION = 1;
export const EDITORIAL_RUNS_DIRECTORY = "editorial/runs";

export const EDITORIAL_PRESETS = [
  "saga-overview",
  "saga-design",
  "saga-review",
  "brainstorm",
  "book-overview",
  "synopsis",
  "chapter-design",
  "scene-design",
  "scene-writing",
  "chapter-writing",
  "book-review",
  "finding-resolution",
  "version-comparison",
] as const;
export type EditorialPresetId = (typeof EDITORIAL_PRESETS)[number];

/** What the run does with what exists: makes it, completes it, reviews it, refines it, rewrites it, only judges it, compares versions, resolves findings. */
export const EDITORIAL_MODES = ["create", "complete", "review", "refine", "rewrite", "evaluate", "compare", "resolve"] as const;
export type EditorialMode = (typeof EDITORIAL_MODES)[number];

/** `up-to`: at most N rounds, stopping early when the version is approved or the work converged. `exact`: N rounds, unless cancelled, failed, blocked or out of budget. */
export type EditorialRoundMode = "up-to" | "exact";

export const EDITORIAL_SCOPE_KINDS = ["saga", "book", "chapter", "scene", "paragraph", "finding"] as const;
export type EditorialScopeKind = (typeof EDITORIAL_SCOPE_KINDS)[number];

export interface EditorialScope {
  kind: EditorialScopeKind;
  /** The reference of what is worked on (`chapter:ch-…`, `chapter:7`, `scene:…`, `book:self`, `saga:sg-…`), see `refs/refs.ts`. */
  ref: string;
  /** The chapter number, when the scope is a chapter or inside one (what the prompts and the interface show). */
  chapter?: number;
  /** How a person names it: «Chapter 7: The harbour». */
  label: string;
  /** The findings a `finding-resolution` run resolves (ids of `QualityFinding`s). */
  findings?: string[];
  /** The versions a `version-comparison` run compares (candidate ids or `current`). */
  versions?: string[];
}

/** The agents of the room. Each enabled participant is a separate call with its own profile and context. */
export const EDITORIAL_ROLES = ["brainstormer", "ghostwriter", "provocateur", "sentinel", "weaver", "reader", "reader-ideas", "auditor", "director", "researcher"] as const;
export type EditorialRole = (typeof EDITORIAL_ROLES)[number];

/** Who may decide what the run produced, once it is produced. */
export type EditorialApplyPolicy =
  /** Nothing is applied: the candidates wait for the author (the safe default of a revision). */
  | "never"
  /** The author decides; the Director may be asked on request (a button, after the run). */
  | "ask"
  /** The Director compares the active version and the candidate and decides, within the mandate (locks, frozen chapters, budget). */
  | "delegate"
  /** The author authorised the run to replace the active version with its final valid candidate; the original is archived. */
  | "replace";

export interface EditorialLimits {
  /** Model calls of the run (every call counts: retries, repairs, research syntheses). */
  maxCalls: number;
  maxInputTokens?: number;
  maxOutputTokens?: number;
  /** Money, in `currency`. */
  maxCost?: number;
  currency?: string;
  maxMinutes?: number;
  /** Retries of one step after a rejected or failed reply (transient failures are the AI client's). */
  maxRetries: number;
  /** Calls run at the same time inside a phase (independent participants). */
  concurrency: number;
}

export interface EditorialResearchPolicy {
  enabled: boolean;
  /** Research requests the Director may make in the whole run. */
  maxRequests: number;
  depth: "low" | "medium" | "high";
  /** When the correctness of a fact is a requirement, a version that rests on an unverified claim is not approved (`needs_human`). */
  factsBlocking: boolean;
}

export interface EditorialParticipants {
  /** The Brainstormer profile (`brainstormer:main`, `brainstormer:custom:<slug>`), when the preset designs. */
  brainstormer?: string;
  /** The Ghostwriter (`ghostwriters/<slug>.md`), when the preset writes prose; absent: the one the book, chapter or scene selects. */
  ghostwriter?: string;
  /** Wildcard provocateurs («Fuori dal coro»), by slug: each one a call of its own. */
  provocateurs: string[];
  /** Wildcard sentinels, by slug: each one a call of its own. */
  sentinels: string[];
  /** The weaving of the network (the Custode della Trama in proposal mode): one call that proposes links, setups, payoffs. */
  weaver: boolean;
  /** Simulated readers, by slug (`personas/<slug>.md` or built-in). */
  readers: string[];
  /** A separate review of the ideas by the readers (never mixed with their spontaneous reading). */
  readerIdeaReview: boolean;
  /** Auditor profile ids (`auditor:<slug>`, `auditor:custom:<slug>`). */
  auditors: string[];
  /** The Director profile (`director:main`, `director:custom:<slug>`). */
  director: string;
  /** The Director may ask the Researcher for real research (the existing Deep Research). */
  researcher: boolean;
}

/**
 * Human input a run works from (§18): the author's own notes and the feedback of real readers (a beta reader, an editor), kept exactly as they
 * were given — never rewritten or regenerated, and never mistaken for a simulated reader. A passage marked `protect` must stay as it is.
 */
export interface EditorialHumanInput {
  id: string;
  source: "author" | "real-reader";
  /** How the author names the source («Anna, beta reader»), when she does. */
  name?: string;
  text: string;
  /** The passage it is about, verbatim, when it is about one. */
  quote?: string;
  /** Where it is (a chapter or scene reference), when known. */
  ref?: string;
  /** The passage must stay as it is: a version that loses it is refused. */
  protect?: boolean;
}

export interface EditorialInputs {
  /** The open notes of the chapter (the annotations of the reader, `annotations/chapters/<slug>.yml`) are read when the run works on it. */
  annotations: boolean;
  feedback: EditorialHumanInput[];
}

export interface EditorialRunConfig {
  schemaVersion: typeof EDITORIAL_RUN_SCHEMA_VERSION;
  runId: string;
  preset: EditorialPresetId;
  mode: EditorialMode;
  /** What the author wants from this run, in words (also the objective given to every agent). */
  objective: string;
  scope: EditorialScope;
  /** The project: the book (`self` or `book:<uid>`) and the saga it belongs to, when it does. */
  project: { book: string; saga?: string; branch?: string };
  rounds: {
    count: number;
    mode: EditorialRoundMode;
    /** In the last round the Director decides every relevant proposal and the version is materialized and validated in the same round. */
    forceFinalDecision: boolean;
    /**
     * The rounds in which the simulated readers read the version (the first R; absent: every round). One reading per reader per round:
     * the readers never start a loop of their own.
     */
    readerRounds?: number;
  };
  participants: EditorialParticipants;
  /** The vote the Director's approval must reach (1–10) and optional targets per criterion. */
  targets: { score: number; criteria?: Record<string, number> };
  apply: EditorialApplyPolicy;
  limits: EditorialLimits;
  research: EditorialResearchPolicy;
  /** The starting version: the hash of the active content when the run began (absent: there is none, the run creates it). */
  base?: { ref: string; hash: string | null; label?: string };
  /** The files the run depends on, with their hashes when it began: a change of one makes the run's candidates stale. */
  dependencies: Array<{ path: string; hash: string | null }>;
  /** The author's notes and the real readers' feedback the run works from (absent: none). */
  inputs?: EditorialInputs;
  /**
   * The drafts of the Synopsis (candidate ids) the run takes as if they were adopted (§9.6): a hypothesis. What the run makes depends on them — it
   * waits while they wait, is stale when the author rejects one, clear when she adopts them — and is never applied before they are adopted.
   */
  assumes?: string[];
  language: string;
  createdAt: string;
  createdBy: "author" | "autopilot" | "mcp" | "brainstorming" | "server";
}

export const EDITORIAL_STATUSES = [
  "queued",
  "running",
  "awaiting_agent",
  "awaiting_research",
  "awaiting_human",
  "paused",
  "cancelled",
  "failed",
  "budget_exhausted",
  "incomplete",
  "needs_human",
  "completed_proposed",
  "approved",
  "applied",
  "verified",
  "superseded",
] as const;
export type EditorialRunStatus = (typeof EDITORIAL_STATUSES)[number];

/** The statuses after which nothing runs any more (a new run, or the author's decision, continues from them). */
export const EDITORIAL_FINAL_STATUSES: readonly EditorialRunStatus[] = ["cancelled", "failed", "budget_exhausted", "incomplete", "needs_human", "completed_proposed", "approved", "applied", "verified", "superseded"];

/** The phases of a round, in order. `final-*` happen only in the last round with the forced final decision, inside that round. */
export const EDITORIAL_PHASES = ["materialize", "review", "reader-ideas", "decide", "research", "redecide", "final-materialize", "final-validate"] as const;
export type EditorialPhase = (typeof EDITORIAL_PHASES)[number];

/** One unit of work: one call of one participant in one phase of one round. */
export interface EditorialStep {
  /** `r<round>:<phase>:<role>:<participant>`: the idempotency key of the step. */
  key: string;
  round: number;
  phase: EditorialPhase;
  role: EditorialRole;
  /** The profile id or slug of the participant. */
  participant: string;
  /** For a research step: the request it carries out. */
  research?: string;
}

export type EditorialStepStatus = "done" | "skipped" | "failed";

export interface EditorialStepRecord {
  key: string;
  round: number;
  phase: EditorialPhase;
  role: EditorialRole;
  participant: string;
  status: EditorialStepStatus;
  /** Why a step was skipped or failed, in words (disabled, not applicable, valid cache, budget, error). */
  reason?: string;
  attempts: number;
  at: string;
  usage?: EditorialUsage;
}

export interface EditorialUsage {
  calls: number;
  inputTokens: number | null;
  cachedInputTokens: number | null;
  outputTokens: number | null;
  /** `null`: unknown (a model without price); never a made-up zero. */
  cost: number | null;
  currency?: string;
  ms: number;
}

export interface EditorialIdea {
  id: string;
  /** Who gave it: the role and the profile. */
  by: { role: EditorialRole; participant: string; name: string };
  title: string;
  idea: string;
  why: string;
  /** What adopting it changes (chapters, scenes, threads, files), in words. */
  impact: string;
  risk?: string;
  refs: string[];
  /** For the weaver: a proposed link of the narrative network (a GraphDelta fragment, applied only through a ChangeSet). */
  graph?: Record<string, unknown>;
  /** A finding of a sentinel or an auditor, as opposed to an idea. */
  kind: "idea" | "objection" | "preservation" | "finding" | "connection";
  severity?: "minor" | "major" | "critical";
  /** Quoted or located passage, for a finding. */
  evidence?: string;
  fingerprint: string;
  /** For a finding of an auditor: the finding as the quality engine made it (its anchor, kind, certainty, criteria), for the audit reports. */
  quality?: Record<string, unknown>;
}

export interface EditorialRegression {
  round: number;
  /** The version of the round, set aside. */
  candidate: string;
  /** The earlier version (or the base) the Director preferred. */
  preferred: string;
  candidateScore: number | null;
  preferredScore: number | null;
  reason: string;
  at: string;
}

export interface EditorialReaderJudgement {
  reader: string;
  name: string;
  /** Spontaneous reading of the version, or a separate review of the ideas. */
  kind: "reading" | "ideas";
  score: number | null;
  reaction: string;
  /** Emotions, confusion, rhythm, interest, desire to go on. */
  notes: string[];
  /** For an ideas review: the vote of each idea by its id. */
  ideaVotes?: Array<{ id: string; vote: "for" | "against" | "unsure"; why: string }>;
}

export type EditorialVerdict = "accept" | "adapt" | "reject" | "defer" | "refine" | "research" | "needs_author";

export interface EditorialIdeaDecision {
  id: string;
  verdict: EditorialVerdict;
  reason: string;
  /** For `adapt`: the version of the idea that is kept. */
  adaptation?: string;
}

export interface EditorialResearchRequest {
  id: string;
  round: number;
  query: string;
  questions: string[];
  context: string;
  reason: string;
  depth: "low" | "medium" | "high";
  refs: string[];
  status: "requested" | "running" | "done" | "reused" | "failed" | "unavailable" | "skipped";
  /** The report in the Deep Research archive (`research/<…>.md`). */
  report?: string;
  digest?: string;
  sources?: Array<{ title: string; url?: string }>;
  problem?: string;
  cost?: number | null;
}

export interface EditorialDirectorDecision {
  round: number;
  phase: "decide" | "redecide" | "final-validate";
  verdict: "approve" | "revise" | "blocked" | "needs_author";
  /** 1–10, or null when the Director gave none. */
  score: number | null;
  summary: string;
  /** The decision of each relevant idea and finding, by id. */
  decisions: EditorialIdeaDecision[];
  /** What the next version must do, in order (the materializer integrates exactly this). */
  instructions: string[];
  /** What must be preserved of the current version. */
  preserve: string[];
  /** The candidate the Director considers the best valid one so far (it may be an earlier round's, or the base). */
  bestCandidate?: string;
  research: string[];
  questions: string[];
  /** Blocking problems that remain (locks, conflicts, unverified facts). */
  blocking: string[];
}

export interface EditorialCandidate {
  id: string;
  round: number;
  /** `base`: the active version when the run began; `round`: made by the materializer; `final`: made in the final sub-phase. */
  origin: "base" | "round" | "final";
  /** The path of the payload (`editorial/runs/<run>/<id>.json`), or of the draft files for prose. */
  path: string;
  hash: string;
  /** The materializer kept the previous version on purpose (an exact round that confirms it). */
  unchanged?: boolean;
  rationale?: string;
  score?: number | null;
}

export interface EditorialRoundRecord {
  round: number;
  candidate?: string;
  ideas: EditorialIdea[];
  judgements: EditorialReaderJudgement[];
  findings: EditorialIdea[];
  decision?: EditorialDirectorDecision;
  final?: EditorialDirectorDecision;
}

export interface EditorialRunState {
  config: EditorialRunConfig;
  status: EditorialRunStatus;
  /** The round in progress (1-based), 0 before the first step. */
  round: number;
  steps: EditorialStepRecord[];
  candidates: EditorialCandidate[];
  rounds: EditorialRoundRecord[];
  research: EditorialResearchRequest[];
  usage: EditorialUsage;
  /** Why the run stopped (in words) and its code, when it did. */
  stop?: { code: string; message: string; at: string };
  /** The candidate the run proposes at its end: the Director's best valid one. */
  proposed?: string;
  /** What remains open for the author (questions, unresolved findings, decisions). */
  open: string[];
  /**
   * The regressions the Director saw (§18): a round whose new version was worse than an earlier one, which the Director kept instead — the round,
   * the version set aside, the one preferred, the scores when given (never invented), and why. Absent in runs that had none.
   */
  regressions?: EditorialRegression[];
  /** When the run is driven by an autopilot session, its run id (the lease is the autopilot's). */
  autopilotRun?: string;
  /**
   * The standalone driver that drives the run now (`driveEditorialRun` with an `owner`: a tab, a personal server, an MCP host) and when it last said so: another
   * driver does not drive the run while it is fresh (`EDITORIAL_LEASE_STALE_MINUTES`). Absent when nobody drives it, and in runs the autopilot drives.
   */
  lease?: { owner: string; heartbeatAt: string };
  version: number;
  updatedAt: string;
}

export function emptyUsage(currency?: string): EditorialUsage {
  return { calls: 0, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, cost: 0, ...(currency ? { currency } : {}), ms: 0 };
}

/** Adds the usage of one call; an unknown figure makes the total unknown (null), never zero. */
export function addUsage(total: EditorialUsage, usage: { usage?: AiUsage; usageKnown?: boolean; cost?: number; costKnown?: boolean; currency?: string } | undefined, ms: number, calls = 1): EditorialUsage {
  const known = usage?.usage && usage.usageKnown !== false;
  const add = (left: number | null, right: number | undefined) => (left === null || right === undefined || !known ? null : left + right);
  const costKnown = usage?.cost !== undefined && usage.costKnown !== false && (!total.currency || !usage.currency || usage.currency === total.currency);
  return {
    calls: total.calls + calls,
    inputTokens: add(total.inputTokens, usage?.usage?.inputTokens),
    cachedInputTokens: add(total.cachedInputTokens, usage?.usage?.cachedInputTokens),
    outputTokens: add(total.outputTokens, usage?.usage?.outputTokens),
    cost: total.cost === null || !costKnown ? null : total.cost + (usage?.cost ?? 0),
    ...(total.currency || usage?.currency ? { currency: total.currency ?? usage?.currency } : {}),
    ms: total.ms + ms,
  };
}

export function sumUsage(left: EditorialUsage, right: EditorialUsage): EditorialUsage {
  const add = (a: number | null, b: number | null) => (a === null || b === null ? null : a + b);
  const sameCurrency = !left.currency || !right.currency || left.currency === right.currency;
  return {
    calls: left.calls + right.calls,
    inputTokens: add(left.inputTokens, right.inputTokens),
    cachedInputTokens: add(left.cachedInputTokens, right.cachedInputTokens),
    outputTokens: add(left.outputTokens, right.outputTokens),
    cost: sameCurrency ? add(left.cost, right.cost) : null,
    ...(left.currency || right.currency ? { currency: left.currency ?? right.currency } : {}),
    ms: left.ms + right.ms,
  };
}
