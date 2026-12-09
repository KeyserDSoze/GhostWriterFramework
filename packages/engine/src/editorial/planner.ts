import { readerRoundsOf, readersReadInRound } from "./config.js";
import { editorialPreset, runMaterializer } from "./presets.js";
import { EDITORIAL_RESEARCH_OPEN, researchFactsUnverified } from "./research.js";
import { criteriaShortfallText, editorialCriteriaShortfall, editorialReadersShortfall } from "./rubrics.js";
import { roundOf, stepKey, stepRecord } from "./state.js";
import { editorialCallsLimit, type EditorialPhase, type EditorialRole, type EditorialRunState, type EditorialRunStatus, type EditorialStep } from "./types.js";

/**
 * The planner of the editorial loop: pure, it reads the state of a run and says what comes next — a batch of independent steps of one phase
 * (the driver may run them at the same time), the steps it skips and why, or the stop with its status. It never calls a model.
 *
 * A round is `[ideate → provoke → guard] → materialize → review → [counter] → [reader-ideas] → decide → [research → redecide] → [final-materialize → final-validate]`:
 * - `ideate`, `provoke`, `guard`: only in the presets that discuss first (the Scripting, §6.3): the Brainstormer, each Provocateur, each Guardian, before
 *   the version is made — then only the readers and the auditors review it;
 * - `materialize`: the Brainstormer (design) or the Ghostwriter (prose) makes the version of the round from the previous one and the decisions;
 * - `review`: every selected Provocateur, the Brainstormer when it takes part without making the version (its improvements, §7.2), every Guardian
 *   (unless they answer the Provocateurs), every reader (its spontaneous reading) and every auditor, each a call of its own;
 * - `counter`: with `guardianDialogue`, every Guardian after the Provocateurs, with their proposals and the previous version (§5.1, §6.3);
 * - `reader-ideas`: the readers' separate review of the ideas of the round, when it is asked;
 * - `decide`: the Director decides on every relevant idea and finding, says what the next version must do, and may ask for research; its approval
 *   counts only when the version reaches the vote of `targets.score`, every target of `targets.criteria` (`rubrics.ts`: the readers' average, else
 *   the Director's own score of the criterion) and, when the run has it, the readers' gate `targets.readers` (the average of their votes, with a minimum of
 *   votes; the readers also read the last round, `readersReadInRound`);
 * - `research` and `redecide`: in the last round, the research the Director asked is carried out and the Director decides again with it
 *   (in an earlier round the research feeds the next round instead);
 * - `final-materialize` and `final-validate`: only in the last round with the forced final decision, inside that round — never a round N+1.
 * A Guardian is never skipped because an auditor is selected: a Guardian takes part creatively, an auditor checks (B37).
 */

export interface EditorialPlannerContext {
  /** Participants that cannot be called, by `role:participant`, with the reason in words (missing profile, disabled, not for this workflow). */
  unavailable?: ReadonlyMap<string, string>;
  /** The host asks the run to stop: `cancel` ends it, `pause` keeps it to be resumed. */
  stopRequested?: "cancel" | "pause";
  /** Minutes the run has worked, for `limits.maxMinutes`. */
  elapsedMinutes?: number;
}

export interface EditorialSkip {
  step: EditorialStep;
  reason: string;
}

export type EditorialPlan =
  | { kind: "steps"; steps: EditorialStep[]; skips?: EditorialSkip[] }
  | { kind: "stop"; status: EditorialRunStatus; code: string; message: string; skips?: EditorialSkip[] };

function step(round: number, phase: EditorialPhase, role: EditorialRole, participant: string, extra: Partial<EditorialStep> = {}): EditorialStep {
  return { key: stepKey(round, phase, role, participant), round, phase, role, participant, ...extra };
}

/** Whether a run discusses its work before it makes the version (`EditorialPreset.flow`, the Scripting): only when it makes one. */
function discussesFirst(state: EditorialRunState): boolean {
  const preset = editorialPreset(state.config.preset);
  return preset.flow === "discuss-first" && runMaterializer(preset, state.config.mode) !== null;
}

