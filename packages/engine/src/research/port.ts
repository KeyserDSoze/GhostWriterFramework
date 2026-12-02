import type { EditorialResearcherOption, ResearchOutcome, ResearchPort, ResearchReport, ResearchRequestInput } from "../editorial/research.js";
import { filterResearchArchive, listResearchArchive, readResearchArchiveEntry, researchEntryToReport, type ResearchArchive, type ResearchArchiveEntry } from "./archive.js";
import { effectiveResearchPolicy, type ResearchHostCapabilities } from "./policy.js";
import { DEFAULT_RESEARCHER_ID, type ResearcherProfile } from "./profiles.js";
import { runResearch, type ResearchPorts } from "./run.js";
import type { ResearchAsk, ResearchMode, ResearchRunResult } from "./types.js";

/** The question of the editorial engine's request as a research asks it (its id, its words, its structured fields, its origin). */
export function researchAskOf(request: ResearchRequestInput, extra: { mode?: ResearchMode } = {}): ResearchAsk {
  const mode = extra.mode ?? request.mode;
  return {
    id: request.id,
    query: request.query,
    questions: [...request.questions],
    ...(request.context ? { context: request.context } : {}),
    ...(request.reason ? { reason: request.reason } : {}),
    ...(request.period ? { period: request.period } : {}),
    ...(request.place ? { place: request.place } : {}),
    ...(request.output ? { output: request.output } : {}),
    ...(request.constraints?.length ? { constraints: [...request.constraints] } : {}),
    ...(request.intents?.length ? { intents: [...request.intents] } : {}),
    depth: request.depth,
    language: request.language,
    ...(mode ? { mode } : {}),
    origin: { kind: request.origin.kind, refs: [...request.origin.refs], ...(request.origin.runId ? { runId: request.origin.runId } : {}), ...(request.origin.round !== undefined ? { round: request.origin.round } : {}), ...(request.origin.saga ? { saga: request.origin.saga } : {}), ...(request.origin.step ? { step: request.origin.step } : {}) },
  };
}

export interface CreateResearchPortOptions {
  /** The researchers of the book as this host reads them (built-in → account → saga → book): the Director's choice is looked up among them. */
  researchers?: (language: string) => readonly ResearcherProfile[] | Promise<readonly ResearcherProfile[]>;
  /** What this host can do for a research: the modes it offers the Director, and why not the others. */
  host?: () => ResearchHostCapabilities | Promise<ResearchHostCapabilities>;
  /** One researcher for every request (a host that has no list of researchers): absent, the request's choice among `researchers`. */
  profile?: (request: ResearchRequestInput) => ResearcherProfile | Promise<ResearcherProfile>;
  /** The host's ports for one request: its AI, its network, its archive. */
  ports: (request: ResearchRequestInput) => ResearchPorts | Promise<ResearchPorts>;
  mode?: (request: ResearchRequestInput) => ResearchMode | undefined;
}

/** A researcher within the budget the run gives one of its requests (A41): never more calls or money than the run has left, nor than its own limits. */
function withinBudget(profile: ResearcherProfile, budget: ResearchRequestInput["budget"]): ResearcherProfile {
  if (!budget) return profile;
  const maxCalls = budget.maxCalls !== undefined ? Math.min(profile.limits.maxCalls, budget.maxCalls) : profile.limits.maxCalls;
  const maxCost = budget.maxCost !== undefined ? Math.min(profile.limits.maxCost ?? Number.POSITIVE_INFINITY, budget.maxCost) : profile.limits.maxCost;
  return { ...profile, limits: { ...profile.limits, maxCalls, ...(maxCost !== undefined ? { maxCost } : {}) } };
}

