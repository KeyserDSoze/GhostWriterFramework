/**
 * The room of the wildcards at the other points of a design (#132, `WildcardsPolicy.pitches`, `designPlateau`, `review`, `complete`): before the pitches, at a stall of the
 * reviews of a design, before a review of the design on request and before «Review and complete». An older server drops those switches and consults nobody there. A module
 * of its own, beside `protocol.ts`, so that what only the client and the pages that offer those switches read is not carried by what reads every state.
 */
export const SERVER_FEATURE_AUTOPILOT_WILDCARDS_DESIGN = "autopilot-wildcards-design";

/** Whether the server announces the room of the wildcards at the other points of a design (`autopilot-wildcards-design`). Never throws: an older server, or an odd answer, says no. */
export function serverSupportsDesignWildcards(info: { features?: unknown } | readonly unknown[] | null | undefined): boolean {
  const features = Array.isArray(info) ? info : (info as { features?: unknown } | null | undefined)?.features;
  return Array.isArray(features) && features.includes(SERVER_FEATURE_AUTOPILOT_WILDCARDS_DESIGN);
}

/** Whether a review policy turns the room on at one of the other points of a design (`pitches`, `designPlateau`, `review`, `complete`). `null`, or those off, is sent anywhere. */
export function asksDesignWildcards(policy: unknown): boolean {
  const room = (policy as { wildcards?: Record<string, unknown> } | null | undefined)?.wildcards;
  return Boolean(room) && typeof room === "object" && (room!.pitches === true || room!.designPlateau === true || room!.review === true || room!.complete === true);
}
