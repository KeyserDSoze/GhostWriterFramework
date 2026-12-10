import type { AiRequest, AiResponse } from "../ai/types.js";
import type { BookFileChange, BookStore } from "../book/store.js";
import { prepareEditorialRun, readEditorialRunFromStore } from "../editorial/driver.js";
import type { EditorialRunRequest } from "../editorial/config.js";
import { EDITORIAL_FINAL_STATUSES, type EditorialRunStatus } from "../editorial/types.js";
import { recordedTeamProfiles } from "../team/run.js";
import { builtinSquads, defaultSquadId } from "../squads/builtins.js";
import { resolveSquadLineup, type ResolvedLineup } from "../squads/resolve.js";
import { PILOT_STAGES, SQUAD_FAMILIES, isPilotStage, splitStage, stageOf, type PilotStageId, type SquadFamily } from "../squads/stages.js";
import { loadSquads } from "../squads/store.js";
import type { Squad } from "../squads/types.js";
import { isItalian } from "../util/text.js";
import { normalizeExistingContentPolicy, type ExistingContentOptions } from "./existing-content.js";
import { familyDriver, isDirectDriver, type PilotDriverContext } from "./pilot-drivers.js";
import { estimatePilot, type PilotEstimate } from "./pilot-estimate.js";
import { registerPilotFamilies } from "./pilot-families.js";
import { normalizePilotPlan, pilotProgress, resolveStages, stageDecider, unsupervised } from "./pilot.js";
import type { PilotFillOutcome, PilotInsight, PilotPlan, PilotStoppedAt, PilotUnitPlan, StageProgress } from "./pilot-types.js";
import { UPSTREAM_GATINGS, loadEnvironmentView, type EnvironmentView, type UpstreamGating } from "./pilot-view.js";

registerPilotFamilies();

export { loadEnvironmentView, planChapterNumbers, type EnvironmentView } from "./pilot-view.js";

/**
 * The campaign of the pilot (docs-internal/autopilot-squads-spec.md §4.4; WP2a): the autopilot's editorial runs, driven as a campaign over STAGES, no longer phases. The pilot plans a
 * stage (the list of its units and what happens with each: the family driver's `plan`) but creates the run of each unit when its turn comes — the unit before it has been
 * made, filled and (for writing) refreshed — so that unit k+1 reads what unit k left (§2.1), a squad changed meanwhile is used by the next unit and never by the one in
 * progress, and a stop is possible at every unit boundary. With `validate: "each"` the validate unit of a chapter follows its create unit; with `"end"` the validate stage
 * runs after every create unit, once. The runs are the editorial engine's (one engine); the autopilot drives them (`StartOptions.editorial` with its `selection`) and asks
 * this module for the next step (`advanceEnvironmentSelection`) whenever its queue of runs is empty.
 */

export const ENVIRONMENT_PHASES = SQUAD_FAMILIES;
export type EnvironmentPhase = SquadFamily;

export { UPSTREAM_GATINGS, type UpstreamGating } from "./pilot-view.js";

export const ENVIRONMENT_SELECTION_VERSION = 2;
export const ENVIRONMENT_PROMPT_MAX_CHARS = 4000;
export const ENVIRONMENT_MAX_CHAPTERS = 1000;
const UNITS_KEPT = 4000;

/** What the author asked, as the selection records it (the plan is the source of truth for what can change while it runs). */
export interface EnvironmentRunInput {
  /** The stages that were on when the pilot started, in order. */
  stages: readonly PilotStageId[];
  /** The chapters, by number, as they were when it started. */
  chapters: readonly number[];
  book?: boolean;
  existing?: ExistingContentOptions;
  gating?: UpstreamGating;
  includeConsolidated?: boolean;
  prompt?: string;
  validate: "end" | "each";
  language: string;
}

export const ENVIRONMENT_UNIT_STATUSES = ["pending", "running", "created", "validated", "held", "failed"] as const;
export type EnvironmentUnitStatus = (typeof ENVIRONMENT_UNIT_STATUSES)[number];

/** One unit of a stage, as the autopilot keeps it. */
export interface EnvironmentSelectionUnit {
  stage: PilotStageId;
  ref: string;
  chapter?: number;
  label: string;
  action: PilotUnitPlan["action"];
  status: EnvironmentUnitStatus;
  /** The editorial runs of the unit (a validation may have more than one). */
  runIds?: string[];
  /** A unit made without an editorial run (the writing create of the fallback: the Ghostwriter's own request): its id and how it ended. */
  direct?: { runId: string; status: EditorialRunStatus; error?: string };
  /** The squad whose lineup made the unit (the run page says which squad made each unit). */
  squad?: string;
  /** How the run of a validate unit ended. */
  endStatus?: EditorialRunStatus;
  fill?: PilotFillOutcome["status"];
  /** A validate unit that was consolidated. */
  approved?: boolean;
  /** Why it is held, or what happened (in the language of the book). */
  reason?: string;
  message?: string;
}

