import type { TextAnchor } from "../annotations/model.js";
import { anchorFromRange, locateAnchor } from "../annotations/anchoring.js";
import { comparableWords, cyrb53, unique } from "./util.js";

/**
 * The findings of the Editorial Quality Engine: one model for the standalone Audit of the site (the reports under `audit/`, whose `AuditFinding` field
 * names it keeps) and for the editorial loops. A finding says what is wrong (or could be better), where (a `TextAnchor` on the text it was made on, or
 * explicitly general), who found it (an auditor and its version, a deterministic check), on which text (`targetHash`) and what was decided of it.
 *
 * Its lifecycle is a small state machine (`transitionFinding`): an agent that says it fixed something only reaches `fixed_pending_verification`; only a
 * verification made on the text as it is now, of a text that really changed, makes it `verified`; a decision (`dismissed`, `false_positive`,
 * `intentional`) needs a reason; a closed finding only opens again (`reopened`), with a reason; the history is appended to, never rewritten. A finding
 * goes `stale` when what it was judged against changed (its text, its auditor, a contract): `refreshFindingStates` says so and follows its passage with the
 * anchoring of the annotations, never attaching it to another sentence.
 */

/** The severities of a finding, the gravest first (the site's `AuditSeverity`). */
export const QUALITY_SEVERITIES = ["critical", "high", "medium", "low", "informational"] as const;
export type QualitySeverity = (typeof QUALITY_SEVERITIES)[number];

/** How sure a finding is, the surest first (the site's `AuditCertainty`); `needs-context` says the source to be sure is missing. */
export const QUALITY_CERTAINTIES = ["confirmed", "probable", "possible", "needs-context"] as const;
export type QualityCertainty = (typeof QUALITY_CERTAINTIES)[number];

/**
 * What a finding is: a `deterministic` error (a rule of the language, of the book's conventions or of its canon is broken, and anyone can verify it), a
 * `semantic` observation (a judgement of meaning, coherence or effect), a `style` preference, or a `creative_suggestion` (an opportunity, not a defect).
 * The last two are never merged with errors and never block.
 */
export const QUALITY_FINDING_KINDS = ["deterministic", "semantic", "style", "creative_suggestion"] as const;
export type QualityFindingKind = (typeof QUALITY_FINDING_KINDS)[number];

/** The statuses of a finding. `resolved` is the site's: the author's declaration that it is solved, which is not a verification. */
export const QUALITY_FINDING_STATUSES = [
  "open",
  "accepted",
  "dismissed",
  "false_positive",
  "intentional",
  "deferred",
  "in_resolution",
  "proposed_fix",
  "fixed_pending_verification",
  "verified",
  "stale",
  "reopened",
  "resolved",
] as const;
export type QualityFindingStatus = (typeof QUALITY_FINDING_STATUSES)[number];

/** The statuses that close a finding: from them a finding can only be `reopened`, with a reason. */
export const QUALITY_CLOSED_STATUSES: readonly QualityFindingStatus[] = ["dismissed", "false_positive", "intentional", "verified", "resolved"];

/** Who changes the status of a finding: the author, the Director, an auditor (a check), a writing agent, or the engine itself. */
export const QUALITY_ACTORS = ["author", "director", "auditor", "agent", "system"] as const;
export type QualityActor = (typeof QUALITY_ACTORS)[number];

/** The statuses the site writes and reads today (`AuditFindingStatus`). */
export const LEGACY_AUDIT_STATUSES = ["open", "resolved", "ignored", "false-positive", "needs-review"] as const;
export type LegacyAuditStatus = (typeof LEGACY_AUDIT_STATUSES)[number];

/** Where a finding comes from: a standalone Audit, an editorial loop, or a deterministic check (no model). */
export const QUALITY_ORIGIN_KINDS = ["audit", "loop", "deterministic"] as const;
export type QualityOriginKind = (typeof QUALITY_ORIGIN_KINDS)[number];

/**
 * Why a finding may no longer hold, most important first: its passage is gone (`passage_removed`), its text changed (`text_changed`, for a finding that is
 * not anchored), its auditor changed (`auditor_changed`), a contract it was judged against changed (`contract_changed`), or its passage was edited
 * (`passage_edited`: the finding is kept and only flagged).
 */
export const QUALITY_STALE_REASONS = ["passage_removed", "text_changed", "auditor_changed", "contract_changed", "passage_edited"] as const;
export type QualityStaleReason = (typeof QUALITY_STALE_REASONS)[number];

/** The longest quote a finding is anchored to (as `QUOTE_MAX` of the annotations). */
export const QUALITY_QUOTE_MAX_CHARS = 3000;

/** Where a finding is, with the field names of the site's `AuditPosition`. */
export interface QualityPosition {
  bookId: string;
  chapterId?: string;
  paragraphId?: string;
  textOffset?: number;
  excerpt?: string;
  heading?: string;
  sourcePath?: string;
  /** Keys a newer app wrote here, kept and written back. */
  extra?: Record<string, unknown>;
}