/**
 * The discussion before the version of a round, in the presets that discuss first (§6.3): the Brainstormer (`ideate`), then each Provocateur (`provoke`),
 * then each Guardian (`guard`, with what they proposed) — each phase after the one before, each voice a call of its own.
 */
function discussionPhases(state: EditorialRunState, round: number): Array<{ phase: EditorialPhase; steps: EditorialStep[] }> {
  if (!discussesFirst(state)) return [];
  const { participants } = state.config;
  return [
    { phase: "ideate", steps: participants.brainstormer ? [step(round, "ideate", "brainstormer", participants.brainstormer)] : [] },
    { phase: "provoke", steps: participants.provocateurs.map((slug) => step(round, "provoke", "provocateur", slug)) },
    { phase: "guard", steps: participants.guardians.map((slug) => step(round, "guard", "guardian", slug)) },
  ];
}

/** The participants of the review phase of a round, before what is done or skipped is taken out. */
function reviewSteps(state: EditorialRunState, round: number): EditorialStep[] {
  const { participants } = state.config;
  const preset = editorialPreset(state.config.preset);
  const steps: EditorialStep[] = [];
  // A run that discussed before the version has heard its voices: only the readers and the auditors review it.
  if (!discussesFirst(state)) {
    for (const slug of participants.provocateurs) steps.push(step(round, "review", "provocateur", slug));
    // The Brainstormer proposes improvements with the global context when it takes part without making the version (a writing run, §7.2; A35).
    const materializer = runMaterializer(preset, state.config.mode);
    if (participants.brainstormer && materializer !== "brainstormer") steps.push(step(round, "review", "brainstormer", participants.brainstormer));
    if (!participants.guardianDialogue) for (const slug of participants.guardians) steps.push(step(round, "review", "guardian", slug));
  }
  if (readersReadInRound(state.config, round)) for (const slug of participants.readers) steps.push(step(round, "review", "reader", slug));
  for (const id of participants.auditors) steps.push(step(round, "review", "auditor", id));
  return steps;
}

/** The Guardians that answer the Provocateurs in a round (`guardianDialogue`): after the review, with its proposals. */
function counterSteps(state: EditorialRunState, round: number): EditorialStep[] {
  const { participants } = state.config;
  return participants.guardianDialogue && !discussesFirst(state) ? participants.guardians.map((slug) => step(round, "counter", "guardian", slug)) : [];
}

function materializerOf(state: EditorialRunState): { role: "brainstormer" | "ghostwriter"; participant: string } | null {
  const preset = editorialPreset(state.config.preset);
  const materializer = runMaterializer(preset, state.config.mode);
  if (!materializer) return null;
  return materializer === "brainstormer"
    ? { role: "brainstormer", participant: state.config.participants.brainstormer ?? "brainstormer:main" }
    : { role: "ghostwriter", participant: state.config.participants.ghostwriter ?? "ghostwriter" };
}

function isFinished(state: EditorialRunState, key: string): boolean {
  const record = stepRecord(state, key);
  if (!record) return false;
  if (record.status === "done" || record.status === "skipped") return true;
  return record.attempts > state.config.limits.maxRetries;
}

function failedFor(state: EditorialRunState, key: string): boolean {
  const record = stepRecord(state, key);
  return record?.status === "failed" && record.attempts > state.config.limits.maxRetries;
}

/** The decision that closes a round: the final validation, else the second decision (with research), else the first. */
function lastDecision(state: EditorialRunState, round: number) {
  const record = roundOf(state, round);
  return record?.final ?? record?.decision;
}

function approved(state: EditorialRunState, round: number): boolean {
  const decision = lastDecision(state, round);
  if (!decision || decision.verdict !== "approve" || decision.blocking.length) return false;
  // An approval without a vote is not taken as reaching the target: an unknown score is never a success.
  if (decision.score === null || decision.score < state.config.targets.score) return false;
  // Nor while the readers' gate is not reached: an unknown average (nobody voted) never approves.
  if (editorialReadersShortfall(state, round) !== null) return false;
  // Nor while a target of the criteria is not reached (§3.1): measured by the readers' average, else by the Director's own score of it.
  return editorialCriteriaShortfall(state, round).length === 0;
}

