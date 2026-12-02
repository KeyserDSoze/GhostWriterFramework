import type { TeamWorkflow } from "../team/families.js";
import type { EditorialMode, EditorialPresetId, EditorialRole, EditorialRoundMode, EditorialScopeKind, EditorialApplyPolicy } from "./types.js";

/**
 * The presets of the editorial engine: not separate implementations, only what the one loop is configured with for each kind of work
 * (who materializes the version, what the version is, who reviews it by default, how many rounds). A preset never removes a participant the
 * author selected; it only says which ones make sense for the work, and the planner says why any other is skipped.
 */

/** What a candidate version of the run is. */
export type EditorialPayloadKind =
  | "overview"
  | "synopsis"
  | "chapter-design"
  | "scene-plan"
  | "prose"
  | "review-plan"
  | "proposal"
  | "comparison"
  | "resolution"
  | "script";

/** What the auditors and the voices of the team are told they are checking. */
export type EditorialContentType = "synopsis" | "design" | "prose" | "research" | "script";

export interface EditorialPreset {
  id: EditorialPresetId;
  /** The scopes a run of the preset may target. */
  scopes: readonly EditorialScopeKind[];
  /** Who writes each candidate version: the Brainstormer (design), the Ghostwriter (prose) or nobody (a review, a comparison). */
  materializer: "brainstormer" | "ghostwriter" | null;
  payload: EditorialPayloadKind;
  contentType: EditorialContentType;
  defaultMode: EditorialMode;
  /** The modes the preset accepts. */
  modes: readonly EditorialMode[];
  /** The roles a run of this preset calls by default (the author may add or remove participants). */
  defaultRoles: readonly EditorialRole[];
  rounds: { count: number; mode: EditorialRoundMode };
  /** What happens to the result when the author says nothing: never applied, or applied as the author's own work would be. */
  apply: EditorialApplyPolicy;
  /** Readers read this kind of version (a design, a Synopsis, prose) and can judge it; for a saga-wide review they read summaries. */
  readersRead: "version" | "summaries" | "versions";
  /** The workflow of the environment the preset works in (the voices of the team take part per workflow); absent: from what it makes (`editorialPresetWorkflow`). */
  workflow?: TeamWorkflow;
  /**
   * How a round goes: `discuss-first` — the Brainstormer, then each Provocateur, then each Guardian discuss the work BEFORE the materializer makes the
   * version (`ideate → provoke → guard → materialize`), and only the readers and the auditors review it (§6.3: the Scripting). Absent: the version is made
   * first and every voice reviews it.
   */
  flow?: "discuss-first";
}

const SCRIPTING_ROLES: readonly EditorialRole[] = ["brainstormer", "provocateur", "guardian", "ghostwriter", "reader", "auditor", "director"];

const DESIGN_ROLES: readonly EditorialRole[] = ["brainstormer", "provocateur", "guardian", "reader", "auditor", "director"];
const WRITING_ROLES: readonly EditorialRole[] = ["ghostwriter", "brainstormer", "provocateur", "guardian", "reader", "auditor", "director"];
const REVIEW_ROLES: readonly EditorialRole[] = ["provocateur", "guardian", "reader", "auditor", "director"];

