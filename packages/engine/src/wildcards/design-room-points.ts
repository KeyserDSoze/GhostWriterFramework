import { designFlow } from "../autopilot/design-state.js";
import { reviewWildcards } from "../autopilot/review-policy.js";
import type { AutopilotState, DesignRoomPoint } from "../autopilot/types.js";
import { DESIGN_ROOM_IDEAS_CHARACTERS } from "./design-room-state.js";

/**
 * Where a design asks the room of the wildcards (#132, the steps are in `design-room.ts`): when it is due at each point, what the design remembers of it, and how a step after
 * it reads what the director accepted. Pure, and with no step in it, so that the planner needs nothing more.
 */

/** What the room is asked for at a point: the start of it (the design's, or the review's for a review on request); `undefined` when the point is not where the design is. */
function startOf(state: Pick<AutopilotState, "design">, point: DesignRoomPoint): string | undefined {
  const design = state.design;
  if (!design) return undefined;
  if (point === "review") return design.reviewing?.startedAt;
  return design.endedAt || design.reviewing ? undefined : design.startedAt;
}

/**
 * The point of a design where the room of the wildcards is asked now, or `null`: the policy turns it on there, the design is at that point, and the room was not asked for it yet.
 * Before the pitches: a workflow with alternatives and none proposed. A review on request: before its first chapter is judged. «Review and complete»: before what it proposes next.
 */
export function designRoomPending(state: Pick<AutopilotState, "design" | "options">): DesignRoomPoint | null {
  const design = state.design;
  if (!design) return null;
  const policy = reviewWildcards(state);
  const due = (point: DesignRoomPoint) => {
    const start = startOf(state, point);
    return start !== undefined && design.room?.asked?.[point] !== start;
  };
  if (design.reviewing) return policy.review && due("review") ? "review" : null;
  if (design.mode === "complete") return policy.complete && due("complete") ? "complete" : null;
  return policy.pitches && designFlow(design).alternatives > 0 && !design.alternatives?.pitches.length && due("pitches") ? "pitches" : null;
}

/** The room is asked at a point now: the design remembers it, and forgets what the director accepted there before. Mutates `state`. */
export function markDesignRoomAsked(state: Pick<AutopilotState, "design">, point: DesignRoomPoint): void {
  const design = state.design;
  const start = startOf(state, point);
  if (!design || start === undefined) return;
  const ideas = { ...design.room?.ideas };
  delete ideas[point];
  design.room = { ...design.room, asked: { ...design.room?.asked, [point]: start }, ideas };
  if (!Object.keys(ideas).length) delete design.room.ideas;
}

/** What the director accepted at a point is kept for the steps after it. Mutates `state`. */
export function keepDesignRoomIdeas(state: Pick<AutopilotState, "design">, point: DesignRoomPoint, material: string): void {
  const design = state.design;
  if (!design || !material.trim()) return;
  design.room = { ...design.room, ideas: { ...design.room?.ideas, [point]: material.trim().slice(0, DESIGN_ROOM_IDEAS_CHARACTERS) } };
}

/** Whether the room takes on a stall of the reviews of this design: its policy turns it on, and it took on fewer stalls than the consultations it allows. */
export function wildcardsTakeDesignPlateau(state: Pick<AutopilotState, "design" | "options">): boolean {
  const policy = reviewWildcards(state);
  return policy.designPlateau && (state.design?.room?.breaks ?? 0) < policy.rounds;
}

/** The words a step after the room reads with what the director accepted at a point: the data, and how to use it. */
const ROOM_USE: Record<DesignRoomPoint, { heading: string; rule: string }> = {
  pitches: {
    heading: "THE ROOM'S IDEAS THE DIRECTOR ACCEPTED (before the pitches)",
    rule: "Before the pitches the wildcards of the room opened up the author's idea, and the director accepted some of their ideas (THE ROOM'S IDEAS THE DIRECTOR ACCEPTED, in the data): let them push the pitches apart, each where it makes a different book. They are material, never orders: a pitch may use none of them.",
  },
  review: {
    heading: "THE ROOM'S IDEAS THE DIRECTOR ACCEPTED (before this review)",
    rule: "Before this review the wildcards of the room read the design and the director accepted some of their ideas (THE ROOM'S IDEAS THE DIRECTOR ACCEPTED, in the data): where one touches a chapter under review, say in its summary what it would change, unless the design already answers it. They are advisory: they never decide a verdict or a score.",
  },
  complete: {
    heading: "THE ROOM'S IDEAS THE DIRECTOR ACCEPTED (before these proposals)",
    rule: "Before these proposals the wildcards of the room read the author's chapters and the director accepted some of their ideas (THE ROOM'S IDEAS THE DIRECTOR ACCEPTED, in the data): use those that touch these chapters where they fill what is missing, never against what the author wrote. They are material, never orders.",
  },
};

/** What the director accepted at a point, for the prompt of a step after it: `data` and `rule`, both empty when there is nothing. */
export function designRoomSection(state: Pick<AutopilotState, "design">, point: DesignRoomPoint): { data: string; rule: string } {
  const accepted = state.design?.room?.ideas?.[point];
  if (!accepted) return { data: "", rule: "" };
  return { data: `${ROOM_USE[point].heading}:\n${accepted}`, rule: ROOM_USE[point].rule };
}

/**
 * What the director accepted of the room before a review on request, for the rewrite of a chapter that review judged under its target (#131's review that rewrites): the
 * Brainstormer reads the ideas as material for the chapter it writes again. Both empty when the room was not asked, or the director accepted nothing.
 */
export function designRoomRewriteSection(state: Pick<AutopilotState, "design">): { data: string; rule: string } {
  const { data } = designRoomSection(state, "review");
  if (!data) return { data: "", rule: "" };
  return {
    data,
    rule: "Before this review the wildcards of the room read the design, and the director accepted some of their ideas (THE ROOM'S IDEAS THE DIRECTOR ACCEPTED, in the data): use those that touch this chapter where they help it reach its target, never against the author's entry, the canon or the reveal of a secret. They are material, never orders.",
  };
}