/** The source a finding is about, with the field names of the site's `AuditSourceRef`. */
export interface QualitySourceRef {
  path: string;
  chapterId?: string;
  paragraphId?: string;
  heading?: string;
  textOffset?: number;
  extra?: Record<string, unknown>;
}

/** Where a finding comes from: a standalone Audit, an editorial loop (its run and round), or a deterministic check. */
export interface QualityOrigin {
  kind: QualityOriginKind;
  runId?: string;
  round?: number;
}

/** One change of status: never rewritten once appended. */
export interface QualityTransition {
  at: string;
  from: QualityFindingStatus;
  to: QualityFindingStatus;
  by: QualityActor;
  reason?: string;
}

/** A check of a finding against a text: who made it, on which text (`textHash`) and what it found. */
export interface QualityVerification {
  at: string;
  by: QualityActor;
  result: "verified" | "failed";
  textHash: string;
  note?: string;
}

/** The auditor that made a finding, and the version of its definition at the time. */
export interface QualityAuditorRef {
  id: string;
  version: number;
}

/** A finding merged into another as a duplicate: its id and who found it (an auditor id, or the kind of its origin). */
export interface QualityClusterMember {
  id: string;
  auditor: string;
}

/** What a finding is about: the book, its chapter and scene (`paragraphId`, the site's name of a scene file), the file and the hash of its text. */
export interface QualityTarget {
  bookId: string;
  chapterId?: string;
  paragraphId?: string;
  sourcePath?: string;
  heading?: string;
  /** How a person names it: «Chapter 3, scene 2». */
  label?: string;
  /** The hash of the text the findings are made on; `qualityTextHash` of it when absent. */
  hash?: string;
}

/**
 * A finding of the quality engine: the site's `AuditFinding` (same field names, so a report stays one file for both), with who made it and on which text,
 * its kind, its anchor, its origin, its references, its lifecycle (history, verification, staleness) and its merged duplicates.
 */
export interface QualityFinding {
  id: string;
  /** A key of the problem that does not depend on its wording: the site's, or the fingerprint for a finding the engine made. */
  stableKey: string;
  category: string;
  severity: QualitySeverity;
  certainty: QualityCertainty;
  status: QualityFindingStatus;
  /** The site's «needs-review», read as an open finding that waits for a look; gone with the first change of status. */
  needsReview?: true;
  position: QualityPosition;
  description: string;
  evidence: string;
  structuredSourceRef?: QualitySourceRef;
  /** Why it is a problem (the site's field). */
  conflictExplanation?: string;
  correctionSuggestion?: string;
  authorNote?: string;
  createdAt: string;
  updatedAt: string;
  auditor?: QualityAuditorRef;
  /** The ids of the criteria of its auditor it falls under. */
  criteria: string[];
  kind: QualityFindingKind;
  /** The passage it is about, on the text it was made on; absent for a general finding. */
  anchor?: TextAnchor;
  /** The hash of the text the finding was made on. */
  targetHash?: string;
  origin: QualityOrigin;
  /** References (`readRef`) of what supports it: canon, research, other chapters. */
  sources: string[];
  /** References of the narrative graph it touches. */
  graphRefs: string[];
  history: QualityTransition[];
  verification?: QualityVerification;
  /** Why it may no longer hold (`QUALITY_STALE_REASONS`): set on a stale finding, and on a closed one whose decision was taken on what changed. */
  staleReason?: string;
  /** The duplicates merged into it, itself included, each with its provenance. */
  cluster?: QualityClusterMember[];
  /** The hash of each contract (by reference) the finding was judged against. */
  contractHashes?: Record<string, string>;
  /** A status a newer app wrote, read as `open`: written back as it was while the finding stays open. */
  rawStatus?: string;
  /** Keys a newer app wrote in the finding, kept and written back. */
  extra?: Record<string, unknown>;
}

// ─── Texts and anchors ──────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A short hash of a text, always the same for the same text on every platform (two cyrb53 hashes, 106 bits: not cryptographic, enough to tell two
 * versions of a scene apart). It is what `targetHash` holds when the caller gives none; a caller that gives its own hashes (a SHA-256 of the file) gives
 * the same kind everywhere: to `readAuditorReply`, `refreshFindingStates` and `transitionFinding`.
 */
export function qualityTextHash(text: string): string {
  const value = text ?? "";
  return `${cyrb53(value, 0).toString(16).padStart(14, "0")}${cyrb53(value, 0x5bd1e995).toString(16).padStart(14, "0")}`;
}

/**
 * The key of the text a finding (or a target) is about: the path of its file, else its scene, chapter or book. The texts given to `refreshFindingStates`
 * are keyed by it.
 */
