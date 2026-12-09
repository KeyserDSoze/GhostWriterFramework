import { lineupToEditorialRequest, placeholderEditorialScope, resolveEditorialConfig, resolveSquadLineup, stageOf, type EditorialPresetId, type Squad, type SquadFamily, type SquadRoster } from "narrarium-engine";
import { PREVIEW_RUN_ID, formOfConfig, type EditorialFormContext, type EditorialRunForm } from "@/editorial/form";

/** The squad family of a kind of work (docs-internal/autopilot-squads-spec.md §7.2): the squads a launcher offers for it; none for the kinds of work that have no squad of their own. */
export function squadFamilyOfPreset(preset: EditorialPresetId): SquadFamily | null {
  switch (preset) {
    case "chapter-design":
    case "book-overview":
    case "synopsis":
      return "design";
    case "chapter-scripting":
    case "scene-scripting":
      return "scripting";
    case "chapter-writing":
      return "writing";
    default:
      return null;
  }
}

/** The fields a squad fills; the kind of work, the mode, the part of the book, the objective, the versions, the inputs and where the result goes stay as the author set them. */
const FILLED = ["rounds", "roundMode", "forceFinalDecision", "readerRounds", "provocateurs", "guardians", "guardianDialogue", "readers", "researcher", "targetScore", "criteriaTargets", "auditors", "maxCalls", "maxCost"] as const satisfies ReadonlyArray<keyof EditorialRunForm>;

/**
 * The form with a squad's create lineup in it: rounds, who takes part (a profile the book no longer offers is left out, as when a run is redone), the Director's target and the limits — what the *Preset*
 * radio group of kinds of work fills today, from the squad. `null` when the lineup does not make a configuration the engine accepts for this kind of work.
 */
export function applySquadToForm(form: EditorialRunForm, squad: Squad, roster: SquadRoster, context: EditorialFormContext, language: string): EditorialRunForm | null {
  const family = squadFamilyOfPreset(form.preset);
  if (!family || squad.family !== family) return null;
  const resolved = resolveSquadLineup(squad, stageOf(family, "create"), roster);
  const request = lineupToEditorialRequest(resolved, { preset: form.preset, scope: placeholderEditorialScope(form.preset), language });
  const { config } = resolveEditorialConfig({ request, runId: PREVIEW_RUN_ID, now: new Date().toISOString(), createdBy: "author" });
  if (!config) return null;
  const filled = formOfConfig(config, context);
  const next = { ...form } as Record<string, unknown>;
  for (const key of FILLED) next[key] = filled[key];
  return next as unknown as EditorialRunForm;
}
