import type { AiRequest, AiResponse } from "../ai/types.js";
import type { PromptTier } from "../ai/tiers.js";
import type { EditorialMaterial } from "./material.js";
import type { EditorialPayload, MaterializerReply } from "./payloads.js";
import type { EditorialPayloadKind } from "./presets.js";
import type { callWithRepair, LadderTrail } from "./repair.js";
import type { EditorialReaderJudgement, EditorialRunConfig, EditorialRunState, EditorialStep, EditorialUsage } from "./types.js";

/**
 * The payload hooks: the places where one level of work (the payload kind of a preset) changes what a step of the editorial loop does, without anyone but the
 * loop touching `steps.ts`. A level registers its hooks once (`registerPayloadHooks("script", …)`, at module load of the level's own code) and the loop asks for
 * them by the payload kind of the run's preset. Every hook is optional, and a run whose kind has no hooks (or whose hooks say nothing) behaves exactly as it
 * did before: the Scripts' per-scene votes (`script/`) and the prose's segmented materialize (`editorial/segments.ts`) are the two users.
 */

/** What the step has when the materializer is about to make the version of a round: everything a segmented materialize needs, and the one way to call the model with repair. */
export interface EditorialSegmentContext {
  state: EditorialRunState;
  step: EditorialStep;
  material: EditorialMaterial;
  /** The version the round starts from (`id` `base` when it is the run's base; `payload` absent when there is none yet). */
  working: { id: string; payload?: EditorialPayload };
  /** The system prompt the single call would have been given (the maker's profile, the rules of the level, the language). */
  system: string;
  /** The shared blocks of the prompt: the round line, the decisions of the previous round, the discussion, the research, the memory — as the single call receives them. */
  changing: ReadonlyArray<string | false | undefined | null>;
  /** The material every agent that knows the book receives at a tier of the context ladder (the stable part of the prompt, cacheable). */
  stable: (tier: PromptTier) => Array<string | false | undefined | null>;
  /** Whether this is the final materialization of the last round (`final-materialize`). */
  final: boolean;
  /** Retries of one call (`limits.maxRetries + 1`). */
  attempts: number;
  cacheKey: string;
  /**
   * Where a segmented materialize keeps what it has made so far, in the run's own folder (absent when the host gives the loop no store): a step that failed in the middle is
   * tried again from the segments already made, not from the first. The loop deletes the file with the step that finished (`EditorialSegmentResult.cleared`).
   */
  checkpoint?: { path: string; load(): Promise<string | null>; save(text: string): Promise<void> };
  /** One call of the model through the engine's AI client, with the repair of a reply that cannot be read: `read` throws `AiReplyRejectedError` to ask again with the reason. */
  call(request: Omit<AiRequest, "signal">, read: (response: AiResponse) => void): ReturnType<typeof callWithRepair>;
}

/** What a segmented materialize gives back: the version of the round whole (the loop writes the candidate, checks the protected passages, records the usage), or why it could not. */
export type EditorialSegmentResult =
  | { status: "done"; reply: MaterializerReply; attempts: number; usage: EditorialUsage; ladder?: LadderTrail; /** The checkpoint file the loop deletes with the step's outcome. */ cleared?: string }
  | { status: "failed"; reason: string; attempts: number; usage?: EditorialUsage };

export interface EditorialPayloadHooks {
  /** The tool the readers answer with, given the one the loop would use (the level's reading tool, or the rubric's): a level adds fields to it. */
  readerTool?(base: AiRequest["json"]): AiRequest["json"];
  /** A reader's reply read by the level, given the judgement the loop read from it (the standard fields): the level returns it with its own fields (`scenes`). Throw `AiReplyRejectedError` to ask again. */
  readReader?(value: unknown, reader: { slug: string; name: string }, base: EditorialReaderJudgement): EditorialReaderJudgement;
  /** A block for the Director's decision of a round (the scene votes under target, …): empty or absent adds nothing. */
  directorBlock?(state: EditorialRunState, round: number): string;
  /** Rules added to the maker's system prompt in a round (rewrite only the listed scenes, carry the others unchanged, …): empty or absent adds nothing. */
  materializerRules?(config: EditorialRunConfig, round: number): string;
  /** Makes the version of a round in several calls instead of one (the prose, scene by scene in the first round). `null` (or no hook): the loop makes the single call as it always did. */
  materializeSegments?(context: EditorialSegmentContext): Promise<EditorialSegmentResult | null>;
}

const registry = new Map<EditorialPayloadKind, EditorialPayloadHooks>();

/** Registers the hooks of a payload kind, replacing the ones it had. Returns the function that removes them (tests, and a level that is unloaded). */
export function registerPayloadHooks(kind: EditorialPayloadKind, hooks: EditorialPayloadHooks): () => void {
  registry.set(kind, hooks);
  return () => {
    if (registry.get(kind) === hooks) registry.delete(kind);
  };
}

/** The hooks of a payload kind (an empty object when it has none): what the loop asks. */
export function payloadHooks(kind: EditorialPayloadKind): EditorialPayloadHooks {
  return registry.get(kind) ?? {};
}
