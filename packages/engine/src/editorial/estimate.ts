import { likelyTextTokens, modelWindow, resolveModelTokenBudgets } from "../ai/budget.js";
import { chooseTier, TIER_WINDOW_SHARE, type AiTierWhy, type PromptTier } from "../ai/tiers.js";
import { AI_CAPABILITIES, AUDITORS_CAPABILITY, BRAINSTORMER_CAPABILITY, GHOSTWRITER_CAPABILITY, RESEARCHERS_CAPABILITY, SCRIPT_CAPABILITY } from "../ai/types.js";
import type { EstimateModel } from "../autopilot/estimate.js";
import { TEAM_FAMILY_CAPABILITIES } from "../team/families.js";
import { readersReadInRound } from "./config.js";
import { editorialPreset, runMaterializer, type EditorialPayloadKind } from "./presets.js";
import { EDITORIAL_DECISION_TOOL, EDITORIAL_GUARDIAN_TOOL } from "./roles.js";
import { editorialCallsLimit, type EditorialLimits, type EditorialRunConfig } from "./types.js";

/**
 * What a run will call before it starts, as an interval: the fewest calls (up-to rounds stopping at the first round, no research, no retry) and
 * the most (every round, every participant, the forced final sub-phase, every research the policy allows, every retry). Closed-form and pure,
 * so that a form can show it on every change; `estimateEditorialCost` prices the same calls with the models the host routes each task to.
 */
export interface EditorialCallEstimate {
  min: number;
  max: number;
  /** Calls of one full round, by role (what the form shows next to each participant). */
  perRound: Record<string, number>;
  /** The most calls exceed the run's limit: the run will stop on its budget before its last round. Never, for a run with no calls limit. */
  overLimit: boolean;
}

export interface EditorialEstimateOptions {
  /** Model calls of one research of the Director (default 3). */
  researchCallsEach?: number;
  /** The windows of a long Synopsis each auditor reads (`synopsisAuditWindowCount`; default 1): one call a window. */
  auditWindows?: number;
}

/** The calls of one kind of voice of a run: how many at the least and at the most, through which task of the router, and what each reads and writes. */
interface RoleCalls {
  role: "materializer" | "provocateurs" | "guardians" | "brainstormer" | "readers" | "readerIdeas" | "auditors" | "director" | "research";
  capability: string;
  min: number;
  max: number;
  /** How many participants of this kind the run has, and in how many rounds each is asked (what an author reads: «each Provocateur reads ~10k tokens × 4 participants × 3 rounds»). */
  participants: number;
  rounds: number;
}