export function qualityTargetKey(value: QualityTarget | Pick<QualityFinding, "position" | "structuredSourceRef">): string {
  const target: Partial<QualityTarget> = "position" in value && value.position ? { ...value.position, sourcePath: value.position.sourcePath || value.structuredSourceRef?.path } : value as QualityTarget;
  if (target.sourcePath) return target.sourcePath;
  if (target.chapterId && target.paragraphId) return `paragraph:${target.chapterId}:${target.paragraphId}`;
  if (target.chapterId) return `chapter:${target.chapterId}`;
  return `book:${target.bookId ?? ""}`;
}

/** Characters a model often writes otherwise when it quotes: typographic quotes and dashes, read as their plain form (one character for one). */
const QUOTE_FOLD: Readonly<Record<string, string>> = {
  "\u2018": "'", "\u2019": "'", "\u201a": "'", "\u201b": "'", "\u2032": "'", "`": "'", "\u00b4": "'",
  "\u201c": "\"", "\u201d": "\"", "\u201e": "\"", "\u201f": "\"", "\u2033": "\"", "\u00ab": "\"", "\u00bb": "\"",
  "\u2010": "-", "\u2011": "-", "\u2012": "-", "\u2013": "-", "\u2014": "-", "\u2015": "-", "\u2212": "-",
};

/** A text shorter than this is folded again each time: caching it would save nothing. */
const SEARCH_CACHE_MIN_CHARS = 2000;
let lastSearched: { text: string; result: { folded: string; origin: number[] } } | null = null;

/** The text with every run of white space made one space and the quotes and dashes folded, and where each of its characters was in the text. */
function searchable(text: string): { folded: string; origin: number[] } {
  if (text === lastSearched?.text) return lastSearched.result;
  let folded = "";
  const origin: number[] = [];
  let pendingSpace = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (/\s/.test(character)) {
      pendingSpace = folded.length > 0;
      continue;
    }
    if (pendingSpace) {
      folded += " ";
      origin.push(index - 1);
      pendingSpace = false;
    }
    folded += QUOTE_FOLD[character] ?? character;
    origin.push(index);
  }
  const result = { folded, origin };
  // The quotes of one reply are all looked for in the same text: it is folded once.
  if (text.length > SEARCH_CACHE_MIN_CHARS) lastSearched = { text, result };
  return result;
}


/** At most this many copies of a quote are counted. */
const MAX_COUNTED_OCCURRENCES = 100;

/**
 * The anchor of a quote in a text, found verbatim but for white space and for typographic quotes and dashes: the anchor holds the passage as the text
 * has it. A quote that is empty, too long, not in the text, or in it more than once (it would not say which) is no anchor: `problem` says why.
 */
export function quoteAnchor(text: string, quote: string): { anchor: TextAnchor; start: number; end: number } | { problem: string; occurrences: number } {
  const needle = searchable(typeof quote === "string" ? quote : "").folded;
  if (!needle) return { problem: "the quote is empty", occurrences: 0 };
  if (needle.length > QUALITY_QUOTE_MAX_CHARS) return { problem: `the quote is longer than ${QUALITY_QUOTE_MAX_CHARS} characters`, occurrences: 0 };
  const haystack = searchable(typeof text === "string" ? text : "");
  const found: number[] = [];
  for (let at = haystack.folded.indexOf(needle); at >= 0 && found.length < MAX_COUNTED_OCCURRENCES; at = haystack.folded.indexOf(needle, at + 1)) found.push(at);
  if (!found.length) return { problem: "the quote is not in the text", occurrences: 0 };
  if (found.length > 1) return { problem: `the quote is in the text ${found.length >= MAX_COUNTED_OCCURRENCES ? `at least ${found.length}` : found.length} times, so it does not say which passage it is about`, occurrences: found.length };
  const start = haystack.origin[found[0]];
  const end = haystack.origin[found[0] + needle.length - 1] + 1;
  const range = anchorFromRange(text, start, end);
  if (!range) return { problem: "the quote is empty", occurrences: 0 };
  return { anchor: { quote: range.quote, prefix: range.prefix, suffix: range.suffix, offset: range.offset }, start: range.start, end: range.end };
}

// ─── Statuses ───────────────────────────────────────────────────────────────────────────────────────────────────────────

const LEGACY_READING: Readonly<Record<string, { status: QualityFindingStatus; needsReview?: true }>> = {
  open: { status: "open" },
  resolved: { status: "resolved" },
  ignored: { status: "dismissed" },
  false_positive: { status: "false_positive" },
  needs_review: { status: "open", needsReview: true },
};

const LEGACY_WRITING: Readonly<Record<QualityFindingStatus, LegacyAuditStatus>> = {
  open: "open",
  accepted: "open",
  dismissed: "ignored",
  false_positive: "false-positive",
  intentional: "ignored",
  deferred: "open",
  in_resolution: "open",
  proposed_fix: "needs-review",
  fixed_pending_verification: "needs-review",
  verified: "resolved",
  stale: "needs-review",
  reopened: "open",
  resolved: "resolved",
};

/**
 * A status as a file may have it: one of the site's (`ignored` is `dismissed`, `false-positive` is `false_positive`, `needs-review` is an open finding
 * flagged `needsReview`, `resolved` stays the author's `resolved`) or of the engine's, whatever its case and separators. A status neither knows is read
 * as `open`, and `unknown` gives it as it was.
 */
