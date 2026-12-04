import { editorialCallsLimit, editorialPreset, readEditorialRunFromStore, type BookStore, type EditorialApplyPolicy, type EditorialPresetId, type EditorialRoundMode, type EditorialRunConfig, type EditorialRunRequest, type SynopsisCandidate } from "narrarium-engine";
import { formMaterializer, formOfConfig, initialRunForm, presetDefaults, requestOf, type EditorialFormContext, type EditorialRunForm, type ScopeLabeler } from "@/editorial/form";

/**
 * «Redo the loop» of a draft of the Synopsis (Studio): one more round of the editorial loop that made the draft, quickly, to get another draft to choose from. The loop that made a
 * draft is the run the draft names (`run`), which keeps its whole configuration in the book; the quick loop asks what that loop asked, with one round, and the author may change
 * any of it first. The run reads the book as it is when it starts (the Synopsis, the canon, the decisions, the memory); its result is a new draft beside the others, never an
 * application: the author chooses which to keep.
 */

/** The loop that made a draft: its run, with the configuration it was asked. */
export interface LastLoop {
  runId: string;
  config: EditorialRunConfig;
  createdAt: string;
}

/** What a draft can be redone as: an entry of the Synopsis (the design of its chapter), or the description of the book. */
export type RedoTarget = { kind: "entry"; number: number } | { kind: "book" };

/** The loop that made the draft, or `null` when none did (the author, Brainstorming, the autopilot's overview) or its run is not in the book any more. */
export async function lastLoopOf(store: BookStore, candidate: { run?: string | null }): Promise<LastLoop | null> {
  if (!candidate.run) return null;
  try {
    const read = await readEditorialRunFromStore(store, candidate.run);
    return read ? { runId: candidate.run, config: read.state.config, createdAt: read.state.config.createdAt } : null;
  } catch {
    return null;
  }
}

/** The facts of the last loop the dialog says at its top (the numbers, not the profiles). */
export interface LastLoopSummary {
  preset: EditorialPresetId;
  mode: string;
  rounds: number;
  roundMode: EditorialRoundMode;
  readerRounds?: number;
  provocateurs: number;
  guardians: number;
  readers: number;
  auditors: number;
  researcher: boolean;
  score: number;
  apply: EditorialApplyPolicy;
  /** The calls limit of the loop; absent when it had none. */
  maxCalls?: number;
  objective: string;
}

export function summarizeLastLoop(config: EditorialRunConfig): LastLoopSummary {
  const calls = editorialCallsLimit(config.limits);
  return {
    preset: config.preset,
    mode: config.mode,
    rounds: config.rounds.count,
    roundMode: config.rounds.mode,
    ...(config.rounds.readerRounds !== undefined ? { readerRounds: config.rounds.readerRounds } : {}),
    provocateurs: config.participants.provocateurs.length,
    guardians: config.participants.guardians.length,
    readers: config.participants.readers.length,
    auditors: config.participants.auditors?.length ?? 0,
    researcher: config.participants.researcher === true,
    score: config.targets.score,
    apply: config.apply,
    ...(calls !== undefined ? { maxCalls: calls } : {}),
    objective: config.objective,
  };
}

/** What a draft is redone as; `null` for a draft that has no entry of the Synopsis to be redone on (a new entry, a deletion that has no chapter). */
export function redoTargetOf(candidate: Pick<SynopsisCandidate, "target">): RedoTarget | null {
  if (candidate.target.kind === "book") return { kind: "book" };
  if (candidate.target.kind === "entry" && typeof candidate.target.number === "number") return { kind: "entry", number: candidate.target.number };
  return null;
}

export function redoPresetOf(target: RedoTarget): EditorialPresetId {
  return target.kind === "book" ? "book-overview" : "chapter-design";
}

/**
 * The form the quick loop opens with: the last loop's settings (the standard ones when none made the draft) for the preset of the target, with one round, the final decision taken in
 * it, the readers reading it, and the result left as a draft (`never`): the loop is there to give another version to choose from.
 */
export function redoForm(last: LastLoop | null, context: EditorialFormContext, target: RedoTarget): EditorialRunForm {
  const preset = redoPresetOf(target);
  const base = last ? formOfConfig({ ...last.config, preset }, context) : initialRunForm(context, preset);
  const defaults = presetDefaults(preset);
  const modes = editorialPreset(preset).modes as readonly string[];
  return {
    ...base,
    preset,
    mode: modes.includes(base.mode) ? base.mode : defaults.mode,
    scopeKind: target.kind === "book" ? "book" : "chapter",
    chapter: target.kind === "entry" ? String(target.number) : "",
    scene: "",
    versions: [],
    rounds: "1",
    roundMode: "exact",
    readerRounds: "",
    apply: "never",
    forceFinalDecision: formMaterializer({ preset, mode: modes.includes(base.mode) ? base.mode : defaults.mode }) !== null,
  };
}

/** One request for each target, all with the settings of the form (the part of the book and its preset are each target's own). */
export function redoRequests(form: EditorialRunForm, targets: readonly RedoTarget[], context: EditorialFormContext, label: ScopeLabeler): EditorialRunRequest[] {
  return targets.map((target) => requestOf({
    ...form,
    preset: redoPresetOf(target),
    scopeKind: target.kind === "book" ? "book" : "chapter",
    chapter: target.kind === "entry" ? String(target.number) : "",
    scene: "",
    versions: [],
  }, context, label));
}