/** The Director approved, but the readers' gate or a target of the criteria is not reached: said when the run ends, with the readers' average and the criteria and their scores. */
function shortOfCriteria(state: EditorialRunState, round: number): string | null {
  const decision = lastDecision(state, round);
  if (!decision || decision.verdict !== "approve" || decision.blocking.length || decision.score === null || decision.score < state.config.targets.score) return null;
  const shortfall = editorialCriteriaShortfall(state, round);
  const readers = editorialReadersShortfall(state, round);
  const parts = [...(readers ? [readers] : []), ...(shortfall.length ? [criteriaShortfallText(shortfall)] : [])];
  return parts.length ? parts.join("; ") : null;
}

/**
 * With facts blocking (`research.factsBlocking`), a version is not approved while a research the Director asked ended without its facts (failed,
 * refused, insufficient, unavailable): the run stops for the author, saying which (a version that rests on unverified claims is never approved).
 */
function factsBlocked(state: EditorialRunState): EditorialPlan | null {
  if (!state.config.research.factsBlocking) return null;
  const unverified = researchFactsUnverified(state);
  if (!unverified.length) return null;
  return { kind: "stop", status: "needs_human", code: "facts_unverified", message: `The Director approved, but facts the work depends on could not be verified: ${unverified.map((entry) => `«${entry.query.slice(0, 120)}» (${entry.status}${entry.problem ? `: ${entry.problem.slice(0, 160)}` : ""})`).join("; ")}. The author decides.` };
}

function converged(state: EditorialRunState, round: number): boolean {
  if (round < 2) return false;
  const record = roundOf(state, round);
  const candidate = state.candidates.find((entry) => entry.id === record?.candidate);
  const accepted = (record?.decision?.decisions ?? []).some((decision) => decision.verdict === "accept" || decision.verdict === "adapt");
  return Boolean(candidate?.unchanged) && !accepted;
}

function overBudget(state: EditorialRunState, context: EditorialPlannerContext): string | null {
  const { limits } = state.config;
  const { usage } = state;
  const calls = editorialCallsLimit(limits);
  if (calls !== undefined && usage.calls >= calls) return `the run used its ${calls} calls`;
  if (limits.maxCost !== undefined && usage.cost !== null && usage.cost >= limits.maxCost) return `the run spent its budget of ${limits.maxCost}${limits.currency ? ` ${limits.currency}` : ""}`;
  if (limits.maxInputTokens !== undefined && usage.inputTokens !== null && usage.inputTokens >= limits.maxInputTokens) return `the run used its ${limits.maxInputTokens} input tokens`;
  if (limits.maxOutputTokens !== undefined && usage.outputTokens !== null && usage.outputTokens >= limits.maxOutputTokens) return `the run used its ${limits.maxOutputTokens} output tokens`;
  if (limits.maxMinutes !== undefined && context.elapsedMinutes !== undefined && context.elapsedMinutes >= limits.maxMinutes) return `the run used its ${limits.maxMinutes} minutes`;
  return null;
}

/** Calls a round still needs after the phase that is planned now: the decision, and the final materialization and validation when they apply. */
function reserveAfter(state: EditorialRunState, round: number, phase: EditorialPhase): number {
  const last = round === state.config.rounds.count;
  const forced = last && state.config.rounds.forceFinalDecision && materializerOf(state) !== null;
  const order: EditorialPhase[] = ["ideate", "provoke", "guard", "materialize", "review", "counter", "reader-ideas", "decide", "research", "redecide", "final-materialize", "final-validate"];
  const index = order.indexOf(phase);
  let reserve = 0;
  // The discussion before the version never takes the call of the version itself.
  if (index < order.indexOf("materialize") && materializerOf(state)) reserve += 1;
  if (index < order.indexOf("decide")) reserve += 1;
  // The research of the last round is followed by the Director's second decision: research never takes the calls of the decision it feeds (A41).
  if (phase === "research" && last) reserve += 1;
  if (forced && index < order.indexOf("final-materialize")) reserve += 2;
  else if (forced && phase === "final-materialize") reserve += 1;
  return reserve;
}