export function readFindingStatus(raw: unknown): { status: QualityFindingStatus; needsReview?: true; unknown?: string } {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text) return { status: "open" };
  const key = text.toLowerCase().replace(/[\s-]+/g, "_");
  const legacy = LEGACY_READING[key];
  if (legacy) return { ...legacy };
  const status = (QUALITY_FINDING_STATUSES as readonly string[]).includes(key) ? key as QualityFindingStatus : null;
  return status ? { status } : { status: "open", unknown: text };
}

/** The status the site knows for a status of the engine: what the site shows (and what a file says in `status`). */
export function legacyAuditStatus(status: QualityFindingStatus, needsReview?: boolean): LegacyAuditStatus {
  if (status === "open" && needsReview) return "needs-review";
  return LEGACY_WRITING[status] ?? "open";
}

/** Whether a status closes a finding (a decision, a verification, the author's «resolved»): a closed finding can only be reopened, with a reason. */
export function isClosedFindingStatus(status: QualityFindingStatus): boolean {
  return QUALITY_CLOSED_STATUSES.includes(status);
}

// ─── Making a finding ───────────────────────────────────────────────────────────────────────────────────────────────────

/** What makes a finding: what is wrong, where, who found it. */
export interface QualityFindingInput {
  category: string;
  severity?: QualitySeverity;
  certainty?: QualityCertainty;
  kind?: QualityFindingKind;
  description: string;
  evidence?: string;
  /** Why it is a problem (`conflictExplanation`). */
  why?: string;
  /** The smallest change that fixes it (`correctionSuggestion`). */
  suggestion?: string;
  target: QualityTarget;
  anchor?: TextAnchor;
  /** The passage shown with the finding when it has no anchor of its own. */
  excerpt?: string;
  auditor?: QualityAuditorRef;
  criteria?: readonly string[];
  origin?: QualityOrigin;
  sources?: readonly string[];
  graphRefs?: readonly string[];
  contractHashes?: Readonly<Record<string, string>>;
  /** The hash of the text; `target.hash` when absent. */
  targetHash?: string;
}

/** A category as the site writes it: lower case, words joined by dashes; `other` when there is none. */
export function normalizeFindingCategory(category: unknown): string {
  return (typeof category === "string" ? category : "").trim().toLowerCase().replace(/[\s_]+/g, "-") || "other";
}

/** A new open finding. Its id and its `stableKey` are deterministic: the same finding of the same auditor on the same target is the same finding. */
export function createQualityFinding(input: QualityFindingInput, now: string): QualityFinding {
  const target = input.target;
  const category = normalizeFindingCategory(input.category);
  const kind = input.kind ?? "semantic";
  const anchor = input.anchor ? { quote: input.anchor.quote, prefix: input.anchor.prefix, suffix: input.anchor.suffix, offset: input.anchor.offset } : undefined;
  const excerpt = anchor?.quote ?? (input.excerpt?.trim() || undefined);
  const position: QualityPosition = {
    bookId: target.bookId,
    ...(target.chapterId ? { chapterId: target.chapterId } : {}),
    ...(target.paragraphId ? { paragraphId: target.paragraphId } : {}),
    ...(anchor ? { textOffset: anchor.offset } : {}),
    ...(excerpt ? { excerpt } : {}),
    ...(target.heading ? { heading: target.heading } : {}),
    ...(target.sourcePath ? { sourcePath: target.sourcePath } : {}),
  };
  const description = input.description.trim();
  const evidence = (input.evidence ?? "").trim();
  const fingerprint = findingFingerprint({ category, kind, position, anchor, description, evidence });
  const targetHash = input.targetHash ?? target.hash;
  return {
    id: `qf-${qualityTextHash(`${input.auditor?.id ?? input.origin?.kind ?? "finding"}\n${fingerprint}`).slice(0, 20)}`,
    stableKey: fingerprint,
    category,
    severity: input.severity ?? "medium",
    certainty: input.certainty ?? "possible",
    status: "open",
    position,
    description,
    evidence,
    structuredSourceRef: {
      path: target.sourcePath ?? "",
      ...(target.chapterId ? { chapterId: target.chapterId } : {}),
      ...(target.paragraphId ? { paragraphId: target.paragraphId } : {}),
      ...(target.heading ? { heading: target.heading } : {}),
      ...(anchor ? { textOffset: anchor.offset } : {}),
    },
    conflictExplanation: (input.why ?? "").trim(),
    correctionSuggestion: (input.suggestion ?? "").trim(),
    authorNote: "",
    createdAt: now,
    updatedAt: now,
    ...(input.auditor ? { auditor: { id: input.auditor.id, version: input.auditor.version } } : {}),
    criteria: unique(input.criteria ?? []),
    kind,
    ...(anchor ? { anchor } : {}),
    ...(targetHash ? { targetHash } : {}),
    origin: input.origin ? { ...input.origin } : { kind: "audit" },
    sources: unique(input.sources ?? []),
    graphRefs: unique(input.graphRefs ?? []),
    history: [],
    ...(input.contractHashes && Object.keys(input.contractHashes).length ? { contractHashes: { ...input.contractHashes } } : {}),
  };
}

