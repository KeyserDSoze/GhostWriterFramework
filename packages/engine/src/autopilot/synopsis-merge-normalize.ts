import { asRecord } from "../util/json.js";
import type { SynopsisMerge } from "./types.js";

/**
 * The run of the prompts of «Before and after» (#131) as the state file says it (`AutopilotState.merge`). Apart from the rest of its rules (`synopsis-merge-state.ts`):
 * every reader of the state needs this, and nothing more of them.
 */

/** Chapters one run of the prompts takes at most. */
export const MERGE_MAX_CHAPTERS = 200;

/** Whether a value is the path of a version of the Synopsis (`history/design/<name>.json`). */
export const isMergeVersion = (value: unknown): value is string => typeof value === "string" && /^history\/design\/[^/]+\.json$/.test(value);
export const isMergeChapter = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 1;

/** The run of the prompts as the state file says it; `undefined` for anything that is not one. */
export function normalizeMerge(value: unknown): SynopsisMerge | undefined {
  const record = asRecord(value);
  const startedAt = typeof record.startedAt === "string" && Number.isFinite(Date.parse(record.startedAt)) ? record.startedAt : undefined;
  if (!startedAt || !isMergeVersion(record.version)) return undefined;
  const numbers = (list: unknown) => (Array.isArray(list) ? [...new Set(list.filter(isMergeChapter))].sort((left, right) => left - right) : []);
  const chapters = numbers(record.chapters).slice(0, MERGE_MAX_CHAPTERS);
  if (!chapters.length) return undefined;
  return { version: record.version, chapters, done: numbers(record.done).filter((chapter) => chapters.includes(chapter)), startedAt };
}
