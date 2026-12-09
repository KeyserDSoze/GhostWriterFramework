import type { BookStore } from "../book/store.js";
import type { EditorialRunRequest } from "../editorial/config.js";
import type { EditorialRunStatus } from "../editorial/types.js";
import type { ResolvedLineup } from "../squads/resolve.js";
import type { PilotStageId, SquadFamily } from "../squads/stages.js";
import type { SquadRoster } from "../squads/types.js";
import type { UpstreamGating } from "./environment-runs.js";
import type { ExistingContentOptions } from "./existing-content.js";
import type { AutopilotStatus } from "./types.js";

/**
 * The types of the pilot (docs-internal/autopilot-squads-spec.md §4), frozen by WP1: the autopilot as a pipeline of six stages — design, scripting and writing, each created
 * and then validated — each stage with its own squad. The logic (`pilotProgress`, `pilotNext`, `pilotPreset`, `applyPilotEdit`, `estimatePilot`, the campaign) is
 * `autopilot/pilot.ts` and the files next to it (WP2a); this file is only what everyone codes against. Fixtures of every state: `pilot-fixtures.ts`.
 */

/** What this build of the pilot can do. `writingCreateRoom`: the writing create stage calls the whole room (§5.4, WP2b-2, on since it runs end to end on the stub provider); off (the fallback, kept working), the Ghostwriter writes alone and the room reviews in the validation. */
export const PILOT_CAPABILITIES: { writingCreateRoom: boolean } = { writingCreateRoom: true };

export const PILOT_PLAN_VERSION = 1;

export const PILOT_PRESETS = ["step-by-step", "director-design", "auto-design", "auto-scripts", "auto-book"] as const;
export type PilotPresetId = (typeof PILOT_PRESETS)[number];

export interface PilotPlan {
  version: 1;
  /** The preset the plan was made from, for the panel to name it («Step by step»); absent once the author customised it past recognition. */
  preset?: PilotPresetId;
  /** Which stages run, and **which squad each of the six stages uses** (the lineup of that kind of the squad: `create` or `validate`). Chosen at creation, editable later (4.5). A stage that is off is skipped and its units are left as they are. Defaults: the book's default squad of the family (`_defaults.yml`). */
  stages: Record<PilotStageId, { on: boolean; squad: string }>;
  /** `end`: every unit is created, then every created unit is validated once (the default). `each`: a unit is validated and consolidated right after its create run, and the next unit builds on the approved one. One value for the whole plan, the three families. */
  validate: "end" | "each";
  /** Stop after this stage is over (null: go on to the end of the stages that are on). Stopping is always possible; resuming later is a normal start of the next stage. */
  stopAfter: PilotStageId | null;
  /**
   * Who decides a validate stage when the plan overrides its squad's lineup (WP2a: what the «Design with the Director, I decide the rest» preset sets for Scripts and prose:
   * `author`). Absent for a stage: the lineup's own `decider`. Dropped for a stage whose squad is changed.
   */
  deciders?: Partial<Record<PilotStageId, "director" | "author">>;
  /** Stop before each stage that is on and ask («Step by step»). */
  confirmEach: boolean;
  /** One explicit consent of the author: the Director's approvals stand for his (the gate `synopsis-consolidated` is acknowledged by consolidating). Required to run any validate stage whose `decider` is `director` without a stop after it. Ticked only in the plan dialog, never by a preset. */
  directorMayApprove: boolean;
  /** The chapters it works on (all, or a chosen set). */
  chapters: "all" | number[];
  /** The description of the book (design). */
  book: boolean;
  /** What happens to what exists, per environment, and what to do when a design is not consolidated (`gating`). */
  existing?: ExistingContentOptions;
  gating: UpstreamGating;
  includeConsolidated: boolean;
  /** The author's prompt: the objective of every run (one-off). */
  prompt?: string;
  /** The cap of the whole pilot: it stops before the next call when reached; it is `options.budgetLimit` / `budgetTokens` of the autopilot (one mechanism). */
  budget: { maxCost?: number; currency?: string; maxTokens?: number };
  /** The lineups, resolved against the roster of the book **per unit, when the unit starts** (so that a change of squad reaches the next unit); the last resolution is kept for the server. */
  resolved: Partial<Record<PilotStageId, ResolvedLineup>>;
  /** A compact copy of the roster taken at start (ids, names, enabled flags, `teamAccount` texts), so that an engine with no account data resolves the squads the same way. */
  roster: SquadRoster;
}