/** Errors are errors however they were found; a style preference and a creative suggestion are each a thing of their own. */
function kindClass(kind: QualityFindingKind): string {
  return kind === "style" || kind === "creative_suggestion" ? kind : "error";
}

/**
 * The fingerprint of a finding, stable through rewording: its category, its kind (an error, a style preference or a creative suggestion), its target, and
 * the passage it is anchored to — or, for a general finding, the words of its description and evidence, ignoring case, accents, punctuation and spacing.
 * Two findings with the same fingerprint are the same problem, whoever found it.
 */
export function findingFingerprint(finding: Pick<QualityFinding, "category" | "kind" | "position" | "anchor" | "description" | "evidence"> & Partial<Pick<QualityFinding, "structuredSourceRef">>): string {
  const subject = finding.anchor?.quote
    ? `quote ${comparableWords(finding.anchor.quote)}`
    : `text ${comparableWords(`${finding.description} ${finding.evidence}`)}`;
  return `fp-${qualityTextHash([comparableWords(finding.category), kindClass(finding.kind), qualityTargetKey(finding), subject].join("\n"))}`;
}

// ─── Lifecycle ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Who may set each status. An agent that asks for `verified` or `resolved` only claims a fix (`fixed_pending_verification`). */
const ALLOWED_BY: Readonly<Record<QualityFindingStatus, readonly QualityActor[]>> = {
  open: ["author", "director", "auditor", "system"],
  accepted: ["author", "director"],
  dismissed: ["author", "director"],
  false_positive: ["author", "director", "auditor"],
  intentional: ["author", "director"],
  deferred: ["author", "director"],
  in_resolution: ["author", "director", "agent", "system"],
  proposed_fix: ["author", "director", "agent", "auditor"],
  fixed_pending_verification: ["author", "director", "agent", "system"],
  verified: ["author", "director", "auditor", "system"],
  stale: ["author", "director", "auditor", "system"],
  reopened: ["author", "director", "auditor", "system"],
  resolved: ["author"],
};

/** The decisions that need a reason. */
const NEEDS_REASON: ReadonlySet<QualityFindingStatus> = new Set(["dismissed", "false_positive", "intentional"]);

/** What a change of status needs besides the status: who, when, why, and for `verified` the check and the hash of the text as it is now. */
export interface QualityTransitionOptions {
  by: QualityActor;
  at: string;
  reason?: string;
  verification?: QualityVerification;
  /** The hash of the target's text as it is now: a verification must have been made on it. */
  currentTextHash?: string;
}

/** The finding after the change (`downgraded`: an agent's claim of a fix; `unchanged`: it already had that status), or why the change is refused. */
export type QualityTransitionResult =
  | { ok: true; finding: QualityFinding; downgraded?: true; unchanged?: true }
  | { ok: false; finding: QualityFinding; problem: string };

function isStatus(value: unknown): value is QualityFindingStatus {
  return typeof value === "string" && (QUALITY_FINDING_STATUSES as readonly string[]).includes(value);
}

function isActor(value: unknown): value is QualityActor {
  return typeof value === "string" && (QUALITY_ACTORS as readonly string[]).includes(value);
}

/** The finding with one more entry in its history, at `at`; the old «needs review», an unknown status and a stale flag are answered by it. */
function withTransition(finding: QualityFinding, to: QualityFindingStatus, by: QualityActor, at: string, reason?: string): QualityFinding {
  const { needsReview: _needsReview, rawStatus: _rawStatus, staleReason, ...rest } = finding;
  const entry: QualityTransition = { at, from: finding.status, to, by, ...(reason ? { reason } : {}) };
  return { ...rest, status: to, updatedAt: at, history: [...finding.history, entry], ...(to === "stale" && staleReason ? { staleReason } : {}) };
}

/**
 * The finding in another status, by `options.by`, or why not. The rules: an agent asking for `verified` or `resolved` reaches `fixed_pending_verification`
 * only (a claim, `downgraded`); `verified` needs a successful verification whose `textHash` is `currentTextHash`, of a text that is not the one the finding
 * was made on; `dismissed`, `false_positive` and `intentional` need a reason; a closed finding can only be `reopened`, with a reason; `resolved` is the
 * author's alone, and each status has the actors that may set it. The history is appended to and the finding given is never changed.
 */
