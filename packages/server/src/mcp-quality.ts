import {
  AUDITOR_CONTENT_TYPES,
  AUDITOR_SCOPES,
  QUALITY_FINDING_STATUSES,
  QUALITY_SEVERITIES,
  auditReportFileChange,
  auditReportPath,
  auditorFilePaths,
  isSafeBookPath,
  loadBookAuditors,
  parseAuditReportFile,
  qualityAuditResult,
  renderAuditReportBody,
  requireAuditReportFile,
  severityRank,
  transitionFinding,
  type AuditorProfile,
  type QualityActor,
  type QualityFinding,
  type QualityFindingStatus,
} from "narrarium-engine";
import { asInteger, asString, checkSeen, expectedHashOf, json, pageList, shorten, ToolError, type McpTool } from "./mcp-kit.js";
import { boolean, choice, integer, list, shape, string } from "./mcp-schema.js";

/**
 * The tools of the Editorial Quality Engine: `list_auditors` (the book's auditors as the engine loads them for a run: the built-in ones, the book's own and
 * the ones it changes, its evaluation style), `read_findings` (the findings of the Audit's reports, the files the app writes, read with the engine's
 * reader) and `decide_finding`, the one tool that changes a finding, through the engine's lifecycle (`transitionFinding`). A client works on a finding as
 * an agent: it may say a fix is in progress, propose one, or declare it fixed — which only makes it `fixed_pending_verification`, since a finding is
 * verified by a check of the text and never by saying so. A decision on a finding (accepted, dismissed, false positive, intentional, deferred, reopened)
 * is the author's: the client relays it, as the app's Copilot does, always with its reason, which the history keeps.
 */

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
/** It changes the status of one finding, which its history keeps: nothing is overwritten that the call does not name. */
const DECIDE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;

/** Auditors and findings a page holds at most. */
export const QUALITY_PAGE_MAX = 200;
/** Reports one call reads at most (a report a chapter and one a scene: a big book has thousands); a chapter reads only its own. */
export const QUALITY_REPORTS_MAX = 300;
/** Entries of a finding's history an answer shows (the latest), and the characters of its evidence and excerpt. */
export const QUALITY_HISTORY_MAX = 10;
const EVIDENCE_CHARS = 1500;
const EXCERPT_CHARS = 300;

const REPORT_PATH = /^audit\/(?:book\.md|chapters\/[^/]+\/chapter\.md|chapters\/[^/]+\/paragraphs\/[^/]+\.md)$/;
/** Whether a path is one of the files the Audit keeps its reports in. */
const isReportPath = (path: string): boolean => REPORT_PATH.test(path) && isSafeBookPath(path);

/** What a client may set: the work on a finding (as an agent), or a decision of the author's (relayed). `resolved` and `stale` are never a client's. */
const DECIDE_STATUSES = ["accepted", "dismissed", "false_positive", "intentional", "deferred", "reopened", "in_resolution", "proposed_fix", "fixed_pending_verification", "verified"] as const;
const AUTHOR_DECISIONS: ReadonlySet<string> = new Set(["accepted", "dismissed", "false_positive", "intentional", "deferred", "reopened"]);

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

// ─── list_auditors ──────────────────────────────────────────────────────────

function auditorView(profile: AuditorProfile, whole: boolean): Record<string, unknown> {
  return {
    id: profile.id,
    slug: profile.slug,
    name: profile.name,
    description: profile.description,
    source: profile.source ?? "builtin",
    version: profile.version,
    builtin: profile.builtin,
    enabled: profile.enabled,
    order: profile.order,
    scopes: profile.scopes,
    contentTypes: profile.contentTypes,
    activation: profile.activation,
    mode: profile.mode,
    secrets: profile.secrets,
    evidence: profile.evidence,
    severity: profile.severity,
    blocking: profile.blocking,
    maxFindings: profile.maxFindings,
    categories: profile.categories,
    ...(profile.path ? { path: profile.path } : {}),
    ...(profile.evaluationStyle ? { evaluationStyle: profile.evaluationStyle } : {}),
    warnings: profile.warnings ?? [],
    ...(whole ? { mandate: profile.mandate, criteria: profile.criteria, methodology: profile.methodology, capability: profile.capability, scoring: profile.scoring, ...(profile.genres ? { genres: profile.genres } : {}), ...(profile.covers ? { covers: profile.covers } : {}) } : {}),
  };
}

