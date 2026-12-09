import { DESIGN_READING_CRITERIA, PROSE_READING_CRITERIA, type Squad, type SquadFamily, type SquadLineup, type SquadProblem, type StageKind } from "narrarium-engine";

/** The criteria of the readers' rubric of each family (what `targets.criteria` can name). The Scripts' own are `SCRIPT_READING_CRITERIA` of the engine's script module. */
export const SCRIPT_CRITERIA = ["events", "staging", "coherence", "rhythm", "clarity", "tension", "dialogue_intent", "credibility", "emotional_progression"] as const;
export const CRITERIA_OF: Record<SquadFamily, readonly string[]> = { design: DESIGN_READING_CRITERIA, scripting: SCRIPT_CRITERIA, writing: PROSE_READING_CRITERIA };

/** The squad as it would be saved, to tell whether it changed. */
export const squadFingerprint = (squad: Squad): string => JSON.stringify({ ...squad, updated: undefined });

/** A lineup changed in some of its fields (the nested `round` and its `target` are merged, not replaced). */
export function withLineup(squad: Squad, kind: StageKind, patch: Partial<Omit<SquadLineup, "round">> & { round?: Partial<Omit<SquadLineup["round"], "target">> & { target?: Partial<SquadLineup["round"]["target"]> } }): Squad {
  const lineup = squad[kind];
  const { round, ...rest } = patch;
  const next: SquadLineup = {
    ...lineup,
    ...rest,
    round: { ...lineup.round, ...(round ?? {}), target: { ...lineup.round.target, ...(round?.target ?? {}) } },
  };
  if (round?.target && "readers" in round.target && round.target.readers === undefined) delete next.round.target.readers;
  if (round?.target && "criteria" in round.target && round.target.criteria === undefined) delete next.round.target.criteria;
  return { ...squad, [kind]: next };
}

export const readerCountOf = (lineup: SquadLineup): number => (lineup.readers.mode === "auto" ? lineup.readers.count : lineup.readers.personas.length);

/** The problems that sit at `path` (a field or anything under it) of a lineup. */
export function problemsAt(problems: readonly SquadProblem[], kind: StageKind | "", path: string): SquadProblem[] {
  const wanted = kind ? `${kind}.${path}` : path;
  return problems.filter((problem) => problem.path === wanted || problem.path.startsWith(`${wanted}.`));
}
