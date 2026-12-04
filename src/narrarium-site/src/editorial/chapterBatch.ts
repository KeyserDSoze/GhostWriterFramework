import { editorialPreset, type EditorialPresetId, type EditorialRunRequest } from "narrarium-engine";
import {
  auditorChoices,
  chapterChoices,
  formMaterializer,
  presetDefaults,
  requestOf,
  rubricCriteriaOf,
  teamChoices,
  teamRef,
  type ChapterChoice,
  type EditorialFormContext,
  type EditorialRunForm,
  type ScopeLabeler,
} from "@/editorial/form";

/**
 * «One loop for each chapter»: a preset that works on one chapter can go over all the chapters of the book, or over some of them, with one run for each, started together and
 * carried out one after the other (as «Redo the loop» does for several drafts). Every run has the settings of the form and reads the book as it is when it starts: they are
 * independent attempts, none of them assumes what another makes. This module only decides which chapters a preset goes over and makes the requests; the engine checks every one.
 */

/** Whether the launcher works on one chapter, on some of them or on all of them. */
export type ChapterBatchMode = "one" | "some" | "all";

/** Why a chapter is not among those a preset goes over: the design of a chapter is kept in its entry of the Synopsis, and this chapter has none. */
export interface ChapterLeftOut {
  number: number;
  title: string;
  reason: "noEntry";
}

export interface ChapterBatchTargets {
  /** The chapters the preset goes over, by number: `entries`, those of the Synopsis (a design); `chapters`, every chapter of the book, planned or written (prose, Scripts). */
  kind: "entries" | "chapters";
  chapters: ChapterChoice[];
  leftOut: ChapterLeftOut[];
}

/** The presets that work on a chapter and on nothing else (the design, the scenes, the prose and the Scripts of a chapter): only those go over several chapters. */
export function isChapterBatchPreset(preset: EditorialPresetId): boolean {
  const scopes = editorialPreset(preset).scopes;
  return scopes.length === 1 && scopes[0] === "chapter";
}

/** The chapters a preset goes over: a design only the entries of the Synopsis (it is written in the entry: a written chapter without one has none, and is said), the rest every chapter. */
export function chapterBatchTargets(preset: EditorialPresetId, context: Pick<EditorialFormContext, "entries" | "chapters">): ChapterBatchTargets {
  const payload = editorialPreset(preset).payload;
  const choices = chapterChoices(context);
  if (payload === "chapter-design" || payload === "scene-plan") {
    return {
      kind: "entries",
      chapters: choices.filter((choice) => choice.planned),
      leftOut: choices.filter((choice) => !choice.planned).map((choice) => ({ number: choice.number, title: choice.title, reason: "noEntry" as const })),
    };
  }
  return { kind: "chapters", chapters: choices, leftOut: [] };
}

/** Whether the launcher offers «some» and «all the chapters» for the preset: it works on a chapter, and the book has at least two to go over. */
export function chapterBatchOffered(preset: EditorialPresetId, context: Pick<EditorialFormContext, "entries" | "chapters">): boolean {
  return isChapterBatchPreset(preset) && chapterBatchTargets(preset, context).chapters.length >= 2;
}

/** The numbers of the chapters the choice comes to, in order: all of them, those ticked that the preset goes over, or none (one chapter is the single start's own). */
export function chosenBatchNumbers(mode: ChapterBatchMode, picked: readonly number[], targets: Pick<ChapterBatchTargets, "chapters">): number[] {
  if (mode === "all") return targets.chapters.map((choice) => choice.number);
  if (mode === "some") return targets.chapters.map((choice) => choice.number).filter((number) => picked.includes(number));
  return [];
}

/** The chapters from one number to another (either order) that the preset goes over. */
export function chapterRange(from: number, to: number, targets: Pick<ChapterBatchTargets, "chapters">): number[] {
  if (!Number.isFinite(from) || !Number.isFinite(to)) return [];
  const low = Math.min(from, to);
  const high = Math.max(from, to);
  return targets.chapters.map((choice) => choice.number).filter((number) => number >= low && number <= high);
}

/** The numbers as ranges, for a person to read: `1–3, 7, 9–11`. */
export function compactRanges(numbers: readonly number[]): string {
  const sorted = [...new Set(numbers)].sort((left, right) => left - right);
  const parts: string[] = [];
  for (let index = 0; index < sorted.length;) {
    let end = index;
    while (end + 1 < sorted.length && sorted[end + 1] === sorted[end] + 1) end += 1;
    parts.push(end > index ? `${sorted[index]}–${sorted[end]}` : String(sorted[index]));
    index = end + 1;
  }
  return parts.join(", ");
}

/** The first of the chapters and how many, when they follow one another without a gap; `null` otherwise (or for none). */
export function consecutiveChapters(numbers: readonly number[]): { first: number; count: number } | null {
  if (!numbers.length) return null;
  const sorted = [...numbers].sort((left, right) => left - right);
  return sorted.every((number, index) => number === sorted[0] + index) ? { first: sorted[0], count: sorted.length } : null;
}

/** One request for each chapter, all with the settings of the form: the chapter is the only difference (the scene and the versions of the form belong to another part of the book). */
export function chapterBatchRequests(form: EditorialRunForm, numbers: readonly number[], context: EditorialFormContext, label: ScopeLabeler): EditorialRunRequest[] {
  return numbers.map((number) => requestOf({ ...form, scopeKind: "chapter", chapter: String(number), scene: "", versions: [] }, context, label));
}

/**
 * The form of the design of every chapter, from the form of the loop of the whole Synopsis: what the author already set stays when the design of a chapter has it (the rounds, the
 * readers, the objective, the limits, what happens to the result, the mode, the vote), and the voices and the auditors that do not apply to it are left out. The part of the book is
 * left for the launcher to say (all the chapters).
 */
export function withChapterDesignForAll(form: EditorialRunForm, context: EditorialFormContext): EditorialRunForm {
  const preset: EditorialPresetId = "chapter-design";
  const defaults = presetDefaults(preset);
  const modes = editorialPreset(preset).modes as readonly string[];
  const voices = (family: "provocateur" | "guardian", chosen: readonly string[]) => teamChoices(preset, context, family).offered.map(teamRef).filter((ref) => chosen.includes(ref));
  const guardians = voices("guardian", form.guardians);
  const rubric = rubricCriteriaOf(preset);
  const mode = modes.includes(form.mode) ? form.mode : defaults.mode;
  const next: EditorialRunForm = {
    ...form,
    preset,
    mode,
    scopeKind: "chapter",
    chapter: "",
    scene: "",
    versions: [],
    provocateurs: voices("provocateur", form.provocateurs),
    guardians,
    guardianDialogue: guardians.length > 0 && form.guardianDialogue,
    forceFinalDecision: formMaterializer({ preset, mode }) !== null && form.forceFinalDecision,
    criteriaTargets: Object.fromEntries(Object.entries(form.criteriaTargets).filter(([criterion]) => rubric.includes(criterion))),
  };
  const offered = new Set(auditorChoices(next, context).offered.map((choice) => choice.profile.id));
  return { ...next, auditors: form.auditors.filter((id) => offered.has(id)) };
}