export function transitionFinding(finding: QualityFinding, to: QualityFindingStatus, options: QualityTransitionOptions): QualityTransitionResult {
  const refuse = (problem: string): QualityTransitionResult => ({ ok: false, finding, problem });
  if (!isStatus(to)) return refuse(`«${String(to)}» is not a status of a finding`);
  if (!isActor(options.by)) return refuse(`«${String(options.by)}» cannot change a finding: the actors are ${QUALITY_ACTORS.join(", ")}`);
  if (typeof options.at !== "string" || !options.at.trim()) return refuse("a change of status needs its time");
  const downgraded = options.by === "agent" && (to === "verified" || to === "resolved");
  const target: QualityFindingStatus = downgraded ? "fixed_pending_verification" : to;
  if (finding.status === target) return { ok: true, finding, unchanged: true };
  const closed = isClosedFindingStatus(finding.status);
  const reason = options.reason?.trim() || undefined;
  if (closed && target !== "reopened") return refuse(`the finding is ${finding.status}: it can only be reopened, with a reason`);
  if (!ALLOWED_BY[target].includes(options.by)) return refuse(`${options.by} cannot set a finding to ${target}`);
  if (NEEDS_REASON.has(target) && !reason) return refuse(`${target} needs a reason`);
  if (target === "reopened" && closed && !reason) return refuse(`reopening a ${finding.status} finding needs a reason`);
  if (target === "verified") {
    const verification = options.verification;
    if (!verification) return refuse("verified needs a verification: a check of the text by an auditor or the Director");
    if (verification.result !== "verified") return refuse("the verification failed: the finding is not verified");
    if (!options.currentTextHash || verification.textHash !== options.currentTextHash) return refuse("the verification was not made on the current text of the target");
    if (finding.targetHash && finding.targetHash === options.currentTextHash) return refuse("the text did not change since the finding was made: nothing in it was fixed");
  }
  let next = withTransition(finding, target, options.by, options.at, reason);
  if (options.verification && !downgraded) next = { ...next, verification: { ...options.verification } };
  return downgraded ? { ok: true, finding: next, downgraded: true } : { ok: true, finding: next };
}

/** The status a stale finding had before it went stale. */
function statusBeforeStale(finding: QualityFinding): QualityFindingStatus {
  for (let index = finding.history.length - 1; index >= 0; index -= 1) {
    const entry = finding.history[index];
    if (entry.to === "stale") return isClosedFindingStatus(entry.from) || entry.from === "stale" ? "open" : entry.from;
  }
  return "open";
}

// ─── Duplicates and reruns ──────────────────────────────────────────────────────────────────────────────────────────────

const SEVERITY_RANK = new Map<string, number>(QUALITY_SEVERITIES.map((severity, index) => [severity, index]));
const CERTAINTY_RANK = new Map<string, number>(QUALITY_CERTAINTIES.map((certainty, index) => [certainty, index]));

/** The place of a severity from the gravest (0, critical) down: a lower rank is graver. */
export function severityRank(severity: QualitySeverity): number {
  return SEVERITY_RANK.get(severity) ?? QUALITY_SEVERITIES.length;
}

function moreSevere(left: QualitySeverity, right: QualitySeverity): QualitySeverity {
  return severityRank(right) < severityRank(left) ? right : left;
}

function moreCertain(left: QualityCertainty, right: QualityCertainty): QualityCertainty {
  return (CERTAINTY_RANK.get(right) ?? 9) < (CERTAINTY_RANK.get(left) ?? 9) ? right : left;
}

function membersOf(finding: QualityFinding): QualityClusterMember[] {
  return finding.cluster?.length ? finding.cluster : [{ id: finding.id, auditor: finding.auditor?.id ?? finding.origin.kind }];
}

function joinMembers(...groups: QualityClusterMember[][]): QualityClusterMember[] {
  const seen = new Set<string>();
  const members: QualityClusterMember[] = [];
  for (const member of groups.flat()) {
    const key = `${member.id}\n${member.auditor}`;
    if (seen.has(key)) continue;
    seen.add(key);
    members.push({ id: member.id, auditor: member.auditor });
  }
  return members;
}

function earlier(left: string, right: string): string {
  return !left || (right && right < left) ? right : left;
}

function later(left: string, right: string): string {
  return !left || (right && right > left) ? right : left;
}

/** A duplicate merged into the finding that stands for both: the graver severity, the surer certainty, every criterion, source and provenance. */
function mergeDuplicate(primary: QualityFinding, duplicate: QualityFinding): QualityFinding {
  const cluster = joinMembers(membersOf(primary), membersOf(duplicate));
  return {
    ...primary,
    severity: moreSevere(primary.severity, duplicate.severity),
    certainty: moreCertain(primary.certainty, duplicate.certainty),
    criteria: unique([...primary.criteria, ...duplicate.criteria]),
    sources: unique([...primary.sources, ...duplicate.sources]),
    graphRefs: unique([...primary.graphRefs, ...duplicate.graphRefs]),
    conflictExplanation: primary.conflictExplanation || duplicate.conflictExplanation || "",
    correctionSuggestion: primary.correctionSuggestion || duplicate.correctionSuggestion || "",
    createdAt: earlier(primary.createdAt, duplicate.createdAt),
    updatedAt: later(primary.updatedAt, duplicate.updatedAt),
    ...(cluster.length > 1 ? { cluster } : {}),
  };
}

