import { stringify } from "yaml";
import { isSafeBookPath } from "../book/paths.js";
import type { BookFileChange } from "../book/store.js";
import { FrontmatterError, parseMarkdown } from "../markdown/frontmatter.js";
import type { TextAnchor } from "../annotations/model.js";
import {
  QUALITY_ACTORS,
  QUALITY_CERTAINTIES,
  QUALITY_FINDING_KINDS,
  QUALITY_ORIGIN_KINDS,
  QUALITY_SEVERITIES,
  aggregateFindings,
  isClosedFindingStatus,
  legacyAuditStatus,
  mergeRerun,
  readFindingStatus,
  type QualityActor,
  type QualityClusterMember,
  type QualityFinding,
  type QualityFindingStatus,
  type QualityOrigin,
  type QualityPosition,
  type QualitySourceRef,
  type QualityTransition,
  type QualityVerification,
} from "./findings.js";
import { enumOf, isRecord, textList, textOf } from "./util.js";

/**
 * The reports of the Audit: the same files the site writes today (`audit/book.md`, `audit/chapters/<chapter>/chapter.md`,
 * `audit/chapters/<chapter>/paragraphs/<scene>.md`), Markdown with the whole report in the frontmatter and a body for people. The engine reads every file
 * the site writes (its statuses mapped: `readFindingStatus`), writes files the site still reads (each finding's `status` is one the site knows, the
 * engine's own in `qualityStatus` when it says more; every new field is optional and the site ignores it), keeps the keys it does not know, and writes a
 * report of the site back byte for byte. The findings of the editorial loops go into the report of their target, in the same list as those of the Audit.
 */

export const AUDIT_REPORT_SCHEMA_VERSION = 1;
export const AUDIT_REPORT_DIRECTORY = "audit";
export const AUDIT_REPORT_BOOK_PATH = "audit/book.md";
/** The strategy the site's Audit writes; kept as a file says it. */
export const AUDIT_REPORT_STRATEGY = "hierarchical-complete-coverage";
export const AUDIT_REPORT_MAX_CHUNK_CHARACTERS = 45_000;

export type AuditReportScope = "book" | "chapter" | "paragraph";
export const AUDIT_REPORT_SCOPES: readonly AuditReportScope[] = ["book", "chapter", "paragraph"];
export type AuditReportDepth = "quick" | "standard" | "deep";
export const AUDIT_REPORT_DEPTHS: readonly AuditReportDepth[] = ["quick", "standard", "deep"];
export type AuditReportResult = "passed" | "passed-with-warnings" | "needs-review" | "failed";
export const AUDIT_REPORT_RESULTS: readonly AuditReportResult[] = ["passed", "passed-with-warnings", "needs-review", "failed"];

/** One source a report was made on, as the site records it. */
export interface AuditReportSource {
  path: string;
  hash: string;
  role: string;
}

/** A report of the Audit, with the field names of the site's `AuditReport` and the findings of the quality engine. */
export interface QualityAuditReport {
  schemaVersion: number;
  type: "audit";
  id: string;
  scope: AuditReportScope;
  bookId: string;
  chapterId?: string;
  /** The slug of the scene file (the site's paragraph). */
  paragraphId?: string;
  paragraphNum?: string;
  targetId: string;
  targetTitle: string;
  /** As the file says it: a writer never trusts it (`auditReportFileChange` derives the path from the target). */
  reportPath: string;
  sourcePath: string;
  href: string;
  sourceHref: string;
  language: string;
  depth: AuditReportDepth;
  status: "completed";
  createdAt: string;
  updatedAt: string;
  sourceManifest: AuditReportSource[];
  sourceHash: string;
  timelineVersion: string;
  secretsVersion: string;
  entityContextHash: string;
  /** The settings of the site's Audit, as written. */
  contextSettings: Record<string, unknown>;
  strategy: string;
  passCount: number;
  chunkCount: number;
  maxChunkCharacters: number;
  /** The calls of the site's Audit, as written. */
  generationRuns: Array<Record<string, unknown>>;
  requestIds: string[];
  providers: string[];
  integrationIds: string[];
  models: string[];
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  cost?: number;
  currency?: string;
  findings: QualityFinding[];
  executiveSummary: string;
  recommendedFixOrder: string[];
  finalAssessment: string;
  auditResult: AuditReportResult;
  missingContext: string[];
  /** The body as the file has it (a report is always written with the body `renderAuditReportBody` makes). */
  body: string;
  stale?: boolean;
  /** Entries of `findings` this version cannot read (no id, not a mapping): written back as they were, at the end of the list. */
  unreadableFindings?: unknown[];
  /** Keys of the frontmatter neither the site nor the engine writes: kept, and written first, as the site does. */
  extra?: Record<string, unknown>;
}

/** What a report is about, for a report the engine makes or fills: its scope and the ids of its book, chapter and scene. */
export interface QualityReportTarget {
  scope: AuditReportScope;
  bookId: string;
  chapterId?: string;
  paragraphId?: string;
  paragraphNum?: string;
  title?: string;
  sourcePath?: string;
  language?: string;
}

// ─── Paths ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

function safeSegment(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && !value.includes("/") && !value.includes("\\") && value === value.trim();
}

/** The file of the report of a target, as the site names it; `null` for a target that is incomplete or would name an unsafe file. */
export function auditReportPath(target: { scope: string; chapterId?: string; paragraphId?: string }): string | null {
  let path: string | null = null;
  if (target.scope === "book") path = AUDIT_REPORT_BOOK_PATH;
  else if (target.scope === "chapter" && safeSegment(target.chapterId)) path = `audit/chapters/${target.chapterId}/chapter.md`;
  else if (target.scope === "paragraph" && safeSegment(target.chapterId) && safeSegment(target.paragraphId)) path = `audit/chapters/${target.chapterId}/paragraphs/${target.paragraphId}.md`;
  return path && isSafeBookPath(path) ? path : null;
}

