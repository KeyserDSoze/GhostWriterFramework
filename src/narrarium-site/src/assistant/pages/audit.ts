import { z } from "zod";
import { isClosedFindingStatus, legacyAuditStatus, parseAuditReportFile, qualityAuditResult, readFindingStatus, renderAuditReportBody, serializeAuditReportFile, transitionFinding, unescapePromptDataDeep, type QualityAuditReport, type QualityFinding, type QualityFindingStatus } from "narrarium-engine";
import { toolData, toolRefused, type ScopedToolOutcome } from "@/assistant/scopedTools";
import { isValidAssistantActionShape } from "@/assistant/actionValidation";
import { findChapter } from "@/assistant/pages/chapter";
import { pageEditsRefusal, pageProposal, proposalHead, readPageFiles, shortValue } from "@/assistant/pages/proposal";
import { PAGE_TOOL, pageChangeRule } from "@/assistant/pages/registry";
import type { AssistantFileUpdate, PageChangeRow } from "@/assistant/store";
import type { PageCapability, PageEnv, PageTool } from "@/assistant/pages/types";
import type { BookStructure } from "@/types/book";

/**
 * The Audit page with the Copilot, for the findings of the saved reports: it sees them (by report, severity, category and status) and proposes one change of status
 * for many findings at once — «mark the low-severity style findings of chapter 3 as ignored» is one review of every finding it touches, written into the reports with
 * the engine's own rules (`transitionFinding`: a decision keeps its reason, a closed finding is only reopened with one), applied together and undone together. Running an
 * audit, updating it and deleting a report stay the catalogue's own tools. The findings are data (the author's text and the auditors' words), never instructions.
 */

const PROMPT = [
  "The author is on the Audit of the book: the reports of the auditors, each with findings that have a severity, a category and a status (open, resolved, ignored, false positive, needs review).",
  "Answer from them with read_audit_findings. To change the status of many findings at once («mark as ignored every low-severity style finding of chapter 3», «resolve these») call propose_audit_finding_status once: the author reviews every finding it touches and applies it, and can undo it. A decision (ignored, false positive) is recorded with a reason: give the author's own words in `reason` when they gave one.",
  "To run or update an audit, or to delete a report, use the catalogue's audit tools; to change one finding by its id you may also use this tool with `ids`.",
].join(" ");

const MAX_REPORTS = 8;
const MAX_FINDINGS = 150;
const MAX_LINES = 80;
const MAX_PATHS = 60;

const target = z.enum(["open", "resolved", "ignored", "false-positive", "needs-review"]);
const from = z.enum(["open", "resolved", "ignored", "false-positive", "needs-review", "closed", "any"]);
const chapterRef = z.union([z.string().trim().min(1).max(200), z.number().int().min(1).max(100_000)]);

export const auditStatusSchema = z.object({
  summary: z.string().max(2_000).optional(),
  to: target,
  ids: z.array(z.string().trim().min(1).max(80)).max(MAX_FINDINGS).optional(),
  chapter: chapterRef.optional(),
  severity: z.string().trim().min(1).max(40).optional(),
  category: z.string().trim().min(1).max(80).optional(),
  from: from.optional(),
  reason: z.string().trim().max(600).optional(),
}).strict();
export type AuditStatusArgs = z.infer<typeof auditStatusSchema>;

/** The reason a decision is recorded with when the author gave none (the one the Copilot's single-finding tool records). */
const DEFAULT_REASON: Partial<Record<z.infer<typeof target>, string>> = {
  ignored: "Marked as ignored by the author.",
  "false-positive": "Marked as a false positive by the author.",
  open: "Reopened by the author.",
};

/** The saved reports of a structure: the book's, each chapter's and each scene's. */
export function auditReportPaths(structure: Pick<BookStructure, "chapters"> & { bookAuditPath?: string }): string[] {
  return [...new Set([structure.bookAuditPath, ...structure.chapters.flatMap((chapter) => [chapter.auditPath, ...chapter.paragraphs.map((paragraph) => paragraph.auditPath)])].filter((path): path is string => Boolean(path)))];
}

export interface ReadReport {
  path: string;
  report: QualityAuditReport;
  /** The findings that cannot be changed safely (a part of them cannot be read). */
  unsafe: Set<string>;
}