/**
 * The findings with the duplicates merged: findings with the same fingerprint (the same problem on the same target, found by different auditors or twice
 * by one) become the first of them, with the graver severity, the surer certainty, every criterion and source, and every provenance in `cluster`. Errors,
 * style preferences and creative suggestions are never merged with each other.
 */
export function aggregateFindings(findings: readonly QualityFinding[]): QualityFinding[] {
  const groups = new Map<string, QualityFinding>();
  for (const finding of findings) {
    const key = findingFingerprint(finding);
    const kept = groups.get(key);
    groups.set(key, kept ? mergeDuplicate(kept, finding) : finding);
  }
  return [...groups.values()];
}

/** Decisions a rerun never overturns: what the author or the Director decided of a finding. */
const DECISIONS: ReadonlySet<QualityFindingStatus> = new Set(["dismissed", "false_positive", "intentional", "resolved"]);

/** A finding found again by a new run, merged into the one it already was. */
function carryOver(previous: QualityFinding, found: QualityFinding, at: string): QualityFinding {
  const cluster = found.id !== previous.id || previous.cluster?.length || found.cluster?.length ? joinMembers(membersOf(previous), membersOf(found)) : undefined;
  const withCluster = cluster && cluster.length > 1 ? { cluster } : {};
  if (DECISIONS.has(previous.status)) {
    // The decision stands. A general finding whose text changed under it is flagged: the decision was taken on another text.
    const textChanged = !previous.anchor && Boolean(previous.targetHash && found.targetHash && previous.targetHash !== found.targetHash);
    return { ...previous, ...withCluster, ...(textChanged ? { staleReason: "text_changed" } : {}) };
  }
  const { staleReason: _staleReason, ...fresh } = found;
  const merged: QualityFinding = {
    ...fresh,
    id: previous.id,
    stableKey: previous.stableKey,
    status: previous.status,
    ...(previous.needsReview ? { needsReview: true } : {}),
    ...(previous.rawStatus ? { rawStatus: previous.rawStatus } : {}),
    authorNote: previous.authorNote ?? "",
    history: previous.history,
    createdAt: previous.createdAt,
    ...(previous.verification ? { verification: previous.verification } : {}),
    sources: unique([...previous.sources, ...found.sources]),
    graphRefs: unique([...previous.graphRefs, ...found.graphRefs]),
    ...(previous.extra || found.extra ? { extra: { ...previous.extra, ...found.extra } } : {}),
    ...withCluster,
  };
  if (!cluster || cluster.length <= 1) delete merged.cluster;
  if (previous.status === "verified") return withTransition(merged, "reopened", "auditor", at, "found again after it was verified");
  if (previous.status === "fixed_pending_verification") return withTransition(merged, "reopened", "auditor", at, "found again after the fix it was waiting to verify");
  if (previous.status === "stale") {
    const before = statusBeforeStale(previous);
    return withTransition(merged, before === "fixed_pending_verification" ? "reopened" : before, "system", at, "confirmed by a new run");
  }
  return merged;
}

/**
 * The findings of a new run merged into those of the earlier ones, matched by id, then by fingerprint. A finding found again keeps its id, status, author's
 * note, history and verification, and takes what the new run says of it; a decision (dismissed, false positive, intentional, resolved) is never reopened —
 * a general one whose text changed under it is only flagged `text_changed`; a verified finding found again is a regression and is `reopened`, and so is
 * one that waited for the verification of a fix; a stale one found again gets back the status it had. What the new run did not find is kept as it was
 * (only a verification closes a finding), and what it found for the first time is added at the end.
 */
export function mergeRerun(previous: readonly QualityFinding[], next: readonly QualityFinding[], options: { now?: string } = {}): QualityFinding[] {
  const result: QualityFinding[] = [...previous];
  const byId = new Map<string, number>();
  const byPrint = new Map<string, number>();
  previous.forEach((finding, index) => {
    if (!byId.has(finding.id)) byId.set(finding.id, index);
    const print = findingFingerprint(finding);
    if (!byPrint.has(print)) byPrint.set(print, index);
  });
  const matched = new Set<number>();
  for (const found of next) {
    const index = byId.get(found.id) ?? byPrint.get(findingFingerprint(found));
    if (index === undefined) {
      const added = result.length;
      result.push(found);
      byId.set(found.id, added);
      byPrint.set(findingFingerprint(found), added);
      matched.add(added);
      continue;
    }
    if (matched.has(index)) {
      // A second finding of this run for the same problem: a duplicate.
      result[index] = mergeDuplicate(result[index], found);
      continue;
    }
    matched.add(index);
    result[index] = carryOver(result[index], found, options.now ?? found.updatedAt);
  }
  return result;
}

// ─── Staleness and re-anchoring ─────────────────────────────────────────────────────────────────────────────────────────