/** The pilot stopped before the next stage: `stage-end` (the plan says stop here, or asks before each stage), `consent` (the Director may not approve yet), `decision`. */
export interface EnvironmentHold {
  stage: PilotStageId;
  kind: "stage-end" | "consent" | "decision";
}

/** The selection the autopilot carries (`AutopilotEditorial.selection`): what was asked, the stages left, the block in progress and its units. */
export interface EnvironmentSelection {
  version: 2;
  input: EnvironmentRunInput;
  /** The stages still to open, in order. */
  next: PilotStageId[];
  /** The stage (or, with `validate: "each"`, the create stage of the pair) in progress, and the stages of its block. */
  stage?: PilotStageId;
  block?: PilotStageId[];
  units: EnvironmentSelectionUnit[];
  hold?: EnvironmentHold;
  stoppedAt?: PilotStoppedAt;
  insights?: PilotInsight[];
  /** Every stage that is on in the plan is done: the pilot is finished (not paused: nothing waits for the Studio). */
  finished?: boolean;
}

// ─── Reading what the author asked ──────────────────────────────────────────

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function readStages(value: unknown): PilotStageId[] {
  return (Array.isArray(value) ? value : []).filter(isPilotStage).filter((stage, index, all) => all.indexOf(stage) === index);
}

/** The input as a start or a saved state gives it, read softly. `null` when it is not one (the old shape: phases, no stages). */
export function normalizeEnvironmentInput(value: unknown): EnvironmentRunInput | null {
  const source = record(value);
  if (!source || !Array.isArray(source.stages)) return null;
  const stages = PILOT_STAGES.filter((stage) => readStages(source.stages).includes(stage));
  const chapters = [...new Set((Array.isArray(source.chapters) ? source.chapters : []).filter((entry): entry is number => typeof entry === "number" && Number.isSafeInteger(entry) && entry >= 1))].sort((left, right) => left - right).slice(0, ENVIRONMENT_MAX_CHAPTERS);
  const prompt = typeof source.prompt === "string" ? source.prompt.trim().slice(0, ENVIRONMENT_PROMPT_MAX_CHARS) : "";
  return {
    stages,
    chapters,
    ...(source.book === true ? { book: true } : {}),
    ...(source.existing !== undefined ? { existing: normalizeExistingContentPolicy(source.existing) } : {}),
    gating: (UPSTREAM_GATINGS as readonly unknown[]).includes(source.gating) ? (source.gating as UpstreamGating) : "require-upstream",
    ...(source.includeConsolidated === true ? { includeConsolidated: true } : {}),
    ...(prompt ? { prompt } : {}),
    validate: source.validate === "each" ? "each" : "end",
    language: typeof source.language === "string" && source.language.trim() ? source.language.trim().slice(0, 20) : "en",
  };
}

const RUN_ID = /^run-[A-Za-z0-9._-]{1,100}$/;
const ACTIONS = ["create", "complete", "refine", "rewrite", "review"] as const;

function readUnit(entry: unknown): EnvironmentSelectionUnit | null {
  const source = record(entry);
  if (!source || !isPilotStage(source.stage) || typeof source.ref !== "string" || !source.ref || !(ACTIONS as readonly unknown[]).includes(source.action) || !(ENVIRONMENT_UNIT_STATUSES as readonly unknown[]).includes(source.status)) return null;
  const direct = record(source.direct);
  const runIds = (Array.isArray(source.runIds) ? source.runIds : []).filter((id): id is string => typeof id === "string" && RUN_ID.test(id)).slice(0, 8);
  const text = (value: unknown, max: number) => (typeof value === "string" && value.trim() ? value.slice(0, max) : undefined);
  const squad = text(source.squad, 80);
  const reason = text(source.reason, 400);
  const message = text(source.message, 600);
  return {
    stage: source.stage,
    ref: source.ref.slice(0, 200),
    ...(typeof source.chapter === "number" && Number.isSafeInteger(source.chapter) ? { chapter: source.chapter } : {}),
    label: text(source.label, 300) ?? source.ref.slice(0, 200),
    action: source.action as PilotUnitPlan["action"],
    status: source.status as EnvironmentUnitStatus,
    ...(runIds.length ? { runIds } : {}),
    ...(direct && typeof direct.runId === "string" && typeof direct.status === "string" ? { direct: { runId: direct.runId.slice(0, 120), status: direct.status as EditorialRunStatus, ...(typeof direct.error === "string" ? { error: direct.error.slice(0, 600) } : {}) } } : {}),
    ...(squad ? { squad } : {}),
    ...(typeof source.endStatus === "string" ? { endStatus: source.endStatus as EditorialRunStatus } : {}),
    ...(source.fill === "filled" || source.fill === "proposal" || source.fill === "refused" ? { fill: source.fill } : {}),
    ...(source.approved === true ? { approved: true } : {}),
    ...(reason ? { reason } : {}),
    ...(message ? { message } : {}),
  };
}

