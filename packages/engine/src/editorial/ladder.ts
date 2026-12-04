import { smallerTier, tierBelow, type PromptTier } from "../ai/tiers.js";
import type { EditorialRole, EditorialStepContext } from "./types.js";
import type { LadderTrail } from "./repair.js";

/**
 * What a call of the editorial team asks of a model when its reply is cut: the output limits per role, the line that asks for a shorter answer, and the one rule of the ladder (`nextRung`): one tier
 * down, and, for the advisory roles, the thinking lowered and a shorter answer asked; when the ladder is exhausted, the next model of the route.
 */

/** The roles whose reasoning is lowered when their reply is cut: the voices and the auditors give advice, and a long reasoning is not what the Director reads. The Director, the Brainstormer's version and the Ghostwriter are never lowered. */
export type LadderRole = EditorialRole | "materializer" | "reader-ideas" | "script";

export function isAdvisoryRole(role: LadderRole): boolean {
  return role === "provocateur" || role === "guardian" || role === "reader" || role === "reader-ideas" || role === "auditor";
}

/** The most tokens of output a call of a role asks for, and the most when it was asked for a shorter answer (none: the role never is). */
export interface EditorialOutputCap {
  normal: number;
  concise?: number;
}

/** The output caps per role. The advisory roles answer in a few thousand tokens; the makers of a version are given room. */
export const EDITORIAL_OUTPUT_CAPS: Readonly<Record<string, EditorialOutputCap>> = Object.freeze({
  provocateur: { normal: 4_000, concise: 2_000 },
  guardian: { normal: 4_000, concise: 2_000 },
  brainstormer: { normal: 4_000, concise: 2_000 },
  reader: { normal: 2_000, concise: 1_200 },
  "reader-ideas": { normal: 1_200, concise: 800 },
  auditor: { normal: 4_000, concise: 2_000 },
  director: { normal: 6_000 },
  materializer: { normal: 8_000 },
  "materializer-prose": { normal: 16_000 },
});

export function outputCapOf(role: string): EditorialOutputCap {
  return EDITORIAL_OUTPUT_CAPS[role] ?? { normal: 4_000 };
}

/** The line that asks for a shorter answer, by role: how many contributions and how long, as the tool of the role defines them. */
const CONCISE_ASKS: Readonly<Record<string, string>> = Object.freeze({
  provocateur: "Your previous answer was cut because it was too long. Answer short: at most 3 ideas, each field at most 300 characters; think briefly.",
  brainstormer: "Your previous answer was cut because it was too long. Answer short: at most 3 ideas, each field at most 300 characters; think briefly.",
  guardian: "Your previous answer was cut because it was too long. Answer short: at most 2 items in each list, each field at most 300 characters; think briefly.",
  auditor: "Your previous answer was cut because it was too long. Answer short: at most 5 findings, each field at most 300 characters; think briefly.",
  reader: "Your previous answer was cut because it was too long. Answer short: the reaction in at most 400 characters and at most 3 notes of 150 characters; think briefly.",
  "reader-ideas": "Your previous answer was cut because it was too long. Answer short: one line of reason for each vote; think briefly.",
});

/** The sentence that asks for a shorter answer, or an empty text for a role that is never asked for one. */
export function conciseAsk(role: string): string {
  return CONCISE_ASKS[role] ?? "";
}

/** What the ladder has decided for the next request of a call. */
export interface LadderState {
  startTier: PromptTier | undefined;
  concise: boolean;
  reasoning: "low" | undefined;
  /** The ladder is exhausted: the next request may go to the next model of the route. */
  nextModel: boolean;
}

export const FIRST_RUNG: LadderState = { startTier: undefined, concise: false, reasoning: undefined, nextModel: false };

/**
 * The next request of a call whose reply was cut, given the tier it was asked at: one tier down and, for an advisory role, the thinking lowered and a shorter answer asked; asked at the smallest tier
 * already, the same with those changes if they were not made yet, and else the next model of the route (`nextModel`). `null` when the next model was already asked: the ladder has nothing more.
 */
export function nextRung(state: LadderState, usedTier: PromptTier, input: { advisory: boolean; concise: boolean }): LadderState | null {
  if (state.nextModel) return null;
  const reduceable = (input.advisory && state.reasoning !== "low") || (input.concise && !state.concise);
  const below = tierBelow(usedTier);
  const reduced = { reasoning: input.advisory ? ("low" as const) : state.reasoning, concise: input.concise || state.concise };
  if (below) return { startTier: below, ...reduced, nextModel: false };
  if (reduceable) return { startTier: usedTier, ...reduced, nextModel: false };
  return { ...state, startTier: smallerTier(state.startTier ?? usedTier, usedTier), nextModel: true };
}

/** The context a call was answered with, from what its ladder did: the request that answered (the last) and how many replies were cut before it. `undefined` for a call that had no tiers. */
export function contextOfLadder(trail: LadderTrail | undefined): EditorialStepContext | undefined {
  const answered = trail?.rungs[trail.rungs.length - 1];
  if (!trail || !answered) return undefined;
  return {
    tier: answered.tier,
    why: answered.why as EditorialStepContext["why"],
    reduced: answered.reduced,
    ...(trail.tokens !== undefined ? { tokens: trail.tokens } : {}),
    cut: trail.rungs.filter((rung) => rung.cut).length,
    model: answered.model,
  };
}
