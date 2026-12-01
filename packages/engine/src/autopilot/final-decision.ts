/**
 * The forced final decision of a design (and of «Review and complete», and of a review on request that rewrites) is part of the rounds the
 * author asked, never one more: the review before the last starts the decisive pass of the Brainstormer, and the last review is the final
 * decision. With one round the decisive pass and its validation are a visible sub-phase of that round (`DesignRound.final`), inside its budget.
 */

/** What a review that did not reach the target and has changes left leads to. */
export type FinalDecisionStep =
  /** This review is the final decision: it settles the design. */
  | "decide"
  /** The next pass of the Brainstormer is the decisive one, and the next review decides. */
  | "begin"
  /** Another ordinary round. */
  | "continue"
  /** The rounds are over (or stalled) without a forced decision: the design ends as it is. */
  | "end";

export function finalDecisionStep(input: { force: boolean; final: boolean; round: number; maxRounds: number; stalled: boolean }): FinalDecisionStep {
  if (input.final) return "decide";
  if (input.force) return input.round >= input.maxRounds - 1 || input.stalled ? "begin" : "continue";
  return input.round >= input.maxRounds || input.stalled ? "end" : "continue";
}

/** The round a review belongs to: its own number, except the final validation of a run of one round, which is a sub-phase of round 1. */
export function reviewRoundNumber(round: number, maxRounds: number, final: boolean): number {
  return final ? Math.min(round, Math.max(1, maxRounds)) : round;
}
