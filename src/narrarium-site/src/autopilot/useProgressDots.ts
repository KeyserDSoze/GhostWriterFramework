import { useMemo } from "react";
import type { AutopilotStatus } from "narrarium-engine";
import { useBookAutopilotView } from "@/autopilot/hooks";
import { progressDots, type DotsInput, type ProgressDots } from "@/autopilot/progressDots";
import { useAutopilotStore } from "@/autopilot/store";

/**
 * The progress dots of a book: its saved state, the step that runs (read one field at a time, so that the text a run streams draws nothing again) and, where the page has them, the
 * ledgers and the chapters of the Synopsis. `null` before the state is read, and for a book whose autopilot never started and that has nothing else to show.
 */
export function useProgressDots(bookId: string, options: { status?: AutopilotStatus; units?: DotsInput["units"]; chapters?: DotsInput["chapters"] } = {}): ProgressDots | null {
  const state = useBookAutopilotView(bookId).snapshot?.state ?? null;
  const task = useAutopilotStore((store) => store.live[bookId]?.activity.task);
  const chapterNumber = useAutopilotStore((store) => store.live[bookId]?.activity.chapterNumber);
  const sceneNumber = useAutopilotStore((store) => store.live[bookId]?.activity.sceneNumber);
  const { status, units, chapters } = options;
  return useMemo(() => {
    if (!state && !units && !chapters?.length) return null;
    return progressDots({ state, ...(status ? { status } : {}), live: task ? { task, ...(chapterNumber !== undefined ? { chapterNumber } : {}), ...(sceneNumber !== undefined ? { sceneNumber } : {}) } : null, units: units ?? null, chapters: chapters ?? [] });
  }, [state, status, task, chapterNumber, sceneNumber, units, chapters]);
}