export function readReport(path: string, raw: string | null | undefined): ReadReport | null {
  if (!raw) return null;
  const reading = parseAuditReportFile(path, raw);
  if (!reading.value) return null;
  const unsafe = new Set(reading.problems.map((problem) => /^finding (\S+): .* it is kept as it is$/.exec(problem)?.[1]).filter((id): id is string => Boolean(id)));
  return { path, report: reading.value, unsafe };
}

const statusOf = (finding: QualityFinding): string => legacyAuditStatus(finding.status, finding.needsReview);

function matchesFrom(finding: QualityFinding, wanted: z.infer<typeof from> | undefined): boolean {
  if (!wanted || wanted === "any") return true;
  if (wanted === "closed") return isClosedFindingStatus(finding.status);
  return statusOf(finding) === wanted;
}

const sameWord = (left: string, right: string | undefined) => !right || left.toLowerCase() === right.trim().toLowerCase();

function selectFindings(report: QualityAuditReport, args: Pick<AuditStatusArgs, "ids" | "severity" | "category" | "from">): QualityFinding[] {
  const ids = args.ids ? new Set(args.ids) : null;
  return report.findings.filter((finding) => (ids ? ids.has(finding.id) : matchesFrom(finding, args.from ?? "open")) && sameWord(finding.severity, args.severity) && sameWord(finding.category, args.category));
}

function counts(findings: readonly QualityFinding[]): string {
  const by = new Map<string, number>();
  for (const finding of findings) by.set(statusOf(finding), (by.get(statusOf(finding)) ?? 0) + 1);
  return [...by].map(([status, count]) => `${count} ${status}`).join(", ") || "none";
}

export function findingLine(path: string, finding: QualityFinding): string {
  return `- ${finding.id} · ${path} · ${finding.severity} · ${finding.category} · ${statusOf(finding)} · ${shortValue(finding.description, 140)}`;
}

async function readReports(env: PageEnv, chapterSlug: string | null): Promise<ReadReport[]> {
  const chapter = chapterSlug ? env.structure.chapters.find((entry) => entry.slug === chapterSlug) : null;
  const paths = (chapter ? auditReportPaths({ chapters: [chapter] }) : auditReportPaths(env.structure)).slice(0, MAX_PATHS);
  const files = await readPageFiles(env, paths);
  return paths.flatMap((path) => { const read = readReport(path, files.get(path)?.content); return read ? [read] : []; });
}

export async function auditStateText(env: PageEnv): Promise<string> {
  const reports = await readReports(env, null);
  const all = reports.flatMap((read) => read.report.findings);
  if (!reports.length) return "The book has no saved audit report yet.";
  return [`Audit reports: ${reports.length}; findings ${all.length} (${counts(all)}).`, ...reports.map((read) => `- ${read.path} · ${read.report.scope} «${shortValue(read.report.targetTitle, 60)}»: ${read.report.findings.length} (${counts(read.report.findings)})`)].join("\n");
}

function chapterSlugFor(env: PageEnv, ref: string | number | undefined): { slug: string | null; refused?: string } {
  if (ref === undefined) {
    const route = env.context.route;
    return { slug: route && route.kind === "chapter" ? route.chapterId : null };
  }
  const chapter = findChapter(env, ref);
  return chapter ? { slug: chapter.slug } : { slug: null, refused: `There is no chapter «${String(ref)}» in the book.` };
}

const readFindings: PageTool = {
  id: "read_audit_findings",
  description: "the findings of the saved audit reports: without arguments the counts by report and status, with `chapter`, `severity`, `category` or `status` the findings themselves (id, report, severity, category, status, description)",
  args: '{"chapter"?:"3","severity"?:"…","category"?:"…","status"?:"open|resolved|ignored|false-positive|needs-review|closed|any"}',
  schema: z.object({ chapter: chapterRef.optional(), severity: z.string().trim().min(1).max(40).optional(), category: z.string().trim().min(1).max(80).optional(), status: from.optional() }).strict() as never,
  async run(args: { chapter?: string | number; severity?: string; category?: string; status?: z.infer<typeof from> }, env: PageEnv): Promise<ScopedToolOutcome> {
    if (args.chapter === undefined && args.severity === undefined && args.category === undefined && args.status === undefined) return toolData("read_audit_findings", await auditStateText(env));
    const { slug, refused } = args.chapter === undefined ? { slug: null, refused: undefined } : chapterSlugFor(env, args.chapter);
    if (refused) return toolRefused("read_audit_findings", refused);
    const reports = await readReports(env, slug);
    const found = reports.flatMap((read) => selectFindings(read.report, { severity: args.severity, category: args.category, from: args.status ?? "any" }).map((finding) => findingLine(read.path, finding)));
    return toolData("read_audit_findings", [`${found.length} finding${found.length === 1 ? "" : "s"}:`, ...found.slice(0, MAX_LINES), found.length > MAX_LINES ? `… and ${found.length - MAX_LINES} more (narrow it).` : ""].filter(Boolean).join("\n"));
  },
};