const listAuditors: McpTool = {
  name: "list_auditors",
  title: "List the auditors",
  description: "Lists the auditors of the book, as the engine loads them for an Audit or an editorial run: the built-in ones (the Custodians among them), the book's own (auditors/<slug>.md) and the built-in ones the book changes, and its evaluation style. Each with its id, where it comes from (builtin, book, evaluation-style), its version, whether it is on, the scopes and contents it applies to, where it runs (standalone Audit, editorial loops), what it knows of the secrets and the warnings of its file (an auditor with warnings never runs). `auditor` gives one whole, with its mandate, criteria and method.",
  scope: "read",
  annotations: READ_ONLY,
  inputSchema: shape({
    auditor: string("One auditor by its id (`auditor:plot-keeper`, `auditor:custom:harbor-voice`) or its slug: given whole.", { maxLength: 120 }),
    scope: choice("Only the auditors that apply to this scope: saga, book, chapter, scene or paragraph.", AUDITOR_SCOPES),
    contentType: choice("Only the auditors that read this content: synopsis, design, prose or research.", AUDITOR_CONTENT_TYPES),
    enabledOnly: boolean("Only the auditors that are on (default false: all, with `enabled` saying which are off)."),
    offset: integer("Auditor to start from (default 0).", 0, 100_000),
    limit: integer(`How many auditors to return (default 50, at most ${QUALITY_PAGE_MAX}).`, 1, QUALITY_PAGE_MAX),
  }),
  async run(context, args) {
    const { store } = context.runtime;
    const snapshot = await context.snapshot();
    context.touch(...auditorFilePaths(snapshot.files.keys()));
    const profiles = await loadBookAuditors(store, snapshot.book.language || "en");
    const wanted = asString(args.auditor)?.trim();
    if (wanted) {
      const profile = profiles.find((entry) => entry.id === wanted || entry.slug === wanted || entry.id === `auditor:${wanted}` || entry.id === `auditor:custom:${wanted}`);
      if (!profile) throw new ToolError("not_found", `There is no auditor "${shorten(wanted, 60)}": list_auditors without \`auditor\` lists them.`);
      return json({ total: 1, auditors: [auditorView(profile, true)] });
    }
    const scope = asString(args.scope);
    const contentType = asString(args.contentType);
    const kept = profiles.filter((profile) => (!scope || profile.scopes.some((entry) => entry === scope)) && (!contentType || profile.contentTypes.some((entry) => entry === contentType)) && (args.enabledOnly !== true || profile.enabled));
    const page = pageList(kept, asInteger(args.offset, 0), asInteger(args.limit, 50));
    return json({ total: page.total, offset: page.offset, limit: page.limit, nextOffset: page.nextOffset, auditors: page.slice.map((profile) => auditorView(profile, false)) });
  },
};

// ─── read_findings ──────────────────────────────────────────────────────────

function findingView(finding: QualityFinding, report: { path: string; hash: string }): Record<string, unknown> {
  const position = finding.position;
  return {
    id: finding.id,
    report: report.path,
    reportHash: report.hash,
    status: finding.status,
    ...(finding.needsReview ? { needsReview: true } : {}),
    severity: finding.severity,
    certainty: finding.certainty,
    kind: finding.kind,
    category: finding.category,
    description: finding.description,
    evidence: clip(finding.evidence, EVIDENCE_CHARS),
    ...(finding.conflictExplanation ? { why: finding.conflictExplanation } : {}),
    ...(finding.correctionSuggestion ? { suggestion: finding.correctionSuggestion } : {}),
    ...(finding.authorNote ? { authorNote: finding.authorNote } : {}),
    ...(finding.auditor ? { auditor: finding.auditor } : {}),
    criteria: finding.criteria,
    where: {
      ...(position.chapterId ? { chapter: position.chapterId } : {}),
      ...(position.paragraphId ? { scene: position.paragraphId } : {}),
      ...(position.sourcePath || finding.structuredSourceRef?.path ? { path: position.sourcePath || finding.structuredSourceRef?.path } : {}),
      ...(position.excerpt ? { excerpt: clip(position.excerpt, EXCERPT_CHARS) } : {}),
    },
    origin: finding.origin,
    ...(finding.staleReason ? { staleReason: finding.staleReason } : {}),
    history: finding.history.slice(-QUALITY_HISTORY_MAX),
    ...(finding.history.length > QUALITY_HISTORY_MAX ? { historyTotal: finding.history.length } : {}),
    ...(finding.verification ? { verification: finding.verification } : {}),
    ...(finding.cluster?.length ? { foundBy: finding.cluster.map((member) => member.auditor) } : {}),
    createdAt: finding.createdAt,
    updatedAt: finding.updatedAt,
  };
}