/** The id of the target of a report, as the site writes it: `book:<book>`, `chapter:<chapter>`, `paragraph:<chapter>:<scene>`. */
export function auditReportTargetId(target: { scope: string; bookId?: string; chapterId?: string; paragraphId?: string }): string | null {
  if (target.scope === "book") return `book:${target.bookId ?? ""}`;
  if (target.scope === "chapter") return target.chapterId ? `chapter:${target.chapterId}` : null;
  if (target.scope === "paragraph") return target.chapterId && target.paragraphId ? `paragraph:${target.chapterId}:${target.paragraphId}` : null;
  return null;
}

// ─── Reading ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const FINDING_KEYS = new Set([
  "id", "stableKey", "category", "severity", "certainty", "status", "qualityStatus", "position", "description", "evidence", "structuredSourceRef",
  "conflictExplanation", "correctionSuggestion", "authorNote", "createdAt", "updatedAt", "auditor", "criteria", "kind", "anchor", "targetHash", "origin",
  "sources", "graphRefs", "history", "verification", "staleReason", "cluster", "contractHashes",
]);
const POSITION_KEYS = new Set(["bookId", "chapterId", "paragraphId", "textOffset", "excerpt", "heading", "sourcePath"]);
const SOURCE_KEYS = new Set(["path", "chapterId", "paragraphId", "heading", "textOffset"]);

/** The keys the site writes (some of them derived, and written again from the report), and the engine's: anything else is `extra`. */
const REPORT_KEYS = new Set([
  "schemaVersion", "type", "id", "scope", "bookId", "chapterId", "paragraphId", "paragraphNum", "targetId", "targetTitle", "reportPath", "sourcePath", "href",
  "sourceHref", "language", "depth", "auditDepth", "severityThreshold", "status", "createdAt", "updatedAt", "sourceManifest", "sourceHash", "sourceContentHash",
  "sourceContentVersion", "sourceUpdatedAt", "gitCommit", "timelineVersion", "secretsVersion", "entityContextHash", "contextSettings", "strategy", "passCount",
  "chunkCount", "maxChunkCharacters", "routerTask", "generationRuns", "requestIds", "providers", "integrationIds", "models", "provider", "model", "inputTokens",
  "cachedInputTokens", "outputTokens", "estimatedCost", "finalCost", "currency", "findings", "executiveSummary", "recommendedFixOrder", "finalAssessment",
  "auditResult", "missingContext", "issueCount", "criticalCount", "highCount", "mediumCount", "lowCount", "informationalCount", "passed", "stale",
]);

function extraOf(source: Record<string, unknown>, known: ReadonlySet<string>): Record<string, unknown> | undefined {
  const extra = Object.fromEntries(Object.entries(source).filter(([key]) => !known.has(key)));
  return Object.keys(extra).length ? extra : undefined;
}

const optionalText = (value: unknown): string | undefined => textOf(value) || undefined;
const optionalNumber = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);

function readPosition(value: Record<string, unknown>, source: Record<string, unknown>, bookId: string): QualityPosition {
  const extra = extraOf(value, POSITION_KEYS);
  const chapterId = optionalText(value.chapterId);
  const paragraphId = optionalText(value.paragraphId);
  const textOffset = optionalNumber(value.textOffset);
  const excerpt = optionalText(value.excerpt);
  const heading = optionalText(value.heading);
  const sourcePath = textOf(value.sourcePath) || textOf(source.path) || undefined;
  return {
    bookId: textOf(value.bookId) || bookId,
    ...(chapterId ? { chapterId } : {}),
    ...(paragraphId ? { paragraphId } : {}),
    ...(textOffset !== undefined ? { textOffset } : {}),
    ...(excerpt ? { excerpt } : {}),
    ...(heading ? { heading } : {}),
    ...(sourcePath ? { sourcePath } : {}),
    ...(extra ? { extra } : {}),
  };
}

function readSourceRef(value: Record<string, unknown>, position: Record<string, unknown>): QualitySourceRef {
  const extra = extraOf(value, SOURCE_KEYS);
  const chapterId = optionalText(value.chapterId);
  const paragraphId = optionalText(value.paragraphId);
  const heading = optionalText(value.heading);
  const textOffset = optionalNumber(value.textOffset);
  return {
    path: textOf(value.path) || textOf(position.sourcePath),
    ...(chapterId ? { chapterId } : {}),
    ...(paragraphId ? { paragraphId } : {}),
    ...(heading ? { heading } : {}),
    ...(textOffset !== undefined ? { textOffset } : {}),
    ...(extra ? { extra } : {}),
  };
}

function readAnchor(value: unknown): TextAnchor | null {
  if (!isRecord(value) || typeof value.quote !== "string" || !value.quote) return null;
  const offset = optionalNumber(value.offset);
  if (offset === undefined || offset < 0) return null;
  return { quote: value.quote, prefix: typeof value.prefix === "string" ? value.prefix : "", suffix: typeof value.suffix === "string" ? value.suffix : "", offset };
}

function readTransition(value: unknown): QualityTransition | null {
  if (!isRecord(value)) return null;
  const at = textOf(value.at);
  const from = readFindingStatus(value.from);
  const to = readFindingStatus(value.to);
  const by = enumOf(value.by, QUALITY_ACTORS);
  if (!at || !by || from.unknown !== undefined || to.unknown !== undefined || typeof value.from !== "string" || typeof value.to !== "string") return null;
  const reason = textOf(value.reason);
  return { at, from: from.status, to: to.status, by, ...(reason ? { reason } : {}) };
}