/**
 * The next thing to do in a run: a batch of steps of one phase, or the stop. Skips (a participant that cannot be called, one covered by an
 * auditor, one the budget no longer pays for) come with the plan so that the driver records them with their reason before it goes on.
 */
export function planEditorialSteps(state: EditorialRunState, context: EditorialPlannerContext = {}): EditorialPlan {
  if (context.stopRequested === "cancel") return { kind: "stop", status: "cancelled", code: "cancelled", message: "The run was cancelled." };
  if (context.stopRequested === "pause") return { kind: "stop", status: "paused", code: "paused", message: "The run was paused." };
  const { config } = state;
  const materializer = materializerOf(state);
  const lastRound = config.rounds.count;
  const skips: EditorialSkip[] = [];
  const pendingSkips = () => (skips.length ? { skips } : {});

  for (let round = Math.max(1, state.round); round <= lastRound; round += 1) {
    const isLast = round === lastRound;

    // ─ the discussion before the version (the presets that discuss first: the Scripting), phase by phase, each voice a call of its own
    for (const discussion of discussionPhases(state, round)) {
      const open: EditorialStep[] = [];
      for (const candidate of discussion.steps) {
        if (isFinished(state, candidate.key)) continue;
        const unavailable = context.unavailable?.get(`${candidate.role}:${candidate.participant}`);
        if (unavailable) {
          skips.push({ step: candidate, reason: unavailable });
          continue;
        }
        open.push(candidate);
      }
      if (open.length) return budgeted(state, context, round, discussion.phase, open, skips);
      if (skips.length) return { kind: "steps", steps: [], skips };
    }

    // ─ materialize
    if (materializer) {
      const make = step(round, "materialize", materializer.role, materializer.participant);
      if (!isFinished(state, make.key)) return budgeted(state, context, round, "materialize", [make], skips);
      if (failedFor(state, make.key)) {
        return { kind: "stop", status: state.candidates.some((candidate) => candidate.origin !== "base") ? "completed_proposed" : "failed", code: "materializer_failed", message: `The version of round ${round} could not be made: ${stepRecord(state, make.key)?.reason ?? "the reply was not usable"}.`, ...pendingSkips() };
      }
    }

    // ─ review: every participant a call of its own
    const review: EditorialStep[] = [];
    for (const candidate of reviewSteps(state, round)) {
      if (isFinished(state, candidate.key)) continue;
      const unavailable = context.unavailable?.get(`${candidate.role}:${candidate.participant}`);
      if (unavailable) {
        skips.push({ step: candidate, reason: unavailable });
        continue;
      }
      review.push(candidate);
    }
    if (review.length) return budgeted(state, context, round, "review", review, skips);
    if (skips.length) return { kind: "steps", steps: [], skips };

    // ─ the Guardians answer the Provocateurs (when the run asks for it), each a call of its own
    const counter: EditorialStep[] = [];
    for (const candidate of counterSteps(state, round)) {
      if (isFinished(state, candidate.key)) continue;
      const unavailable = context.unavailable?.get(`${candidate.role}:${candidate.participant}`);
      if (unavailable) {
        skips.push({ step: candidate, reason: unavailable });
        continue;
      }
      counter.push(candidate);
    }
    if (counter.length) return budgeted(state, context, round, "counter", counter, skips);
    if (skips.length) return { kind: "steps", steps: [], skips };

    // ─ the readers' separate review of the ideas
    const ideas = roundOf(state, round)?.ideas ?? [];
    if (config.participants.readerIdeaReview && ideas.length && round <= readerRoundsOf(config)) {
      const votes = config.participants.readers
        .map((slug) => step(round, "reader-ideas", "reader-ideas", slug))
        .filter((entry) => !isFinished(state, entry.key) && !context.unavailable?.get(`reader:${entry.participant}`));
      if (votes.length) return budgeted(state, context, round, "reader-ideas", votes, skips);
    }

    // ─ the Director decides
    const decide = step(round, "decide", "director", config.participants.director);
    if (!isFinished(state, decide.key)) return budgeted(state, context, round, "decide", [decide], skips);
    if (failedFor(state, decide.key)) return { kind: "stop", status: "failed", code: "director_failed", message: `The Director could not decide round ${round}: ${stepRecord(state, decide.key)?.reason ?? "the reply was not usable"}.` };
    const decision = roundOf(state, round)?.decision;

    // ─ a researcher that runs only with the author's authorisation: the run waits for her answer before any research of the round is asked
    const asking = state.research.filter((entry) => entry.round === round && entry.status === "needs_approval");
    if (asking.length && config.participants.researcher) {
      return { kind: "stop", status: "awaiting_human", code: "research_approval", message: `The Director asked research of a researcher that runs only with your authorisation: authorise it or refuse it (${asking.map((entry) => `«${entry.query.slice(0, 120)}»`).join("; ")}).`, ...pendingSkips() };
    }

    // ─ research asked in this round, carried out within the run's budget (a request a drive began and never recorded — `running` — is planned
    // again: its step adopts the report the research saved, §12)
    const requested = state.research.filter((entry) => entry.round === round && EDITORIAL_RESEARCH_OPEN.has(entry.status));
    if (requested.length && config.participants.researcher) {
      const steps = requested.map((entry) => step(round, "research", "researcher", entry.id, { research: entry.id }));
      const open = steps.filter((entry) => !isFinished(state, entry.key));
      if (open.length) return budgeted(state, context, round, "research", open, skips);
    }
    // The Director decides again with what the research brought — or with why it brought nothing (a refusal, a failure: §12).
    if (isLast && config.participants.researcher && state.research.some((entry) => entry.round === round && !EDITORIAL_RESEARCH_OPEN.has(entry.status) && entry.status !== "skipped")) {
      const redecide = step(round, "redecide", "director", config.participants.director);
      if (!isFinished(state, redecide.key)) return budgeted(state, context, round, "redecide", [redecide], skips);
    }

    const closing = roundOf(state, round)?.decision ?? decision;
    if (closing?.verdict === "blocked") return { kind: "stop", status: "needs_human", code: "blocked", message: closing.blocking.length ? `The Director stopped: ${closing.blocking.join("; ")}.` : "The Director found a problem only the author can settle.", ...pendingSkips() };
    if (closing?.verdict === "needs_author") return { kind: "stop", status: "needs_human", code: "needs_author", message: closing.questions.length ? `The Director asks the author: ${closing.questions.join(" ")}` : "The Director asks the author to decide.", ...pendingSkips() };

    if (!isLast) {
      if (config.rounds.mode === "up-to" && approved(state, round) && factsBlocked(state)) return factsBlocked(state)!;
      if (config.rounds.mode === "up-to" && approved(state, round)) return { kind: "stop", status: "approved", code: "approved", message: `The Director approved the version of round ${round}.`, ...pendingSkips() };
      if (config.rounds.mode === "up-to" && converged(state, round)) return { kind: "stop", status: "completed_proposed", code: "converged", message: `Round ${round} confirmed the version and accepted nothing new: the work converged.`, ...pendingSkips() };
      continue;
    }

    // ─ the last round: the forced final decision, inside this round
    if (config.rounds.forceFinalDecision && materializer) {
      const finalMake = step(round, "final-materialize", materializer.role, materializer.participant);
      const finalValidate = step(round, "final-validate", "director", config.participants.director);
      const alreadyApproved = closing?.verdict === "approve" && !closing.instructions.length;
      if (alreadyApproved) {
        if (!stepRecord(state, finalMake.key)) skips.push({ step: finalMake, reason: "The Director approved the version of the last round: there is nothing left to materialize." });
        if (!stepRecord(state, finalValidate.key)) skips.push({ step: finalValidate, reason: "The version the Director approved is the final one." });
      } else {
        if (!isFinished(state, finalMake.key)) return budgeted(state, context, round, "final-materialize", [finalMake], skips);
        if (failedFor(state, finalMake.key)) {
          return { kind: "stop", status: "incomplete", code: "final_not_materialized", message: `The final version could not be made (${stepRecord(state, finalMake.key)?.reason ?? "the reply was not usable"}): the last valid version is proposed.`, ...pendingSkips() };
        }
        if (!isFinished(state, finalValidate.key)) return budgeted(state, context, round, "final-validate", [finalValidate], skips);
      }
    }
    if (approved(state, round) && factsBlocked(state)) return factsBlocked(state)!;
    if (approved(state, round)) return { kind: "stop", status: "approved", code: "approved", message: `The Director approved the final version (round ${round}).`, ...pendingSkips() };
    const short = shortOfCriteria(state, round);
    if (short) return { kind: "stop", status: "completed_proposed", code: editorialReadersShortfall(state, round) ? "readers" : "criteria", message: `The Director approved the version of round ${round}, but it does not reach the targets${editorialReadersShortfall(state, round) ? "" : " of the criteria"} (${short}): the best version is proposed.`, ...pendingSkips() };
    return { kind: "stop", status: "completed_proposed", code: "rounds", message: `The ${lastRound} rounds are done: the best version is proposed.`, ...pendingSkips() };
  }
  return { kind: "stop", status: "completed_proposed", code: "rounds", message: "The rounds are done.", ...pendingSkips() };
}

