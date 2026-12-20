import type { BookFileChange } from "../book/store.js";
import type { EditorialMaterial } from "../editorial/material.js";
import { renderPayload, type EditorialPayload } from "../editorial/payloads.js";
import type { EditorialPlan } from "../editorial/planner.js";
import { editorialPreset, runMaterializer } from "../editorial/presets.js";
import { roundOf } from "../editorial/state.js";
import type { EditorialDirectorDecision, EditorialRunState } from "../editorial/types.js";
import { splitStage } from "../squads/stages.js";
import { isItalian, truncate } from "../util/text.js";
import { CHOICE_END_CODES, choiceStageOfFamily, pilotCheckpoint, type ChoiceMoment } from "./author-choices.js";
import type { AutopilotEditorial } from "./editorial-runs.js";
import { askEditorialChoices, type TaskContext, type TaskResult } from "./tasks.js";
import type { AuthorChoiceEffect, AuthorChoiceStage } from "./types.js";

/**
 * The author's choices over the editorial runs of the pilot (docs-internal/autopilot-author-choices-spec.md). A run is a loop of rounds (make a version, review it, the Director decides); the
 * author can be brought the plot choices of the Director after each round's verdict (`loop`), or once when the loops of the unit are over and before its result is applied (`chapter`).
 * Everything here reads the run and the plan the editorial step has just made: the step that finds the run at a checkpoint asks, and the answer travels back as `authorChoiceEffect`.
 */

/** What the run is for the pilot: the stage of the options, and the unit it works on. `null` for a run that is not part of a stage (it is never asked). */
export function choiceUnitOf(editorial: AutopilotEditorial, runId: string): { stage: AuthorChoiceStage; label: string; chapter?: number } | null {
  const unit = editorial.selection?.units.find((entry) => entry.runIds?.includes(runId));
  if (unit) return { stage: choiceStageOfFamily(splitStage(unit.stage).family), label: unit.label, ...(unit.chapter !== undefined ? { chapter: unit.chapter } : {}) };
  if (editorial.purpose === "overview") {
    const queued = editorial.queue?.find((entry) => entry.runId === runId);
    return { stage: "planning", label: queued?.label ?? "overview", ...(queued?.chapter !== undefined ? { chapter: queued.chapter } : {}) };
  }
  return null;
}

/** The last verdict of the Director in a run: the round it belongs to (the highest round with a decision). */
function lastDecided(run: EditorialRunState): number {
  return run.rounds.filter((entry) => entry.decision || entry.final).reduce((top, entry) => Math.max(top, entry.round), 0);
}

/** Where a run is at, for the checkpoints: the Director's verdict of a round is known and the run is about to start the next round or to end its loops. `null` anywhere else. */
export function choiceMoment(run: EditorialRunState, plan: EditorialPlan): ChoiceMoment | null {
  const round = lastDecided(run);
  if (round < 1) return null;
  const makes = runMaterializer(editorialPreset(run.config.preset), run.config.mode) !== null;
  const rounds = run.config.rounds.count;
  if (plan.kind === "stop") return CHOICE_END_CODES.has(plan.code) ? { round, at: "end", rounds, makes } : null;
  const first = plan.steps[0];
  if (first && first.round > round && first.phase !== "final-materialize" && first.phase !== "final-validate") return { round, at: "next-round", rounds, makes };
  return null;
}

/**
 * Hands the author's answer to the run: its instructions join the Director's decision of the round the checkpoint follows (what the next version must do: the materializer integrates exactly
 * that), and a verdict that would have ended the loops becomes `revise`, so the run makes another round. At the last round that round is one more than the run was set to make, once per run
 * (`spent` says it was already given): the rounds of the run are the limit, and a run that has spent its extra round ends as it would have.
 */
export function applyChoiceEffect(run: EditorialRunState, effect: AuthorChoiceEffect, at: string, spent: boolean): { run: EditorialRunState; extended: boolean } {
  const record = roundOf(run, effect.round);
  if (!record || (!record.decision && !record.final)) return { run, extended: false };
  const next = structuredClone(run);
  const target = roundOf(next, effect.round)!;
  const lines = effect.instructions.map((line) => line.slice(0, 600));
  for (const decision of [target.decision, target.final] as Array<EditorialDirectorDecision | undefined>) {
    if (!decision) continue;
    decision.instructions = [...decision.instructions, ...lines];
    if (decision.verdict === "approve") decision.verdict = "revise";
  }
  let extended = false;
  if (effect.round >= next.config.rounds.count && !spent) {
    next.config.rounds.count = effect.round + 1;
    extended = true;
  }
  next.updatedAt = at;
  next.version += 1;
  return { run: next, extended };
}