function readVerification(value: unknown): QualityVerification | null {
  if (!isRecord(value)) return null;
  const at = textOf(value.at);
  const by = enumOf(value.by, QUALITY_ACTORS) as QualityActor | null;
  const result = value.result === "verified" || value.result === "failed" ? value.result : null;
  const textHash = textOf(value.textHash);
  if (!at || !by || !result || !textHash) return null;
  const note = textOf(value.note);
  return { at, by, result, textHash, ...(note ? { note } : {}) };
}

function readOrigin(value: unknown): QualityOrigin | null {
  if (value === undefined || value === null) return { kind: "audit" };
  if (!isRecord(value)) return null;
  const kind = enumOf(value.kind, QUALITY_ORIGIN_KINDS);
  if (!kind) return null;
  const runId = textOf(value.runId);
  const round = optionalNumber(value.round);
  return { kind, ...(runId ? { runId } : {}), ...(round !== undefined ? { round } : {}) };
}

/** Reads one finding of a report; `null` (with the problem said) for an entry that is not one, which the caller keeps as it is. */
function readReportFinding(value: unknown, bookId: string, index: number, problems: string[]): QualityFinding | null {
  if (!isRecord(value)) {
    problems.push(`finding ${index + 1} is not a mapping of fields: it is kept as it is and not read`);
    return null;
  }
  const id = textOf(value.id);
  if (!id) {
    problems.push(`finding ${index + 1} («${textOf(value.description).slice(0, 60)}») is without an id: it is kept as it is and not read`);
    return null;
  }
  const extra: Record<string, unknown> = { ...extraOf(value, FINDING_KEYS) };
  const keepUnread = (key: string, what: string) => {
    problems.push(`finding ${id}: ${what}: it is kept as it is`);
    extra[key] = value[key];
  };

  const legacy = readFindingStatus(value.status);
  let status: QualityFindingStatus = legacy.status;
  let needsReview = legacy.needsReview;
  let rawStatus: string | undefined;
  if (legacy.unknown !== undefined) {
    problems.push(`finding ${id}: the status «${legacy.unknown}» is not known: it is read as open`);
    rawStatus = String(value.status);
  }
  if (value.qualityStatus !== undefined && value.qualityStatus !== null) {
    const precise = readFindingStatus(value.qualityStatus);
    if (precise.unknown !== undefined || typeof value.qualityStatus !== "string") keepUnread("qualityStatus", `qualityStatus ${JSON.stringify(value.qualityStatus)} is not a status`);
    else if (legacy.unknown === undefined && legacyAuditStatus(precise.status) === legacyAuditStatus(status, needsReview)) {
      // The status of the site still says what the engine wrote: the engine's status is the finding's. Otherwise a host that does not know it changed it.
      status = precise.status;
      needsReview = undefined;
    }
  }

  const severity = enumOf(value.severity, QUALITY_SEVERITIES);
  if (!severity && value.severity !== undefined) problems.push(`finding ${id}: the severity ${JSON.stringify(value.severity)} is not known: it is read as medium`);
  const certainty = enumOf(value.certainty, QUALITY_CERTAINTIES);
  if (!certainty && value.certainty !== undefined) problems.push(`finding ${id}: the certainty ${JSON.stringify(value.certainty)} is not known: it is read as possible`);
  const position = isRecord(value.position) ? value.position : {};
  const source = isRecord(value.structuredSourceRef) ? value.structuredSourceRef : {};

  let auditor: QualityFinding["auditor"];
  if (value.auditor !== undefined) {
    const read = isRecord(value.auditor) ? value.auditor : null;
    const version = read ? optionalNumber(read.version) : undefined;
    if (read && textOf(read.id) && version !== undefined) auditor = { id: textOf(read.id), version };
    else keepUnread("auditor", "the auditor cannot be read");
  }
  let kind: QualityFinding["kind"] = "semantic";
  if (value.kind !== undefined) {
    const read = enumOf(value.kind, QUALITY_FINDING_KINDS);
    if (read) kind = read;
    else keepUnread("kind", `the kind ${JSON.stringify(value.kind)} is not known`);
  }
  let anchor: TextAnchor | undefined;
  if (value.anchor !== undefined) {
    const read = readAnchor(value.anchor);
    if (read) anchor = read;
    else keepUnread("anchor", "the anchor cannot be read");
  }
  let origin: QualityOrigin = { kind: "audit" };
  if (value.origin !== undefined) {
    const read = readOrigin(value.origin);
    if (read) origin = read;
    else keepUnread("origin", "the origin cannot be read");
  }
  let history: QualityTransition[] = [];
  if (value.history !== undefined) {
    const entries = Array.isArray(value.history) ? value.history.map(readTransition) : [null];
    if (entries.every((entry): entry is QualityTransition => entry !== null)) history = entries;
    else keepUnread("history", "the history cannot be read whole");
  }
  let verification: QualityVerification | undefined;
  if (value.verification !== undefined) {
    const read = readVerification(value.verification);
    if (read) verification = read;
    else keepUnread("verification", "the verification cannot be read");
  }
  let cluster: QualityClusterMember[] | undefined;
  if (value.cluster !== undefined) {
    const members = Array.isArray(value.cluster) ? value.cluster.map((entry) => (isRecord(entry) && textOf(entry.id) ? { id: textOf(entry.id), auditor: textOf(entry.auditor) } : null)) : [null];
    if (members.every((entry): entry is QualityClusterMember => entry !== null)) cluster = members;
    else keepUnread("cluster", "the cluster cannot be read whole");
  }
  let contractHashes: Record<string, string> | undefined;
  if (value.contractHashes !== undefined) {
    const read = isRecord(value.contractHashes) && Object.values(value.contractHashes).every((entry) => typeof entry === "string") ? value.contractHashes as Record<string, string> : null;
    if (read) contractHashes = { ...read };
    else keepUnread("contractHashes", "the hashes of the contracts cannot be read");
  }
  const lists: Record<"criteria" | "sources" | "graphRefs", string[]> = { criteria: [], sources: [], graphRefs: [] };
  for (const key of ["criteria", "sources", "graphRefs"] as const) {
    if (value[key] === undefined) continue;
    const read = Array.isArray(value[key]) ? textList(value[key]) : null;
    if (read) lists[key] = read;
    else keepUnread(key, `${key} is not a list`);
  }
  const targetHash = textOf(value.targetHash);
  const staleReason = textOf(value.staleReason);

  return {
    id,
    stableKey: textOf(value.stableKey) || id,
    category: textOf(value.category) || "other",
    severity: severity ?? "medium",
    certainty: certainty ?? "possible",
    status,
    ...(needsReview ? { needsReview } : {}),
    position: readPosition(position, source, bookId),
    description: textOf(value.description),
    evidence: textOf(value.evidence),
    structuredSourceRef: readSourceRef(source, position),
    conflictExplanation: textOf(value.conflictExplanation),
    correctionSuggestion: textOf(value.correctionSuggestion),
    authorNote: textOf(value.authorNote),
    createdAt: textOf(value.createdAt),
    updatedAt: textOf(value.updatedAt),
    ...(auditor ? { auditor } : {}),
    criteria: lists.criteria,
    kind,
    ...(anchor ? { anchor } : {}),
    ...(targetHash ? { targetHash } : {}),
    origin,
    sources: lists.sources,
    graphRefs: lists.graphRefs,
    history,
    ...(verification ? { verification } : {}),
    ...(staleReason ? { staleReason } : {}),
    ...(cluster ? { cluster } : {}),
    ...(contractHashes ? { contractHashes } : {}),
    ...(rawStatus ? { rawStatus } : {}),
    ...(Object.keys(extra).length ? { extra } : {}),
  };
}