/** A selection as a start or a saved state gives it, read softly; `null` when it is not one (an older shape is refused: its `version` is not 2). */
export function normalizeEnvironmentSelection(value: unknown): EnvironmentSelection | null {
  const source = record(value);
  if (!source || source.version !== ENVIRONMENT_SELECTION_VERSION) return null;
  const input = normalizeEnvironmentInput(source.input);
  if (!input) return null;
  const units = (Array.isArray(source.units) ? source.units : []).map(readUnit).filter((unit): unit is EnvironmentSelectionUnit => unit !== null).slice(-UNITS_KEPT);
  const block = readStages(source.block);
  const hold = record(source.hold);
  const stopped = record(source.stoppedAt);
  const counts = record(stopped?.counts);
  const insights = (Array.isArray(source.insights) ? source.insights : []).flatMap((entry): PilotInsight[] => {
    const insight = record(entry);
    if (!insight || insight.kind !== "laterChaptersMayDepend" || !Array.isArray(insight.chapters) || typeof insight.revised !== "number") return [];
    return [{ kind: "laterChaptersMayDepend", chapters: insight.chapters.filter((n): n is number => typeof n === "number").slice(0, ENVIRONMENT_MAX_CHAPTERS), revised: insight.revised }];
  }).slice(0, 50);
  return {
    version: ENVIRONMENT_SELECTION_VERSION,
    input,
    next: readStages(source.next),
    ...(isPilotStage(source.stage) ? { stage: source.stage } : {}),
    ...(block.length ? { block } : {}),
    units,
    ...(hold && isPilotStage(hold.stage) && (hold.kind === "stage-end" || hold.kind === "consent" || hold.kind === "decision") ? { hold: { stage: hold.stage, kind: hold.kind } } : {}),
    ...(stopped && isPilotStage(stopped.stage) && counts ? { stoppedAt: { stage: stopped.stage, counts: { done: Number(counts.done) || 0, total: Number(counts.total) || 0, proposals: Number(counts.proposals) || 0 } } } : {}),
    ...(insights.length ? { insights } : {}),
    ...(source.finished === true ? { finished: true } : {}),
  };
}

/** Whether the autopilot still has work for a selection once its runs are over: a unit to make, a stage to close, one to open. A hold is a stop the host lifts (`environmentSelectionHold`). */
export function environmentSelectionPending(selection: EnvironmentSelection | undefined): boolean {
  return Boolean(selection && (selection.stage || selection.next.length || selection.units.some((unit) => unit.status === "pending" || unit.status === "running")));
}

export function environmentSelectionHold(selection: EnvironmentSelection | undefined): EnvironmentHold | undefined {
  return selection?.hold;
}

/** What the autopilot says when the pilot stops before a stage, in the language of the book. */
export function stageEndMessage(selection: EnvironmentSelection, hold: EnvironmentHold, language: string): string {
  const italian = isItalian(language);
  if (hold.kind === "consent") return say(italian, "The Director may approve in your name only after your consent: tick it in the plan, then resume.", "Il Direttore può approvare a tuo nome solo dopo il tuo consenso: spuntalo nel piano, poi riprendi.");
  if (hold.kind === "decision") return say(italian, "A proposal waits for your decision before the next stage.", "Una proposta aspetta la tua decisione prima della fase successiva.");
  const counts = selection.stoppedAt?.counts;
  const progress = counts ? ` ${counts.done}/${counts.total}.` : "";
  return say(italian, `The stage ${hold.stage} is over.${progress} Resume to go on with the next one, or change the plan first.`, `La fase ${hold.stage} è finita.${progress} Riprendi per passare alla successiva, o cambia prima il piano.`);
}

/** What the autopilot says when every stage of the pilot's plan is done, in the language of the book. */
export function pilotFinishedMessage(language: string): string {
  return say(isItalian(language), "The pilot is finished: every stage of the plan is done.", "Il pilota è finito: ogni fase del piano è completata.");
}

/** Marks the selection finished when nothing is left to do and every stage that is on in the plan is done in the book as it is now. */
async function markFinished(work: Working): Promise<void> {
  const sel = work.selection;
  if (sel.finished || sel.hold || sel.stage || sel.next.length || sel.units.some((unit) => unit.status === "pending" || unit.status === "running")) return;
  const progress = pilotProgress(await loadEnvironmentView(work.store, {}), work.plan);
  if (PILOT_STAGES.some((stage) => work.plan.stages[stage].on) && PILOT_STAGES.every((stage) => !work.plan.stages[stage].on || progress[stage].state === "done")) sel.finished = true;
}

/** The selection after the author resumed: the hold is lifted (resuming is the confirmation of the next stage). */
export function liftEnvironmentHold(selection: EnvironmentSelection): EnvironmentSelection {
  if (!selection.hold) return selection;
  const { hold: _hold, ...rest } = selection;
  return rest;
}

/** The stage a unit in progress belongs to, for the headline («Working on Scripts · create»). */
export function environmentStageInProgress(selection: EnvironmentSelection | undefined): PilotStageId | undefined {
  const running = selection?.units.find((unit) => unit.status === "running" || unit.status === "pending");
  return running?.stage ?? selection?.stage;
}

