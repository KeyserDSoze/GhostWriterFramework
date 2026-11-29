import type { BookSnapshot } from "../book/snapshot.js";
import { coherenceSignature, nextChapterReview, reviewableChapters } from "./design-flow.js";
import { findingsWithoutSolution } from "./design-solutions.js";
import { designFlow } from "./design-state.js";
import type { AutopilotState } from "./types.js";

/**
 * The next review of a design run, apart from the rest of its flow (`design-flow.ts`, which the state of every page reads): it is the planner's and the runner's alone, and
 * it reads the solutions of the findings (#134), which no page needs before the Studio shows them.
 */

/**
 * The review the planner asks next in a design run, before the director's: `null` when the workflow asks for none or every part is up to date. After the analysis of the
 * structure, the findings it left without a solution get one (`design-finding-solutions`, #134).
 */
export function nextDesignReview(state: Pick<AutopilotState, "design">, snapshot: BookSnapshot): { kind: "design-chapter-review"; from: number; to: number } | { kind: "design-coherence" } | { kind: "design-finding-solutions" } | null {
  const flow = designFlow(state.design);
  if (flow.chapterReview) {
    const batch = nextChapterReview(state, snapshot);
    if (batch) return { kind: "design-chapter-review", ...batch };
  }
  // The analysis of the whole structure, once the chapters are judged: again whenever the design changed. In a design run, findings asked to be fixed are analysed again
  // whatever the workflow says (#134): the analysis that no longer finds them is what says they are fixed. A review on request keeps its own (none for chosen chapters).
  const analysed = flow.coherence || (!state.design?.reviewing && Boolean(state.design?.coherence?.findings.some((finding) => finding.status === "fixing")));
  if (analysed && reviewableChapters(snapshot).length && state.design?.coherence?.sig !== coherenceSignature(snapshot)) return { kind: "design-coherence" };
  if (analysed && findingsWithoutSolution(state.design).length) return { kind: "design-finding-solutions" };
  return null;
}