function roleCalls(config: EditorialRunConfig, options: EditorialEstimateOptions): { roles: RoleCalls[]; perRound: Record<string, number> } {
  const preset = editorialPreset(config.preset);
  const { participants } = config;
  const materializerRole = runMaterializer(preset, config.mode);
  const materializer = materializerRole ? 1 : 0;
  // The Brainstormer proposes improvements, a call of its own, when it takes part without making the version (a writing run).
  const brainstormer = participants.brainstormer && materializerRole !== "brainstormer" ? 1 : 0;
  const windows = Math.max(1, Math.floor(options.auditWindows ?? 1));
  const auditors = participants.auditors.length * windows;
  const readers = participants.readers.length;
  const ideaVotes = participants.readerIdeaReview ? readers : 0;
  const perRound: Record<string, number> = {
    materializer,
    provocateurs: participants.provocateurs.length,
    guardians: participants.guardians.length,
    brainstormer,
    readers,
    readerIdeas: ideaVotes,
    auditors,
    director: 1,
  };
  const rounds = config.rounds.count;
  const reads = (upTo: number) => Array.from({ length: upTo }, (_, index) => index + 1).filter((round) => readersReadInRound(config, round)).length;
  const readingRounds = reads(rounds);
  // An up-to run stops at the first round that can be approved: with the readers' gate a round the readers did not read cannot be, so the fewest rounds are those up to the first read one.
  const firstRead = Array.from({ length: rounds }, (_, index) => index + 1).find((round) => readersReadInRound(config, round)) ?? 1;
  const firstRoundOnly = config.rounds.mode === "up-to" ? (config.targets?.readers ? firstRead : 1) : rounds;
  const readingMin = reads(firstRoundOnly);
  const final = config.rounds.forceFinalDecision && materializer ? 1 : 0;
  const retries = 1 + config.limits.maxRetries;
  const research = config.research.enabled && participants.researcher ? config.research.maxRequests * (options.researchCallsEach ?? 3) + 1 : 0;
  const each = (count: number, reading = false): Pick<RoleCalls, "min" | "max"> => ({ min: (reading ? readingMin : firstRoundOnly) * count, max: (reading ? readingRounds : rounds) * count * retries });
  const maker = materializerRole === "brainstormer" ? BRAINSTORMER_CAPABILITY : preset.payload === "script" ? SCRIPT_CAPABILITY : GHOSTWRITER_CAPABILITY;
  const roles: RoleCalls[] = [
    { role: "materializer", capability: maker, min: firstRoundOnly * materializer, max: (rounds * materializer + final) * retries, participants: materializer, rounds: rounds + final },
    { role: "provocateurs", capability: TEAM_FAMILY_CAPABILITIES.provocateur, ...each(perRound.provocateurs), participants: perRound.provocateurs, rounds },
    { role: "guardians", capability: TEAM_FAMILY_CAPABILITIES.guardian, ...each(perRound.guardians), participants: perRound.guardians, rounds },
    { role: "brainstormer", capability: BRAINSTORMER_CAPABILITY, ...each(brainstormer), participants: brainstormer, rounds },
    { role: "readers", capability: AI_CAPABILITIES.reader, ...each(readers, true), participants: readers, rounds: readingRounds },
    { role: "readerIdeas", capability: AI_CAPABILITIES.reader, ...each(ideaVotes, true), participants: ideaVotes, rounds: readingRounds },
    { role: "auditors", capability: AUDITORS_CAPABILITY, ...each(auditors), participants: auditors, rounds },
    // The decision of every round, and the validation of the final version when the run forces it (the research's second decision is in its own).
    { role: "director", capability: AI_CAPABILITIES.director, min: firstRoundOnly, max: (rounds + final) * retries, participants: 1, rounds: rounds + final },
    { role: "research", capability: RESEARCHERS_CAPABILITY, min: 0, max: research, participants: config.research.enabled && participants.researcher ? 1 : 0, rounds: config.research.maxRequests },
  ];
  return { roles: roles.filter((entry) => entry.max > 0), perRound };
}

export function estimateEditorialCalls(config: EditorialRunConfig, options: EditorialEstimateOptions = {}): EditorialCallEstimate {
  const { roles, perRound } = roleCalls(config, options);
  const min = roles.reduce((sum, entry) => sum + entry.min, 0);
  const max = roles.reduce((sum, entry) => sum + entry.max, 0);
  const calls = editorialCallsLimit(config.limits);
  return { min, max, perRound, overLimit: calls !== undefined && max > calls };
}

// ─── The money ────────────────────────────────────────────────────────────────

/** Characters of the version a run works on, when the host does not say them: a plan is short, a chapter of prose long. */
const VERSION_CHARS: Partial<Record<EditorialPayloadKind, number>> = {
  overview: 6_000,
  synopsis: 30_000,
  "chapter-design": 4_000,
  "scene-plan": 5_000,
  prose: 30_000,
  resolution: 30_000,
  script: 15_000,
  proposal: 5_000,
  "review-plan": 20_000,
  comparison: 40_000,
};
/** Characters of the book every agent that knows it reads (the Constitution, the decisions, the canon, the Synopsis around the scope), when the host does not say them. */
const CONTEXT_CHARS = 24_000;
/** Characters of the shared context of a call at the compact tier (the book memory and the scope, in place of the canon and the summaries), and at the minimal one, at the most. */
const COMPACT_CONTEXT_CHARS = 14_000;
const MINIMAL_CONTEXT_CHARS = 6_000;

