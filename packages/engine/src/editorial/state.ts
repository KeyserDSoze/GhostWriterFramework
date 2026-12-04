import { emptyUsage, type EditorialCandidate, type EditorialDirectorDecision, type EditorialIdea, type EditorialPhase, type EditorialReaderJudgement, type EditorialRole, type EditorialRoundRecord, type EditorialRunConfig, type EditorialRunState, type EditorialRunStatus, type EditorialStep, type EditorialStepContext, type EditorialStepRecord, type EditorialUsage, addUsage, sumUsage } from "./types.js";

/**
 * The pure reducers of an editorial run: the state a run begins with, and how the result of a step is recorded in it. Nothing here calls a
 * model or reads the book; the planner reads the state, the steps execute, these functions record what happened.
 */

export function stepKey(round: number, phase: EditorialPhase, role: EditorialRole, participant: string): string {
  return `r${round}:${phase}:${role}:${participant}`;
}

export function newEditorialRunState(config: EditorialRunConfig, now: string, base?: EditorialCandidate): EditorialRunState {
  return {
    config,
    status: "queued",
    round: 0,
    steps: [],
    candidates: base ? [base] : [],
    rounds: [],
    research: [],
    usage: emptyUsage(config.limits.currency),
    open: [],
    version: 0,
    updatedAt: now,
  };
}

export function stepRecord(state: EditorialRunState, key: string): EditorialStepRecord | undefined {
  return state.steps.find((step) => step.key === key);
}

export function roundOf(state: EditorialRunState, round: number): EditorialRoundRecord | undefined {
  return state.rounds.find((entry) => entry.round === round);
}

function ensureRound(state: EditorialRunState, round: number): EditorialRoundRecord {
  let record = roundOf(state, round);
  if (!record) {
    record = { round, ideas: [], judgements: [], findings: [] };
    state.rounds.push(record);
    state.rounds.sort((left, right) => left.round - right.round);
  }
  return record;
}

/** What one executed step produced, before it is recorded. */
export interface EditorialStepOutcome {
  status: "done" | "failed" | "skipped";
  reason?: string;
  attempts?: number;
  usage?: EditorialUsage;
  candidate?: EditorialCandidate;
  ideas?: EditorialIdea[];
  findings?: EditorialIdea[];
  judgement?: EditorialReaderJudgement;
  /** Votes of a reader on the ideas of the round (the separate review). */
  ideaVotes?: EditorialReaderJudgement;
  decision?: EditorialDirectorDecision;
  /** Research requests the Director made (ids are assigned by the step). */
  research?: EditorialRunState["research"];
  /** The research request a research step carried out, as it ended. */
  researchDone?: EditorialRunState["research"][number];
  /** The profile a voice of the team used (its id, version and hash), and the router's task it was asked through. */
  profile?: { id: string; version: number; hash: string };
  capability?: string;
  /** The context the step's call was answered with (the tier of the ladder). */
  context?: EditorialStepContext;
}

/** The state with the outcome of `step` recorded (a copy: the input is never changed). A step already recorded as done is never recorded twice. */
export function recordStep(input: EditorialRunState, step: EditorialStep, outcome: EditorialStepOutcome, now: string): EditorialRunState {
  const state: EditorialRunState = structuredClone(input);
  const existing = stepRecord(state, step.key);
  if (existing?.status === "done") return state;
  const record: EditorialStepRecord = {
    key: step.key,
    round: step.round,
    phase: step.phase,
    role: step.role,
    participant: step.participant,
    status: outcome.status,
    ...(outcome.reason ? { reason: outcome.reason } : {}),
    attempts: (existing?.attempts ?? 0) + (outcome.attempts ?? (outcome.status === "skipped" ? 0 : 1)),
    at: now,
    ...(outcome.usage ? { usage: outcome.usage } : {}),
    ...(outcome.profile ? { profile: outcome.profile } : {}),
    ...(outcome.capability ? { capability: outcome.capability } : {}),
    ...(outcome.context ? { context: outcome.context } : {}),
  };
  state.steps = [...state.steps.filter((entry) => entry.key !== step.key), record];
  if (outcome.usage) state.usage = sumUsage(state.usage, outcome.usage);
  if (outcome.status !== "done") {
    state.updatedAt = now;
    state.version += 1;
    return state;
  }
  const round = ensureRound(state, step.round);
  state.round = Math.max(state.round, step.round);
  if (outcome.candidate) {
    state.candidates = [...state.candidates.filter((candidate) => candidate.id !== outcome.candidate!.id), outcome.candidate];
    round.candidate = outcome.candidate.id;
  }
  if (outcome.ideas?.length) round.ideas = [...round.ideas.filter((idea) => !outcome.ideas!.some((next) => next.id === idea.id)), ...outcome.ideas];
  if (outcome.findings?.length) round.findings = [...round.findings.filter((finding) => !outcome.findings!.some((next) => next.id === finding.id)), ...outcome.findings];
  if (outcome.judgement) round.judgements = [...round.judgements.filter((entry) => !(entry.reader === outcome.judgement!.reader && entry.kind === outcome.judgement!.kind)), outcome.judgement];
  if (outcome.ideaVotes) round.judgements = [...round.judgements.filter((entry) => !(entry.reader === outcome.ideaVotes!.reader && entry.kind === "ideas")), outcome.ideaVotes];
  if (outcome.decision) {
    if (outcome.decision.phase === "final-validate") round.final = outcome.decision;
    else round.decision = outcome.decision;
    const best = outcome.decision.bestCandidate;
    if (outcome.decision.score !== null) {
      const scored = state.candidates.find((candidate) => candidate.id === round.candidate);
      if (scored) scored.score = outcome.decision.score;
    }
    if (best && state.candidates.some((candidate) => candidate.id === best)) {
      state.proposed = best;
      // The Director kept an earlier version over the round's own: a regression, recorded with what is known of it.
      if (round.candidate && best !== round.candidate) {
        const preferred = state.candidates.find((candidate) => candidate.id === best);
        const setAside = state.candidates.find((candidate) => candidate.id === round.candidate);
        const regression = { round: round.round, candidate: round.candidate, preferred: best, candidateScore: setAside?.score ?? null, preferredScore: preferred?.score ?? null, reason: outcome.decision.summary, at: now };
        state.regressions = [...(state.regressions ?? []).filter((entry) => !(entry.round === regression.round && entry.candidate === regression.candidate)), regression];
      }
    } else if (round.candidate) state.proposed = round.candidate;
  }
  if (outcome.research?.length) state.research = [...state.research.filter((entry) => !outcome.research!.some((next) => next.id === entry.id)), ...outcome.research];
  if (outcome.researchDone) state.research = state.research.map((entry) => (entry.id === outcome.researchDone!.id ? outcome.researchDone! : entry));
  state.updatedAt = now;
  state.version += 1;
  return state;
}

/** The state stopped with `status` and its reason (a copy). */
export function stopRun(input: EditorialRunState, status: EditorialRunStatus, code: string, message: string, now: string): EditorialRunState {
  const state = structuredClone(input);
  state.status = status;
  state.stop = { code, message, at: now };
  if (!state.proposed) {
    const last = [...state.candidates].reverse().find((candidate) => candidate.origin !== "base");
    if (last) state.proposed = last.id;
  }
  state.updatedAt = now;
  state.version += 1;
  return state;
}

/** Adds the usage of one call made outside a step (a repair of a reply, a research synthesis), so that every call counts once. */
export function chargeUsage(input: EditorialRunState, usage: Parameters<typeof addUsage>[1], ms: number): EditorialRunState {
  return { ...input, usage: addUsage(input.usage, usage, ms) };
}
