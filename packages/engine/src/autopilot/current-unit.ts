import type { EditorialPhase } from "../editorial/types.js";
import { editorialUnitOf } from "./editorial-runs.js";
import type { AutopilotActivity, AutopilotState, AutopilotTaskKind } from "./types.js";

/**
 * Where the autopilot is, structured: the unit it works on now (the chapter, the scene or the book), whatever the label of the step says. For an editorial queue it is the
 * unit of the run in progress with its phase and round; for the classic loop it is the chapter and the scene of the step that runs (or, with none, the chapter the plan is at).
 */
export interface AutopilotCurrentUnit {
  kind: "chapter" | "scene" | "book";
  chapter?: number;
  /** A scene of an editorial run is named by the slot it has in its chapter (a number as text); the classic loop says its number. */
  scene?: string;
  /** How the run named it («Chapter 27: The harbour»), for an editorial run. */
  label?: string;
  /** The step the classic loop carries out on it. */
  task?: AutopilotTaskKind;
  /** The editorial run in progress, when the unit is one. */
  editorial?: { runId: string; preset?: string; phase?: EditorialPhase; round?: number; rounds?: number };
}

/** How far the work is counted: the runs of an editorial queue that ended, or the chapters of the plan that are approved. */
export interface AutopilotUnitProgress {
  kind: "editorial" | "chapters";
  done: number;
  total: number;
  /** An editorial queue: how many of the ended runs the Director approved (or applied). */
  approved?: number;
  /** The classic loop: the scenes of the plan that have a text. */
  scenes?: number;
  scenesWritten?: number;
}

const APPROVED = new Set(["approved", "applied", "verified"]);

/** The unit of the run in progress of an editorial queue, or null when the autopilot has no run to drive. */
function editorialCurrent(state: AutopilotState): AutopilotCurrentUnit | null {
  const editorial = state.editorial;
  const runId = editorial?.runs[0];
  if (!editorial || !runId) return null;
  const unit = editorialUnitOf(editorial, runId);
  const phase = editorial.current?.runId === runId ? editorial.current : undefined;
  const info = { runId, ...(unit?.preset ? { preset: unit.preset } : {}), ...(phase?.phase ? { phase: phase.phase } : {}), ...(phase?.round ? { round: phase.round } : {}), ...(phase?.rounds ? { rounds: phase.rounds } : {}) };
  return { kind: unit?.kind ?? "book", ...(unit?.chapter !== undefined ? { chapter: unit.chapter } : {}), ...(unit?.scene ? { scene: unit.scene } : {}), ...(unit?.label ? { label: unit.label } : {}), editorial: info };
}

/** The unit being worked now, or null when there is none (nothing runs and the plan has nothing left, or the book is complete). */
export function currentUnitOf(state: AutopilotState | null, activity?: Pick<AutopilotActivity, "task" | "chapterNumber" | "sceneNumber" | "status"> | null): AutopilotCurrentUnit | null {
  if (!state) return null;
  const editorial = editorialCurrent(state);
  if (editorial) return editorial;
  if (activity && activity.status === "running" && activity.task !== "editorial" && activity.chapterNumber !== undefined) {
    return { kind: activity.sceneNumber !== undefined ? "scene" : "chapter", chapter: activity.chapterNumber, ...(activity.sceneNumber !== undefined ? { scene: String(activity.sceneNumber) } : {}), task: activity.task };
  }
  if (state.phase === "completed" || state.status === "completed") return null;
  if (state.review) return { kind: "chapter", chapter: state.review.chapterNumber };
  if ((state.phase === "write" || state.phase === "review") && state.plan?.approved) {
    const chapter = state.plan.chapters.find((entry) => entry.status !== "done");
    if (chapter) return { kind: "chapter", chapter: chapter.number };
  }
  return null;
}

/** The unified counter: the runs ended of M (ended + queued, the one in progress included) for an editorial queue, else the chapters approved of the plan. */
export function unitProgressOf(state: AutopilotState | null): AutopilotUnitProgress | undefined {
  if (!state) return undefined;
  const editorial = state.editorial;
  if (editorial && (editorial.done.length || editorial.runs.length)) {
    return { kind: "editorial", done: editorial.done.length, total: editorial.done.length + editorial.runs.length, approved: editorial.done.filter((entry) => APPROVED.has(entry.status)).length };
  }
  const chapters = state.plan?.chapters ?? [];
  if (!chapters.length) return undefined;
  const scenes = chapters.flatMap((chapter) => chapter.scenes);
  return { kind: "chapters", done: chapters.filter((chapter) => chapter.status === "done").length, total: chapters.length, scenes: scenes.length, scenesWritten: scenes.filter((scene) => scene.status !== "planned").length };
}
