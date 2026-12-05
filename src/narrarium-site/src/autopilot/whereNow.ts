import type { AutopilotStateSummary } from "narrarium-engine";

/**
 * Where the autopilot is, in words, for the band, the mini-player, the hub and the page: the chapter (and the scene) it works on now with the phase of an editorial run or
 * the step of the classic loop, and, while an editorial queue runs, how many of its runs are over. Read from the summary only (type imports: the dock reads this module from the shell).
 */

type Translate = (key: string, options?: Record<string, unknown>) => string;

const PHASE_KEYS = ["ideate", "provoke", "guard", "materialize", "review", "counter", "reader-ideas", "decide", "research", "redecide", "final-materialize", "final-validate"];
const TASK_KEYS = ["scenes", "write", "reader", "wildcard-rating", "readers-summary", "specialists", "director-review", "repair", "consolidate", "revise", "impact"];

type Where = NonNullable<AutopilotStateSummary["current"]>;

/** The place of the unit: «chapter 27», «chapter 12, scene 3», or the whole book. */
export function placeText(t: Translate, where: Pick<Where, "kind" | "chapter" | "scene">): string {
  if (where.chapter === undefined) return t("autopilot.whereNow.book");
  return where.scene !== undefined && where.kind === "scene" ? t("autopilot.whereNow.chapterScene", { chapter: where.chapter, scene: where.scene }) : t("autopilot.whereNow.chapter", { chapter: where.chapter });
}

/** What is done there: the round and the phase of an editorial run («round 3 of 3 · the Director decides»), or the step of the classic loop («writing»). */
export function stepParts(t: Translate, where: Where): string[] {
  const run = where.editorial;
  if (run) {
    const round = run.round ? (run.rounds && run.rounds >= run.round ? t("autopilot.whereNow.round", { round: run.round, rounds: run.rounds }) : t("autopilot.whereNow.roundOnly", { round: run.round })) : "";
    const phase = run.phase && PHASE_KEYS.includes(run.phase) ? t(`autopilot.whereNow.phases.${run.phase}`) : "";
    return [round, phase].filter(Boolean);
  }
  return where.task && TASK_KEYS.includes(where.task) ? [t(`autopilot.whereNow.tasks.${where.task}`)] : [];
}

/** The parts of the line «Now: …», in order; null when the summary does not say where the run is. */
export function whereParts(t: Translate, summary: Pick<AutopilotStateSummary, "current"> | null | undefined): string[] | null {
  const where = summary?.current;
  if (!where) return null;
  return [placeText(t, where), ...stepParts(t, where)];
}

/** «Now: chapter 27 · round 3 of 3 · the Director decides». */
export function whereNowText(t: Translate, summary: Pick<AutopilotStateSummary, "current"> | null | undefined): string | null {
  const parts = whereParts(t, summary);
  return parts ? t("autopilot.whereNow.line", { parts: parts.join(" · ") }) : null;
}

/** The runs of an editorial queue that are over, out of all of them (the ended ones, the one in progress and the ones queued): null when no editorial queue runs. */
export interface RunsProgress {
  done: number;
  total: number;
  approved: number;
  ratio: number;
  /** What the runs are about, for the words that say what is counted. */
  about: "chapter" | "scene" | "book";
}

export function runsProgress(summary: Pick<AutopilotStateSummary, "progress" | "current"> | null | undefined): RunsProgress | null {
  const unit = summary?.progress.unit;
  if (!summary || unit?.kind !== "editorial" || unit.total <= 0) return null;
  const done = Math.min(unit.total, Math.max(0, unit.done));
  return { done, total: unit.total, approved: unit.approved ?? 0, ratio: done / unit.total, about: summary.current?.kind ?? "chapter" };
}

/** What the figure counts, in words for a screen reader: «Runs on chapters: 26 of 37». */
export function runsValueText(t: Translate, runs: RunsProgress): string {
  const key = runs.about === "scene" ? "valueScene" : runs.about === "book" ? "valueBook" : "valueChapter";
  return t(`autopilot.whereNow.runs.${key}`, { done: runs.done, total: runs.total });
}
