import { builtinSquads } from "../squads/builtins.js";
import { resolveSquadLineup } from "../squads/resolve.js";
import { PILOT_STAGES, splitStage, type PilotStageId } from "../squads/stages.js";
import type { Squad, SquadRoster } from "../squads/types.js";
import { PILOT_PLAN_VERSION, type PilotActionId, type PilotInput, type PilotPlan, type StageProgress } from "./pilot-types.js";

/**
 * Fixtures of the pilot for the packages that code against its types before `pilot.ts` exists (the site's pages and dialogs, their tests): a roster, a plan and one
 * `PilotInput` for every state of docs-internal/autopilot-squads-spec.md §4.2–§4.3, each with the primary action the rules say. Pure data; nothing here reads a book.
 */

export function pilotFixtureRoster(language = "en"): SquadRoster {
  const italian = language.toLowerCase().startsWith("it");
  return {
    language: italian ? "it" : "en",
    director: { id: "director:main", name: "Nora", approvalScore: 8.5, maxReviewRounds: 3 },
    brainstormers: [{ id: "brainstormer:main", name: "Sasha" }],
    ghostwriters: [{ slug: "dante", name: "Dante", selected: "book" }],
    provocateurs: [
      { id: "devils-advocate", name: "Devil's advocate", enabled: true },
      { id: "cliche-hunter", name: "Cliché hunter", enabled: true },
    ],
    guardians: [
      { id: "authors-advocate", name: "Author's advocate", enabled: true },
      { id: "weaver", name: "Plot weaver", enabled: true },
    ],
    auditors: [
      { id: "auditor:continuity-keeper", name: "Continuity", enabled: true },
      { id: "auditor:ghostwriter-style", name: "Style", enabled: true },
    ],
    readers: [
      { slug: "standard-general", name: "Anna", enabled: true },
      { slug: "standard-plot", name: "Marco", enabled: true },
      { slug: "standard-emotional", name: "Luca", enabled: true },
    ],
    researchers: [{ id: "researcher:deep-research", name: "General researcher", enabled: true }],
  };
}

/** The squads a fixture plan names: the built-in Complete of each family. */
function completeOf(squads: readonly Squad[]): Record<"design" | "scripting" | "writing", Squad> {
  const find = (family: string) => squads.find((squad) => squad.family === family && squad.id.endsWith("-complete"))!;
  return { design: find("design"), scripting: find("scripting"), writing: find("writing") };
}

/** A valid plan on the built-in Complete squads: every stage on, `validate: "end"`, asking before each stage («Step by step»), with the lineups resolved. */
export function pilotFixturePlan(overrides: Partial<PilotPlan> = {}, language = "en"): PilotPlan {
  const roster = pilotFixtureRoster(language);
  const squads = completeOf(builtinSquads(language));
  const stages = Object.fromEntries(PILOT_STAGES.map((stage) => [stage, { on: true, squad: squads[splitStage(stage).family].id }])) as PilotPlan["stages"];
  const merged: PilotPlan = {
    version: PILOT_PLAN_VERSION,
    preset: "step-by-step",
    stages,
    validate: "end",
    stopAfter: null,
    confirmEach: true,
    directorMayApprove: false,
    chapters: "all",
    book: true,
    gating: "require-upstream",
    includeConsolidated: false,
    budget: {},
    resolved: {},
    roster,
    ...overrides,
  };
  if (!overrides.resolved) {
    merged.resolved = Object.fromEntries(PILOT_STAGES.filter((stage) => merged.stages[stage].on).map((stage) => {
      const squad = squads[splitStage(stage).family];
      return [stage, resolveSquadLineup(squad, stage, merged.roster)];
    }));
  }
  return merged;
}

export type PilotFixtureProgress = Partial<Record<PilotStageId, Partial<Omit<StageProgress, "stage">>>>;

/** The progress of the six stages over `total` units, every stage `todo` with nothing done unless the overrides say. */
export function pilotFixtureProgress(overrides: PilotFixtureProgress = {}, total = 37): Record<PilotStageId, StageProgress> {
  return Object.fromEntries(PILOT_STAGES.map((stage) => [stage, { stage, state: "todo", total, done: 0, proposals: 0, ...(overrides[stage] ?? {}) } satisfies StageProgress])) as Record<PilotStageId, StageProgress>;
}