/**
 * The characters of the book that the agents that know it share, at each tier of the context ladder: the extended tier is what the host says plus the extended book memory when the book has one
 * (`memoryChars`), the compact one the book memory and the scope in place of the canon (14 000 characters at the most) and the minimal one the memory trimmed and the scope alone (6 000). A host that
 * has measured them (the material of a step) says them in `tierChars`.
 */
export function tierContextChars(contextChars: number, options: { memoryChars?: number; tierChars?: Partial<Record<PromptTier, number>> } = {}): Record<PromptTier, number> {
  const extended = options.tierChars?.extended ?? contextChars + Math.max(0, options.memoryChars ?? 0);
  return {
    extended,
    compact: Math.min(extended, options.tierChars?.compact ?? COMPACT_CONTEXT_CHARS),
    minimal: Math.min(extended, options.tierChars?.minimal ?? MINIMAL_CONTEXT_CHARS),
  };
}

/** Characters of a prompt that are neither the book nor the version: the role, its rules, the round, the request. */
const FIXED_CHARS = 4_000;
/** Characters of what the voices, the readers and the auditors of a round give the Director, per call of theirs. */
const CONTRIBUTION_CHARS = 1_600;

/** The answers each kind of call gives, at the least and at the most (the most is the output limit the step asks with). */
function outputOf(role: RoleCalls["role"], payload: EditorialPayloadKind, versionTokens: number): { min: number; max: number } {
  switch (role) {
    case "materializer": {
      const limit = payload === "prose" || payload === "resolution" || payload === "script" ? 16_000 : 8_000;
      return { min: Math.min(limit, Math.max(800, Math.round(versionTokens * 0.6))), max: limit };
    }
    case "readers":
      return { min: 400, max: 2_000 };
    case "readerIdeas":
      return { min: 300, max: 1_200 };
    case "auditors":
      return { min: 300, max: 4_000 };
    case "director":
      return { min: 800, max: 6_000 };
    case "research":
      return { min: 1_000, max: 4_000 };
    default:
      return { min: 500, max: 3_000 };
  }
}

/** Tokens of the largest tool a call is given (the Director's decision, a Guardian's defence): read when an estimate is made, never when the module loads. */
function toolTokens(): number {
  return Math.max(likelyTextTokens(JSON.stringify(EDITORIAL_DECISION_TOOL)), likelyTextTokens(JSON.stringify(EDITORIAL_GUARDIAN_TOOL))) + 8;
}

export interface EditorialCostEstimateInput {
  /** The model each task of the run is routed to, by the router's task (`estimateModelOf(config, capability)`): a task without one, or without a price, cannot be priced. */
  models: Readonly<Record<string, EstimateModel | null | undefined>>;
  /** Characters of the book every agent reads (the Constitution, the canon, the Synopsis around the scope), when the host knows them. */
  contextChars?: number;
  /** Characters of the version the run works on (the description, the Synopsis, the design, the prose, the Scripts), when the host knows them. */
  versionChars?: number;
  /** The currency of the prices. */
  currency?: string;
  researchCallsEach?: number;
  auditWindows?: number;
  /** The characters of the extended book memory, when the book has one: the extended tier reads it too. */
  memoryChars?: number;
  /** The characters of the shared context at each tier, when the host has measured them (see `tierContextChars`). */
  tierChars?: Partial<Record<PromptTier, number>>;
}