// ─── Preparing a start ──────────────────────────────────────────────────────

export interface PreparedPilot {
  /** What the autopilot is started with (`StartOptions.editorial.selection`; the first unit's run is made when its turn comes, so `runs` is empty). */
  selection: EnvironmentSelection;
  runs: string[];
  changes: BookFileChange[];
  /** The plan, with the lineups of the stages resolved against the squads of the book now: put it in `StartOptions.options.pilot`. */
  plan: PilotPlan;
  /** `budgetLimit` / `budgetTokens` and `pilot`: the autopilot options the start carries (the plan's budget is the engine's one mechanism). */
  options: { pilot: PilotPlan; budgetLimit: number; budgetTokens: number };
  /** The stages the pilot will work on (on, and not done yet), in order. */
  stages: PilotStageId[];
  progress: Record<PilotStageId, StageProgress>;
  estimate: PilotEstimate;
  /** The Director approves in the author's name: the host asks first. */
  invasive: boolean;
  /** The plan stops at the first validate stage the Director decides until the author consents (`directorMayApprove`). */
  needsConsent: boolean;
  problems: string[];
}

async function squadsOf(store: BookStore, language: string, given?: readonly Squad[]): Promise<Squad[]> {
  if (given) return [...given];
  try {
    return (await loadSquads(store, { language })).squads;
  } catch {
    return builtinSquads(language);
  }
}

/**
 * A pilot, prepared (§4.4): the plan checked and its lineups resolved against the squads of the book, the book read to say which stages are left, the selection the autopilot
 * is started with (no run yet: each unit's run is created when its turn comes), the budget as the autopilot's own options, and the estimate of every stage. It writes nothing.
 */
export async function preparePilotRuns(store: BookStore, value: PilotPlan, options: { now: Date; language?: string; squads?: readonly Squad[] }): Promise<PreparedPilot> {
  const normalized = normalizePilotPlan(value);
  if (!normalized) throw new TypeError("The pilot plan is not valid (a plan has a version, stages and a roster).");
  const language = options.language ?? normalized.roster.language;
  const squads = await squadsOf(store, language, options.squads);
  const plan: PilotPlan = { ...normalized, resolved: resolveStages(normalized, squads) };
  const view = await loadEnvironmentView(store, {});
  const progress = pilotProgress(view, plan);
  const stages = PILOT_STAGES.filter((stage) => plan.stages[stage].on && progress[stage].state !== "done");
  const problems: string[] = [];
  if (!stages.length) problems.push(isItalian(language) ? "Ogni fase attiva del piano è già finita." : "Every stage that is on in the plan is done already.");
  const chapters = plan.chapters === "all" ? [...new Set([...view.outline.chapters.map((entry) => entry.number), ...view.snapshot.chapters.map((chapter) => chapter.number)])].sort((left, right) => left - right) : [...plan.chapters];
  const selection: EnvironmentSelection = {
    version: ENVIRONMENT_SELECTION_VERSION,
    input: {
      stages,
      chapters: chapters.slice(0, ENVIRONMENT_MAX_CHAPTERS),
      ...(plan.book ? { book: true } : {}),
      ...(plan.existing ? { existing: plan.existing } : {}),
      gating: plan.gating,
      ...(plan.includeConsolidated ? { includeConsolidated: true } : {}),
      ...(plan.prompt ? { prompt: plan.prompt } : {}),
      validate: plan.validate,
      language,
    },
    next: [...stages],
    units: [],
  };
  const needsConsent = unsupervised(plan) && stages.some((stage) => splitStage(stage).kind === "validate" && stageDecider(plan, stage) === "director");
  const invasive = stages.some((stage) => splitStage(stage).kind === "validate" && stageDecider(plan, stage) === "director");
  return {
    selection,
    runs: [],
    changes: [],
    plan,
    options: { pilot: plan, budgetLimit: plan.budget.maxCost ?? 0, budgetTokens: plan.budget.maxTokens ?? 0 },
    stages,
    progress,
    estimate: estimatePilot(plan, progress),
    invasive,
    needsConsent,
    problems,
  };
}

// ─── The autopilot goes on with a selection ────────────────────────────────

/** What the autopilot gives a selection to make a unit: its AI client, its clock and its signal. */
export interface EnvironmentSelectionPorts {
  ai: (request: AiRequest) => Promise<AiResponse>;
  now: () => Date;
  signal?: AbortSignal;
  /** Bring the book memory up to date when a refresh rewrote summaries (writing). */
  bookMemory?: boolean;
}

export interface PilotAdvance {
  selection: EnvironmentSelection;
  /** The runs the autopilot drives next (the run of the unit that starts now). */
  runs: string[];
  changes: BookFileChange[];
  summary: string;
  /** The plan with the lineup last resolved of each stage (the autopilot saves it in `options.pilot`). */
  plan?: PilotPlan;
}

const say = (italian: boolean, en: string, it: string) => (italian ? it : en);
const FAILED: ReadonlySet<EditorialRunStatus> = new Set(["cancelled", "failed", "budget_exhausted"]);

