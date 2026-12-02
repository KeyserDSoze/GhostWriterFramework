import {
  DEFAULT_RESEARCHER_ID,
  bookInternalSources,
  createResearchPacer,
  readResearchArchiveEntry,
  researchSlug,
  resolveAiCandidates,
  runResearch,
  withoutBrowsingModels,
  type AiRuntimeConfig,
  type AiRequest,
  type ResearchArchive,
  type ResearchAsk,
  type ResearchErrorKind,
  type ResearchHostCapabilities,
  type ResearchInternalSources,
  type ResearchIntent,
  type ResearchMode,
  type ResearchNetwork,
  type ResearchOriginKind,
  type ResearchPorts,
  type ResearchProviderUsage,
  type ResearchRoutableIntent,
  type ResearchRunStatus,
  type ResearchSourceRecord,
  type ResearchUsage,
  type ResearcherProfile,
} from "narrarium-engine";
import { createBrowserAi } from "@/autopilot/browserAi";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { browserResearchArchive } from "@/research/archive";
import { browserResearchNetwork } from "@/research/browserNetwork";
import { researcherById, researchersForBook } from "@/research/researchers";
import { CHAT_CAPABILITIES, type AppSettings, type BookEntry } from "@/types/settings";
import type { ResearchDepth } from "@/research/types";

/**
 * The Deep Research of this browser: the engine's research (`runResearch` — the researcher, its three modes, the router, the providers, the archive),
 * with what only the browser has: its network (`browserResearchNetwork`: the keyless providers and Tavily, never Brave, never a page), its AI (the
 * engine's client through `createBrowserAi`: the author's routes, the account, the costs in the ledger, the debug panel; for an AI-only research the
 * same without the models that browse the web on their own), the book's working copy (its sources for an internal research) and the archive of the
 * book. The page, the Copilot and the Director's port call it; there is no second research here.
 */

export interface RunDeepResearchInput {
  settings: AppSettings;
  book: BookEntry;
  branch: string;
  token: string;
  query: string;
  questions?: string[];
  context?: string;
  reason?: string;
  /** Legacy selector of the reports of before (`wikipedia` asks the encyclopedia only), used when no intent is given. */
  sourceMode?: "wikipedia" | "internet";
  depth: ResearchDepth;
  language: string;
  intents?: ResearchIntent[];
  /** The mode asked; absent: the researcher's default. */
  mode?: ResearchMode;
  /** The researcher (absent: the General researcher / Deep Research). */
  researcherId?: string;
  researcher?: ResearcherProfile;
  relatedEntityId?: string;
  relatedEntityType?: string;
  /** A model of the author's integrations asked first (`integrationId` + model); the route of the task stays behind it as fallbacks. */
  overrideIntegrationId?: string;
  overrideModelName?: string;
  signal?: AbortSignal;
  onProgress?: (message: string) => void;
  expectedRemoteHeadSha?: string;
  accountScope: string | null;
  /** The request's id: its calls carry it (their cost is counted by it) and the report records it. Absent: one is made. */
  correlationId?: string;
  /** Who asked (absent: the author on the page). */
  origin?: { kind: ResearchOriginKind; runId?: string; round?: number; refs?: string[]; saga?: string };
  /** The report this research deepens: a new report that says it, never written over the old one. */
  deepenedFrom?: string;
}

export interface RunDeepResearchResult {
  status: ResearchRunStatus;
  mode: ResearchMode;
  problem?: string;
  errorKind?: ResearchErrorKind;
  /** Where the report was saved ("" when nothing was saved: a research refused, unavailable, or that asked nothing). */
  path: string;
  slug: string;
  title: string;
  markdown: string;
  cost: number;
  providers: string[];
  providerUsage: ResearchProviderUsage[];
  intentsResolved: ResearchRoutableIntent[];
  /** The providers that could not be used here, with the reason (Brave in a browser, a provider without its key). */
  unavailableSummary: string[];
  sources: ResearchSourceRecord[];
  usage: ResearchUsage;
}

/** What a test or another host lends instead of this browser's own (an archive in memory, a network faked at the boundary, the researchers). */
export interface ResearchHostOverrides {
  archive?: ResearchArchive;
  network?: ResearchNetwork;
  internal?: ResearchInternalSources;
  researchers?: readonly ResearcherProfile[];
}

/** A query in a script with no Latin reading gets `research` and a stable code, so the file name is never empty. */
export function slugifyResearch(query: string): string {
  return researchSlug(query);
}

/**
 * The task the research calls are routed by in this app: the researcher's own when the app's router knows it, else Deep Research's (the
 * Researchers' task follows Deep Research's route until the author gives it one, so the route is the same; and the costs keep their line).
 */
export function siteResearchCapability(capability: string): string {
  return (CHAT_CAPABILITIES as readonly string[]).includes(capability) ? capability : "deep-research";
}

/** The configuration of a call with the author's chosen model first and the route of the task behind it as fallbacks. */
function preferring(integrationId: string, model: string) {
  return (config: AiRuntimeConfig, request: AiRequest): AiRuntimeConfig => {
    const fallbacks = resolveAiCandidates(config, request.capability).filter((candidate) => candidate.integration.id !== integrationId || candidate.model !== model).map((candidate) => ({ integrationId: candidate.integration.id, model: candidate.model }));
    return { ...config, taskRouting: { ...config.taskRouting, [request.capability]: { primary: { integrationId, model }, fallbacks } } };
  };
}