/** What one kind of participant of a run reads, as the estimate counts it: the tier its calls start at with the model its task is routed to, and its input per call. */
export interface EditorialRoleEstimate {
  role: RoleCalls["role"];
  capability: string;
  /** How many participants of this kind the run has, and the rounds each is asked in. */
  participants: number;
  rounds: number;
  /** The tier a call of this role starts at, and why: `default` (the model's window holds the extended prompt) or `window` (it leaves room for less). */
  tier: PromptTier;
  tierWhy: Extract<AiTierWhy, "default" | "window">;
  /** The input tokens of one call at that tier (the typical call). */
  inputTokensPerCall: number;
  /** The model's window, in tokens, and whether it is the model's own or the default one. */
  windowTokens: number;
  windowDefault: boolean;
  calls: { min: number; max: number };
}

export interface EditorialCostEstimate {
  calls: { min: number; max: number };
  inputTokens: { min: number; max: number };
  outputTokens: { min: number; max: number };
  /** What each kind of participant reads: «each Provocateur reads ~10k tokens × 16 participants × 3 rounds». */
  roles: EditorialRoleEstimate[];
  /** `null` when a task that makes calls has no model or no price: `unpriced` says which. */
  cost: { min: number; max: number; currency?: string } | null;
  unpriced: string[];
}

function price(model: EstimateModel | null | undefined): { input: number; output: number; cached?: number } | null {
  const pricing = model?.pricing;
  if (!pricing || typeof pricing.inputPerMTok !== "number" || typeof pricing.outputPerMTok !== "number") return null;
  const cached = typeof pricing.cachedPerMTok === "number" && model?.promptCaching !== "unsupported" ? Math.min(pricing.cachedPerMTok, pricing.inputPerMTok) : undefined;
  return { input: pricing.inputPerMTok, output: pricing.outputPerMTok, ...(cached !== undefined ? { cached } : {}) };
}

/**
 * The money of a run before it starts (§20, A41): the calls `estimateEditorialCalls` counts, each kind priced with the model the router gives its task. Each call
 * reads the book's shared context and the version (a reader only the version and a little of the story; the Director what the round gave it too) and answers
 * between a short reply and the output limit its step asks with. At the least, the calls after the first of a task are served the shared start of their prompt
 * from the provider's cache when the model has a cached price; at the most, no cache. Closed-form and pure. A cost is never a made-up zero: a task without a
 * model or a price makes it unknown (`unpriced`).
 */
