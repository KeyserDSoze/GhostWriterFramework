/**
 * The six stages of the pilot: three families of work (the environments of the autopilot: `ENVIRONMENT_PHASES`, a test holds they are the same) each created and then validated (docs-internal/autopilot-squads-spec.md §2). A squad is
 * made per family; its two lineups (`create`, `validate`) are the two kinds of stage.
 */

/** The families of work a squad is made for: the three environments, in the order of the pipeline. */
export const SQUAD_FAMILIES = ["design", "scripting", "writing"] as const;
export type SquadFamily = (typeof SQUAD_FAMILIES)[number];

/** `create` makes the unit (already reviewed inside its own run); `validate` is the acceptance and approval. */
export const STAGE_KINDS = ["create", "validate"] as const;
export type StageKind = (typeof STAGE_KINDS)[number];

export const PILOT_STAGES = ["design-create", "design-validate", "scripting-create", "scripting-validate", "writing-create", "writing-validate"] as const;
export type PilotStageId = (typeof PILOT_STAGES)[number];

export function stageOf(family: SquadFamily, kind: StageKind): PilotStageId {
  return `${family}-${kind}` as PilotStageId;
}

export function splitStage(stage: PilotStageId): { family: SquadFamily; kind: StageKind } {
  const index = stage.lastIndexOf("-");
  const family = stage.slice(0, index) as SquadFamily;
  const kind = stage.slice(index + 1) as StageKind;
  if (!(SQUAD_FAMILIES as readonly string[]).includes(family) || !(STAGE_KINDS as readonly string[]).includes(kind)) throw new Error(`«${String(stage)}» is not a pilot stage`);
  return { family, kind };
}

export function isPilotStage(value: unknown): value is PilotStageId {
  return typeof value === "string" && (PILOT_STAGES as readonly string[]).includes(value);
}

export function isSquadFamily(value: unknown): value is SquadFamily {
  return typeof value === "string" && (SQUAD_FAMILIES as readonly string[]).includes(value);
}