export const EDITORIAL_PRESET_DEFINITIONS: Readonly<Record<EditorialPresetId, EditorialPreset>> = Object.freeze({
  "saga-overview": { id: "saga-overview", scopes: ["saga"], materializer: "brainstormer", payload: "overview", contentType: "design", defaultMode: "create", modes: ["create", "complete", "review", "refine", "rewrite", "evaluate"], defaultRoles: DESIGN_ROLES, rounds: { count: 2, mode: "up-to" }, apply: "never", readersRead: "version" },
  "saga-design": { id: "saga-design", scopes: ["saga"], materializer: "brainstormer", payload: "synopsis", contentType: "synopsis", defaultMode: "create", modes: ["create", "complete", "review", "refine", "rewrite", "evaluate"], defaultRoles: DESIGN_ROLES, rounds: { count: 3, mode: "up-to" }, apply: "never", readersRead: "version" },
  "saga-review": { id: "saga-review", scopes: ["saga"], materializer: null, payload: "review-plan", contentType: "synopsis", defaultMode: "evaluate", modes: ["evaluate", "review"], defaultRoles: REVIEW_ROLES, rounds: { count: 1, mode: "exact" }, apply: "never", readersRead: "summaries" },
  brainstorm: { id: "brainstorm", scopes: ["saga", "book", "chapter", "scene"], materializer: "brainstormer", payload: "proposal", contentType: "design", defaultMode: "refine", modes: ["create", "refine", "review", "evaluate"], defaultRoles: ["brainstormer", "provocateur", "guardian", "director"], rounds: { count: 2, mode: "up-to" }, apply: "never", readersRead: "version" },
  "book-overview": { id: "book-overview", scopes: ["book"], materializer: "brainstormer", payload: "overview", contentType: "design", defaultMode: "create", modes: ["create", "complete", "review", "refine", "rewrite", "evaluate"], defaultRoles: DESIGN_ROLES, rounds: { count: 2, mode: "up-to" }, apply: "never", readersRead: "version" },
  synopsis: { id: "synopsis", scopes: ["book"], materializer: "brainstormer", payload: "synopsis", contentType: "synopsis", defaultMode: "create", modes: ["create", "complete", "review", "refine", "rewrite", "evaluate"], defaultRoles: DESIGN_ROLES, rounds: { count: 3, mode: "up-to" }, apply: "never", readersRead: "version" },
  "chapter-design": { id: "chapter-design", scopes: ["chapter"], materializer: "brainstormer", payload: "chapter-design", contentType: "design", defaultMode: "create", modes: ["create", "complete", "review", "refine", "rewrite", "evaluate"], defaultRoles: DESIGN_ROLES, rounds: { count: 2, mode: "up-to" }, apply: "never", readersRead: "version" },
  "scene-design": { id: "scene-design", scopes: ["chapter"], materializer: "brainstormer", payload: "scene-plan", contentType: "design", defaultMode: "create", modes: ["create", "complete", "review", "refine", "rewrite", "evaluate"], defaultRoles: ["brainstormer", "provocateur", "guardian", "auditor", "director"], rounds: { count: 2, mode: "up-to" }, apply: "never", readersRead: "version" },
  "scene-writing": { id: "scene-writing", scopes: ["scene", "paragraph"], materializer: "ghostwriter", payload: "prose", contentType: "prose", defaultMode: "create", modes: ["create", "review", "refine", "rewrite", "evaluate"], defaultRoles: WRITING_ROLES, rounds: { count: 2, mode: "up-to" }, apply: "never", readersRead: "version" },
  "chapter-writing": { id: "chapter-writing", scopes: ["chapter"], materializer: "ghostwriter", payload: "prose", contentType: "prose", defaultMode: "create", modes: ["create", "review", "refine", "rewrite", "evaluate"], defaultRoles: WRITING_ROLES, rounds: { count: 2, mode: "up-to" }, apply: "never", readersRead: "version" },
  "book-review": { id: "book-review", scopes: ["book"], materializer: null, payload: "review-plan", contentType: "prose", defaultMode: "evaluate", modes: ["evaluate", "review"], defaultRoles: REVIEW_ROLES, rounds: { count: 1, mode: "exact" }, apply: "never", readersRead: "summaries" },
  "finding-resolution": { id: "finding-resolution", scopes: ["finding", "chapter", "scene", "paragraph", "book"], materializer: "ghostwriter", payload: "resolution", contentType: "prose", defaultMode: "resolve", modes: ["resolve", "evaluate"], defaultRoles: ["ghostwriter", "auditor", "director"], rounds: { count: 2, mode: "up-to" }, apply: "never", readersRead: "version" },
  "version-comparison": { id: "version-comparison", scopes: ["saga", "book", "chapter", "scene", "paragraph"], materializer: null, payload: "comparison", contentType: "prose", defaultMode: "compare", modes: ["compare"], defaultRoles: ["reader", "auditor", "director"], rounds: { count: 1, mode: "exact" }, apply: "never", readersRead: "versions" },
  // The Scripting (§6.3): the room discusses the scenes first, the Ghostwriter materializes a valid Script, the readers (with the Script's rubric) and the auditors review it.
  "scene-scripting": { id: "scene-scripting", scopes: ["scene", "paragraph"], materializer: "ghostwriter", payload: "script", contentType: "script", defaultMode: "create", modes: ["create", "complete", "review", "refine", "rewrite", "evaluate"], defaultRoles: SCRIPTING_ROLES, rounds: { count: 2, mode: "up-to" }, apply: "never", readersRead: "version", workflow: "scripting", flow: "discuss-first" },
  "chapter-scripting": { id: "chapter-scripting", scopes: ["chapter"], materializer: "ghostwriter", payload: "script", contentType: "script", defaultMode: "create", modes: ["create", "complete", "review", "refine", "rewrite", "evaluate"], defaultRoles: SCRIPTING_ROLES, rounds: { count: 2, mode: "up-to" }, apply: "never", readersRead: "version", workflow: "scripting", flow: "discuss-first" },
});

export function editorialPreset(id: EditorialPresetId): EditorialPreset {
  const preset = EDITORIAL_PRESET_DEFINITIONS[id];
  if (!preset) throw new Error(`Unknown editorial preset: ${String(id)}`);
  return preset;
}

/** Whether the mode of a run makes new versions (as opposed to judging or comparing what exists). */
export function modeMaterializes(mode: EditorialMode): boolean {
  return mode !== "evaluate" && mode !== "compare";
}

/** The materializer of a run, or null when the run makes no version (a review, an evaluation, a comparison). */
export function runMaterializer(preset: EditorialPreset, mode: EditorialMode): "brainstormer" | "ghostwriter" | null {
  if (!modeMaterializes(mode)) return null;
  // A finding of a design is resolved by the Brainstormer; of prose, by the Ghostwriter (the run's content type says which).
  return preset.materializer;
}

/**
 * The workflow a preset works in, for the voices of the team that take part only in some (`TeamProfile.workflows`): the preset's own when it says it,
 * else Scripting for what makes Scripts, Writing for prose, Review for what makes no version, Design for the rest.
 */
export function editorialPresetWorkflow(preset: Pick<EditorialPreset, "id" | "payload" | "materializer" | "workflow">): TeamWorkflow {
  if (preset.workflow) return preset.workflow;
  if (/(?:^|-)script/.test(preset.payload) || /(?:^|-)script/.test(preset.id)) return "scripting";
  if (preset.payload === "prose" || preset.payload === "resolution") return "writing";
  if (preset.materializer === null) return "review";
  return "design";
}