function readAuditResult(value: unknown, findings: readonly QualityFinding[]): AuditReportResult {
  const normalized = textOf(value).toLowerCase().replace(/[ _]+/g, "-");
  if ((AUDIT_REPORT_RESULTS as readonly string[]).includes(normalized)) return normalized as AuditReportResult;
  // The results of the first Audit of the site, migrated as the site migrates them.
  if (normalized === "issues-found") return findings.some((finding) => finding.severity === "critical") ? "failed" : "needs-review";
  if (normalized === "insufficient-context") return "passed-with-warnings";
  return findings.length ? "needs-review" : "passed";
}

const numberOr = (value: unknown, fallback: number): number => Number(value ?? fallback);
const stringArray = (value: unknown): string[] => (Array.isArray(value) ? value.map(String).filter(Boolean) : []);

/**
 * A report of the Audit as its file says it, read as tolerantly as the site reads it; `value` is `null` when the file is not a report (no frontmatter,
 * YAML that cannot be read, a `type` other than `audit`). What is read otherwise than the file says is in `problems`: a finding without an id (kept as
 * it is, in `unreadableFindings`), a status or a field of the engine that cannot be read (kept as it is). A writer uses `requireAuditReportFile`.
 */
export function parseAuditReportFile(path: string, raw: string | null | undefined): { value: QualityAuditReport | null; problems: string[]; line?: number } {
  const document = parseMarkdown(typeof raw === "string" ? raw : "");
  if (!document.hasFrontmatter) return { value: null, problems: ["the file has no frontmatter: it is not an audit report"] };
  if (document.error) return { value: null, problems: [`the frontmatter is not valid YAML (${document.errorLine ? `line ${document.errorLine}: ` : ""}${document.error})`], ...(document.errorLine ? { line: document.errorLine } : {}) };
  const frontmatter = document.frontmatter;
  if (frontmatter.type !== "audit") return { value: null, problems: [`the type is ${JSON.stringify(frontmatter.type ?? null)}, not audit: it is not an audit report`] };
  const problems: string[] = [];
  const bookId = textOf(frontmatter.bookId);
  const findings: QualityFinding[] = [];
  const unreadable: unknown[] = [];
  if (Array.isArray(frontmatter.findings)) {
    frontmatter.findings.forEach((entry, index) => {
      const finding = readReportFinding(entry, bookId, index, problems);
      if (finding) findings.push(finding);
      else unreadable.push(entry);
    });
  } else if (frontmatter.findings !== undefined && frontmatter.findings !== null) {
    problems.push("findings must be a list: it is kept as it is and not read");
    unreadable.push(frontmatter.findings);
  }
  const generationRuns = Array.isArray(frontmatter.generationRuns) ? frontmatter.generationRuns.filter(isRecord) : [];
  const sourceManifest = Array.isArray(frontmatter.sourceManifest)
    ? frontmatter.sourceManifest.filter(isRecord).map((entry) => ({ path: textOf(entry.path), hash: textOf(entry.hash), role: textOf(entry.role) })).filter((entry) => entry.path && entry.hash)
    : [];
  const cost = optionalNumber(frontmatter.finalCost) ?? optionalNumber(frontmatter.estimatedCost);
  const extra = extraOf(frontmatter, REPORT_KEYS);
  const value: QualityAuditReport = {
    schemaVersion: numberOr(frontmatter.schemaVersion, AUDIT_REPORT_SCHEMA_VERSION),
    type: "audit",
    id: textOf(frontmatter.id) || path,
    scope: enumOf(frontmatter.scope, AUDIT_REPORT_SCOPES) ?? "book",
    bookId,
    ...(optionalText(frontmatter.chapterId) ? { chapterId: textOf(frontmatter.chapterId) } : {}),
    ...(optionalText(frontmatter.paragraphId) ? { paragraphId: textOf(frontmatter.paragraphId) } : {}),
    ...(optionalText(frontmatter.paragraphNum) ? { paragraphNum: textOf(frontmatter.paragraphNum) } : {}),
    targetId: textOf(frontmatter.targetId),
    targetTitle: textOf(frontmatter.targetTitle),
    reportPath: textOf(frontmatter.reportPath) || path,
    sourcePath: textOf(frontmatter.sourcePath),
    href: textOf(frontmatter.href),
    sourceHref: textOf(frontmatter.sourceHref),
    language: textOf(frontmatter.language) || "en",
    depth: enumOf(frontmatter.depth, AUDIT_REPORT_DEPTHS) ?? "standard",
    status: "completed",
    createdAt: textOf(frontmatter.createdAt),
    updatedAt: textOf(frontmatter.updatedAt),
    sourceManifest,
    sourceHash: textOf(frontmatter.sourceHash),
    timelineVersion: textOf(frontmatter.timelineVersion),
    secretsVersion: textOf(frontmatter.secretsVersion),
    entityContextHash: textOf(frontmatter.entityContextHash),
    contextSettings: isRecord(frontmatter.contextSettings) ? frontmatter.contextSettings : {},
    strategy: textOf(frontmatter.strategy) || AUDIT_REPORT_STRATEGY,
    passCount: numberOr(frontmatter.passCount, generationRuns.length),
    chunkCount: numberOr(frontmatter.chunkCount, 0),
    maxChunkCharacters: numberOr(frontmatter.maxChunkCharacters, AUDIT_REPORT_MAX_CHUNK_CHARACTERS),
    generationRuns,
    requestIds: stringArray(frontmatter.requestIds),
    providers: stringArray(frontmatter.providers),
    integrationIds: stringArray(frontmatter.integrationIds),
    models: stringArray(frontmatter.models),
    inputTokens: numberOr(frontmatter.inputTokens, 0),
    cachedInputTokens: numberOr(frontmatter.cachedInputTokens, 0),
    outputTokens: numberOr(frontmatter.outputTokens, 0),
    ...(cost !== undefined ? { cost } : {}),
    ...(optionalText(frontmatter.currency) ? { currency: textOf(frontmatter.currency) } : {}),
    findings,
    executiveSummary: textOf(frontmatter.executiveSummary),
    recommendedFixOrder: stringArray(frontmatter.recommendedFixOrder),
    finalAssessment: textOf(frontmatter.finalAssessment),
    auditResult: readAuditResult(frontmatter.auditResult, findings),
    missingContext: stringArray(frontmatter.missingContext),
    body: document.body,
    ...(typeof frontmatter.stale === "boolean" ? { stale: frontmatter.stale } : {}),
    ...(unreadable.length ? { unreadableFindings: unreadable } : {}),
    ...(extra ? { extra } : {}),
  };
  return { value, problems };
}