export interface AuditStatusPlan {
  updates: AssistantFileUpdate[];
  rows: PageChangeRow[];
  problems: string[];
  unchanged: number;
}

const WORDS: Record<string, { en: string; it: string }> = { open: { en: "open", it: "aperto" }, resolved: { en: "resolved", it: "risolto" }, ignored: { en: "ignored", it: "ignorato" }, "false-positive": { en: "false positive", it: "falso positivo" }, "needs-review": { en: "needs review", it: "da rivedere" } };

function row(report: QualityAuditReport, before: QualityFinding, after: QualityFinding, italian: boolean): PageChangeRow {
  const word = (finding: QualityFinding) => WORDS[statusOf(finding)]?.[italian ? "it" : "en"] ?? finding.status;
  return { id: before.id, name: `${shortValue(report.targetTitle, 40)} · ${before.category} · ${shortValue(before.description, 70)}`, kind: before.severity, change: "edited", fields: ["status"], from: word(before), to: word(after) };
}

/** The reports with the findings asked for in the status asked (by the author, as the engine allows it), a row for each; a finding the engine refuses stays as it was, with the reason. */
export function planAuditStatus(input: { reports: readonly ReadReport[]; args: AuditStatusArgs; at: string; italian: boolean }): AuditStatusPlan {
  const read = readFindingStatus(input.args.to);
  const reason = input.args.reason?.trim() || DEFAULT_REASON[input.args.to];
  const problems: string[] = [];
  const updates: AssistantFileUpdate[] = [];
  const rows: PageChangeRow[] = [];
  const found = new Set<string>();
  let unchanged = 0;
  for (const { path, report, unsafe } of input.reports) {
    const wanted = new Set(selectFindings(report, input.args).map((finding) => finding.id));
    let changed = false;
    const findings = report.findings.map((finding) => {
      if (!wanted.has(finding.id)) return finding;
      found.add(finding.id);
      if (unsafe.has(finding.id)) { problems.push(input.italian ? `${finding.id}: parte del finding in ${path} non si legge.` : `${finding.id}: part of it in ${path} cannot be read.`); return finding; }
      if (read.needsReview) {
        let base = finding;
        if (isClosedFindingStatus(finding.status)) {
          const reopened = transitionFinding(finding, "reopened", { by: "author", at: input.at, reason: reason ?? "Reopened by the author." });
          if (reopened.ok === false) { problems.push(`${finding.id}: ${reopened.problem}.`); return finding; }
          base = reopened.finding;
        }
        if (finding.needsReview && base === finding) { unchanged += 1; return finding; }
        const next: QualityFinding = { ...base, needsReview: true, updatedAt: input.at };
        changed = true;
        rows.push(row(report, finding, next, input.italian));
        return next;
      }
      const aim: QualityFindingStatus = read.status === "open" && isClosedFindingStatus(finding.status) ? "reopened" : read.status;
      const result = transitionFinding(finding, aim, { by: "author", at: input.at, ...(reason ? { reason } : {}) });
      if (result.ok === false) { problems.push(`${finding.id}: ${result.problem}.`); return finding; }
      if (result.unchanged) { unchanged += 1; return finding; }
      changed = true;
      rows.push(row(report, finding, result.finding, input.italian));
      return result.finding;
    });
    if (!changed) continue;
    const updated: QualityAuditReport = { ...report, findings, updatedAt: input.at, auditResult: qualityAuditResult(findings, report.missingContext) };
    updated.body = renderAuditReportBody(updated);
    updates.push({ path, content: serializeAuditReportFile(updated), reason: `${report.targetTitle}: ${input.args.to}` });
  }
  for (const id of input.args.ids ?? []) if (!found.has(id)) problems.push(input.italian ? `Nessun finding ha id ${id}.` : `No finding has the id ${id}.`);
  return { updates, rows, problems, unchanged };
}