function unitPlan(unit: EnvironmentSelectionUnit): PilotUnitPlan {
  return { stage: unit.stage, ref: unit.ref, ...(unit.chapter !== undefined ? { chapter: unit.chapter } : {}), label: unit.label, action: unit.action };
}

/** The lineup of a stage as it is now: the squad the plan names (the book's squad file, else the snapshot the plan carries), with the plan's override of who decides. */
export async function resolvePilotLineup(store: BookStore, plan: PilotPlan, stage: PilotStageId, language: string): Promise<ResolvedLineup> {
  const family = splitStage(stage).family;
  const named = plan.stages[stage].squad;
  const loaded = await squadsOf(store, language);
  const squad = loaded.find((entry) => entry.id === named && entry.family === family);
  let resolved: ResolvedLineup;
  if (squad) resolved = resolveSquadLineup(squad, stage, plan.roster);
  else if (plan.resolved[stage]?.squadId === named) resolved = structuredClone(plan.resolved[stage]!);
  else resolved = resolveSquadLineup(builtinSquads(language).find((entry) => entry.id === defaultSquadId(family))!, stage, plan.roster);
  const decider = plan.deciders?.[stage];
  if (decider) resolved.lineup.decider = decider;
  return resolved;
}

interface Working {
  store: BookStore;
  selection: EnvironmentSelection;
  plan: PilotPlan;
  done: ReadonlyArray<{ runId: string; status: EditorialRunStatus }>;
  now: () => Date;
  ports?: EnvironmentSelectionPorts;
  italian: boolean;
  language: string;
  planChanged: boolean;
}

async function context(work: Working, stage: PilotStageId): Promise<PilotDriverContext> {
  const resolved = await resolvePilotLineup(work.store, work.plan, stage, work.language);
  if (JSON.stringify(work.plan.resolved[stage]) !== JSON.stringify(resolved)) {
    work.plan = { ...work.plan, resolved: { ...work.plan.resolved, [stage]: resolved } };
    work.planChanged = true;
  }
  return {
    store: work.store,
    plan: work.plan,
    resolved,
    language: work.language,
    now: work.now,
    ...(work.ports ? { ai: work.ports.ai, ...(work.ports.signal ? { signal: work.ports.signal } : {}), ...(work.ports.bookMemory ? { bookMemory: true } : {}) } : {}),
  };
}

function remember(selection: EnvironmentSelection, insights: readonly PilotInsight[]): void {
  if (!insights.length) return;
  const kept = (selection.insights ?? []).filter((old) => !insights.some((insight) => insight.kind === old.kind));
  selection.insights = [...kept, ...insights].slice(-50);
}

function countsOf(selection: EnvironmentSelection, stages: readonly PilotStageId[]): PilotStoppedAt["counts"] {
  const units = selection.units.filter((unit) => stages.includes(unit.stage) && unit.status !== "held");
  return { done: units.filter((unit) => unit.status === "created" || unit.status === "validated").length, total: units.length, proposals: 0 };
}

/** Consolidates what the Director approved in the units of a validate stage (the end of a stage with `validate: "end"`, or one unit with `"each"`). Mutates the selection's units. */
async function consolidateStageUnits(work: Working, stage: PilotStageId, units: EnvironmentSelectionUnit[]): Promise<string> {
  const driver = familyDriver(splitStage(stage).family);
  const candidates = units.filter((unit) => unit.status === "validated" && unit.endStatus);
  if (!driver || !candidates.length) return "";
  const ctx = await context(work, stage);
  const outcome = await driver.consolidate(ctx, candidates.map((unit) => ({ unit: unitPlan(unit), runId: unit.runIds?.[0] ?? unit.direct?.runId ?? "", status: unit.endStatus as EditorialRunStatus })));
  for (const unit of candidates) {
    const mine = unit.ref === "synopsis:book" ? outcome.consolidated.length > 0 : outcome.consolidated.includes(unit.ref);
    const held = outcome.held.find((entry) => entry.ref === unit.ref) ?? (unit.ref === "synopsis:book" ? outcome.held[0] : undefined);
    if (mine) unit.approved = true;
    else if (held) unit.message = held.reason.slice(0, 600);
  }
  remember(work.selection, outcome.insights);
  return say(work.italian, `${outcome.consolidated.length} approved, ${outcome.held.length} left as they are.`, `${outcome.consolidated.length} approvati, ${outcome.held.length} lasciati come sono.`);
}

/**
 * Consolidates what the Director approved in a stage of the selection (§5.2 `consolidateApproved`): the validate units whose run ended, by the family's driver (the
 * proposals decided first are the driver's `validateUnit`). A run below its target leaves its units as they are (or, with the lineup's `onShortfall: "accept-best"`,
 * the best version is approved and the shortfall recorded in the consolidation note). Writes the ledgers of the environment; answers the selection with the units marked.
 */