/** The report of a file, for a writer: a file that is not a report, or that is read otherwise than it says, is refused (`FrontmatterError`). */
export function requireAuditReportFile(path: string, raw: string | null | undefined, language?: string): QualityAuditReport {
  const reading = parseAuditReportFile(path, raw);
  if (!reading.value || reading.problems.length) throw new FrontmatterError(path, reading.problems.join("; ") || "the file is not an audit report", reading.line, language);
  return reading.value;
}

// ─── Writing ────────────────────────────────────────────────────────────────────────────────────────────────────────────

function writePosition(position: QualityPosition): Record<string, unknown> {
  return {
    bookId: position.bookId,
    chapterId: position.chapterId,
    paragraphId: position.paragraphId,
    textOffset: position.textOffset,
    excerpt: position.excerpt,
    heading: position.heading,
    sourcePath: position.sourcePath,
    ...(position.extra ?? {}),
  };
}

function writeSourceRef(source: QualitySourceRef): Record<string, unknown> {
  return {
    path: source.path,
    chapterId: source.chapterId,
    paragraphId: source.paragraphId,
    heading: source.heading,
    textOffset: source.textOffset,
    ...(source.extra ?? {}),
  };
}

/** The status a file says for a finding: one the site knows (or the status of a newer app the finding was read with, while it stays open). */
function writtenStatus(finding: QualityFinding): string {
  return finding.rawStatus && finding.status === "open" ? finding.rawStatus : legacyAuditStatus(finding.status, finding.needsReview);
}

/** A finding as a report writes it: the site's fields in the site's order, then the engine's, each only when it says something, then unknown keys. */
function writeFinding(finding: QualityFinding): Record<string, unknown> {
  const status = writtenStatus(finding);
  const record: Record<string, unknown> = {
    id: finding.id,
    stableKey: finding.stableKey,
    category: finding.category,
    severity: finding.severity,
    certainty: finding.certainty,
    status,
    position: writePosition(finding.position),
    description: finding.description,
    evidence: finding.evidence,
    structuredSourceRef: writeSourceRef(finding.structuredSourceRef ?? { path: finding.position.sourcePath ?? "" }),
    conflictExplanation: finding.conflictExplanation ?? "",
    correctionSuggestion: finding.correctionSuggestion ?? "",
    authorNote: finding.authorNote ?? "",
    createdAt: finding.createdAt,
    updatedAt: finding.updatedAt,
  };
  if (readFindingStatus(status).status !== finding.status) record.qualityStatus = finding.status;
  if (finding.auditor) record.auditor = { id: finding.auditor.id, version: finding.auditor.version };
  if (finding.criteria.length) record.criteria = [...finding.criteria];
  if (finding.kind !== "semantic") record.kind = finding.kind;
  if (finding.anchor) record.anchor = { quote: finding.anchor.quote, prefix: finding.anchor.prefix, suffix: finding.anchor.suffix, offset: finding.anchor.offset };
  if (finding.targetHash) record.targetHash = finding.targetHash;
  if (finding.origin.kind !== "audit" || finding.origin.runId || finding.origin.round !== undefined) record.origin = { ...finding.origin };
  if (finding.sources.length) record.sources = [...finding.sources];
  if (finding.graphRefs.length) record.graphRefs = [...finding.graphRefs];
  if (finding.history.length) record.history = finding.history.map((entry) => ({ ...entry }));
  if (finding.verification) record.verification = { ...finding.verification };
  if (finding.staleReason) record.staleReason = finding.staleReason;
  if (finding.cluster?.length) record.cluster = finding.cluster.map((member) => ({ ...member }));
  if (finding.contractHashes && Object.keys(finding.contractHashes).length) record.contractHashes = { ...finding.contractHashes };
  for (const [key, value] of Object.entries(finding.extra ?? {})) if (!(key in record)) record[key] = value;
  return record;
}

