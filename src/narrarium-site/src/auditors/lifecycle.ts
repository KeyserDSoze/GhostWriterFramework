import {
  EDITORIAL_FEEDBACK_MAX,
  EDITORIAL_FEEDBACK_MAX_CHARS,
  EDITORIAL_FEEDBACK_QUOTE_MAX_CHARS,
  EDITORIAL_OBJECTIVE_MAX_CHARS,
  QUALITY_FINDING_STATUSES,
  chapterNumberFromSlug,
  isClosedFindingStatus,
  legacyAuditStatus,
  readFindingStatus,
  type EditorialRunRequest,
  type EditorialScope,
  type QualityFinding,
  type QualityFindingStatus,
} from "narrarium-engine";
import type { AuditTargetScope } from "@/auditors/selection";

/**
 * The lifecycle of the findings of an Audit as the page offers it: what can be done with a finding in each status (the engine's `transitionFinding`
 * decides whether it may), which decisions need a reason, which findings a verification can check, the filters, and the request of a
 * finding-resolution run for the findings the author selects.
 */

export const LIFECYCLE_ACTIONS = ["accept", "dismiss", "falsePositive", "intentional", "defer", "markFixed", "reopen"] as const;
export type LifecycleAction = (typeof LIFECYCLE_ACTIONS)[number];

/** The status each action asks for. «Mark as fixed» is the author's declaration of a fix: only a verification makes it verified. */
export const ACTION_STATUS: Readonly<Record<LifecycleAction, QualityFindingStatus>> = {
  accept: "accepted",
  dismiss: "dismissed",
  falsePositive: "false_positive",
  intentional: "intentional",
  defer: "deferred",
  markFixed: "fixed_pending_verification",
  reopen: "reopened",
};

/** The statuses that need a reason (the engine refuses them without one), and the one that takes a reason when the author gives it. */
const REASON_REQUIRED: ReadonlySet<QualityFindingStatus> = new Set(["dismissed", "false_positive", "intentional", "reopened"]);
const REASON_OPTIONAL: ReadonlySet<QualityFindingStatus> = new Set(["deferred"]);

export function reasonNeed(status: QualityFindingStatus): "required" | "optional" | null {
  return REASON_REQUIRED.has(status) ? "required" : REASON_OPTIONAL.has(status) ? "optional" : null;
}

/** What can be done with a finding: a closed one can only be reopened; an open one can be decided, deferred or declared fixed. */
export function actionsFor(finding: Pick<QualityFinding, "status">): LifecycleAction[] {
  if (isClosedFindingStatus(finding.status)) return ["reopen"];
  return LIFECYCLE_ACTIONS.filter((action) => action !== "reopen" && ACTION_STATUS[action] !== finding.status);
}

/** A verification asks the auditor of a finding again on the current text: only a finding of an auditor, made on a text the report knows, can be checked. */
export function canVerify(finding: Pick<QualityFinding, "status" | "auditor" | "targetHash">): boolean {
  return !isClosedFindingStatus(finding.status) && Boolean(finding.auditor?.id) && Boolean(finding.targetHash);
}

/**
 * A finding as the page shows it, whatever the report it comes from: a report of an older version of the site lacks the fields the engine adds (they are
 * read as empty), and a status of the site is read as the engine reads it.
 */
export function findingView(finding: Partial<QualityFinding> & { id: string }): QualityFinding {
  const status = readFindingStatus(finding.status);
  const position = finding.position ?? { bookId: "" };
  return {
    ...finding,
    id: finding.id,
    stableKey: finding.stableKey ?? finding.id,
    category: finding.category || "other",
    severity: finding.severity ?? "medium",
    certainty: finding.certainty ?? "possible",
    status: status.status,
    ...(finding.needsReview || status.needsReview ? { needsReview: true as const } : {}),
    position,
    description: finding.description ?? "",
    evidence: finding.evidence ?? "",
    structuredSourceRef: finding.structuredSourceRef ?? { path: position.sourcePath ?? "" },
    conflictExplanation: finding.conflictExplanation ?? "",
    correctionSuggestion: finding.correctionSuggestion ?? "",
    authorNote: finding.authorNote ?? "",
    createdAt: finding.createdAt ?? "",
    updatedAt: finding.updatedAt ?? "",
    criteria: finding.criteria ?? [],
    kind: finding.kind ?? "semantic",
    origin: finding.origin ?? { kind: "audit" },
    sources: finding.sources ?? [],
    graphRefs: finding.graphRefs ?? [],
    history: finding.history ?? [],
  };
}

/** The part of the book a finding is about: a scene (the site's paragraph), a chapter, or the book. */
export function findingScopeOf(finding: Pick<QualityFinding, "position">): AuditTargetScope {
  if (finding.position?.paragraphId) return "paragraph";
  if (finding.position?.chapterId) return "chapter";
  return "book";
}

/** The values of the status filter: every status of the engine, and the site's «needs review». */
export const STATUS_FILTERS: readonly string[] = [...QUALITY_FINDING_STATUSES, "needs-review"];