const IDLE: PilotInput["autopilot"] = { status: "idle", editorialReady: false, question: false, error: false, planGate: null, running: false, pausedBy: null };

export function pilotFixtureInput(input: { plan?: Partial<PilotPlan> | null; progress?: PilotFixtureProgress; autopilot?: Partial<PilotInput["autopilot"]>; where?: PilotInput["where"]; total?: number } = {}): PilotInput {
  return {
    plan: input.plan === null ? null : pilotFixturePlan(input.plan ?? {}),
    progress: pilotFixtureProgress(input.progress, input.total),
    autopilot: { ...IDLE, ...(input.autopilot ?? {}) },
    where: input.where ?? "browser",
  };
}

export interface PilotFixture {
  id: string;
  description: string;
  input: PilotInput;
  /** The primary action `pilotNext` must give for it, and the stage it is about (null when no stage logic applies). */
  primary: PilotActionId;
  stage: PilotStageId | null;
}

/** A plan whose validate lineups are decided by the author (what the «I decide the rest» preset makes of Scripts and writing, and the Studio path of the design). */
export function withAuthorDeciding(overrides: Partial<PilotPlan> = {}, stages: readonly PilotStageId[] = ["design-validate", "scripting-validate", "writing-validate"]): PilotPlan {
  const plan = pilotFixturePlan(overrides);
  for (const stage of stages) {
    const resolved = plan.resolved[stage];
    if (resolved) resolved.lineup.decider = "author";
  }
  return plan;
}

const done = (total = 37) => ({ state: "done" as const, done: total, total });
const direct = { confirmEach: false, preset: "auto-book" as const };