export interface PilotEditProblem {
  path: string;
  code: "stage-done" | "stage-running" | "unknown-squad" | "wrong-family" | "consent" | "invalid";
  message: string;
}

/** What the plan edit of §4.5 may change (everything optional); `directorMayApprove` is only ever set by the author. */
export interface PilotEdit {
  stages?: Partial<Record<PilotStageId, { on?: boolean; squad?: string }>>;
  stopAfter?: PilotStageId | null;
  validate?: "end" | "each";
  confirmEach?: boolean;
  chapters?: "all" | number[];
  budget?: PilotPlan["budget"];
  directorMayApprove?: boolean;
}

/** When an edit reaches a stage: now (a setting read at every step), with the next unit of the stage in progress, or when the stage starts. */
export interface PilotEditEffect {
  stage: PilotStageId;
  from: "now" | "next-unit" | "next-stage";
}

export interface PilotEditResult {
  plan: PilotPlan;
  problems: PilotEditProblem[];
  effect: PilotEditEffect[];
}

export const STAGE_STATES = ["off", "blocked", "todo", "working", "waiting-decision", "partial", "done"] as const;
export type StageState = (typeof STAGE_STATES)[number];

export interface StageProgress {
  stage: PilotStageId;
  state: StageState;
  /** Units in scope (chapters; +1 for the description in design). */
  total: number;
  /** Created: the unit has a created version (create) | consolidated (validate). */
  done: number;
  /** Waiting for a choice. */
  proposals: number;
  reason?: "upstream-open" | "upstream-decision" | "no-model" | "budget" | "frozen" | "nothing";
}

/** Why the pilot is paused, as `pilotNext` reads it. */
export type PilotPausedBy = "author" | "limit" | "budget" | "server" | "stage-end" | "gate";

export interface PilotInput {
  plan: PilotPlan | null;
  /** `pilotProgress(view, plan)`, pure over the `EnvironmentView`. */
  progress: Record<PilotStageId, StageProgress>;
  autopilot: {
    status: AutopilotStatus;
    editorialReady: boolean;
    question: boolean;
    error: boolean;
    planGate: "synopsis-consolidated" | "plan-approved" | null;
    running: boolean;
    pausedBy: PilotPausedBy | null;
  };
  where: "browser" | "server";
}

/**
 * Every action the pilot can offer as its primary or secondary button (§4.3, the complete list; the old band's other labels are removed). The English and Italian
 * labels and hints are data in `pilot.ts` and in the site's `pilot` catalog under `pilot.action.<id>.label|hint`.
 */
export const PILOT_ACTION_IDS = [
  "start-design",
  "continue-design",
  "decide-design-director",
  "decide-design-director-missing",
  "review-design",
  "validate-design",
  "start-scripts",
  "continue-scripts",
  "decide-scripts-director",
  "review-scripts",
  "validate-scripts",
  "start-writing",
  "continue-writing",
  "decide-writing-director",
  "review-writing",
  "validate-writing",
  "resume-after-pause",
  "fix-upstream-design",
  "fix-upstream-scripts",
  "approve-gate",
  "retry",
  "answer",
  "pause",
  "plan-next",
  "finished-plan",
  "finished-all",
  // secondary
  "open-stage",
  "change-plan",
  "run-one-chapter",
] as const;
export type PilotActionId = (typeof PILOT_ACTION_IDS)[number];

/** The keys of the site's catalog for an action (`pilot.action.<id>.label` / `.hint`) and for the headline of a state (`pilot.headline.<id>`). */
export function pilotActionKeys(id: PilotActionId): { label: string; hint: string; headline: string } {
  return { label: `pilot.action.${id}.label`, hint: `pilot.action.${id}.hint`, headline: `pilot.headline.${id}` };
}

export interface PilotAction {
  id: PilotActionId;
  stage: PilotStageId | null;
  /** The only labels the pages show. */
  label: { en: string; it: string };
  /** One line: what it will do and why now (names «validated as it is created» when `validate: "each"`). */
  hint: { en: string; it: string };
  count?: number;
}

export interface PilotNext {
  primary: PilotAction;
  /** Never more than three, always the same three families: review it myself, change the plan or the squad, run only one chapter. */
  secondary: PilotAction[];
  headline: { en: string; it: string };
  stage: PilotStageId | null;
}