/** What this browser can do for a research, as the policy reads it (the modes and providers shown, and why the others are not). */
export function browserResearchHost(settings: AppSettings, options: { internal?: boolean } = {}): ResearchHostCapabilities {
  const clean = withoutBrowsingModels(settings).settings;
  return {
    environment: "browser",
    network: true,
    pageFetch: false,
    internal: options.internal ?? true,
    noWebAi: (clean.aiIntegrations ?? []).some((integration) => (integration.chatModels ?? []).length > 0 || Boolean(integration.modelWriting)),
    keys: { brave: Boolean(settings.deepSearch.braveApiKey.trim()), tavily: Boolean(settings.deepSearch.tavilyApiKey.trim()) },
    unavailable: browserResearchNetwork().unavailable,
  };
}

/** The ports of one research in this browser (or the overrides a test lends). */
export function browserResearchPorts(input: RunDeepResearchInput, host: ResearchHostOverrides = {}): ResearchPorts {
  const configure = input.overrideIntegrationId && input.overrideModelName ? preferring(input.overrideIntegrationId, input.overrideModelName) : undefined;
  const ai = createBrowserAi({ settings: input.settings, accountScope: input.accountScope, ...(configure ? { configure } : {}) });
  // An AI-only research is asked only of the models that do not browse the web on their own: the others are not in its configuration at all, fallbacks included.
  const noWebAi = createBrowserAi({ settings: withoutBrowsingModels(input.settings).settings, accountScope: input.accountScope, ...(configure ? { configure } : {}) });
  return {
    ai,
    noWebAi,
    network: host.network ?? browserResearchNetwork(),
    internal: host.internal ?? bookInternalSources(createBrowserBookStore(input.book, input.branch)),
    archive: host.archive ?? browserResearchArchive({ book: input.book, branch: input.branch, token: input.token, ...(input.expectedRemoteHeadSha ? { remoteHeadSha: input.expectedRemoteHeadSha } : {}) }),
    keys: { brave: input.settings.deepSearch.braveApiKey, tavily: input.settings.deepSearch.tavilyApiKey },
    routes: input.settings.deepSearch.routes,
    pacer: createResearchPacer(),
    // The author asked it on the page (or the Copilot for the author): a researcher that waits for an authorisation has it.
    approved: input.origin?.kind !== "director" && input.origin?.kind !== "autopilot",
    ...(input.signal ? { signal: input.signal } : {}),
    ...(input.onProgress ? { onProgress: input.onProgress } : {}),
  };
}

function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** One research of this browser, from any entry point (the page, the Copilot, the Director's port): what it did, and where its report is. */
export async function runDeepResearch(input: RunDeepResearchInput, host: ResearchHostOverrides = {}): Promise<RunDeepResearchResult> {
  input.signal?.throwIfAborted();
  const researchers = host.researchers ?? (input.researcher ? [input.researcher] : (await researchersForBook(input.book, input.branch, input.language)).researchers);
  const chosen = input.researcher ?? researcherById(researchers, input.researcherId ?? DEFAULT_RESEARCHER_ID);
  const profile: ResearcherProfile = { ...chosen, capability: siteResearchCapability(chosen.capability) };
  const intents = input.intents?.length ? input.intents : input.sourceMode === "wikipedia" ? ["encyclopedia" as const] : ["auto" as const];
  const ask: ResearchAsk = {
    id: input.correlationId ?? newId(),
    query: input.query,
    ...(input.questions?.length ? { questions: input.questions } : {}),
    ...(input.context ? { context: input.context } : {}),
    ...(input.reason ? { reason: input.reason } : {}),
    depth: input.depth,
    language: input.language,
    ...(input.mode ? { mode: input.mode } : {}),
    intents,
    ...(input.relatedEntityId ? { relatedEntity: { id: input.relatedEntityId, type: input.relatedEntityType ?? "entity" } } : {}),
    origin: input.origin ?? { kind: "author" },
    ...(input.deepenedFrom ? { deepenedFrom: input.deepenedFrom } : {}),
  };
  const result = await runResearch(profile, ask, browserResearchPorts(input, host));
  const entry = result.path && result.markdown ? readResearchArchiveEntry(result.path, result.markdown) : null;
  return {
    status: result.status,
    mode: result.mode,
    ...(result.problem ? { problem: result.problem } : {}),
    ...(result.errorKind ? { errorKind: result.errorKind } : {}),
    path: result.path ?? "",
    slug: result.path ? result.path.replace(/^research\//, "").replace(/\.md$/, "") : "",
    title: result.title ?? entry?.title ?? input.query,
    markdown: result.markdown ?? "",
    cost: result.usage.cost ?? 0,
    providers: entry?.providers ?? [],
    providerUsage: result.providerUsage,
    intentsResolved: result.intentsResolved,
    unavailableSummary: result.skipped.map((entry) => `${entry.provider}: ${entry.reason}`),
    sources: result.sources,
    usage: result.usage,
  };
}