/** What a research spent, as the editorial engine counts it: nothing spent is a known zero, a call that did not say its cost makes the cost unknown. */
function spentOf(usage: { calls: number; inputTokens?: number; cachedInputTokens?: number; outputTokens?: number; cost?: number | null; costKnown?: boolean; currency?: string; requests?: number; ms?: number }): Pick<ResearchOutcome, "calls" | "inputTokens" | "cachedInputTokens" | "outputTokens" | "cost" | "costKnown" | "currency" | "requests" | "durationMs"> {
  const none = usage.calls === 0;
  const costKnown = none || (usage.costKnown !== false && typeof usage.cost === "number");
  return {
    calls: usage.calls,
    ...(usage.inputTokens !== undefined ? { inputTokens: usage.inputTokens } : none ? { inputTokens: 0 } : {}),
    ...(usage.cachedInputTokens !== undefined ? { cachedInputTokens: usage.cachedInputTokens } : none ? { cachedInputTokens: 0 } : {}),
    ...(usage.outputTokens !== undefined ? { outputTokens: usage.outputTokens } : none ? { outputTokens: 0 } : {}),
    cost: none ? 0 : costKnown ? (usage.cost as number) : null,
    costKnown,
    ...(usage.currency ? { currency: usage.currency } : {}),
    requests: usage.requests ?? 0,
    ...(usage.ms !== undefined ? { durationMs: usage.ms } : {}),
  };
}

/** The outcome of a research the editorial engine reads: its status and why, its report (read back from the archive's text), what it spent. */
function outcomeOf(done: ResearchRunResult, profile: ResearcherProfile): ResearchOutcome {
  const spent = spentOf({ ...done.usage, cost: done.usage.cost });
  const who = { researcher: { id: profile.id, name: profile.name, version: profile.version }, mode: done.mode, ...(done.errorKind ? { errorKind: done.errorKind } : {}) };
  if (done.status === "done") {
    const entry = done.path && done.markdown ? readResearchArchiveEntry(done.path, done.markdown) : null;
    if (!entry) return { status: "failed", problem: "the report was written but not saved in the archive", ...spent, ...who };
    return { status: "done", report: researchEntryToReport(entry), ...spent, ...who };
  }
  const problem = done.problem ?? "the research found nothing usable";
  return { status: done.status, problem, ...(done.path ? { path: done.path } : {}), ...spent, ...who };
}

/** What the archive keeps for one request, as the engine reads it when a run comes back to it: the report, or the record of a research that found nothing or failed. */
function adoptedOutcome(entry: ResearchArchiveEntry): ResearchOutcome {
  const spent = spentOf({ calls: entry.usage?.calls ?? 0, ...(entry.usage?.inputTokens !== undefined ? { inputTokens: entry.usage.inputTokens } : {}), ...(entry.usage?.outputTokens !== undefined ? { outputTokens: entry.usage.outputTokens } : {}), cost: entry.cost ?? null, costKnown: entry.usage?.costKnown ?? entry.cost !== undefined, ...(entry.currency ? { currency: entry.currency } : {}), ...(entry.usage?.requests !== undefined ? { requests: entry.usage.requests } : {}), ...(entry.usage?.durationMs !== undefined ? { ms: entry.usage.durationMs } : {}) });
  const who = { adopted: true as const, mode: entry.mode, ...(entry.researcher ? { researcher: { id: entry.researcher.id, name: entry.researcher.name ?? entry.researcher.id, ...(entry.researcher.version !== undefined ? { version: entry.researcher.version } : {}) } } : {}), ...(entry.errorKind ? { errorKind: entry.errorKind } : {}) };
  if (entry.status === "done") return { status: "done", report: researchEntryToReport(entry), ...spent, ...who };
  return { status: entry.status, problem: entry.problem ?? (entry.status === "insufficient" ? "the providers answered, but found nothing for this question" : "the research failed"), path: entry.path, ...spent, ...who };
}

/**
 * The editorial engine's `ResearchPort` over the engine's own research (`runResearch`): every host (the browser, the personal server) lends its
 * network, its AI and its archive, and the same researchers, router, providers and archive answer the Director everywhere (A58, A72). `find` lists the
 * finished reports of the archive (the engine decides on their reuse); `adopt` gives back what the archive keeps for the very request (a run resumed
 * after a stop never asks it twice); `run` makes the research with the researcher the Director chose, within the budget the run gives it, and says what
 * happened, never inventing a report; `researchers` lists the book's researchers with the modes this host can serve.
 */
