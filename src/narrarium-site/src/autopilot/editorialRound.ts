import type { AutopilotEditorial, AutopilotState, AutopilotStatus, EnvironmentSelection } from "narrarium-engine";
import { planningHref } from "@/autopilot/pageRoute";

/**
 * The round of editorial runs that ended, as the pages of the autopilot tell it. When the runs the autopilot drove are over it stops on purpose (`editorialReady`): it is not a pause
 * the author asked for, and it does not wait for a check on a step. What the author has to do is look at the drafts in the Studio, decide them, and only then resume. Pure and light: the
 * launcher, the live panel and the cards all read it, so nothing here touches a store or a text.
 */

/**
 * The rule of the engine's `environmentSelectionPending` (a test holds the two equal): written here because a value imported from the engine would pull its planner into the shell,
 * which reads this module for the dock and the hub.
 */
function selectionPending(selection: EnvironmentSelection | undefined): boolean {
  return Boolean(selection && (selection.phase || selection.next.length || selection.proposals?.some((job) => job.status === "pending")));
}

/**
 * Whether the autopilot is paused because its editorial runs are over: the same state the planner stops on with `editorialReady` (an editorial part with no run left and no phase of a
 * selection to plan). Anything else that pauses the autopilot has its own words and is not this one's.
 */
export function editorialReady(state: Pick<AutopilotState, "editorial"> | null | undefined, status: AutopilotStatus | undefined): boolean {
  const editorial = state?.editorial;
  return Boolean(editorial) && status === "paused" && editorial!.runs.length === 0 && !selectionPending(editorial!.selection);
}

/** The id of the section of the Studio where the drafts of the Synopsis are compared with the active versions (`SynopsisDraftsCompare`). */
export const STUDIO_DRAFTS_ANCHOR = "synopsis-drafts";

/** The Studio of the book at the drafts the runs made: where the author goes to see the result of a round. */
export function studioResultHref(bookId: string): string {
  return `${planningHref(bookId, "studio")}#${STUDIO_DRAFTS_ANCHOR}`;
}

/** The Studio of the book on one chapter, in its one-chapter view (`SynopsisDraftsCompare` reads `studioChapter`): where the drafts of that chapter are decided. */
export function studioChapterHref(bookId: string, number: number): string {
  return `${planningHref(bookId, "studio")}?studioChapter=${number}#${STUDIO_DRAFTS_ANCHOR}`;
}

/** One run of the round that ended, as the record of the autopilot keeps it: what it was about (when the engine said it) and how it ended. */
export interface FinishedRound {
  runId: string;
  /** How the run named what it worked on («Chapter 5: The harbour»); `null` for a record of an engine that did not keep it. */
  scope: string | null;
  preset: string | null;
  /** How it ended: the status of the run (`approved`, `needs_human`...). */
  status: string;
}

/** The runs of the round that ended, in the order they ended; none when the autopilot has no editorial part. */
export function finishedRounds(editorial: Pick<AutopilotEditorial, "done"> | null | undefined): FinishedRound[] {
  return (editorial?.done ?? []).map((entry) => ({ runId: entry.runId, scope: entry.scope?.trim() || null, preset: entry.preset?.trim() || null, status: entry.status }));
}

/** How many runs the card lists by name before it says «and N more». */
export const ROUNDS_LISTED = 6;
