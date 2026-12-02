import type { ResearchOutcome, ResearchPort, ResearchReport, ResearchRequestInput } from "../editorial/research.js";
import { listResearchArchive, readResearchArchiveEntry, researchEntryToReport, type ResearchArchive } from "./archive.js";
import type { ResearcherProfile } from "./profiles.js";
import { runResearch, type ResearchPorts } from "./run.js";
import type { ResearchAsk, ResearchMode } from "./types.js";

/** The question of the editorial engine's request as a research asks it (its id, its words, its origin). */
export function researchAskOf(request: ResearchRequestInput, extra: { mode?: ResearchMode } = {}): ResearchAsk {
  return {
    id: request.id,
    query: request.query,
    questions: [...request.questions],
    ...(request.context ? { context: request.context } : {}),
    ...(request.reason ? { reason: request.reason } : {}),
    depth: request.depth,
    language: request.language,
    ...(extra.mode ? { mode: extra.mode } : {}),
    origin: { kind: request.origin.kind, refs: [...request.origin.refs], ...(request.origin.runId ? { runId: request.origin.runId } : {}), ...(request.origin.round !== undefined ? { round: request.origin.round } : {}), ...(request.origin.saga ? { saga: request.origin.saga } : {}) },
  };
}

export interface CreateResearchPortOptions {
  /** The researcher that answers the requests (the Director's choice comes with the editorial engine's next step; until then the default). */
  profile: (request: ResearchRequestInput) => ResearcherProfile | Promise<ResearcherProfile>;
  /** The host's ports for one request: its AI, its network, its archive. */
  ports: (request: ResearchRequestInput) => ResearchPorts | Promise<ResearchPorts>;
  mode?: (request: ResearchRequestInput) => ResearchMode | undefined;
}

/**
 * The editorial engine's `ResearchPort` over the engine's own research (`runResearch`): every host (the browser, the personal server) lends its
 * network, its AI and its archive, and the same researcher, router, providers and archive answer the Director everywhere (A58, A72). `find` lists the
 * finished reports of the archive (the engine decides on their reuse); `run` makes the research and says what happened, never inventing a report.
 */
export function createResearchPort(options: CreateResearchPortOptions): ResearchPort {
  const archiveOf = async (request: ResearchRequestInput): Promise<ResearchArchive | undefined> => (await options.ports(request)).archive;
  return {
    async find(request): Promise<ResearchReport[]> {
      const archive = await archiveOf(request);
      if (!archive) return [];
      return (await listResearchArchive(archive)).filter((entry) => entry.status === "done" && entry.sources.length > 0 && entry.verified).map(researchEntryToReport);
    },
    async run(request, runOptions): Promise<ResearchOutcome> {
      const profile = await options.profile(request);
      const ports = await options.ports(request);
      const mode = options.mode?.(request);
      const done = await runResearch(profile, researchAskOf(request, mode ? { mode } : {}), {
        ...ports,
        ...(runOptions.signal ? { signal: runOptions.signal } : {}),
        ...(runOptions.onProgress ? { onProgress: runOptions.onProgress } : {}),
      });
      const cost = { cost: done.usage.cost, ...(done.usage.currency ? { currency: done.usage.currency } : {}), calls: done.usage.calls };
      if (done.status === "done") {
        const entry = done.path && done.markdown ? readResearchArchiveEntry(done.path, done.markdown) : null;
        if (!entry) return { status: "failed", problem: "the report was written but not saved in the archive", ...cost };
        return { status: "done", report: researchEntryToReport(entry), ...cost };
      }
      const problem = done.problem ?? "the research found nothing usable";
      if (done.status === "insufficient") return { status: "insufficient", problem, ...cost };
      if (done.status === "failed") return { status: "failed", problem, ...cost };
      return { status: "unavailable", problem, ...cost };
    },
  };
}
