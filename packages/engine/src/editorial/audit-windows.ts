import { normalizeCriterionKey } from "./rubrics.js";
import type { SynopsisPayload } from "./payloads.js";
import type { EditorialIdea } from "./types.js";

/**
 * The windows of a long Synopsis for its auditors (mandate 2 §25, §5.2): a Synopsis of many entries is never sent whole in one call, nor cut where a call
 * ends. Its entries are read in windows of consecutive chapters — at most `SYNOPSIS_AUDIT_WINDOW_CHAPTERS` entries and about `SYNOPSIS_AUDIT_WINDOW_CHARS`
 * characters each, a window overlapping the one before by `SYNOPSIS_AUDIT_WINDOW_OVERLAP` entries so that what lies across a border is read whole by both —,
 * every entry whole (one longer than a window is a window of its own). The findings of the windows are merged: one that two windows saw in their overlap is
 * one finding. Pure.
 */

export const SYNOPSIS_AUDIT_WINDOW_CHAPTERS = 20;
export const SYNOPSIS_AUDIT_WINDOW_OVERLAP = 2;
export const SYNOPSIS_AUDIT_WINDOW_CHARS = 24_000;

/** One window: its place among the windows (from 0), the chapters it reads, and its text (each entry whole; the description of the book in the first). */
export interface SynopsisAuditWindow {
  index: number;
  chapters: number[];
  text: string;
}

/** An entry as the auditors read it, as `renderPayload` writes the entries of a Synopsis. */
function entryBlock(chapter: SynopsisPayload["chapters"][number]): string {
  return `Chapter ${chapter.number}: ${chapter.title}\n${chapter.text}${chapter.goal ? `\nGoal: ${chapter.goal}` : ""}${chapter.ending ? `\nEnding: ${chapter.ending}` : ""}`;
}

/** The windows of a Synopsis (see the module); one window when it is short. */
export function synopsisAuditWindows(payload: Pick<SynopsisPayload, "description" | "chapters">, options: { maxChapters?: number; overlap?: number; maxChars?: number } = {}): SynopsisAuditWindow[] {
  const maxChapters = Math.max(1, Math.floor(options.maxChapters ?? SYNOPSIS_AUDIT_WINDOW_CHAPTERS));
  const overlap = Math.max(0, Math.min(maxChapters - 1, Math.floor(options.overlap ?? SYNOPSIS_AUDIT_WINDOW_OVERLAP)));
  const maxChars = Math.max(1_000, options.maxChars ?? SYNOPSIS_AUDIT_WINDOW_CHARS);
  const description = payload.description?.trim() ? `THE DESCRIPTION OF THE BOOK:\n${payload.description.trim()}` : "";
  const entries = [...payload.chapters].sort((left, right) => left.number - right.number).map((chapter) => ({ number: chapter.number, text: entryBlock(chapter) }));
  if (!entries.length) return description ? [{ index: 0, chapters: [], text: description }] : [];
  const windows: SynopsisAuditWindow[] = [];
  let start = 0;
  for (;;) {
    const head = start === 0 && description ? [description] : [];
    let chars = head.reduce((sum, part) => sum + part.length + 2, 0);
    let end = start;
    // At least one entry a window, whole; then as many as fit.
    while (end < entries.length && end - start < maxChapters && (end === start || chars + entries[end].text.length + 2 <= maxChars)) {
      chars += entries[end].text.length + 2;
      end += 1;
    }
    windows.push({ index: windows.length, chapters: entries.slice(start, end).map((entry) => entry.number), text: [...head, ...entries.slice(start, end).map((entry) => entry.text)].join("\n\n") });
    if (end >= entries.length) return windows;
    start = Math.max(start + 1, end - overlap);
  }
}

/** How many windows a Synopsis of `chapters` entries makes at the most (by the number of its entries alone: the estimate of a run's calls). */
export function synopsisAuditWindowCount(chapters: number): number {
  const count = Math.max(0, Math.floor(chapters));
  if (count <= SYNOPSIS_AUDIT_WINDOW_CHAPTERS) return 1;
  return 1 + Math.ceil((count - SYNOPSIS_AUDIT_WINDOW_CHAPTERS) / (SYNOPSIS_AUDIT_WINDOW_CHAPTERS - SYNOPSIS_AUDIT_WINDOW_OVERLAP));
}

const flat = (text: string) => text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** What makes two findings of an auditor the same finding: the auditor, the category, and the passage quoted (else the evidence, else what it says). */
function findingKey(idea: EditorialIdea): string {
  const quality = idea.quality as { anchor?: { quote?: unknown } } | undefined;
  const quote = typeof quality?.anchor?.quote === "string" ? quality.anchor.quote : "";
  const category = normalizeCriterionKey(idea.title.split(":")[0] ?? "");
  return `${idea.by.participant}|${category}|${flat(quote || idea.evidence || idea.idea)}`;
}

const RANK: Record<NonNullable<EditorialIdea["severity"]>, number> = { minor: 0, major: 1, critical: 2 };

/**
 * The findings and the proposals of the windows of one auditor, merged: a finding seen in two windows (their overlap) once — the gravest of the two —, a
 * proposal made twice once; then numbered as one step's (`<step>#1`, `<step>#p1`).
 */
export function mergeWindowContributions(parts: ReadonlyArray<{ findings: readonly EditorialIdea[]; proposals: readonly EditorialIdea[] }>, stepKey: string): { findings: EditorialIdea[]; proposals: EditorialIdea[] } {
  const findings = new Map<string, EditorialIdea>();
  const proposals = new Map<string, EditorialIdea>();
  for (const part of parts) {
    for (const finding of part.findings) {
      const key = findingKey(finding);
      const kept = findings.get(key);
      if (!kept || RANK[finding.severity ?? "minor"] > RANK[kept.severity ?? "minor"]) findings.set(key, kept ? { ...finding, id: kept.id } : finding);
    }
    for (const proposal of part.proposals) if (!proposals.has(proposal.fingerprint)) proposals.set(proposal.fingerprint, proposal);
  }
  return {
    findings: [...findings.values()].map((finding, index) => ({ ...finding, id: `${stepKey}#${index + 1}` })),
    proposals: [...proposals.values()].map((proposal, index) => ({ ...proposal, id: `${stepKey}#p${index + 1}` })),
  };
}
