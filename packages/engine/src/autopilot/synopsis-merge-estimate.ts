import { likelyTextTokens } from "../ai/budget.js";
import type { EstimateModel } from "./estimate.js";
import { SYNOPSIS_MERGE_TOOL } from "./synopsis-merge-tool.js";

/**
 * What carrying out the prompts of «Before and after» will cost before it runs (#131, `synopsis-merge`), as an interval: a call for each chapter, at the most two (a reply
 * that could not be read), each reading the two versions of the entry, the prompt, the book's header and the chapters around it, and writing a whole entry. Priced with
 * the model the writer's role is routed to. Pure.
 */

/** Characters of a step's prompt that are not the entries or the prompt: the editor's instructions, the request, the book's header, the chapters around it. */
const FIXED_CHARS = 5_200;
/** Characters of an entry the step reads at most, of each version. */
const ENTRY_CHARS = 12_000;
/** Tokens of a reply at the least, and the limit of one. */
const SHORT_REPLY_TOKENS = 600;
const REPLY_TOKENS = 2_600;

export interface SynopsisMergeEstimateInput {
  /** The chapters whose prompt is carried out, with the characters of their two versions and of the prompt. */
  chapters: ReadonlyArray<{ beforeChars: number; afterChars: number; promptChars: number }>;
  /** The model of the writer (`estimateModelOf(config, "autopilot")`): without a price there is no cost. */
  model?: EstimateModel | null;
  currency?: string;
}

export interface SynopsisMergeEstimate {
  calls: { min: number; max: number };
  inputTokens: { min: number; max: number };
  outputTokens: { min: number; max: number };
  /** `null` when the model has no price. */
  cost: { min: number; max: number; currency?: string } | null;
}

export function estimateSynopsisMerge(input: SynopsisMergeEstimateInput): SynopsisMergeEstimate {
  const tool = likelyTextTokens(JSON.stringify(SYNOPSIS_MERGE_TOOL)) + 8;
  const prompts = input.chapters.map((chapter) => Math.ceil((FIXED_CHARS + Math.min(ENTRY_CHARS, Math.max(0, chapter.beforeChars)) + Math.min(ENTRY_CHARS, Math.max(0, chapter.afterChars)) + Math.min(4_000, Math.max(0, chapter.promptChars))) / 4) + tool);
  const count = prompts.length;
  const sum = prompts.reduce((total, tokens) => total + tokens, 0);
  const calls = { min: count, max: count * 2 };
  const inputTokens = { min: sum, max: sum * 2 };
  const outputTokens = { min: count * SHORT_REPLY_TOKENS, max: count * 2 * REPLY_TOKENS };
  const pricing = input.model?.pricing;
  const cost = count === 0
    ? { min: 0, max: 0 }
    : pricing && typeof pricing.inputPerMTok === "number" && typeof pricing.outputPerMTok === "number"
      ? { min: (inputTokens.min * pricing.inputPerMTok + outputTokens.min * pricing.outputPerMTok) / 1_000_000, max: (inputTokens.max * pricing.inputPerMTok + outputTokens.max * pricing.outputPerMTok) / 1_000_000 }
      : null;
  return { calls, inputTokens, outputTokens, cost: cost ? { ...cost, ...(input.currency ? { currency: input.currency } : {}) } : null };
}
