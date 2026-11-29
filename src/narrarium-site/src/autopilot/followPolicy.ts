import { hasUnsavedEdits } from "@/store/saveStore";

/**
 * When the page that follows the autopilot may be moved to the page of its next step, and when it stays. «Follow along» keeps the page in step with
 * the run, and never at the cost of what the author is doing: it does not move a page that has changes that were not saved, nor while the author is
 * typing, nor while a window is open, nor a moment after the author touched the page (they are reading or about to). The author goes there with one
 * tap when they want to.
 */

/** The author must have left the page alone this long before it moves. */
export const FOLLOW_IDLE_MS = 2000;
/** How often a page that waits for its moment looks again. */
export const FOLLOW_LOOK_MS = 500;

export type FollowHold = "unsaved" | "typing" | "window";

export interface FollowEnvironment {
  unsaved: boolean;
  typing: boolean;
  window: boolean;
  /** How long ago the author last touched the page (a key, a pointer, a wheel, a finger). */
  idleFor: number;
}

/** What keeps the page where it is, or null when it can move now. `reason` is null both when it can move and when it only has to wait for the author to be idle (`waiting`). */
export function followHold(environment: FollowEnvironment): { reason: FollowHold | null; waiting: boolean } {
  if (environment.unsaved) return { reason: "unsaved", waiting: false };
  if (environment.typing) return { reason: "typing", waiting: false };
  if (environment.window) return { reason: "window", waiting: false };
  return { reason: null, waiting: environment.idleFor < FOLLOW_IDLE_MS };
}

/** The input types that take no text: a focus on one of them is not typing. */
const NOT_TEXT = new Set(["button", "checkbox", "radio", "submit", "reset", "range", "image", "file", "color"]);

/** Whether the focus is in a field the author writes in. */
export function isTypingIn(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) return false;
  if (element instanceof HTMLTextAreaElement) return true;
  if (element instanceof HTMLInputElement) return !NOT_TEXT.has(element.type);
  if (element instanceof HTMLSelectElement) return false;
  return element.isContentEditable === true;
}

/** What the page is like now (the dock's own sheet is a window too: a page does not move under it). */
export function readFollowEnvironment(lastTouched: number, now = Date.now()): FollowEnvironment {
  return {
    unsaved: hasUnsavedEdits(),
    typing: isTypingIn(document.activeElement),
    window: document.querySelector("[role='dialog'], [role='alertdialog'], [aria-modal='true']") !== null,
    idleFor: now - lastTouched,
  };
}
