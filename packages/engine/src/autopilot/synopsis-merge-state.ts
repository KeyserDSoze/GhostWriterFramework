import { isItalian } from "../util/text.js";
import { MERGE_MAX_CHAPTERS, isMergeChapter, isMergeVersion } from "./synopsis-merge-normalize.js";
import type { AutopilotState, SynopsisMerge } from "./types.js";

export { MERGE_MAX_CHAPTERS, normalizeMerge } from "./synopsis-merge-normalize.js";

/**
 * The run of the prompts of «Before and after» (#131, `AutopilotState.merge`): what a start asks, the next chapter, the words of its stop (what the state file says is
 * `synopsis-merge-normalize.ts`). Pure: the runner and the planner read it, and the steps (`synopsis-merge.ts`) carry it out.
 */

/** What a start asks of the prompts (`StartOptions.merge`), checked. Throws with what is wrong. */
export function readMergeStart(value: unknown): { version: string; chapters: number[] } {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("merge must be { version, chapters }.");
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some((key) => key !== "version" && key !== "chapters")) throw new Error("merge must be { version, chapters }.");
  if (!isMergeVersion(record.version)) throw new Error("merge.version must be the path of a version of the Synopsis (history/design/<name>.json).");
  const chapters = record.chapters;
  if (!Array.isArray(chapters) || !chapters.length || chapters.length > MERGE_MAX_CHAPTERS || !chapters.every(isMergeChapter)) {
    throw new Error(`merge.chapters must be a list of 1 to ${MERGE_MAX_CHAPTERS} chapter numbers.`);
  }
  return { version: record.version as string, chapters: [...new Set(chapters as number[])].sort((left, right) => left - right) };
}

/** The next chapter whose prompt the run carries out; `undefined` when they are all done. */
export function nextMergeChapter(state: Pick<AutopilotState, "merge">): number | undefined {
  const merge = state.merge;
  return merge?.chapters.find((chapter) => !merge.done.includes(chapter));
}

/** What the stop of a run of the prompts says. */
export function mergeReadyMessage(merge: SynopsisMerge, language: string): string {
  const count = merge.done.length;
  return isItalian(language)
    ? `${count === 1 ? "Il prompt è stato eseguito" : `I ${count} prompt sono stati eseguiti`}: le versioni dell'AI ti aspettano in Prima e dopo, nello Studio della Sinossi.`
    : `${count === 1 ? "The prompt is done" : `The ${count} prompts are done`}: the AI's versions wait for you in Before and after, in the Studio of the Synopsis.`;
}
