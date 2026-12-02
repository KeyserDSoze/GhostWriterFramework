import { readerRoundsOf } from "./config.js";
import { editorialPreset, runMaterializer } from "./presets.js";
import type { EditorialRunConfig } from "./types.js";

/**
 * What a run will call before it starts, as an interval: the fewest calls (up-to rounds stopping at the first round, no research, no retry) and
 * the most (every round, every participant, the forced final sub-phase, every research the policy allows, every retry). Closed-form and pure,
 * so that a form can show it on every change; the money is the host's (it prices the calls with its models).
 */
export interface EditorialCallEstimate {
  min: number;
  max: number;
  /** Calls of one full round, by role (what the form shows next to each participant). */
  perRound: Record<string, number>;
  /** The most calls exceed the run's limit: the run will stop on its budget before its last round. */
  overLimit: boolean;
}

export function estimateEditorialCalls(config: EditorialRunConfig, options: { researchCallsEach?: number } = {}): EditorialCallEstimate {
  const preset = editorialPreset(config.preset);
  const { participants } = config;
  const materializerRole = runMaterializer(preset, config.mode);
  const materializer = materializerRole ? 1 : 0;
  // The Brainstormer proposes improvements, a call of its own, when it takes part without making the version (a writing run).
  const brainstormer = participants.brainstormer && materializerRole !== "brainstormer" ? 1 : 0;
  const readerRounds = readerRoundsOf(config);
  const reviewers = participants.provocateurs.length + participants.guardians.length + brainstormer + participants.auditors.length;
  const readers = participants.readers.length;
  const ideaVotes = participants.readerIdeaReview ? readers : 0;
  const perRound: Record<string, number> = {
    materializer,
    provocateurs: participants.provocateurs.length,
    guardians: participants.guardians.length,
    brainstormer,
    readers,
    readerIdeas: ideaVotes,
    auditors: participants.auditors.length,
    director: 1,
  };
  const rounds = config.rounds.count;
  const readingRounds = Math.min(rounds, readerRounds);
  const final = config.rounds.forceFinalDecision && materializer ? 2 : 0;
  const research = config.research.enabled && participants.researcher ? config.research.maxRequests * (options.researchCallsEach ?? 3) + 1 : 0;
  const full = (count: number, reading: number) => count * (materializer + reviewers + 1) + reading * (readers + ideaVotes);
  const firstRoundOnly = config.rounds.mode === "up-to" ? 1 : rounds;
  const min = full(firstRoundOnly, Math.min(firstRoundOnly, readerRounds));
  const retries = 1 + config.limits.maxRetries;
  const max = (full(rounds, readingRounds) + final) * retries + research;
  return { min, max, perRound, overLimit: max > config.limits.maxCalls };
}