export async function consolidateApproved(store: BookStore, selection: EnvironmentSelection, done: ReadonlyArray<{ runId: string; status: EditorialRunStatus }>, options: { now: Date | (() => Date); plan: PilotPlan; stage: PilotStageId; ports?: EnvironmentSelectionPorts }): Promise<{ selection: EnvironmentSelection; summary: string }> {
  const next = structuredClone(selection);
  const work: Working = { store, selection: next, plan: options.plan, done, now: typeof options.now === "function" ? options.now : () => options.now as Date, ...(options.ports ? { ports: options.ports } : {}), italian: isItalian(selection.input.language), language: selection.input.language, planChanged: false };
  const summary = await consolidateStageUnits(work, options.stage, next.units.filter((unit) => unit.stage === options.stage));
  return { selection: next, summary };
}

/**
 * The next step of a selection once the run in progress is over (the autopilot's editorial task), as one transition at a time (cheap ones are taken together):
 * a unit whose run ended is finished (a create unit is filled and, for writing, refreshed; a validate unit waits for the consolidation, or, with `validate: "each"`,
 * is consolidated at once); else the next pending unit starts (its lineup resolved now from the plan, its run created); else the stage is closed (a validate stage
 * consolidates what the Director approved; the plan may stop here: `selection.hold`); else the next stage is opened (planned from the book as it is, by its family's
 * driver). Nothing left: the selection is over. `plan` is `state.options.pilot`; the plan answered has the lineups last resolved.
 */
