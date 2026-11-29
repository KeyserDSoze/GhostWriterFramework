/**
 * The feature of a personal server whose engine runs a review on request with a target and rounds that rewrites (#131): `review`, `rewrite` and `from` in
 * `design.reviewOnly` (`DesignReviewRequest`). An older server refuses them (`400 invalid_request`): the engine's client says why before sending. A module of its own,
 * next to the protocol: only the client, the server and the Studio need it, never the shell of the app that carries the protocol.
 */
export const SERVER_FEATURE_DESIGN_REVIEW_REWRITE = "autopilot-design-review-rewrite";

/** Whether the server announces the reviews on request that rewrite (`autopilot-design-review-rewrite`). Never throws: an older server, or an odd answer, says no. */
export function serverSupportsDesignReviewRewrite(info: { features?: unknown } | readonly unknown[] | null | undefined): boolean {
  const features = Array.isArray(info) ? info : (info as { features?: unknown } | null | undefined)?.features;
  return Array.isArray(features) && features.includes(SERVER_FEATURE_DESIGN_REVIEW_REWRITE);
}

/** Whether a design of a start asks a review on request with a target, rounds or a rewrite: what only a server with `autopilot-design-review-rewrite` takes. */
export function asksReviewRewrite(design: unknown): boolean {
  const reviewOnly = design && typeof design === "object" && !Array.isArray(design) ? (design as { reviewOnly?: unknown }).reviewOnly : undefined;
  return Boolean(reviewOnly && typeof reviewOnly === "object" && ["review", "rewrite", "from"].some((key) => (reviewOnly as Record<string, unknown>)[key] !== undefined));
}