export function estimateEditorialCost(config: EditorialRunConfig, input: EditorialCostEstimateInput): EditorialCostEstimate {
  const preset = editorialPreset(config.preset);
  const { roles } = roleCalls(config, { ...(input.researchCallsEach !== undefined ? { researchCallsEach: input.researchCallsEach } : {}), ...(input.auditWindows !== undefined ? { auditWindows: input.auditWindows } : {}) });
  const contextByTier = tierContextChars(Math.max(0, input.contextChars ?? CONTEXT_CHARS), { ...(input.memoryChars !== undefined ? { memoryChars: input.memoryChars } : {}), ...(input.tierChars ? { tierChars: input.tierChars } : {}) });
  const contextTokensAt = (tier: PromptTier) => Math.ceil(contextByTier[tier] / 4);
  const versionTokens = Math.ceil(Math.max(0, input.versionChars ?? VERSION_CHARS[preset.payload] ?? 10_000) / 4);
  const fixedTokens = Math.ceil(FIXED_CHARS / 4) + toolTokens();
  const contributions = roles.filter((entry) => entry.role !== "materializer" && entry.role !== "director" && entry.role !== "research").reduce((sum, entry) => sum + entry.max, 0);
  const totals = { inputMin: 0, inputMax: 0, outputMin: 0, outputMax: 0, costMin: 0, costMax: 0 };
  const unpriced = new Set<string>();
  const perRole: EditorialRoleEstimate[] = [];
  // An auditor of a long Synopsis reads it a window a call (with the overlap of the windows), never whole.
  const windows = Math.max(1, Math.floor(input.auditWindows ?? 1));
  for (const entry of roles) {
    // What each call of this kind reads: the shared start (cacheable), and what changes with the round. The shared start is written at the tier the model's window allows.
    const sharedAt = (tier: PromptTier) => (entry.role === "readers" || entry.role === "readerIdeas" ? Math.min(contextTokensAt(tier), { extended: 3_000, compact: 1_500, minimal: 700 }[tier]) : contextTokensAt(tier));
    const version = entry.role === "auditors" && windows > 1 ? Math.ceil(versionTokens * Math.min(1, 1.15 / windows)) : versionTokens * (entry.role === "materializer" ? 2 : 1);
    const own = fixedTokens + version + (entry.role === "director" ? Math.ceil((contributions * CONTRIBUTION_CHARS) / Math.max(1, config.rounds.count) / 4) : 0);
    const output = outputOf(entry.role, preset.payload, versionTokens);
    const model = input.models[entry.capability];
    const window = modelWindow(model);
    const allowed = Math.floor(resolveModelTokenBudgets(window.tokens, output.max).inputTokens * TIER_WINDOW_SHARE);
    const choice = chooseTier({ floor: "extended", floorWhy: "default", tokens: (tier) => sharedAt(tier) + own, allowed });
    const shared = sharedAt(choice.tier);
    const perCall = shared + own;
    perRole.push({ role: entry.role, capability: entry.capability, participants: entry.participants, rounds: entry.rounds, tier: choice.tier, tierWhy: choice.why === "window" ? "window" : "default", inputTokensPerCall: perCall, windowTokens: window.tokens, windowDefault: window.source === "default", calls: { min: entry.min, max: entry.max } });
    totals.inputMin += entry.min * perCall;
    totals.inputMax += entry.max * perCall;
    totals.outputMin += entry.min * output.min;
    totals.outputMax += entry.max * output.max;
    const rate = price(model);
    if (!rate) {
      unpriced.add(entry.capability);
      continue;
    }
    const cachedCalls = rate.cached !== undefined ? Math.max(0, entry.min - 1) : 0;
    totals.costMin += ((entry.min * perCall - cachedCalls * shared) * rate.input + cachedCalls * shared * (rate.cached ?? rate.input) + entry.min * output.min * rate.output) / 1_000_000;
    totals.costMax += (entry.max * perCall * rate.input + entry.max * output.max * rate.output) / 1_000_000;
  }
  const calls = { min: roles.reduce((sum, entry) => sum + entry.min, 0), max: roles.reduce((sum, entry) => sum + entry.max, 0) };
  return {
    calls,
    inputTokens: { min: totals.inputMin, max: totals.inputMax },
    outputTokens: { min: totals.outputMin, max: totals.outputMax },
    roles: perRole,
    cost: unpriced.size ? null : { min: totals.costMin, max: totals.costMax, ...(input.currency ? { currency: input.currency } : {}) },
    unpriced: [...unpriced],
  };
}

/** Where the estimate of a run stands against the run's own budget of money (`limits.maxCost`): it fits, it may stop before its last round, it will stop, or it cannot be told. */
export interface EditorialBudgetOutlook {
  kind: "fits" | "may-stop" | "stops" | "unknown";
  limit: number;
  currency?: string;
  cost: { min: number; max: number } | null;
}

/** The estimate against the run's budget of money, or `null` when the run has none. A cost in another currency than the budget's cannot be compared: `unknown`. */
export function editorialBudgetOutlook(estimate: Pick<EditorialCostEstimate, "cost">, limits: Pick<EditorialLimits, "maxCost" | "currency">): EditorialBudgetOutlook | null {
  if (limits.maxCost === undefined) return null;
  const base = { limit: limits.maxCost, ...(limits.currency ? { currency: limits.currency } : {}) };
  const cost = estimate.cost;
  if (!cost || (cost.currency && limits.currency && cost.currency !== limits.currency)) return { ...base, kind: "unknown", cost: cost ? { min: cost.min, max: cost.max } : null };
  const kind = cost.max <= limits.maxCost ? "fits" : cost.min > limits.maxCost ? "stops" : "may-stop";
  return { ...base, kind, cost: { min: cost.min, max: cost.max } };
}
