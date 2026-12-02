import { readResearchArchiveEntry, RESEARCH_ORIGIN_KINDS, type ResearchArchiveEntry, type ResearchMode, type ResearchOriginKind as EngineOriginKind, type ResearchSourceRecord } from "narrarium-engine";

/**
 * Where a report of the Deep Research archive comes from and what it rests on, read from its frontmatter by the engine (`readResearchArchiveEntry`: a
 * v2 report, one of before, a snapshot of the MCP): who asked (the author on the page, the Copilot, the Director of an editorial run, a client of the
 * MCP, the autopilot), the researcher and its mode, whether it is verified (an AI-only report is not), its status, the request, the run, the round, the
 * scope, the reason, the sub-questions, the report it deepens, and its sources. Pure: the page lists, filters and explains the reports with it.
 */
export type ResearchOriginKind = EngineOriginKind;
export const RESEARCH_ORIGIN_FILTERS: readonly ResearchOriginKind[] = RESEARCH_ORIGIN_KINDS;

export interface ResearchOrigin {
  kind: ResearchOriginKind;
  requestId?: string;
  runId?: string;
  round?: number;
  refs: string[];
  saga?: string;
  reason?: string;
  questions: string[];
  sources: ResearchSourceRecord[];
  mode: ResearchMode;
  status: ResearchArchiveEntry["status"];
  verified: boolean;
  snapshot: boolean;
  researcher?: { id: string; version?: number; name?: string };
  providers: string[];
  deepenedFrom?: string;
  unverifiedAddresses: string[];
  secretsRead: boolean;
}

const EMPTY: ResearchOrigin = { kind: "author", refs: [], questions: [], sources: [], mode: "deep", status: "done", verified: true, snapshot: false, providers: [], unverifiedAddresses: [], secretsRead: false };

export function researchOriginOf(content: string | undefined, path = "research/report.md"): ResearchOrigin {
  const entry = content ? readResearchArchiveEntry(path, content) : null;
  if (!entry) return { ...EMPTY };
  return {
    kind: entry.origin.kind,
    ...(entry.origin.requestId ? { requestId: entry.origin.requestId } : {}),
    ...(entry.origin.runId ? { runId: entry.origin.runId } : {}),
    ...(entry.origin.round !== undefined ? { round: entry.origin.round } : {}),
    refs: entry.origin.refs,
    ...(entry.origin.saga ? { saga: entry.origin.saga } : {}),
    ...(entry.origin.reason ? { reason: entry.origin.reason } : {}),
    questions: entry.origin.questions,
    sources: entry.sources,
    mode: entry.mode,
    status: entry.status,
    verified: entry.verified,
    snapshot: entry.kind === "snapshot",
    ...(entry.researcher ? { researcher: entry.researcher } : {}),
    providers: entry.providers,
    ...(entry.deepenedFrom ? { deepenedFrom: entry.deepenedFrom } : {}),
    unverifiedAddresses: entry.unverifiedAddresses,
    secretsRead: entry.secretsRead,
  };
}

/** Whether a report passes the filter of origin of the page (`all`, or one kind). */
export function matchesOrigin(origin: Pick<ResearchOrigin, "kind">, filter: ResearchOriginKind | "all"): boolean {
  return filter === "all" || origin.kind === filter;
}
