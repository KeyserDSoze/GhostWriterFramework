/**
 * The context ladder: the same prompt written in three sizes, so that a call can ask a model what its window and its patience allow. `extended` is all the material a step has; `compact` keeps
 * the scope in full and the rest as the memory of the book says it; `minimal` is the compact memory trimmed and the scope alone. A step gives its prompt as a function of the tier
 * (`AiPromptTiers`), and the router chooses the tier for every attempt from the window of the model it is about to ask (`chooseTier`), so that a fallback with a smaller window is asked a smaller prompt.
 */
export const PROMPT_TIERS = ["extended", "compact", "minimal"] as const;
export type PromptTier = (typeof PROMPT_TIERS)[number];

/** The share of the input budget of a model (its window, after the output reserve and the safety margin) that a prompt may use at the tier a call starts from. */
export const TIER_WINDOW_SHARE = 0.5;

export function isPromptTier(value: unknown): value is PromptTier {
  return typeof value === "string" && (PROMPT_TIERS as readonly string[]).includes(value);
}

/** The tier after this one (smaller), or `null` for the last. */
export function tierBelow(tier: PromptTier): PromptTier | null {
  return PROMPT_TIERS[PROMPT_TIERS.indexOf(tier) + 1] ?? null;
}

/** The smaller of two tiers: the one with the less in it. */
export function smallerTier(left: PromptTier, right: PromptTier): PromptTier {
  return PROMPT_TIERS.indexOf(left) >= PROMPT_TIERS.indexOf(right) ? left : right;
}

/** The prompt of a tier: what replaces the system and user texts of the request, and where the start that never changes ends. */
export interface AiPromptVariant {
  system?: string;
  user: string;
  cacheBreak?: number;
}

/** What changes in a prompt after a reply was cut: the same material, with a shorter answer asked. */
export interface AiPromptShape {
  concise: boolean;
}

/**
 * The prompt of a call as a function of the tier (see `PROMPT_TIERS`). `build` is synchronous and pure: the material it writes from is already loaded. `kind` says what the call is (a step kind,
 * `provocateur:ideate`): what a host remembers per model about the tier that worked. `advisory` marks a call whose reasoning is lowered when its reply is cut (the voices and the auditors, never the
 * maker of a version or the Director). `conciseOutputTokens` is the output limit of the call when it is asked for a shorter answer.
 */
export interface AiPromptTiers {
  kind: string;
  build: (tier: PromptTier, shape: AiPromptShape) => AiPromptVariant;
  advisory?: boolean;
  conciseOutputTokens?: number;
}

/** What a host remembers of a model for a kind of call: the tier that worked after a reply was cut, and whether its thinking had to be lowered and the answer asked shorter. */
export interface AiContextTierMemory {
  tier: PromptTier;
  reduced?: boolean;
}

/** The tier a call starts from for one model, and why: from the room the window leaves, from what was learned of the model, from a reply that was cut, or the biggest (nothing said otherwise). */
export type AiTierWhy = "default" | "window" | "learned" | "escalated";

export interface AiTierChoice {
  tier: PromptTier;
  why: AiTierWhy;
  /** The tokens of the prompt at this tier as estimated, and what the window leaves it (half of the input budget). */
  tokens?: number;
  allowed?: number;
}

/**
 * The tier of an attempt: the largest at or below `floor` whose estimated tokens stay within `allowed` (`TIER_WINDOW_SHARE` of the model's input budget). When none fits, the smallest: the router then
 * judges that prompt against the whole window, as it judges every prompt.
 */
export function chooseTier(input: { floor: PromptTier; floorWhy: Exclude<AiTierWhy, "window">; tokens: (tier: PromptTier) => number; allowed: number }): AiTierChoice {
  const candidates = PROMPT_TIERS.slice(PROMPT_TIERS.indexOf(input.floor));
  for (const tier of candidates) {
    const tokens = input.tokens(tier);
    if (tokens <= input.allowed) return { tier, why: tier === input.floor ? input.floorWhy : "window", tokens, allowed: input.allowed };
  }
  const last = PROMPT_TIERS[PROMPT_TIERS.length - 1];
  return { tier: last, why: last === input.floor ? input.floorWhy : "window", tokens: input.tokens(last), allowed: input.allowed };
}

/** The learned tiers of a model as a host keeps them in its settings: by the kind of call. */
export type AiLearnedContextTiers = Record<string, AiContextTierMemory>;

export function normalizeLearnedContextTiers(value: unknown): AiLearnedContextTiers | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out: AiLearnedContextTiers = {};
  for (const [step, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!raw || typeof raw !== "object") continue;
    const { tier, reduced } = raw as Record<string, unknown>;
    if (!isPromptTier(tier)) continue;
    out[step] = { tier, ...(reduced === true ? { reduced: true } : {}) };
  }
  return Object.keys(out).length ? out : undefined;
}
