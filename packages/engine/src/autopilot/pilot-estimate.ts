import { describeRound, type RoundDescription, type RoundEstimateInput } from "../squads/describe.js";
import { PILOT_STAGES, splitStage, type PilotStageId } from "../squads/stages.js";
import type { PilotPlan, StageProgress } from "./pilot-types.js";

/**
 * The estimate of a whole pilot (§4.4: `estimatePilot(plan, view)` per stage and in total, against `budgetOutlook`): the calls, the money and the minutes of each stage that is
 * on, over the units it still has to do (a create stage: the chapters without a version; a validate stage: the units not yet approved; the validation of a design is one
 * book-wide run). The sums are `describeRound`'s own estimate of the stage's resolved lineup, so a price that is not known stays unknown.
 */

export interface PilotStageEstimate {
  stage: PilotStageId;
  units: number;
  calls: { min: number; max: number };
  cost: { min: number; max: number; currency: string } | null;
  minutes: { min: number; max: number } | null;
}

export interface PilotEstimate {
  stages: Partial<Record<PilotStageId, PilotStageEstimate>>;
  total: { calls: { min: number; max: number }; cost: { min: number; max: number; currency: string } | null; minutes: { min: number; max: number } | null };
}

function unitsOf(stage: PilotStageId, progress: StageProgress | undefined): number {
  if (!progress) return 0;
  const { kind } = splitStage(stage);
  const left = Math.max(0, progress.total - progress.done);
  if (kind === "create") return left;
  // Validate: what is not approved yet (with `each` the units are validated as they are made, so the same units).
  return left;
}

export function estimatePilot(plan: PilotPlan, progress: Record<PilotStageId, StageProgress>, options: { estimate?: RoundEstimateInput; language?: string } = {}): PilotEstimate {
  const stages: PilotEstimate["stages"] = {};
  const total: PilotEstimate["total"] = { calls: { min: 0, max: 0 }, cost: null, minutes: null };
  let priced = true;
  let timed = true;
  let any = false;
  for (const stage of PILOT_STAGES) {
    if (!plan.stages[stage].on || progress[stage]?.state === "done") continue;
    const resolved = plan.resolved[stage];
    if (!resolved) continue;
    const units = unitsOf(stage, progress[stage]);
    const description: RoundDescription = describeRound(resolved, plan.roster, { family: splitStage(stage).family, units, language: options.language ?? plan.roster.language, ...(options.estimate ? { estimate: options.estimate } : {}) });
    const { estimate } = description;
    stages[stage] = { stage, units, calls: estimate.calls, cost: estimate.cost, minutes: estimate.minutes };
    any = true;
    total.calls = { min: total.calls.min + estimate.calls.min, max: total.calls.max + estimate.calls.max };
    if (estimate.cost && units > 0) total.cost = { min: (total.cost?.min ?? 0) + estimate.cost.min, max: (total.cost?.max ?? 0) + estimate.cost.max, currency: estimate.cost.currency };
    else if (units > 0) priced = false;
    if (estimate.minutes && units > 0) total.minutes = { min: (total.minutes?.min ?? 0) + estimate.minutes.min, max: (total.minutes?.max ?? 0) + estimate.minutes.max };
    else if (units > 0) timed = false;
  }
  if (!any || !priced) total.cost = null;
  if (!any || !timed) total.minutes = null;
  return { stages, total };
}