export function createResearchPort(options: CreateResearchPortOptions): ResearchPort {
  const archiveOf = async (request: ResearchRequestInput): Promise<ResearchArchive | undefined> => (await options.ports(request)).archive;
  const profileOf = async (request: ResearchRequestInput): Promise<ResearcherProfile | string> => {
    if (options.profile) return options.profile(request);
    const id = request.researcher ?? DEFAULT_RESEARCHER_ID;
    const profiles = options.researchers ? await options.researchers(request.language) : [];
    return profiles.find((entry) => entry.id === id) ?? `there is no researcher ${id} in this book`;
  };
  const port: ResearchPort = {
    async find(request): Promise<ResearchReport[]> {
      const archive = await archiveOf(request);
      if (!archive) return [];
      return (await listResearchArchive(archive)).filter((entry) => entry.status === "done" && entry.sources.length > 0 && entry.verified).map(researchEntryToReport);
    },
    async adopt(request): Promise<ResearchOutcome | null> {
      const archive = await archiveOf(request);
      if (!archive) return null;
      const [entry] = filterResearchArchive(await listResearchArchive(archive), { requestId: request.id });
      return entry ? adoptedOutcome(entry) : null;
    },
    async run(request, runOptions): Promise<ResearchOutcome> {
      const found = await profileOf(request);
      if (typeof found === "string") return { status: "refused", errorKind: "profile", problem: found, ...spentOf({ calls: 0 }) };
      if (request.budget?.maxCalls !== undefined && request.budget.maxCalls < 1) {
        return { status: "failed", errorKind: "budget", problem: "the run has no model calls left for this research", researcher: { id: found.id, name: found.name, version: found.version }, ...spentOf({ calls: 0 }) };
      }
      const profile = withinBudget(found, request.budget);
      const ports = await options.ports(request);
      const mode = options.mode?.(request);
      const done = await runResearch(profile, researchAskOf(request, mode ? { mode } : {}), {
        ...ports,
        // The author's authorisation of this very request (a researcher that runs only with it), whatever the host lends by default.
        approved: ports.approved === true || request.approved === true,
        ...(runOptions.signal ? { signal: runOptions.signal } : {}),
        ...(runOptions.onProgress ? { onProgress: runOptions.onProgress } : {}),
      });
      return outcomeOf(done, profile);
    },
  };
  if (options.researchers) {
    const list = options.researchers;
    port.researchers = async (language) => {
      const host = options.host ? await options.host() : undefined;
      return (await list(language)).map((profile) => researcherOption(profile, host));
    };
  }
  return port;
}

/** A researcher as the Director may choose it here: its modes, each available or not with the reason (a deep research needs a provider this host can use). */
export function researcherOption(profile: ResearcherProfile, host?: ResearchHostCapabilities): EditorialResearcherOption {
  const policy = host ? effectiveResearchPolicy(profile, host) : undefined;
  const providers = policy?.providers.filter((entry) => entry.allowed).map((entry) => entry.id) ?? [];
  return {
    id: profile.id,
    name: profile.name,
    description: profile.description,
    domains: [...profile.domains],
    enabled: profile.enabled && !profile.warnings?.length,
    defaultMode: profile.defaultMode,
    intents: [...profile.intents],
    approval: profile.approval,
    modes: profile.modes.map((mode) => {
      const entry = policy?.modes.find((candidate) => candidate.mode === mode);
      if (entry && !entry.allowed) return { mode, available: false, reason: entry.detail ?? entry.reason ?? "not available here" };
      if (policy && mode === "deep" && !providers.length) {
        const why = policy.providers.filter((candidate) => candidate.reason !== "profile").map((candidate) => `${candidate.id}: ${candidate.detail ?? candidate.reason}`);
        return { mode, available: false, reason: `none of its providers can be used here${why.length ? ` (${why.join("; ")})` : ""}` };
      }
      return { mode, available: true };
    }),
  };
}