function removeUndefined(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(removeUndefined);
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined).map(([key, entry]) => [key, removeUndefined(entry)]));
}

/** The keys the site writes, in its order (`frontmatterRecord` of the site's audit.ts), from the report. */
function managedFrontmatter(report: QualityAuditReport): Record<string, unknown> {
  const count = (severity: string) => report.findings.filter((finding) => finding.severity === severity).length;
  return {
    schemaVersion: report.schemaVersion,
    type: "audit",
    id: report.id,
    scope: report.scope,
    bookId: report.bookId,
    chapterId: report.chapterId,
    paragraphId: report.paragraphId,
    paragraphNum: report.paragraphNum,
    targetId: report.targetId,
    targetTitle: report.targetTitle,
    reportPath: report.reportPath,
    sourcePath: report.sourcePath,
    href: report.href,
    sourceHref: report.sourceHref,
    language: report.language,
    depth: report.depth,
    auditDepth: report.depth,
    severityThreshold: report.contextSettings.severityThreshold,
    status: "completed",
    createdAt: report.createdAt,
    updatedAt: report.updatedAt,
    sourceManifest: report.sourceManifest,
    sourceHash: report.sourceHash,
    sourceContentHash: report.sourceHash,
    sourceContentVersion: report.sourceHash,
    sourceUpdatedAt: report.updatedAt,
    gitCommit: "",
    timelineVersion: report.timelineVersion,
    secretsVersion: report.secretsVersion,
    entityContextHash: report.entityContextHash,
    contextSettings: report.contextSettings,
    strategy: report.strategy,
    passCount: report.passCount,
    chunkCount: report.chunkCount,
    maxChunkCharacters: report.maxChunkCharacters,
    routerTask: "audit",
    generationRuns: report.generationRuns,
    requestIds: report.requestIds,
    providers: report.providers,
    integrationIds: report.integrationIds,
    models: report.models,
    provider: report.providers[0] ?? "",
    model: report.models[0] ?? "",
    inputTokens: report.inputTokens,
    cachedInputTokens: report.cachedInputTokens,
    outputTokens: report.outputTokens,
    estimatedCost: report.cost,
    finalCost: report.cost,
    currency: report.currency,
    findings: [...report.findings.map(writeFinding), ...(report.unreadableFindings ?? [])],
    executiveSummary: report.executiveSummary,
    recommendedFixOrder: report.recommendedFixOrder,
    finalAssessment: report.finalAssessment,
    auditResult: report.auditResult,
    missingContext: report.missingContext,
    issueCount: report.findings.length,
    criticalCount: count("critical"),
    highCount: count("high"),
    mediumCount: count("medium"),
    lowCount: count("low"),
    informationalCount: count("informational"),
    passed: report.auditResult === "passed" || report.auditResult === "passed-with-warnings",
    stale: report.stale ?? false,
  };
}

/**
 * The file of a report, as the site writes it: the keys it does not know first (where the site keeps them), then the site's keys in the site's order,
 * then the body `renderAuditReportBody` makes. A report of the site that the engine read and did not change is written back as it was.
 */
export function serializeAuditReportFile(report: QualityAuditReport): string {
  const frontmatter = { ...(report.extra ?? {}), ...(removeUndefined(managedFrontmatter(report)) as Record<string, unknown>) };
  return `---\n${stringify(frontmatter).trimEnd()}\n---\n\n${renderAuditReportBody(report).trim()}\n`;
}

/** The file change that writes a report, at the path its target names (never the path the file says), guarded by `expectedHash` when given. */
export function auditReportFileChange(report: QualityAuditReport, expectedHash?: string | null): BookFileChange {
  const path = auditReportPath(report);
  if (!path) throw new Error(`The audit report ${report.id} has an unsafe or incomplete target: it cannot be written.`);
  return { path, content: serializeAuditReportFile(report), ...(expectedHash !== undefined ? { expectedHash } : {}) };
}

// ─── The body ───────────────────────────────────────────────────────────────────────────────────────────────────────────

function reportLabels(language: string) {
  return language.toLowerCase().startsWith("it")
    ? { summary: "Sintesi esecutiva", result: "Esito audit", critical: "Problemi critici", high: "Problemi ad alta priorita", other: "Altri problemi", categories: "Sezioni per categoria", missing: "Contesto mancante/insufficiente", fixOrder: "Ordine di correzione consigliato", assessment: "Valutazione finale", none: "Nessuno.", strategy: "Strategia", passes: "passaggi" }
    : { summary: "Executive Summary", result: "Audit Result", critical: "Critical Issues", high: "High Priority Issues", other: "Other Issues", categories: "Category Sections", missing: "Missing/Insufficient Context", fixOrder: "Recommended Fix Order", assessment: "Final Assessment", none: "None.", strategy: "Strategy", passes: "passes" };
}

