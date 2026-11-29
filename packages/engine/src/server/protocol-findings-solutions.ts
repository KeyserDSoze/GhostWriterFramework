/**
 * The feature of a personal server whose engine proposes solutions for the findings of the analysis of a design (#134): `solutions` in `POST …/autopilot/start` (another
 * solution for findings), the action `choose` of `POST …/autopilot/design/finding` (the solution that stands, or the author's own), and, with it, the findings of an analysis
 * that get a first solution. An older server refuses them: the engine's client says why before sending. A module of its own, next to the protocol: only the client, the
 * server and the Studio need it, never the shell of the app that carries the protocol.
 */
export const SERVER_FEATURE_DESIGN_FINDINGS_SOLUTIONS = "autopilot-design-findings-solutions";

/** Whether the server announces the solutions of the findings (`autopilot-design-findings-solutions`). Never throws: an older server, or an odd answer, says no. */
export function serverSupportsFindingsSolutions(info: { features?: unknown } | readonly unknown[] | null | undefined): boolean {
  const features = Array.isArray(info) ? info : (info as { features?: unknown } | null | undefined)?.features;
  return Array.isArray(features) && features.includes(SERVER_FEATURE_DESIGN_FINDINGS_SOLUTIONS);
}

/**
 * The feature of a personal server whose engine resolves findings of the design together (#134, Phase 2): `resolve` in `POST …/autopilot/start` (a design run that fixes
 * them with the solutions that stand). An older server would not know the key and would start a run of the book: the engine's client refuses to send it there.
 */
export const SERVER_FEATURE_DESIGN_FINDINGS_RESOLVE = "autopilot-design-findings-resolve";

/** Whether the server announces that it resolves findings together (`autopilot-design-findings-resolve`). Never throws: an older server, or an odd answer, says no. */
export function serverSupportsFindingsResolve(info: { features?: unknown } | readonly unknown[] | null | undefined): boolean {
  const features = Array.isArray(info) ? info : (info as { features?: unknown } | null | undefined)?.features;
  return Array.isArray(features) && features.includes(SERVER_FEATURE_DESIGN_FINDINGS_RESOLVE);
}
