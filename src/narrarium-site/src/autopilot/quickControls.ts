import type { AutopilotPauseMode, AutopilotPublishMode, AutopilotRunLimits } from "narrarium-engine";

/** How a client asks a run to pause (`AutopilotPauseMode`), or takes back a pause that waits (`cancel`). */
export type PauseCommand = AutopilotPauseMode | "cancel";

/** What the author can ask for the autopilot of one run: one step, or one chapter, and then a pause. */
export type RunOneKind = "step" | "chapter";

/** Where the book is published, in the order the menu lists them. */
export const PUBLISH_CHOICES: readonly AutopilotPublishMode[] = ["off", "chapter", "step"];

/** Whether a start asks for a real limit: the engine takes only a whole number above zero for one, and anything else for none. */
export function hasRunLimit(limits: AutopilotRunLimits | null | undefined): boolean {
  const valid = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
  return valid(limits?.steps) || valid(limits?.chapters);
}