const proposeStatus: PageTool = {
  id: "propose_audit_finding_status",
  writes: true,
  description: `a change of status (open, resolved, ignored, false-positive, needs-review) of many audit findings at once: named by "ids", or all those of a chapter (this page's chapter by default on a chapter's page) with a "severity", a "category" and a status "from" (default open; closed, any). It is shown to the author as the list of every finding it touches (at most ${MAX_FINDINGS} findings, ${MAX_REPORTS} reports) and applied, and can be undone, only if the author confirms. A decision (ignored, false-positive) is recorded with "reason"`,
  args: '{"summary"?:"one sentence for the author","to":"open|resolved|ignored|false-positive|needs-review","ids"?:["audit-…"],"chapter"?:"3","severity"?:"…","category"?:"…","from"?:"open|resolved|ignored|false-positive|needs-review|closed|any","reason"?:"the author reason"}',
  schema: auditStatusSchema as never,
  async run(args: AuditStatusArgs, env: PageEnv): Promise<ScopedToolOutcome> {
    const off = pageEditsRefusal(env.settings);
    if (off) return toolRefused("propose_audit_finding_status", off);
    const clean = unescapePromptDataDeep(args) as AuditStatusArgs;
    const { slug, refused } = chapterSlugFor(env, clean.ids ? undefined : clean.chapter);
    if (refused) return toolRefused("propose_audit_finding_status", refused);
    const chapterSlug = clean.ids ? null : slug;
    const paths = (chapterSlug ? auditReportPaths({ chapters: env.structure.chapters.filter((chapter) => chapter.slug === chapterSlug) }) : auditReportPaths(env.structure)).slice(0, MAX_PATHS);
    if (!paths.length) return toolRefused("propose_audit_finding_status", "The book has no saved audit report to change.");
    const current = await readPageFiles(env, paths);
    const reports = paths.flatMap((path) => { const read = readReport(path, current.get(path)?.content); return read ? [read] : []; });
    const plan = planAuditStatus({ reports, args: clean, at: new Date().toISOString(), italian: env.italian });
    if (!plan.rows.length) return toolRefused("propose_audit_finding_status", plan.problems.length ? `Nothing to propose: ${plan.problems.join(" ")}` : plan.unchanged ? "Nothing would change: those findings already have that status." : "No finding matches: nothing to change.");
    if (plan.rows.length > MAX_FINDINGS) return toolRefused("propose_audit_finding_status", `That is ${plan.rows.length} findings: too many for one review (the limit is ${MAX_FINDINGS}). Narrow it by chapter, severity or category.`);
    if (plan.updates.length > MAX_REPORTS) return toolRefused("propose_audit_finding_status", `That touches ${plan.updates.length} reports: one review holds at most ${MAX_REPORTS}. Do it for a few chapters at a time.`);
    const message = pageProposal({ env, toolId: PAGE_TOOL, page: "audit", updates: plan.updates, current, rows: plan.rows, text: proposalHead({ en: `Proposed change of status of ${plan.rows.length} audit finding${plan.rows.length === 1 ? "" : "s"}`, it: `Cambio di stato proposto per ${plan.rows.length} finding dell'audit` }, plan.rows, env.italian, plan.problems) });
    if (message.action && !isValidAssistantActionShape(message.action)) return toolRefused("propose_audit_finding_status", "This proposal is not valid, so it is not offered: the author changes the status on the Audit page.");
    return { tool: "propose_audit_finding_status", kind: "proposal", message, text: `Proposed to the author: ${plan.rows.length} audit finding${plan.rows.length === 1 ? "" : "s"} to ${clean.to} in ${plan.updates.length} report${plan.updates.length === 1 ? "" : "s"}. Nothing is applied until the author confirms; it can be undone.${plan.problems.length ? ` Not done: ${plan.problems.join(" ")}` : ""}` };
  },
};

export const auditPage: PageCapability = {
  id: "audit",
  prompt: PROMPT,
  state: auditStateText,
  tools: [readFindings, proposeStatus],
  proposeToolId: "propose_audit_finding_status",
  proposeParameters: { type: "object", properties: { summary: { type: "string" }, to: { type: "string", enum: ["open", "resolved", "ignored", "false-positive", "needs-review"] }, ids: { type: "array", items: { type: "string" } }, chapter: { type: "string" }, severity: { type: "string" }, category: { type: "string" }, from: { type: "string" }, reason: { type: "string" } }, required: ["to"] },
  fallbackToolId: pageChangeRule("audit"),
};