/** Whether a finding is of an auditor named by its id or its slug. */
const ofAuditor = (finding: QualityFinding, wanted: string): boolean => {
  const id = finding.auditor?.id;
  return Boolean(id) && (id === wanted || id === `auditor:${wanted}` || id === `auditor:custom:${wanted}`);
};

const readFindings: McpTool = {
  name: "read_findings",
  title: "Read the findings of the Audit",
  description: "Reads the findings of the book's Audit (the reports under audit/, of the standalone Audit and of the editorial loops): for each, its status in the engine's lifecycle (open, accepted, dismissed, false_positive, intentional, deferred, in_resolution, proposed_fix, fixed_pending_verification, verified, stale, reopened, resolved), severity, certainty, kind, what is wrong and the evidence, the auditor that found it, where it is, its history, and the report it is in with the report's hash (what decide_finding takes). The gravest first, in pages; filter by chapter, auditor, status and severity. Findings may speak of secrets: never reveal one in prose before its threshold.",
  scope: "read",
  annotations: READ_ONLY,
  inputSchema: shape({
    chapter: integer("Only the findings of this chapter (its number).", 1, 1_000_000),
    auditor: string("Only the findings of this auditor (its id or slug).", { maxLength: 120 }),
    status: list("Only the findings in these statuses.", choice("A status of a finding.", QUALITY_FINDING_STATUSES), QUALITY_FINDING_STATUSES.length),
    severity: list("Only the findings of these severities.", choice("A severity: critical, high, medium, low or informational.", QUALITY_SEVERITIES), QUALITY_SEVERITIES.length),
    offset: integer("Finding to start from (default 0): pass `nextOffset` to go on.", 0, 1_000_000),
    limit: integer(`How many findings to return (default 50, at most ${QUALITY_PAGE_MAX}).`, 1, QUALITY_PAGE_MAX),
  }),
  async run(context, args) {
    const { store } = context.runtime;
    const snapshot = await context.snapshot();
    let chapterSlug: string | undefined;
    if (typeof args.chapter === "number") {
      const chapter = snapshot.chapters.find((entry) => entry.number === args.chapter);
      if (!chapter) throw new ToolError("not_found", `There is no written chapter ${args.chapter}: list_chapters lists them.`);
      chapterSlug = chapter.slug;
    }
    const paths = [...snapshot.files.keys()].filter(isReportPath).filter((path) => !chapterSlug || path === "audit/book.md" || path.startsWith(`audit/chapters/${chapterSlug}/`)).sort();
    const reading = paths.slice(0, QUALITY_REPORTS_MAX);
    context.touch(...reading);
    const statuses = Array.isArray(args.status) ? new Set(args.status.map(String)) : undefined;
    const severities = Array.isArray(args.severity) ? new Set(args.severity.map(String)) : undefined;
    const auditor = asString(args.auditor)?.trim();
    const found: Array<{ finding: QualityFinding; report: { path: string; hash: string }; index: number }> = [];
    const reports: Array<Record<string, unknown>> = [];
    for (const path of reading) {
      const file = await store.read(path);
      if (!file) continue;
      const parsed = parseAuditReportFile(path, file.content);
      const report = parsed.value;
      reports.push({ path, hash: file.hash, ...(report ? { targetId: report.targetId, auditResult: report.auditResult, findings: report.findings.length } : {}), ...(parsed.problems.length ? { problems: parsed.problems.slice(0, 10) } : {}) });
      if (!report) continue;
      report.findings.forEach((finding, index) => {
        if (chapterSlug && finding.position.chapterId !== chapterSlug && report.chapterId !== chapterSlug) return;
        if (statuses && !statuses.has(finding.status)) return;
        if (severities && !severities.has(finding.severity)) return;
        if (auditor && !ofAuditor(finding, auditor)) return;
        found.push({ finding, report: { path, hash: file.hash }, index });
      });
    }
    found.sort((left, right) => severityRank(left.finding.severity) - severityRank(right.finding.severity) || left.report.path.localeCompare(right.report.path) || left.index - right.index);
    const page = pageList(found, asInteger(args.offset, 0), asInteger(args.limit, 50));
    return json({
      total: page.total,
      offset: page.offset,
      limit: page.limit,
      nextOffset: page.nextOffset,
      findings: page.slice.map((entry) => findingView(entry.finding, entry.report)),
      reports,
      ...(paths.length > reading.length ? { reportsNotRead: paths.length - reading.length, hint: "There are more reports than one call reads: ask for one chapter at a time." } : {}),
    });
  },
};

// ─── decide_finding ─────────────────────────────────────────────────────────