export async function advanceEnvironmentSelection(store: BookStore, selection: EnvironmentSelection, done: ReadonlyArray<{ runId: string; status: EditorialRunStatus }>, options: { now: Date | (() => Date); plan: PilotPlan | null; ports?: EnvironmentSelectionPorts }): Promise<PilotAdvance> {
  const italian = isItalian(selection.input.language);
  if (!options.plan) {
    return { selection: { ...selection, next: [], units: selection.units.map((unit) => (unit.status === "pending" ? { ...unit, status: "held" as const, reason: "no-plan" } : unit)), stage: undefined } as EnvironmentSelection, runs: [], changes: [], summary: say(italian, "The pilot has no plan: it is over.", "Il pilota non ha un piano: è finito.") };
  }
  const sel = structuredClone(selection);
  const work: Working = { store, selection: sel, plan: options.plan, done, now: typeof options.now === "function" ? options.now : () => options.now as Date, ...(options.ports ? { ports: options.ports } : {}), italian, language: selection.input.language, planChanged: false };
  const finish = (result: Omit<PilotAdvance, "selection" | "plan">): PilotAdvance => ({ selection: sel, ...result, ...(work.planChanged ? { plan: work.plan } : {}) });
  const noun = (unit: EnvironmentSelectionUnit) => unit.label;

  for (let guard = 0; guard < 20_000; guard += 1) {
    if (sel.hold) return finish({ runs: [], changes: [], summary: say(italian, "The pilot is stopped: resume it to go on.", "Il pilota è fermo: riprendilo per proseguire.") });

    // 1. A unit whose run is over.
    const running = sel.units.find((unit) => unit.status === "running");
    if (running) {
      const { family, kind } = splitStage(running.stage);
      const driver = familyDriver(family);
      const ids = running.runIds ?? [];
      const results = ids.map((id) => done.find((entry) => entry.runId === id));
      if (running.direct) {
        const status = running.direct.status;
        if (status === "failed") {
          running.status = "failed";
          running.message = running.direct.error?.slice(0, 600) ?? say(italian, "The Ghostwriter's request failed.", "La richiesta al Ghostwriter non è riuscita.");
          continue;
        }
        const ctx = await context(work, running.stage);
        const fill = await driver!.afterCreate(ctx, unitPlan(running), { runId: running.direct.runId, status });
        running.fill = fill.status;
        if (fill.reason) running.message = fill.reason.slice(0, 600);
        running.status = fill.status === "refused" ? "failed" : "created";
        return finish({ runs: [], changes: [], summary: say(italian, `${noun(running)}: written${fill.status === "filled" ? " and in place" : ""}.`, `${noun(running)}: scritto${fill.status === "filled" ? " e al suo posto" : ""}.`) });
      }
      if (!driver || !ids.length || results.some((entry) => !entry)) {
        running.status = "failed";
        running.message = say(italian, "The run is not in the record of the autopilot.", "Il giro non è nel registro dell'autopilot.");
        continue;
      }
      const ended = results as Array<{ runId: string; status: EditorialRunStatus }>;
      const status = ended.find((entry) => FAILED.has(entry.status))?.status ?? ended[0].status;
      if (FAILED.has(status)) {
        running.status = "failed";
        running.endStatus = status;
        running.message = say(italian, `The run ended: ${status}.`, `Il giro è finito: ${status}.`);
        continue;
      }
      if (kind === "create") {
        const ctx = await context(work, running.stage);
        const fill = await driver.afterCreate(ctx, unitPlan(running), { runId: ended[0].runId, status });
        running.fill = fill.status;
        if (fill.reason) running.message = fill.reason.slice(0, 600);
        running.status = fill.status === "refused" && !EDITORIAL_DONE_WITH_VERSION.has(status) ? "failed" : "created";
        return finish({ runs: [], changes: [], summary: say(italian, `${noun(running)}: created${fill.status === "filled" ? " and in place" : fill.status === "proposal" ? " (a proposal beside what exists)" : ""}.`, `${noun(running)}: creato${fill.status === "filled" ? " e al suo posto" : fill.status === "proposal" ? " (una proposta accanto a ciò che c'è)" : ""}.`) });
      }
      running.status = "validated";
      // A run the Director applied (`delegate`) says «applied» whether or not its targets were reached: the run's own stop says it (`approved`, or why not).
      const stored = status === "applied" || status === "verified" ? await readEditorialRunFromStore(store, ended[0].runId).catch(() => null) : null;
      const code = stored?.state.stop?.code;
      running.endStatus = code && code !== "approved" ? "completed_proposed" : status;
      if (work.plan.validate === "each" && sel.block?.includes(running.stage)) {
        const summary = await consolidateStageUnits(work, running.stage, [running]);
        return finish({ runs: [], changes: [], summary: `${noun(running)}: ${summary}` });
      }
      continue;
    }

    // 2. The next unit of the block.
    const pending = sel.units.find((unit) => unit.status === "pending");
    if (pending) {
      const { family, kind } = splitStage(pending.stage);
      const driver = familyDriver(family);
      if (!driver) {
        pending.status = "held";
        pending.reason = "unavailable";
        continue;
      }
      if (kind === "validate") {
        const sibling = sel.units.find((unit) => unit.stage === stageOf(family, "create") && unit.ref === pending.ref);
        if (sel.block?.includes(stageOf(family, "create")) && (!sibling || sibling.status !== "created")) {
          pending.status = "held";
          pending.reason = "keep";
          pending.message = say(italian, "Its create step made no version: nothing to validate.", "Il passo di creazione non ha fatto nessuna versione: niente da validare.");
          continue;
        }
      }
      const ctx = await context(work, pending.stage);
      pending.squad = ctx.resolved.squadId;
      if (isDirectDriver(driver) && driver.isDirect(pending)) {
        const made = await driver.createDirect(ctx, unitPlan(pending));
        pending.status = "running";
        pending.direct = { runId: made.runId, status: made.status, ...(made.error ? { error: made.error } : {}) };
        return finish({ runs: [], changes: [], summary: say(italian, `${noun(pending)}: written by the Ghostwriter.`, `${noun(pending)}: scritto dal Ghostwriter.`) });
      }
      const requests: EditorialRunRequest[] = kind === "create" ? [await driver.create(ctx, unitPlan(pending))] : await driver.validateUnit(ctx, unitPlan(pending));
      const ids: string[] = [];
      const changes: BookFileChange[] = [];
      const problems: string[] = [];
      const team = recordedTeamProfiles(work.plan.roster.teamAccount);
      for (const request of requests) {
        const prepared = await prepareEditorialRun(store, work.now(), request, { createdBy: "autopilot", ...(team.length ? { teamAccount: team } : {}) });
        if (!prepared.state) {
          problems.push(...prepared.problems);
          continue;
        }
        ids.push(prepared.state.config.runId);
        changes.push(...prepared.changes);
      }
      if (!ids.length) {
        pending.status = "failed";
        pending.reason = "invalid";
        pending.message = problems.join("; ").slice(0, 600);
        continue;
      }
      pending.status = "running";
      pending.runIds = ids;
      return finish({ runs: ids, changes, summary: say(italian, `${kind === "create" ? "Creating" : "Validating"}: ${noun(pending)} (${ctx.resolved.squadName}).`, `${kind === "create" ? "Creo" : "Valido"}: ${noun(pending)} (${ctx.resolved.squadName}).`) });
    }

    // 3. The block is over.
    if (sel.stage) {
      const block = sel.block?.length ? sel.block : [sel.stage];
      const last = block[block.length - 1];
      let summary = "";
      if (work.plan.validate !== "each" || !block.some((stage) => splitStage(stage).kind === "create")) {
        for (const stage of block.filter((entry) => splitStage(entry).kind === "validate")) summary = await consolidateStageUnits(work, stage, sel.units.filter((unit) => unit.stage === stage));
      }
      const stopping = work.plan.confirmEach || block.some((stage) => work.plan.stopAfter === stage);
      const counts = countsOf(sel, block);
      delete sel.stage;
      delete sel.block;
      if (stopping) {
        sel.stoppedAt = { stage: last, counts };
        if (sel.next.length) sel.hold = { stage: last, kind: "stage-end" };
      }
      await markFinished(work);
      return finish({ runs: [], changes: [], summary: summary || say(italian, `${last} is over.`, `${last} è finita.`) });
    }

    // 4. The next stage.
    const stage = sel.next.shift();
    if (!stage) {
      await markFinished(work);
      return finish({ runs: [], changes: [], summary: say(italian, "The pilot is over.", "Il pilota è finito.") });
    }
    const stopAt = work.plan.stopAfter ? PILOT_STAGES.indexOf(work.plan.stopAfter) : -1;
    if (stopAt >= 0 && PILOT_STAGES.indexOf(stage) > stopAt) {
      sel.next = [];
      return finish({ runs: [], changes: [], summary: say(italian, `The plan stops after ${work.plan.stopAfter}.`, `Il piano si ferma dopo ${work.plan.stopAfter}.`) });
    }
    if (!work.plan.stages[stage].on) continue;
    const opened = await openBlock(work, stage);
    if (opened) return finish({ runs: [], changes: [], summary: opened });
  }
  return finish({ runs: [], changes: [], summary: say(italian, "The pilot made too many steps without a result and stopped.", "Il pilota ha fatto troppi passi senza risultato e si è fermato.") });
}