/** What a refresh compares a finding with: the texts of the targets as they are now, the versions of the auditors, the hashes of the contracts. */
export interface QualityRefreshInput {
  /** By `qualityTargetKey`: the text in the form the findings were made on (as given to `readAuditorReply`), and its hash. */
  texts?: ReadonlyMap<string, { text: string; hash: string }>;
  profileVersions?: ReadonlyMap<string, number>;
  contractHashes?: ReadonlyMap<string, string>;
  /** The time of the history entries; the current time when absent. */
  now?: string;
}

type StaleCause = "text" | "auditor" | "contract";

const CAUSE_OF: Readonly<Record<QualityStaleReason, StaleCause>> = {
  passage_removed: "text",
  text_changed: "text",
  passage_edited: "text",
  auditor_changed: "auditor",
  contract_changed: "contract",
};

/** The reasons that make an open finding stale; `passage_edited` only flags it. */
const HARD_REASONS: ReadonlySet<QualityStaleReason> = new Set(["passage_removed", "text_changed", "auditor_changed", "contract_changed"]);

function isStaleReason(value: unknown): value is QualityStaleReason {
  return typeof value === "string" && (QUALITY_STALE_REASONS as readonly string[]).includes(value);
}

function withOffset(finding: QualityFinding, offset: number): QualityFinding {
  if (!finding.anchor) return finding;
  return {
    ...finding,
    anchor: { ...finding.anchor, offset },
    position: { ...finding.position, textOffset: offset },
    ...(finding.structuredSourceRef ? { structuredSourceRef: { ...finding.structuredSourceRef, textOffset: offset } } : {}),
  };
}

function withStaleReason(finding: QualityFinding, reason: QualityStaleReason | undefined): QualityFinding {
  if (finding.staleReason === reason) return finding;
  if (reason) return { ...finding, staleReason: reason };
  const { staleReason: _staleReason, ...rest } = finding;
  return rest;
}

function refreshOne(finding: QualityFinding, input: QualityRefreshInput, at: string): QualityFinding {
  let next = finding;
  const reasons: QualityStaleReason[] = [];
  const checked = new Set<StaleCause>();
  const current = input.texts?.get(qualityTargetKey(finding));
  if (current) {
    checked.add("text");
    const changed = finding.targetHash !== undefined && current.hash !== finding.targetHash;
    if (finding.anchor && (changed || finding.targetHash === undefined)) {
      const match = locateAnchor(finding.anchor, current.text);
      if (match.state === "exact" || match.state === "moved") {
        if (match.start !== finding.anchor.offset) next = withOffset(next, match.start);
      } else if (match.state === "edited") {
        reasons.push("passage_edited");
      } else {
        reasons.push("passage_removed");
      }
    } else if (changed) {
      reasons.push("text_changed");
    }
  }
  if (finding.auditor && input.profileVersions?.has(finding.auditor.id)) {
    checked.add("auditor");
    if (input.profileVersions.get(finding.auditor.id) !== finding.auditor.version) reasons.push("auditor_changed");
  }
  if (finding.contractHashes && input.contractHashes) {
    for (const [ref, hash] of Object.entries(finding.contractHashes)) {
      const now = input.contractHashes.get(ref);
      if (now === undefined) continue;
      checked.add("contract");
      if (now !== hash) reasons.push("contract_changed");
    }
  }
  // A cause that was not checked this time is still there.
  if (isStaleReason(finding.staleReason) && !checked.has(CAUSE_OF[finding.staleReason])) reasons.push(finding.staleReason);
  const reason = QUALITY_STALE_REASONS.find((entry) => reasons.includes(entry));
  const hard = reasons.some((entry) => HARD_REASONS.has(entry));

  if (isClosedFindingStatus(next.status)) return withStaleReason(next, reason);
  if (hard) {
    if (next.status === "stale") return withStaleReason(next, reason);
    return { ...withTransition(next, "stale", "system", at, reason), staleReason: reason! };
  }
  if (next.status === "stale") {
    const restored = withTransition(next, statusBeforeStale(next), "system", at, "the cause of staleness is gone");
    return withStaleReason(restored, reason);
  }
  return withStaleReason(next, reason);
}

/**
 * The findings compared with what they were judged against. A finding whose text, auditor (`profileVersions`) or contract (`contractHashes`) changed
 * becomes `stale`, with its `staleReason` and a history entry of the system; a closed finding keeps its decision and is only flagged with the reason.
 * An anchored finding follows its passage (`locateAnchor`): found verbatim (`exact`, `moved`) its offset is updated and the finding still holds; found
 * edited it is kept and flagged `passage_edited`; not found (`orphaned`) it is stale (`passage_removed`), and its anchor is never moved to another
 * sentence. A cause that is gone gives the finding back the status it had. Only what is given is checked: a cause that cannot be checked stays as it was.
 */
export function refreshFindingStates(findings: readonly QualityFinding[], input: QualityRefreshInput): QualityFinding[] {
  const at = input.now ?? new Date().toISOString();
  return findings.map((finding) => refreshOne(finding, input, at));
}