/** The headings of the categories: the site's (as it writes them), then those of the built-in auditors. */
const CATEGORY_LABELS: Readonly<Record<"en" | "it", Readonly<Record<string, string>>>> = {
  en: {
    timeline: "Timeline Findings", secret: "Secret Findings", character: "Character Findings", "character-voice": "Character Voice Findings", "character-knowledge": "Character Knowledge Findings",
    relationship: "Relationship Findings", location: "Location Findings", item: "Item Findings", faction: "Faction Findings", worldbuilding: "Worldbuilding", plot: "Plot Findings",
    "spatial-continuity": "Spatial Continuity Findings", "narrative-continuity": "Narrative Continuity Findings", "point-of-view": "Point of View Findings", "writing-style": "Style and Voice Findings",
    terminology: "Terminology Findings", metadata: "Metadata Findings", "missing-information": "Missing Information", "punctuation-consistency": "Punctuation Consistency Findings", other: "Other",
    "show-dont-tell": "Show, Don't Tell Findings", grammar: "Grammar and Syntax Findings", typography: "Typography Findings", dialogue: "Dialogue Findings", repetition: "Repetition Findings",
    pacing: "Pacing Findings", structure: "Structure Findings", "setup-payoff": "Setup and Payoff Findings", causality: "Causality Findings", "author-identity": "Author Identity Findings",
    "saga-canon": "Saga Canon Findings", originality: "Originality Findings", theme: "Theme Findings", symbolism: "Symbolism Findings", "fact-check": "Fact-Check Findings",
    contract: "Narrative Contract Findings", "editorial-evaluation": "Editorial Evaluation Findings",
  },
  it: {
    timeline: "Finding Timeline", secret: "Finding Segreti", character: "Finding Personaggi", "character-voice": "Finding Voce dei personaggi", "character-knowledge": "Finding Conoscenze dei personaggi",
    relationship: "Finding Relazioni", location: "Finding Luoghi", item: "Finding Oggetti", faction: "Finding Fazioni", worldbuilding: "Worldbuilding", plot: "Finding Trama",
    "spatial-continuity": "Finding Continuita spaziale", "narrative-continuity": "Finding Continuita narrativa", "point-of-view": "Finding Punto di vista", "writing-style": "Finding Stile e voce",
    terminology: "Finding Terminologia", metadata: "Finding Metadati", "missing-information": "Informazioni mancanti", "punctuation-consistency": "Finding Coerenza della punteggiatura", other: "Altro",
    "show-dont-tell": "Finding Mostrare, non dire", grammar: "Finding Grammatica e sintassi", typography: "Finding Tipografia", dialogue: "Finding Dialoghi", repetition: "Finding Ripetizioni",
    pacing: "Finding Ritmo", structure: "Finding Struttura", "setup-payoff": "Finding Preparazioni e ricompense", causality: "Finding Causalità", "author-identity": "Finding Identità d'autore",
    "saga-canon": "Finding Canone della saga", originality: "Finding Originalità", theme: "Finding Temi", symbolism: "Finding Simbolismo", "fact-check": "Finding Verifica dei fatti",
    contract: "Finding Contratti narrativi", "editorial-evaluation": "Finding Valutazione editoriale",
  },
};

function categoryLabel(category: string, language: string): string {
  const labels = CATEGORY_LABELS[language.toLowerCase().startsWith("it") ? "it" : "en"];
  return Object.prototype.hasOwnProperty.call(labels, category) ? labels[category] : category;
}

const sourcePathOf = (finding: QualityFinding) => finding.structuredSourceRef?.path ?? finding.position.sourcePath ?? "";

function summaryLine(finding: QualityFinding): string {
  return `- **${finding.severity} / ${finding.certainty}** [${sourcePathOf(finding)}] ${finding.description}`;
}

function findingDetail(finding: QualityFinding): string {
  const status = writtenStatus(finding);
  const heading = finding.structuredSourceRef?.heading;
  return [
    `#### ${finding.description}`,
    `- ID: \`${finding.id}\``,
    `- Severity: ${finding.severity}`,
    `- Certainty: ${finding.certainty}`,
    `- Status: ${status}`,
    readFindingStatus(status).status !== finding.status ? `- Lifecycle: ${finding.status}` : "",
    finding.auditor ? `- Auditor: ${finding.auditor.id} (v${finding.auditor.version})` : "",
    finding.kind !== "semantic" ? `- Kind: ${finding.kind}` : "",
    finding.staleReason ? `- Stale: ${finding.staleReason}` : "",
    `- Source: \`${sourcePathOf(finding)}\`${heading ? ` / ${heading}` : ""}`,
    `\n**Evidence**\n\n${finding.evidence}`,
    finding.conflictExplanation ? `\n**Conflict**\n\n${finding.conflictExplanation}` : "",
    finding.correctionSuggestion ? `\n**Correction suggestion**\n\n${finding.correctionSuggestion}` : "",
    finding.authorNote ? `\n**Author note**\n\n${finding.authorNote}` : "",
  ].filter(Boolean).join("\n");
}

/**
 * The body of a report for people, as the site writes it (the same sections, labels in English or Italian): a finding of the site reads as the site wrote
 * it, and a finding of the engine adds its lifecycle, its auditor, its kind and why it is stale, when it has them.
 */
