import type { SynopsisCandidateState, SynopsisChoiceAction } from "./synopsis.js";

/**
 * The words of a choice between versions, for the interface (the Synopsis, the prose, the Studio): the actions an item offers and the state it
 * is shown in. Pure: the state comes from what the item is (being made, failed) and from where its draft stands against the active version.
 */

/** What the author can do with an item: keep the current version, use the draft, let the Director choose, merge the two, see the difference, see the history. */
export const EDITORIAL_CHOICE_ACTIONS = ["keep_current", "use_draft", "director", "merge", "show_diff", "history"] as const;
export type EditorialChoiceAction = (typeof EDITORIAL_CHOICE_ACTIONS)[number];

/** How an item is shown. */
export const EDITORIAL_CHOICE_ITEM_STATES = ["generating", "draft_ready", "to_choose", "current_confirmed", "draft_adopted", "director_choice", "merge_proposed", "stale", "error"] as const;
export type EditorialChoiceItemState = (typeof EDITORIAL_CHOICE_ITEM_STATES)[number];

/** What the state of an item is made of. */
export interface ChoiceItemInput {
  /** Its draft is being made. */
  generating?: boolean;
  /** Making or applying it failed (the message, or `true`). */
  error?: string | boolean | null;
  /** Where its draft stands against the active version (`synopsisCandidateState`, or the same words for the prose); absent: `pending`. */
  state?: SynopsisCandidateState;
  /** What was chosen, and by whom. */
  choice?: { action: SynopsisChoiceAction; by: "author" | "director" } | null;
  /** Where the draft came from: a draft made by merging the two (`merge`) is shown as such. */
  origin?: string;
  /** The Director was asked and left the choice to the author. */
  needsAuthor?: boolean;
}

/** The state an item is shown in. */
export function choiceItemState(input: ChoiceItemInput): EditorialChoiceItemState {
  if (input.error) return "error";
  if (input.generating) return "generating";
  const state = input.state ?? "pending";
  const byDirector = input.choice?.by === "director";
  switch (state) {
    case "stale":
      return "stale";
    case "applied":
      return byDirector ? "director_choice" : "draft_adopted";
    case "kept_current":
      return byDirector ? "director_choice" : "current_confirmed";
    case "identical":
    case "discarded":
      return "current_confirmed";
    default:
      if (input.origin === "merge") return "merge_proposed";
      if (input.needsAuthor) return "to_choose";
      return "draft_ready";
  }
}

/** The actions an item offers in its state: every choice while one is to be made; the draft again after keeping the current one; always its history. */
export function choiceActions(input: ChoiceItemInput): EditorialChoiceAction[] {
  if (input.generating && !input.error) return [];
  const shown = choiceItemState(input);
  if (shown === "error") return ["history"];
  if (shown === "draft_ready" || shown === "to_choose" || shown === "merge_proposed") return [...EDITORIAL_CHOICE_ACTIONS];
  if (input.state === "kept_current" || input.state === "discarded") return ["use_draft", "show_diff", "history"];
  if (input.state === "identical") return ["history"];
  return ["show_diff", "history"];
}