/**
 * The steps of a phase as the budget allows them. The decision of the round (and the final sub-phase when it applies) is reserved first; the
 * optional reviewers that do not fit are skipped with the reason; a mandatory step that does not fit stops the run (`budget_exhausted`) with
 * its last valid version.
 */
function budgeted(state: EditorialRunState, context: EditorialPlannerContext, round: number, phase: EditorialPhase, steps: EditorialStep[], skips: EditorialSkip[]): EditorialPlan {
  const reason = overBudget(state, context);
  const exhausted = (why: string): EditorialPlan => ({ kind: "stop", status: "budget_exhausted", code: "budget", message: `The run stopped: ${why}. The last valid version is proposed.`, ...(skips.length ? { skips } : {}) });
  if (reason) return exhausted(reason);
  // No calls limit: nothing is held back for the calls, and every step of the phase runs (the other limits are checked above, before each phase).
  const calls = editorialCallsLimit(state.config.limits);
  if (calls === undefined) return { kind: "steps", steps, ...(skips.length ? { skips } : {}) };
  const left = calls - state.usage.calls;
  const reserve = reserveAfter(state, round, phase);
  const optional = phase === "ideate" || phase === "provoke" || phase === "guard" || phase === "review" || phase === "counter" || phase === "reader-ideas" || phase === "research";
  if (!optional) {
    // A mandatory step is begun only when the round can still be decided after it: never a version that nobody will judge.
    if (steps.length + reserve > left) return exhausted(`the calls left (${left}) do not pay for the ${phase} of round ${round} and what must follow it`);
    return { kind: "steps", steps, ...(skips.length ? { skips } : {}) };
  }
  const room = Math.max(0, left - reserve);
  if (room >= steps.length) return { kind: "steps", steps, ...(skips.length ? { skips } : {}) };
  const kept = steps.slice(0, room);
  const dropped = steps.slice(room).map((entry) => ({ step: entry, reason: `Skipped for the budget: the calls left (${left}) are kept for the Director's decision of round ${round}.` }));
  if (!kept.length) return { kind: "steps", steps: [], skips: [...skips, ...dropped] };
  return { kind: "steps", steps: kept, skips: [...skips, ...dropped] };
}