/** Where a stage that ended with a stop was, for every page to say what finished (`summary.stoppedAt`). */
export interface PilotStoppedAt {
  stage: PilotStageId;
  counts: { done: number; total: number; proposals: number };
}

/** A fact the pilot reports at its end, listed on the NextActionCard. */
export interface PilotInsight {
  kind: "laterChaptersMayDepend";
  /** The chapters written before an earlier one was revised: «chapters 5–9 were written before chapter 4 was revised: they may need a reread». */
  chapters: number[];
  revised: number;
}

/** What `summary.pilot` carries, computed by the engine so that the browser and the server say the same (§9.2). */
export interface PilotSummary {
  next: PilotNext;
  progress: Record<PilotStageId, StageProgress>;
  plan: PilotPlan | null;
  stoppedAt?: PilotStoppedAt;
  insights?: PilotInsight[];
}

// ─── The family drivers (WP2a registers design and scripting, WP2b writing) ───────────────────────────────────────────────────────

/** One unit of a stage, as the driver plans it: the description of the book (`outline:book`), one Synopsis entry, one chapter's Scripts or prose. */
export interface PilotUnitPlan {
  stage: PilotStageId;
  /** `outline:book`, `chapter:7`… */
  ref: string;
  chapter?: number;
  label: string;
  /** What happens with it in a create stage (as `environmentPhasePlan` plans): `create` an empty unit, `complete` a partial one, `refine` or `rewrite` the others; `review` in a validate stage. */
  action: "create" | "complete" | "refine" | "rewrite" | "review";
}

export interface PilotHeld {
  unit: PilotUnitPlan;
  reason: "consolidated" | "frozen" | "keep" | "upstream-open" | "upstream-decision" | "unavailable" | "unreadable" | "invalid" | "needs-consent";
  message?: string;
}

export interface FamilyStageDriverContext {
  store: BookStore;
  plan: PilotPlan;
  /** The lineup of the stage as resolved when the unit started (the roster snapshot of the plan). */
  resolved: ResolvedLineup;
  language: string;
  now: () => Date;
}

export interface PilotFillOutcome {
  /** `filled`: the created version is now the working text of an empty unit; `proposal`: it stays beside what exists; `refused`: the promotion refused it (locks, stale, frozen), with why. */
  status: "filled" | "proposal" | "refused";
  reason?: string;
}

export interface PilotConsolidateOutcome {
  consolidated: string[];
  held: Array<{ ref: string; reason: string }>;
  insights: PilotInsight[];
}

/**
 * What a family brings to the pilot (§13, WP2a registers design and scripting through `registerFamilyDriver`, WP2b writing): which units a stage works on, the editorial
 * request of a unit's run, what to do with the result of a create run (the fill, for writing the maintenance refresh), the validation of a unit, and the consolidation of
 * what the Director approved. With no driver registered for a family the plan says its stages are unavailable and does not crash.
 */
export interface FamilyStageDriver {
  family: SquadFamily;
  /** The units of the stage in the order they are worked, and the ones held back with why. */
  plan(context: FamilyStageDriverContext, stage: PilotStageId): Promise<{ units: PilotUnitPlan[]; held: PilotHeld[] }>;
  /** The request of the run of one unit (`lineupToEditorialRequest` over the unit's scope and preset); the pilot creates and drives the run. */
  create(context: FamilyStageDriverContext, unit: PilotUnitPlan): Promise<EditorialRunRequest>;
  /** After a create run: the fill (an empty unit gets the created version as its working text) and, for writing, the maintenance refresh. */
  afterCreate(context: FamilyStageDriverContext, unit: PilotUnitPlan, run: { runId: string; status: EditorialRunStatus }): Promise<PilotFillOutcome>;
  /** The requests of a unit's validation (design: one book-wide request for the whole stage, or one per unit with `validate: "each"`). */
  validateUnit(context: FamilyStageDriverContext, unit: PilotUnitPlan): Promise<EditorialRunRequest[]>;
  /** Consolidates what the runs approved (and freezes an approved chapter in writing). */
  consolidate(context: FamilyStageDriverContext, runs: Array<{ unit: PilotUnitPlan; runId: string; status: EditorialRunStatus; shortfall?: boolean }>): Promise<PilotConsolidateOutcome>;
}