/** A status filter from an address: the engine's statuses as they are, the site's (`ignored`, `false-positive`, `needs-review`) as the engine reads them. */
export function readStatusFilter(value: string | null): string {
  if (!value) return "all";
  if (value === "needs-review") return value;
  const read = readFindingStatus(value);
  if (read.unknown !== undefined) return "all";
  return read.needsReview ? "needs-review" : read.status;
}

export function statusMatches(finding: Pick<QualityFinding, "status" | "needsReview">, filter: string): boolean {
  if (filter === "all") return true;
  if (filter === "needs-review") return legacyAuditStatus(finding.status, finding.needsReview) === "needs-review";
  return finding.status === filter;
}

/** The most findings one finding-resolution run takes (each is an input of the run). */
export const RESOLUTION_MAX_FINDINGS = EDITORIAL_FEEDBACK_MAX;

const AUDITOR_ID = /^auditor:(?:custom:)?[A-Za-z0-9][A-Za-z0-9-]{0,79}$/;
const FEEDBACK_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

export interface ResolutionTarget {
  scope: AuditTargetScope;
  chapterId?: string;
  paragraphId?: string;
  title: string;
}

/**
 * The request of a finding-resolution run for the selected findings: the run works on their scene (or their chapter), lists their ids, carries each one as
 * the author's input (its problem, why, the fix it suggests and the passage it quotes, verbatim) and calls their auditors again to check the result. A
 * run works on one chapter: findings of several chapters, or of none, are refused, and so are more than a run takes.
 */
export function findingResolutionRequest(input: { findings: readonly QualityFinding[]; target: ResolutionTarget; language?: string }): { request: EditorialRunRequest } | { problem: "none" | "oneChapter" | "tooMany" } {
  const findings = input.findings;
  if (!findings.length) return { problem: "none" };
  if (findings.length > RESOLUTION_MAX_FINDINGS) return { problem: "tooMany" };
  const chapters = [...new Set(findings.map((finding) => finding.position.chapterId || input.target.chapterId || ""))];
  if (chapters.length !== 1 || !chapters[0]) return { problem: "oneChapter" };
  const chapterId = chapters[0];
  const number = chapterNumberFromSlug(chapterId);
  const scenes = [...new Set(findings.map((finding) => finding.position.paragraphId || (input.target.scope === "paragraph" ? input.target.paragraphId ?? "" : "")))];
  const scene = input.target.scope === "paragraph" ? input.target.paragraphId : scenes.length === 1 ? scenes[0] : undefined;
  const ids = findings.map((finding) => finding.id);
  const scope: EditorialScope = scene
    ? { kind: "scene", ref: `scene:${chapterId}#${scene}`, ...(number !== undefined ? { chapter: number } : {}), label: input.target.title, findings: ids }
    : { kind: "chapter", ref: number !== undefined ? `chapter:${number}` : `chapter:${chapterId}`, ...(number !== undefined ? { chapter: number } : {}), label: input.target.title, findings: ids };
  const feedback = findings.map((finding, index) => {
    const quote = finding.anchor?.quote ?? finding.position.excerpt ?? "";
    const text = [
      `Audit finding (${finding.category}, ${finding.severity}): ${finding.description}`,
      finding.conflictExplanation ? `Why: ${finding.conflictExplanation}` : "",
      finding.evidence ? `Evidence: ${finding.evidence}` : "",
      finding.correctionSuggestion ? `Suggested fix: ${finding.correctionSuggestion}` : "",
    ].filter(Boolean).join("\n");
    const ref = finding.position.chapterId && finding.position.paragraphId ? `scene:${finding.position.chapterId}#${finding.position.paragraphId}` : undefined;
    return {
      id: FEEDBACK_ID.test(finding.id) ? finding.id : `finding-${index + 1}`,
      source: "author" as const,
      text: clip(text, EDITORIAL_FEEDBACK_MAX_CHARS),
      ...(quote && quote.length <= EDITORIAL_FEEDBACK_QUOTE_MAX_CHARS ? { quote } : {}),
      ...(ref ? { ref } : {}),
    };
  });
  const objective = clip([
    `Resolve ${findings.length === 1 ? "this audit finding" : `these ${findings.length} audit findings`} of «${input.target.title}» with the smallest changes that fix ${findings.length === 1 ? "it" : "them"}, and nothing else:`,
    ...findings.map((finding) => `- [${finding.id}] ${finding.description}`),
  ].join("\n"), EDITORIAL_OBJECTIVE_MAX_CHARS);
  const auditors = [...new Set(findings.map((finding) => finding.auditor?.id ?? "").filter((id) => AUDITOR_ID.test(id)))];
  return {
    request: {
      preset: "finding-resolution",
      mode: "resolve",
      scope,
      objective,
      participants: { auditors },
      inputs: { annotations: false, feedback },
      ...(input.language ? { language: input.language } : {}),
    },
  };
}