/** Statuses a create run can end with that still hold a version (so a refused fill is not a failed unit). */
const EDITORIAL_DONE_WITH_VERSION: ReadonlySet<EditorialRunStatus> = new Set(EDITORIAL_FINAL_STATUSES.filter((status) => !FAILED.has(status)));

/** Opens a stage (or the create+validate pair with `validate: "each"`): plans its units with the family's driver. Answers a summary, or `null` when nothing was opened. */
async function openBlock(work: Working, stage: PilotStageId): Promise<string | null> {
  const { selection: sel, italian } = work;
  const { family, kind } = splitStage(stage);
  const validateStage = stageOf(family, "validate");
  const driver = familyDriver(family);
  const pair = kind === "create" && work.plan.validate === "each" && work.plan.stages[validateStage].on && sel.next.includes(validateStage);
  const block: PilotStageId[] = pair ? [stage, validateStage] : [stage];
  if (pair) sel.next = sel.next.filter((entry) => entry !== validateStage);
  if (!driver) {
    sel.units.push({ stage, ref: "*", label: stage, action: kind === "create" ? "create" : "review", status: "held", reason: "unavailable", message: say(italian, "This build has no driver for this stage.", "Questa versione non ha un driver per questa fase.") });
    return say(italian, `${stage}: unavailable.`, `${stage}: non disponibile.`);
  }
  // The Director approves in the author's name only after the author's consent, unless a stop follows the stage.
  const deciding = block.filter((entry) => splitStage(entry).kind === "validate" && stageDecider(work.plan, entry) === "director");
  const followedByStop = work.plan.confirmEach || block.some((entry) => work.plan.stopAfter === entry);
  if (deciding.length && !work.plan.directorMayApprove && !followedByStop) {
    sel.next.unshift(...block);
    sel.hold = { stage: block[block.length - 1], kind: "consent" };
    sel.units.push({ stage: block[block.length - 1], ref: "*", label: block[block.length - 1], action: "review", status: "held", reason: "needs-consent", message: say(italian, "The Director may approve in your name only after your consent in the plan.", "Il Direttore può approvare a tuo nome solo dopo il tuo consenso nel piano.") });
    return say(italian, "The pilot waits for your consent before the Director approves.", "Il pilota aspetta il tuo consenso prima che il Direttore approvi.");
  }
  const ctx = await context(work, stage);
  const planned = await driver.plan(ctx, stage);
  sel.stage = stage;
  sel.block = block;
  const fresh: EnvironmentSelectionUnit[] = [];
  const squad = ctx.resolved.squadId;
  const held = (entry: (typeof planned.held)[number]): EnvironmentSelectionUnit => ({ stage: entry.unit.stage, ref: entry.unit.ref, ...(entry.unit.chapter !== undefined ? { chapter: entry.unit.chapter } : {}), label: entry.unit.label, action: entry.unit.action, status: "held", reason: entry.reason, ...(entry.message ? { message: entry.message.slice(0, 600) } : {}), squad });
  for (const unit of planned.units) {
    fresh.push({ stage: unit.stage, ref: unit.ref, ...(unit.chapter !== undefined ? { chapter: unit.chapter } : {}), label: unit.label, action: unit.action, status: "pending" });
    if (pair && unit.stage === stage) fresh.push({ stage: validateStage, ref: unit.ref, ...(unit.chapter !== undefined ? { chapter: unit.chapter } : {}), label: unit.label, action: "review", status: "pending" });
  }
  fresh.push(...planned.held.map(held));
  sel.units = [...sel.units.filter((unit) => !block.includes(unit.stage)), ...fresh].slice(-UNITS_KEPT);
  const todo = fresh.filter((unit) => unit.status === "pending" && unit.stage === stage).length;
  return say(italian, `${stage}: ${todo} units to make, ${planned.held.length} left as they are.`, `${stage}: ${todo} unità da fare, ${planned.held.length} lasciate come sono.`);
}

/** The view the pilot reads, for hosts that show its progress (the autopilot's summary, the pilot status of the MCP). */
export async function loadPilotView(store: BookStore, plan: PilotPlan | null): Promise<EnvironmentView> {
  return loadEnvironmentView(store, plan ? { chapters: plan.chapters === "all" ? undefined : plan.chapters } : {});
}
