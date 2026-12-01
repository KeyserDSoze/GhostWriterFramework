import { announces } from "./protocol.js";

/**
 * What a personal server says it can do of the editorial refactoring, and what a client must not send to one that cannot. A server with the
 * editorial engine drives editorial runs (`StartOptions.editorial`), begins the design of a book without a description from an overview, and
 * keeps the forced final decision inside the rounds asked. An older one would ignore `editorial` and start a run that writes, or add a round.
 */

export const SERVER_FEATURE_EDITORIAL_RUNS = "editorial-runs";
export const SERVER_FEATURE_FINAL_DECISION_IN_ROUNDS = "autopilot-final-decision-in-rounds";

export function serverSupportsEditorialRuns(info: { features?: unknown } | readonly unknown[] | null | undefined): boolean {
  return announces(info, SERVER_FEATURE_EDITORIAL_RUNS);
}

/** Whether the server's forced final decision is inside the rounds asked (an older one adds one review after them). */
export function serverHasFinalDecisionInRounds(info: { features?: unknown } | readonly unknown[] | null | undefined): boolean {
  return announces(info, SERVER_FEATURE_FINAL_DECISION_IN_ROUNDS);
}

/** Whether a start asks for editorial runs: only a server that announces them may receive it. */
export function asksEditorialRuns(start: unknown): boolean {
  return Boolean(start) && typeof start === "object" && !Array.isArray(start) && (start as Record<string, unknown>).editorial !== undefined;
}