export function renderAuditReportBody(report: QualityAuditReport): string {
  const labels = reportLabels(report.language);
  const critical = report.findings.filter((finding) => finding.severity === "critical");
  const high = report.findings.filter((finding) => finding.severity === "high");
  const other = report.findings.filter((finding) => finding.severity !== "critical" && finding.severity !== "high");
  const categories = [...new Set(report.findings.map((finding) => finding.category))];
  const list = (findings: QualityFinding[]) => (findings.length ? findings.map(summaryLine).join("\n") : labels.none);
  return [
    "# Audit",
    `\n## ${labels.summary}\n\n${report.executiveSummary || labels.none}`,
    `\n## ${labels.result}\n\n**${report.auditResult}**\n\n${labels.strategy}: ${report.strategy}; ${report.passCount} ${labels.passes}; ${report.chunkCount} chunks.`,
    `\n## ${labels.critical}\n\n${list(critical)}`,
    `\n## ${labels.high}\n\n${list(high)}`,
    `\n## ${labels.other}\n\n${list(other)}`,
    `\n## ${labels.categories}\n\n${categories.length ? categories.map((category) => `### ${categoryLabel(category, report.language)}\n\n${report.findings.filter((finding) => finding.category === category).map(findingDetail).join("\n\n")}`).join("\n\n") : labels.none}`,
    `\n## ${labels.missing}\n\n${report.missingContext.length ? report.missingContext.map((entry) => `- ${entry}`).join("\n") : labels.none}`,
    `\n## ${labels.fixOrder}\n\n${report.recommendedFixOrder.length ? report.recommendedFixOrder.map((entry, index) => `${index + 1}. ${entry}`).join("\n") : labels.none}`,
    `\n## ${labels.assessment}\n\n${report.finalAssessment || labels.none}`,
  ].join("\n").trim() + "\n";
}

// ─── Loop findings ──────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The result of a report from its findings that are still open, as the site judges a run: failed with a critical error, needs-review with a high or
 * medium one, passed-with-warnings with anything else (style preferences and creative suggestions only warn) or missing context, else passed.
 */
export function qualityAuditResult(findings: readonly QualityFinding[], missingContext: readonly string[] = []): AuditReportResult {
  const open = findings.filter((finding) => !isClosedFindingStatus(finding.status));
  const errors = open.filter((finding) => finding.kind !== "style" && finding.kind !== "creative_suggestion");
  if (errors.some((finding) => finding.severity === "critical")) return "failed";
  if (errors.some((finding) => finding.severity === "high" || finding.severity === "medium")) return "needs-review";
  return open.length || missingContext.length ? "passed-with-warnings" : "passed";
}

function defaultSourcePath(target: QualityReportTarget): string {
  if (target.scope === "book") return "book.md";
  if (target.scope === "chapter") return `chapters/${target.chapterId}/chapter.md`;
  return `chapters/${target.chapterId}/${target.paragraphId}.md`;
}

function newAuditReport(target: QualityReportTarget, reportPath: string, targetId: string, now: string): QualityAuditReport {
  return {
    schemaVersion: AUDIT_REPORT_SCHEMA_VERSION,
    type: "audit",
    id: `audit:${targetId}`,
    scope: target.scope,
    bookId: target.bookId,
    ...(target.scope !== "book" && target.chapterId ? { chapterId: target.chapterId } : {}),
    ...(target.scope === "paragraph" && target.paragraphId ? { paragraphId: target.paragraphId } : {}),
    ...(target.scope === "paragraph" && target.paragraphNum ? { paragraphNum: target.paragraphNum } : {}),
    targetId,
    targetTitle: target.title ?? "",
    reportPath,
    sourcePath: target.sourcePath ?? defaultSourcePath(target),
    href: "",
    sourceHref: "",
    language: target.language ?? "en",
    depth: "standard",
    status: "completed",
    createdAt: now,
    updatedAt: now,
    sourceManifest: [],
    sourceHash: "",
    timelineVersion: "",
    secretsVersion: "",
    entityContextHash: "",
    contextSettings: {},
    strategy: AUDIT_REPORT_STRATEGY,
    passCount: 0,
    chunkCount: 0,
    maxChunkCharacters: AUDIT_REPORT_MAX_CHUNK_CHARACTERS,
    generationRuns: [],
    requestIds: [],
    providers: [],
    integrationIds: [],
    models: [],
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    findings: [],
    executiveSummary: "",
    recommendedFixOrder: [],
    finalAssessment: "",
    auditResult: "passed",
    missingContext: [],
    body: "",
    stale: false,
  };
}

/**
 * The report of a target with the findings of an editorial loop in it, beside those of the standalone Audit: one list. The loop's findings take `origin`,
 * their duplicates are merged (`aggregateFindings`), and they are merged into the report as a rerun is (`mergeRerun`): the findings already there and the
 * decisions taken on them stay. Without a report a new one is made for the target. Pure: the report given is not changed, and the caller writes the
 * result (`auditReportFileChange`). A target that names an unsafe file, or another target than the report's, is refused.
 */
export function upsertLoopFindings(report: QualityAuditReport | null, target: QualityReportTarget, findings: readonly QualityFinding[], origin: QualityOrigin, now: string): QualityAuditReport {
  const reportPath = auditReportPath(target);
  const targetId = auditReportTargetId(target);
  if (!reportPath || !targetId) throw new Error(`Unsafe or incomplete audit target (${target.scope}): its report cannot be written.`);
  if (report && report.targetId && report.targetId !== targetId) throw new Error(`The report of ${report.targetId} cannot take the findings of another target (${targetId}).`);
  const base = report ?? newAuditReport(target, reportPath, targetId, now);
  const loop = aggregateFindings(findings.map((finding) => ({ ...finding, origin: { ...origin } })));
  const merged = mergeRerun(base.findings, loop, { now });
  const updated: QualityAuditReport = { ...base, findings: merged, updatedAt: now, auditResult: qualityAuditResult(merged, base.missingContext) };
  return { ...updated, body: renderAuditReportBody(updated) };
}
