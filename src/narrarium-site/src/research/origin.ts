import { parseMarkdown } from "narrarium-engine";

/**
 * Where a report of the Deep Research archive comes from, read from its frontmatter: the author on the page (no `origin`), the Copilot, or the
 * Director of an editorial run (`origin: director`, with the request, the run, the round, the scope it was asked for, the reason and the
 * sub-questions), and the sources it was made from. Pure: the page lists, filters and explains the reports with it.
 */
export type ResearchOriginKind = "author" | "copilot" | "director";

export interface ResearchOrigin {
  kind: ResearchOriginKind;
  requestId?: string;
  runId?: string;
  round?: number;
  refs: string[];
  reason?: string;
  questions: string[];
  sources: Array<{ title: string; url?: string; provider?: string }>;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
}

export function researchOriginOf(content: string | undefined): ResearchOrigin {
  const front = content ? parseMarkdown(content).frontmatter : {};
  const kind: ResearchOriginKind = front.origin === "director" || front.origin === "copilot" ? front.origin : "author";
  const sources = Array.isArray(front.sources)
    ? (front.sources as unknown[]).filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object").map((entry) => ({ title: text(entry.title) || text(entry.url), ...(text(entry.url) ? { url: text(entry.url) } : {}), ...(text(entry.provider) ? { provider: text(entry.provider) } : {}) })).filter((entry) => entry.title)
    : [];
  const round = typeof front.round === "number" ? front.round : undefined;
  return {
    kind,
    ...(text(front.request_id) ? { requestId: text(front.request_id) } : {}),
    ...(text(front.run_id) ? { runId: text(front.run_id) } : {}),
    ...(round !== undefined ? { round } : {}),
    refs: Array.isArray(front.scope_refs) ? (front.scope_refs as unknown[]).map(text).filter(Boolean) : [],
    ...(text(front.reason) ? { reason: text(front.reason) } : {}),
    questions: Array.isArray(front.questions) ? (front.questions as unknown[]).map(text).filter(Boolean) : [],
    sources,
  };
}

/** Whether a report passes the filter of origin of the page (`all`, or one kind). */
export function matchesOrigin(origin: ResearchOrigin, filter: ResearchOriginKind | "all"): boolean {
  return filter === "all" || origin.kind === filter;
}