/** The Director's verdict of a round, as a block the questions are judged on. */
function verdictBlock(run: EditorialRunState, round: number): string {
  const record = roundOf(run, round);
  const decision = record?.final ?? record?.decision;
  if (!decision) return "";
  const list = (title: string, items: readonly string[]) => (items.length ? `${title}:\n${items.map((line) => `- ${line}`).join("\n")}` : "");
  return [
    `THE DIRECTOR'S VERDICT OF ROUND ${round}: ${decision.verdict}${decision.score !== null ? `, ${decision.score}/10` : ""} — ${decision.summary}`,
    list("What the next version must do", decision.instructions),
    list("What must be preserved", decision.preserve),
    list("Problems that remain", decision.blocking),
    list("Questions the Director has", decision.questions),
  ].filter(Boolean).join("\n");
}

/** The version of the unit the round judged: the round's candidate, else the version the run began from. */
function reviewedText(run: EditorialRunState, round: number, material: EditorialMaterial, payloads: ReadonlyMap<string, EditorialPayload>): string {
  const candidate = roundOf(run, round)?.candidate;
  const payload = (candidate ? payloads.get(candidate) : undefined) ?? material.base;
  return payload ? renderPayload(payload, { maxChars: 16_000 }) : "";
}

export interface ChoicesStepInput {
  editorial: AutopilotEditorial;
  run: EditorialRunState;
  plan: EditorialPlan;
  material: EditorialMaterial;
  payloads: ReadonlyMap<string, EditorialPayload>;
  /** The write of the run's file the step must make when it returns (the author's answer was just put in it). */
  write?: BookFileChange;
}

/**
 * The editorial step at a checkpoint: when the run is at one that is on and not handled, the Director is asked (one call) for the author's choices, in the place of the phase the run would
 * have made. Answers a result when it did (the run waits for the answer, or goes on with nothing asked), `null` when the run is not at a checkpoint.
 */
export async function editorialChoicesStep(ctx: TaskContext, input: ChoicesStepInput): Promise<TaskResult | null> {
  const unit = choiceUnitOf(input.editorial, input.run.config.runId);
  if (!unit) return null;
  const moment = choiceMoment(input.run, input.plan);
  if (!moment) return null;
  const checkpoint = pilotCheckpoint(ctx.state, unit.stage, input.run.config.runId, moment);
  if (!checkpoint) return null;
  const italian = isItalian(ctx.language);
  const { material, run } = input;
  const where = moment.at === "end"
    ? `the loops of ${unit.label} are over after round ${moment.round}: its result is about to be applied`
    : `after your verdict of round ${moment.round} on ${unit.label}, before round ${moment.round + 1} begins`;
  const scope = truncate(material.tiers.scope.compact, 8_000);
  const canon = truncate(material.tiers.canonAuthor.compact, 6_000);
  const outcome = await askEditorialChoices(ctx, {
    checkpoint,
    unit: unit.label,
    ...(unit.chapter !== undefined ? { chapterNumber: unit.chapter } : {}),
    where,
    stable: [
      material.visionText,
      material.freedom,
      truncate(material.decisionsText, 4_000),
      material.instructionsText,
      scope && `THE CONTEXT OF THE UNIT (the Synopsis around it, and what came before):\n${scope}`,
      canon && `THE CANON:\n${canon}`,
      truncate(material.tiers.secrets.compact, 4_000),
      truncate(material.tiers.memory.author.compact, 4_000),
    ],
    changing: [
      `THE UNIT: ${run.config.scope.label} (${run.config.preset}, round ${moment.round} of at most ${moment.rounds}).${run.config.objective ? ` The author's objective: ${run.config.objective}` : ""}`,
      `THE CURRENT VERSION (the one the round judged):\n${reviewedText(run, moment.round, material, input.payloads) || "(none yet)"}`,
      verdictBlock(run, moment.round),
    ],
  });
  const summary = outcome === "asked" ? (italian ? "Scelte per l'autore." : "Choices for the author.") : outcome === "none" ? (italian ? "Nessuna scelta da chiedere." : "No choice to ask.") : (italian ? "Scelte saltate (risposta incompleta)." : "Choices skipped (malformed reply).");
  return { changes: input.write ? [input.write] : [], summary, title: italian ? "Il direttore prepara le sue scelte per te" : "The director prepares its choices for you" };
}