/** One fixture per row of §4.2 (the rules, in order) and §4.3 (the labels), in both `validate` modes where the label depends on it. */
export const PILOT_FIXTURES: readonly PilotFixture[] = [
  { id: "error", description: "an autopilot error wins over everything", input: pilotFixtureInput({ autopilot: { status: "error", error: true } }), primary: "retry", stage: null },
  { id: "question", description: "a question of the autopilot wins over the stages", input: pilotFixtureInput({ autopilot: { status: "waiting-author", question: true } }), primary: "answer", stage: null },
  { id: "running", description: "running: the primary is to pause", input: pilotFixtureInput({ plan: direct, progress: { "design-create": { state: "working", done: 12 } }, autopilot: { status: "running", running: true } }), primary: "pause", stage: "design-create" },
  { id: "gate-synopsis", description: "the planning gate waits", input: pilotFixtureInput({ plan: direct, progress: { "design-create": done(), "design-validate": done() }, autopilot: { status: "waiting-author", planGate: "synopsis-consolidated" } }), primary: "approve-gate", stage: null },
  { id: "design-todo", description: "nothing done: start the design", input: pilotFixtureInput({ plan: direct }), primary: "start-design", stage: "design-create" },
  { id: "design-partial", description: "20 of 37 created", input: pilotFixtureInput({ plan: direct, progress: { "design-create": { state: "partial", done: 20 } } }), primary: "continue-design", stage: "design-create" },
  { id: "design-created-37", description: "the screenshots' state: 37 created, 37 drafts wait, the Director decides", input: pilotFixtureInput({ plan: direct, progress: { "design-create": { state: "waiting-decision", done: 37, proposals: 37 } } }), primary: "decide-design-director-missing", stage: "design-create" },
  { id: "design-created-drafts", description: "37 created, only some entries wait as drafts, the Director decides", input: pilotFixtureInput({ plan: direct, progress: { "design-create": { state: "waiting-decision", done: 37, proposals: 12 } } }), primary: "decide-design-director", stage: "design-create" },
  { id: "design-created-author", description: "the decider is the author: review the drafts in the Studio", input: pilotFixtureInput({ plan: withAuthorDeciding({ ...direct, preset: "director-design" }), progress: { "design-create": { state: "waiting-decision", done: 37, proposals: 12 } } }), primary: "review-design", stage: "design-create" },
  { id: "design-validate-todo", description: "drafts decided, entries not consolidated (validate at the end)", input: pilotFixtureInput({ plan: direct, progress: { "design-create": done(), "design-validate": { state: "todo", done: 0 } } }), primary: "validate-design", stage: "design-validate" },
  { id: "scripts-blocked", description: "Scripts need an approved design", input: pilotFixtureInput({ plan: direct, progress: { "design-create": done(), "design-validate": done(), "scripting-create": { state: "blocked", reason: "upstream-open" } } }), primary: "fix-upstream-design", stage: "scripting-create" },
  { id: "scripts-todo", description: "the design is consolidated: start the Scripts", input: pilotFixtureInput({ plan: direct, progress: { "design-create": done(), "design-validate": done() } }), primary: "start-scripts", stage: "scripting-create" },
  { id: "scripts-partial", description: "Scripts: 10 of 37", input: pilotFixtureInput({ plan: direct, progress: { "design-create": done(), "design-validate": done(), "scripting-create": { state: "partial", done: 10 } } }), primary: "continue-scripts", stage: "scripting-create" },
  { id: "scripts-proposals", description: "Scripts proposals wait for the Director", input: pilotFixtureInput({ plan: direct, progress: { "design-create": done(), "design-validate": done(), "scripting-create": { state: "waiting-decision", done: 37, proposals: 5 } } }), primary: "decide-scripts-director", stage: "scripting-create" },
  { id: "scripts-validate-todo", description: "Scripts created: validate them", input: pilotFixtureInput({ plan: direct, progress: { "design-create": done(), "design-validate": done(), "scripting-create": done(), "scripting-validate": { state: "todo", done: 0 } } }), primary: "validate-scripts", stage: "scripting-validate" },
  { id: "writing-blocked", description: "writing needs approved Scripts", input: pilotFixtureInput({ plan: direct, progress: { "design-create": done(), "design-validate": done(), "scripting-create": done(), "scripting-validate": done(), "writing-create": { state: "blocked", reason: "upstream-open" } } }), primary: "fix-upstream-scripts", stage: "writing-create" },
  { id: "writing-todo", description: "Scripts consolidated: start writing", input: pilotFixtureInput({ plan: direct, progress: { "design-create": done(), "design-validate": done(), "scripting-create": done(), "scripting-validate": done() } }), primary: "start-writing", stage: "writing-create" },
  { id: "writing-partial", description: "writing: chapter 6 of 37", input: pilotFixtureInput({ plan: direct, progress: { "design-create": done(), "design-validate": done(), "scripting-create": done(), "scripting-validate": done(), "writing-create": { state: "partial", done: 5 } } }), primary: "continue-writing", stage: "writing-create" },
  { id: "writing-validate-todo", description: "chapters written and not approved (validate at the end)", input: pilotFixtureInput({ plan: direct, progress: { "design-create": done(), "design-validate": done(), "scripting-create": done(), "scripting-validate": done(), "writing-create": done(), "writing-validate": { state: "todo", done: 0 } } }), primary: "validate-writing", stage: "writing-validate" },
  { id: "paused-by-author", description: "the author paused: no stage logic applies", input: pilotFixtureInput({ plan: direct, progress: { "design-create": done(), "design-validate": done(), "scripting-create": { state: "partial", done: 10 } }, autopilot: { status: "paused", pausedBy: "author" } }), primary: "resume-after-pause", stage: "scripting-create" },
  { id: "stop-after", description: "the plan stops after the Synopsis and it is over", input: pilotFixtureInput({ plan: { ...direct, stopAfter: "design-validate" }, progress: { "design-create": done(), "design-validate": done() }, autopilot: { status: "paused", pausedBy: "stage-end" } }), primary: "plan-next", stage: "design-validate" },
  { id: "finished-all", description: "all six stages done", input: pilotFixtureInput({ plan: direct, progress: Object.fromEntries(PILOT_STAGES.map((stage) => [stage, done()])) }), primary: "finished-all", stage: null },
  { id: "each-design-partial", description: "validate: each — the create stage continues, each chapter validated as it is made", input: pilotFixtureInput({ plan: { ...direct, validate: "each" }, progress: { "design-create": { state: "partial", done: 20 }, "design-validate": { state: "partial", done: 20 } } }), primary: "continue-design", stage: "design-create" },
  { id: "each-writing-todo", description: "validate: each — the validate stages have no separate sweep", input: pilotFixtureInput({ plan: { ...direct, validate: "each" }, progress: { "design-create": done(), "design-validate": done(), "scripting-create": done(), "scripting-validate": done() } }), primary: "start-writing", stage: "writing-create" },
];