const decideFinding: McpTool = {
  name: "decide_finding",
  title: "Change the status of a finding",
  description: "Changes the status of one finding of the Audit, through the engine's lifecycle, in one commit that rewrites its report (expecting the report as read_findings gave it). What you do on it: in_resolution (you are working on it), proposed_fix, fixed_pending_verification — and `verified`, which you can only ask: a finding is verified by a check of the text, never by saying so, so a fix you declare stays fixed_pending_verification. What the author decides, which you relay only when the author asked: accepted, dismissed, false_positive, intentional, deferred, and reopened (the only way back for a closed finding). Every change has its reason, which the finding's history keeps.",
  scope: "write",
  annotations: DECIDE,
  inputSchema: shape({
    report: string("The report the finding is in: its path, as read_findings gives it (`audit/chapters/001-arrival/chapter.md`).", { minLength: 1, maxLength: 300 }),
    finding: string("The id of the finding, as read_findings gives it.", { minLength: 1, maxLength: 120 }),
    status: choice("The new status: in_resolution, proposed_fix, fixed_pending_verification, verified (a declared fix: it stays fixed_pending_verification), or the author's accepted, dismissed, false_positive, intentional, deferred, reopened.", DECIDE_STATUSES),
    reason: string("Why, in a sentence: the finding's history keeps it.", { minLength: 1, maxLength: 1200 }),
    expectedHash: string("The hash of the report as read_findings gave it (`reportHash`): if the report changed since, nothing is written.", { maxLength: 64 }),
  }, ["report", "finding", "status", "reason"]),
  async run(context, args) {
    const path = (asString(args.report) ?? "").trim();
    if (!isReportPath(path)) throw new ToolError("invalid_input", `\`report\` must be the path of a report of the Audit (\`audit/book.md\`, \`audit/chapters/<chapter>/chapter.md\`, \`audit/chapters/<chapter>/paragraphs/<scene>.md\`), as read_findings gives it: "${shorten(path, 80)}" is not one.`);
    const expected = expectedHashOf(args.expectedHash);
    context.touch(path);
    const file = await context.runtime.store.read(path);
    if (!file) throw new ToolError("not_found", `${path} is not in the book: read_findings lists the reports and their findings.`);
    checkSeen(path, file, expected);
    const language = (await context.snapshot()).book.language || "en";
    const report = requireAuditReportFile(path, file.content, language);
    if (auditReportPath(report) !== path) throw new ToolError("invalid_input", `${path} holds the report of another target (${report.targetId || "unknown"}): it is not changed here.`);
    const id = (asString(args.finding) ?? "").trim();
    const index = report.findings.findIndex((entry) => entry.id === id);
    if (index < 0) throw new ToolError("not_found", `There is no finding ${shorten(id, 60)} in ${path}: read_findings lists them.`);
    const finding = report.findings[index];
    const status = asString(args.status) as QualityFindingStatus;
    const by: QualityActor = AUTHOR_DECISIONS.has(status) ? "author" : "agent";
    const now = new Date().toISOString();
    const result = transitionFinding(finding, status, { by, at: now, reason: (asString(args.reason) ?? "").trim() });
    if (!result.ok) throw new ToolError("not_allowed", `The finding ${id} cannot become ${status}: ${result.problem}. Nothing was written.`);
    if (result.unchanged) return json({ changed: false, finding: id, status: finding.status, report: path, message: `The finding is already ${finding.status}: nothing was written.` });
    const findings = report.findings.map((entry, position) => (position === index ? result.finding : entry));
    const updated = { ...report, findings, updatedAt: now, auditResult: qualityAuditResult(findings, report.missingContext) };
    const change = auditReportFileChange({ ...updated, body: renderAuditReportBody(updated) }, file.hash);
    const commit = await context.commit([change], `decide finding ${id}: ${result.finding.status}`.slice(0, 200));
    return json({
      changed: true,
      finding: id,
      from: finding.status,
      status: result.finding.status,
      by,
      report: path,
      auditResult: updated.auditResult,
      ...(result.downgraded
        ? { downgraded: true, message: "A fix you declare is not a verification: the finding is fixed_pending_verification until a check of the text verifies it (an auditor's, the Director's, or the author's in the app)." }
        : { message: by === "author" ? "Recorded as the author's decision, with its reason." : "Recorded, with its reason." }),
      ...(commit ? { commit } : {}),
    });
  },
};

export const QUALITY_READ_TOOLS: readonly McpTool[] = [listAuditors, readFindings];
export const QUALITY_WRITE_TOOLS: readonly McpTool[] = [decideFinding];
